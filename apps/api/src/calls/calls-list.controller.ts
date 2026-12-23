/**
 * The Calls page (04 K1, K8, K12, K14).
 *
 *   GET /calls                 every call of the workspace, newest first   (calls.read)
 *   GET /calls/usage?month=    minutes and rupees per assistant            (calls.read)
 *   GET /calls/choices         every result and reason the filter can offer (calls.read)
 *   PUT /calls/:id/review      flag, note, assign, mark reviewed           (calls.read)
 *   GET /calls/:id             one call: who, assistant, result, cost      (calls.read)
 *   GET /calls/:id/transcript  what was said                               (calls.read_transcript, logged by the guard)
 *   GET /calls/:id/recording   the audio                                   (calls.read_recording, logged by the guard)
 *
 * Phone numbers are masked without candidates.read_pii. The recording address is not public: it needs the session.
 */

import { Body, Controller, Get, Header, Inject, Param, Put, Query, Req, StreamableFile } from '@nestjs/common';
import { z } from 'zod';
import type { Database } from '@platform/db';

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { hideCost, seesCost } from '../authz/cost.js';
import { RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import type { RecordingStore } from '../providers/own-loop/recordings.js';
import type { AuditService } from '../audit/audit.service.js';
import { noteNumbersShown } from '../contacts/contact-http.js';
import { AUDIT_SERVICE, DATABASE } from '../tokens.js';
import { RECORDING_STORE } from '../tokens.more.js';
import { parse, searchText } from '../validate.js';
import { createCallsList, DEFAULT_TZ, isTimeZone, parseWhen, type CallFilter, type CallsList } from './calls-list.js';
import { createReviews } from './reviews.js';

const Id = z.string().uuid();
const flag = z.enum(['1', 'true', '0', 'false']).transform((v) => v === '1' || v === 'true');
const whole = z.coerce.number().int().min(0).max(1_000_000);
const money = z.coerce.number().min(0).max(100_000_000);
/** A day or a moment; turned into an instant with the chosen time zone in the handler. */
const when = z.string().trim().min(1).max(40);

const ListQuery = z
  .object({
    from: when.optional(),
    to: when.optional(),
    tz: z.string().trim().min(1).max(60).default(DEFAULT_TZ).refine(isTimeZone, 'That time zone is not known. Use a name like Asia/Kolkata.'),
    campaignId: Id.optional(),
    needsPerson: flag.optional(),
    flagged: flag.optional(),
    assigneeId: Id.optional(),
    q: searchText().optional(),
    result: z.string().trim().min(1).max(500).optional(),
    assistantId: Id.optional(),
    jobId: Id.optional(),
    direction: z.enum(['in', 'out']).optional(),
    reason: z.string().trim().min(1).max(40).optional(),
    minSeconds: whole.optional(),
    maxSeconds: whole.optional(),
    minCost: money.optional(),
    maxCost: money.optional(),
    practice: flag.optional(),
    cursor: z.string().trim().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  });

const ReviewBody = z
  .object({
    flagged: z.boolean().optional(),
    note: z.string().max(2000).nullable().optional(),
    assigneeUserId: z.string().uuid().nullable().optional(),
    reviewed: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'Say what to change: flagged, note, assigneeUserId or reviewed.');

const UsageQuery = z.object({ month: z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-12.') }).strict();

/** What this role may see of the people on calls (a viewer sees the calls only), and a full number is logged as on Contacts. */
const seeing = (ctx: ReturnType<typeof workspaceOf>) => {
  const has = (p: Parameters<typeof ctx.organization.permissions.has>[0]) => ctx.organization.permissions.has(p);
  return { fullPhone: has('candidates.read_pii'), people: has('contacts.read') || has('candidates.read') };
};

const workspaceOf = (req: RequestWithAuth) => requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());

@Controller('calls')
export class CallsListController {
  private readonly calls: CallsList;
  private readonly reviews: ReturnType<typeof createReviews>;

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(RECORDING_STORE) private readonly recordings: RecordingStore,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
  ) {
    this.calls = createCallsList(database);
    this.reviews = createReviews(database, audit);
  }

  @RequirePermission('calls.read')
  @Get()
  async list(@Req() req: RequestWithAuth, @Query() query: unknown) {
    const ctx = workspaceOf(req);
    const q = parse(ListQuery, query);
    const day = (v: string | undefined, end: boolean, field: string) => {
      if (v === undefined) return undefined;
      const d = parseWhen(v, end, q.tz);
      if (!d) throw ApiError.validation([{ field, message: 'Use a date like 2026-12-23.' }]);
      return d;
    };
    const from = day(q.from, false, 'from');
    const to = day(q.to, true, 'to');
    const cost = seesCost(ctx.organization.permissions);
    const filter: CallFilter = {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(q.campaignId ? { campaignId: q.campaignId } : {}),
      ...(q.needsPerson ? { needsPerson: true } : {}),
      ...(q.flagged ? { flagged: true } : {}),
      ...(q.assigneeId ? { assigneeId: q.assigneeId } : {}),
      ...(q.q ? { q: q.q } : {}),
      ...(q.result ? { result: q.result.split(',').map((r) => r.trim()).filter(Boolean) } : {}),
      ...(q.assistantId ? { assistantId: q.assistantId } : {}),
      ...(q.jobId ? { jobId: q.jobId } : {}),
      ...(q.direction ? { direction: q.direction } : {}),
      ...(q.reason ? { reason: q.reason } : {}),
      ...(q.minSeconds !== undefined ? { minSeconds: q.minSeconds } : {}),
      ...(q.maxSeconds !== undefined ? { maxSeconds: q.maxSeconds } : {}),
      // A filter on cost would tell a role that may not see it what each call cost.
      ...(q.minCost !== undefined && cost ? { minCost: q.minCost } : {}),
      ...(q.maxCost !== undefined && cost ? { maxCost: q.maxCost } : {}),
      practice: q.practice ?? false,
    };
    if (filter.from && filter.to && filter.from >= filter.to) {
      throw ApiError.validation([{ field: 'to', message: 'The end date comes before the start date.' }]);
    }
    const see = seeing(ctx);
    // Words in what was said are for people who may read transcripts. Anyone else gets an empty list, the same
    // answer as a word nobody said, so the list tells them nothing about the calls.
    if (filter.q && !ctx.organization.permissions.has('calls.read_transcript')) return { items: [], total: 0, nextCursor: null };
    const page = await this.calls.list(
      ctx.organization.organizationId,
      filter,
      { ...(q.cursor ? { cursor: q.cursor } : {}), ...(q.limit ? { limit: q.limit } : {}) },
      see,
    );
    if (see.fullPhone && see.people && page.items.some((c) => c.who?.phone)) {
      await noteNumbersShown(this.audit, req, { organizationId: ctx.organization.organizationId, userId: ctx.userId });
    }
    return cost ? page : hideCost(page);
  }

  // Declared before ':id', or "choices" and "usage" would be read as a call id.
  @RequirePermission('calls.read')
  @Get('choices')
  choices(@Req() req: RequestWithAuth) {
    return this.calls.choices(workspaceOf(req).organization.organizationId);
  }

  @RequirePermission('calls.read')
  @Get('usage')
  async usage(@Req() req: RequestWithAuth, @Query() query: unknown) {
    const { month } = parse(UsageQuery, query);
    const { organization } = workspaceOf(req);
    const usage = await this.calls.usage(organization.organizationId, month);
    return seesCost(organization.permissions) ? usage : hideCost(usage);
  }

  @RequirePermission('calls.read')
  @Get(':id')
  async one(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const ctx = workspaceOf(req);
    const see = seeing(ctx);
    const call = await this.calls.get(ctx.organization.organizationId, parse(Id, id), {
      ...see,
      arguments: ctx.organization.permissions.has('calls.read_transcript'),
    });
    if (!call) throw ApiError.notFound('Call');
    if (see.fullPhone && call.who?.phone) await noteNumbersShown(this.audit, req, { organizationId: ctx.organization.organizationId, userId: ctx.userId });
    return seesCost(ctx.organization.permissions) ? call : hideCost(call);
  }

  @RequirePermission('calls.read')
  @Put(':id/review')
  async review(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const ctx = workspaceOf(req);
    return this.reviews.put({ organizationId: ctx.organization.organizationId, userId: ctx.userId }, parse(Id, id), parse(ReviewBody, body));
  }

  @RequirePermission('calls.read_transcript')
  @Get(':id/transcript')
  @Header('Cache-Control', 'private, no-store')
  async transcript(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const turns = await this.calls.transcript(workspaceOf(req).organization.organizationId, parse(Id, id));
    if (!turns) throw ApiError.notFound('Call');
    return { turns };
  }

  @RequirePermission('calls.read_recording')
  @Get(':id/recording')
  @Header('Cache-Control', 'private, no-store')
  async recording(@Req() req: RequestWithAuth, @Param('id') id: string): Promise<StreamableFile> {
    const ctx = workspaceOf(req);
    const actor = { organizationId: ctx.organization.organizationId, userId: ctx.userId };
    const audio = await this.recordings.read(actor, parse(Id, id));
    if (!audio) throw ApiError.notFound('Call recording');
    return new StreamableFile(audio.body, { type: audio.contentType, disposition: 'inline' });
  }
}
