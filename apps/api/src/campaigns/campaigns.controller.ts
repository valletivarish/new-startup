/**
 * Campaigns (BRD 03 section H; docs/platform/build-r3.md "Routes"). Workspace-scoped; phone numbers are masked without
 * candidates.read_pii. A change sends the `revision` the person saw; a stale one is 409 `stale_revision`, and an action that
 * asks for the state the campaign is already in answers 200 `{ already: true }`.
 *
 *   GET    /campaigns, /campaigns/:id                          (campaigns.read)
 *   POST   /campaigns, /campaigns/:id/duplicate                (campaigns.create)
 *   PATCH  /campaigns/:id, DELETE /campaigns/:id (draft only)  (campaigns.update)
 *   GET    /campaigns/:id/preview, /preview/people, /checks, /estimate, /people, /history, /report   (campaigns.read)
 *   GET    /campaigns/:id/preview/people.csv                   (contacts.export)
 *   POST   /campaigns/:id/start, /unschedule, /pause, /resume, /cancel, /retry                      (campaigns.run)
 */

import { Body, Controller, Delete, Get, HttpCode, Inject, Optional, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { hideCost, seesCost } from '../authz/cost.js';
import { ApiError } from '../errors.js';
import { RequirePermission } from '../authz/decorators.js';
import type { Env } from '../config.js';
import { noteNumbersShown, whoIs } from '../contacts/contact-http.js';
import { defaultCallClock } from '../integrations/call-requests.service.js';
import { PaginationQuery } from '../pagination.js';
import { callCounts } from '../reports/counts.js';
import type { Telephony } from '../telephony/index.js';
import { AUDIT_SERVICE, DATABASE, ENV } from '../tokens.js';
import { TELEPHONY } from '../tokens.more.js';
import { parse } from '../validate.js';
import { configureChecks } from './checks.js';
import { createCampaigns, RETRYABLE, type CampaignSettings, type CampaignsService } from './campaigns.service.js';
import { retryPeople } from './retries.js';
import { waiting } from './runner.js';
import { STATES } from './types.js';

const Id = z.string().uuid();
const when = z.iso.datetime({ offset: true }).transform((d) => new Date(d));
const Revision = z.number().int().min(1);

const DetailName = z.string().regex(/^[A-Za-z0-9_]{1,40}$/, 'Use 1 to 40 letters, numbers or underscores for a detail’s name.');
const Details = z
  .record(DetailName, z.string().trim().max(500, 'A detail can be up to 500 characters.'))
  .refine((d) => Object.keys(d).length <= 20, 'Up to 20 details.')
  .refine((d) => new Set(Object.keys(d).map((k) => k.toLowerCase())).size === Object.keys(d).length, 'Each detail needs its own name.');

const Setting = {
  name: z.string().trim().min(1, 'Give the campaign a name.').max(100, 'A name can be up to 100 characters.'),
  agentId: Id,
  listIds: z.array(Id).min(1, 'Choose at least one list.').max(10, 'Up to 10 lists.'),
  leaveOutListIds: z.array(Id).max(10, 'Up to 10 lists to leave out.'),
  details: Details,
  startsAt: when.nullable(),
  endsAt: when.nullable(),
  days: z.array(z.number().int().min(0).max(6)).min(1, 'Choose at least one day.').max(7).refine((d) => new Set(d).size === d.length, 'Each day once.'),
  startHour: z.number().int().min(0).max(23).nullable(),
  endHour: z.number().int().min(1).max(24).nullable(),
  callsAtOnce: z.number().int().min(1, 'At least 1 call at once.').max(1000),
  callsPerDay: z.number().int().min(1, 'At least 1 call a day.').max(1_000_000).nullable(),
  extraTries: z.number().int().min(0).max(3, 'Up to 3 extra tries.'),
  budgetMinutes: z.number().int().min(1, 'At least 1 minute.').max(100_000, 'Up to 100,000 minutes.').nullable(),
  callingNumberId: Id.nullable(),
};

const CreateBody = z.object({ ...Setting, leaveOutListIds: Setting.leaveOutListIds.optional() }).partial({
  details: true, startsAt: true, endsAt: true, days: true, startHour: true, endHour: true, callsAtOnce: true,
  callsPerDay: true, extraTries: true, budgetMinutes: true, callingNumberId: true,
}).strict();
const PatchBody = z.object({ ...Setting, revision: Revision, willCall: z.number().int().min(0) }).partial().required({ revision: true }).strict();
const StartBody = z.object({ revision: Revision, willCall: z.number().int().min(0), at: when.optional() }).strict();
const RevisionBody = z.object({ revision: Revision }).strict();
const ResumeBody = z.object({ revision: Revision, useLatestVersion: z.literal(true).optional() }).strict();
const RetryBody = z.object({ revision: Revision, reasons: z.array(z.enum(RETRYABLE)).min(1, 'Choose who to try again.').max(RETRYABLE.length) }).strict();
const ListQuery = PaginationQuery.extend({ state: z.enum(STATES).optional() });
const PeopleQuery = PaginationQuery.extend({ state: z.enum(['waiting', 'calling', 'retry', 'done', 'no_connect', 'skipped']).optional(), reason: z.string().max(40).optional() });
const PreviewPeopleQuery = PaginationQuery.extend({ reason: z.string().max(40).optional() });

@Controller('campaigns')
export class CampaignsController {
  private readonly campaigns: CampaignsService;

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(ENV) env: Env,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
    @Inject(TELEPHONY) telephony: Telephony,
    @Optional() @Inject(Symbol.for('CAMPAIGN_RUNNER')) runner?: { nudge(organizationId: string, campaignId: string): void | Promise<void> },
  ) {
    const preview = { consentDays: env.CONSENT_SERVICE_DAYS, countryCodes: env.CALL_COUNTRY_CODES };
    // The runner's own checks (a scheduled start) read the same line and minutes rules as the Start button.
    configureChecks({
      lineStatus: () => (telephony.isConfigured() ? 'live' : env.NODE_ENV === 'production' ? 'none' : 'practice'),
      creditsEnforced: env.CREDITS_ENFORCED,
      preview,
    });
    this.campaigns = createCampaigns({
      database,
      now: defaultCallClock(),
      preview,
      creditsEnforced: env.CREDITS_ENFORCED,
      callCounts,
      retryPeople,
      waiting,
      ...(runner ? { nudge: (o: string, c: string) => runner.nudge(o, c) } : {}),
    });
  }

  private forRole<T>(req: RequestWithAuth, value: T): T {
    return seesCost(this.who(req)) ? value : hideCost(value);
  }

  private who(req: RequestWithAuth) {
    const w = whoIs(req);
    return { ...w, a: { organizationId: w.actor.organizationId, userId: w.actor.userId } };
  }

  @RequirePermission('campaigns.read')
  @Get()
  async list(@Req() req: RequestWithAuth, @Query() query: Record<string, unknown>) {
    const q = parse(ListQuery, query);
    return this.forRole(req, await this.campaigns.list(this.who(req).a, { limit: q.limit, ...(q.cursor ? { cursor: q.cursor } : {}), ...(q.state ? { state: q.state } : {}) }));
  }

  @RequirePermission('campaigns.create')
  @Post()
  async create(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.forRole(req, await this.campaigns.create(this.who(req).a, parse(CreateBody, body) as Partial<CampaignSettings> & Pick<CampaignSettings, 'name' | 'agentId' | 'listIds'>));
  }

  @RequirePermission('campaigns.read')
  @Get(':id')
  async get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.forRole(req, await this.campaigns.get(this.who(req).a, parse(Id, id)));
  }

  @RequirePermission('campaigns.update')
  @Patch(':id')
  update(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.campaigns.update(this.who(req).a, parse(Id, id), parse(PatchBody, body) as Partial<CampaignSettings> & { revision: number; willCall?: number });
  }

  @RequirePermission('campaigns.update')
  @HttpCode(204)
  @Delete(':id')
  async remove(@Req() req: RequestWithAuth, @Param('id') id: string): Promise<void> {
    await this.campaigns.remove(this.who(req).a, parse(Id, id));
  }

  @RequirePermission('campaigns.read')
  @Get(':id/preview')
  preview(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.campaigns.previewOf(this.who(req).a, parse(Id, id));
  }

  // The file first: ".csv" is not a page cursor.
  @RequirePermission('contacts.export')
  @Get(':id/preview/people.csv')
  async previewFile(@Req() req: RequestWithAuth, @Param('id') id: string, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) reply: FastifyReply) {
    const { a, fullNumbers } = this.who(req);
    const { reason } = parse(z.object({ reason: z.string().max(40).optional() }), query);
    const file = await this.campaigns.previewCsv(a, parse(Id, id), reason, fullNumbers);
    await this.audit.record({
      organizationId: a.organizationId, actorUserId: a.userId, eventType: 'campaigns.exported', resourceType: 'campaign', resourceId: id,
      metadata: { rows: file.rows, filter: reason ?? 'all', phones: fullNumbers },
    });
    if (fullNumbers && file.rows > 0) await noteNumbersShown(this.audit, req, a);
    void reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="campaign-people.csv"');
    return file.csv;
  }

  @RequirePermission('campaigns.read')
  @Get(':id/preview/people')
  async previewPeople(@Req() req: RequestWithAuth, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    const { a, actor, fullNumbers, has } = this.who(req);
    const q = parse(PreviewPeopleQuery, query);
    const page = await this.campaigns.previewPeopleOf(a, parse(Id, id), { ...(q.reason ? { reason: q.reason } : {}), ...(q.cursor ? { cursor: q.cursor } : {}), limit: q.limit }, fullNumbers);
    if (fullNumbers && page.items.length > 0) await noteNumbersShown(this.audit, req, actor);
    // Who the people are needs contacts.read (BRD 03 4.8): a role that only sees campaigns sees the counts and reasons.
    return has('contacts.read') ? page : { ...page, items: page.items.map((i) => ({ ...i, name: null, phone: null })) };
  }

  @RequirePermission('campaigns.read')
  @Get(':id/checks')
  checks(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.campaigns.checksOf(this.who(req).a, parse(Id, id));
  }

  @RequirePermission('campaigns.read')
  @Get(':id/estimate')
  async estimate(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.forRole(req, await this.campaigns.estimateOf(this.who(req).a, parse(Id, id)));
  }

  @RequirePermission('campaigns.run')
  @HttpCode(200)
  @Post(':id/start')
  async start(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(StartBody, body);
    return this.forRole(req, await this.campaigns.start(this.who(req).a, parse(Id, id), { revision: b.revision, willCall: b.willCall, ...(b.at ? { at: b.at } : {}) }));
  }

  @RequirePermission('campaigns.run')
  @HttpCode(200)
  @Post(':id/unschedule')
  async unschedule(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.forRole(req, await this.campaigns.unschedule(this.who(req).a, parse(Id, id), parse(RevisionBody, body).revision));
  }

  @RequirePermission('campaigns.run')
  @HttpCode(200)
  @Post(':id/pause')
  async pause(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.forRole(req, await this.campaigns.pause(this.who(req).a, parse(Id, id), parse(RevisionBody, body).revision));
  }

  @RequirePermission('campaigns.run')
  @HttpCode(200)
  @Post(':id/resume')
  async resume(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(ResumeBody, body);
    return this.forRole(req, await this.campaigns.resume(this.who(req).a, parse(Id, id), { revision: b.revision, ...(b.useLatestVersion ? { useLatestVersion: true } : {}) }));
  }

  @RequirePermission('campaigns.run')
  @HttpCode(200)
  @Post(':id/cancel')
  async cancel(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.forRole(req, await this.campaigns.cancel(this.who(req).a, parse(Id, id), parse(RevisionBody, body).revision));
  }

  @RequirePermission('campaigns.run')
  @HttpCode(200)
  @Post(':id/retry')
  async retry(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(RetryBody, body);
    return this.forRole(req, await this.campaigns.retry(this.who(req).a, parse(Id, id), { revision: b.revision, reasons: b.reasons }));
  }

  @RequirePermission('campaigns.create')
  @Post(':id/duplicate')
  async duplicate(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.forRole(req, await this.campaigns.duplicate(this.who(req).a, parse(Id, id)));
  }

  @RequirePermission('campaigns.read')
  @Get(':id/people')
  async people(@Req() req: RequestWithAuth, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    const { a, actor, fullNumbers, has } = this.who(req);
    const q = parse(PeopleQuery, query);
    const page = await this.campaigns.people(a, parse(Id, id), { limit: q.limit, ...(q.cursor ? { cursor: q.cursor } : {}), ...(q.state ? { state: q.state } : {}), ...(q.reason ? { reason: q.reason } : {}) }, fullNumbers);
    if (fullNumbers && page.items.length > 0) await noteNumbersShown(this.audit, req, actor);
    const items = has('calls.read_transcript') ? page.items : page.items.map((i) => ({ ...i, lastSummary: null }));
    return has('contacts.read') ? { ...page, items } : { ...page, items: items.map((i) => ({ ...i, name: null, phone: null, lastSummary: null })) };
  }

  /** How many people ended with each reason, in one count: Progress asks this as calls end. No names or numbers. */
  @RequirePermission('campaigns.read')
  @Get(':id/people/reasons')
  peopleReasons(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.campaigns.peopleReasons(this.who(req).a, parse(Id, id));
  }

  @RequirePermission('campaigns.read')
  @Get(':id/history')
  history(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.campaigns.history(this.who(req).a, parse(Id, id));
  }

  @RequirePermission('campaigns.read')
  @Get(':id/report')
  async report(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const { a, has } = this.who(req);
    // The numbers are Reports' (analytics.read); minutes and rupees are Usage's (usage.read or billing.read).
    if (!has('analytics.read')) throw ApiError.forbidden();
    const r = await this.campaigns.report(a, parse(Id, id));
    return this.forRole(req, r);
  }
}
