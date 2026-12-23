/**
 * Public /v1 campaigns (BRD 05 section 4.4): create from lists, start, pause, resume, cancel, retry, read results.
 * Every move is the app's own (campaigns/campaigns.service.ts), so the same checks, the same call gate for every
 * person and the same limits hold. Editing, preview, duplicate and delete stay in the app.
 */

import { Body, Controller, Get, HttpCode, Inject, Optional, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { sql, withTenantContext, type Database } from '@platform/db';
import { z } from 'zod';

import type { AuditService } from '../audit/audit.service.js';
import { RequirePermission } from '../authz/decorators.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { createCampaigns, type CampaignSettings, type CampaignView, type RETRYABLE } from '../campaigns/campaigns.service.js';
import { retryPeople } from '../campaigns/retries.js';
import { waiting } from '../campaigns/runner.js';
import { STATES } from '../campaigns/types.js';
import type { Env } from '../config.js';
import { ApiError } from '../errors.js';
import { decodeCursor, encodeCursor } from '../pagination.js';
import { callCounts } from '../reports/counts.js';
import { AUDIT_SERVICE, DATABASE, ENV } from '../tokens.js';
import { parse } from '../validate.js';
import { defaultCallClock } from './call-requests.service.js';
import { withIdempotency } from './idempotency.js';
import { idsInRealm, inRealm, iso, markPractice, queryText, V1Page, v1Actor, withPublicErrors, type V1Actor } from './v1-common.js';
import { V1CampaignCreate, V1CampaignRetry } from './v1-schemas.js';

const Id = z.string().uuid();
const ListQuery = V1Page.extend({ status: z.enum(STATES).optional() });
const ResultsQuery = V1Page.extend({ outcome: queryText(64).optional() });

/** The API's reasons for trying again, in the app's. */
const RETRY_REASONS: Record<string, readonly (typeof RETRYABLE)[number][]> = {
  no_answer: ['no_answer'], busy: ['busy'], voicemail: ['voicemail'],
  not_reachable: ['unreachable', 'carrier_blocked'], dropped: ['network'], other: ['engine_error'],
};
const PERSON_STATUS: Record<string, string> = { calling: 'calling_now', retry: 'will_retry', no_connect: 'didnt_connect' };

/** A date alone ends at the end of that day in India. */
const endOf = (d: string) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T23:59:59+05:30` : d);

@Controller('v1')
export class V1CampaignsController {
  private readonly campaigns: ReturnType<typeof createCampaigns>;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) env: Env,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
    @Optional() @Inject(Symbol.for('CAMPAIGN_RUNNER')) runner?: { nudge(organizationId: string, campaignId: string): void | Promise<void> },
  ) {
    this.campaigns = createCampaigns({
      database,
      now: defaultCallClock(),
      preview: { consentDays: env.CONSENT_SERVICE_DAYS, countryCodes: env.CALL_COUNTRY_CODES },
      creditsEnforced: env.CREDITS_ENFORCED,
      callCounts,
      retryPeople,
      waiting,
      ...(runner ? { nudge: (o: string, c: string) => runner.nudge(o, c) } : {}),
    });
  }

  private tenant<T>(a: V1Actor, fn: Parameters<typeof withTenantContext<T>>[2]) {
    return withTenantContext(this.database.db, { organizationId: a.organizationId, userId: a.userId }, fn);
  }

  private async view(a: V1Actor, v: CampaignView) {
    const rows = await this.tenant(a, (tx) =>
      tx.execute<{ agent_version_id: string | null }>(sql`select agent_version_id from campaigns where id = ${v.id} and organization_id = ${a.organizationId}`),
    );
    return {
      id: v.id,
      name: v.name,
      agentId: v.assistant?.id ?? null,
      agentVersionId: rows[0]?.agent_version_id ?? null,
      status: v.state,
      listIds: v.lists.map((l) => l.id),
      leaveOutListIds: v.leaveOut.map((l) => l.id),
      counts: {
        waiting: v.counts.waiting, callingNow: v.counts.calling, willRetry: v.counts.retry,
        done: v.counts.done, didntConnect: v.counts.noConnect, skipped: v.counts.skipped,
      },
      createdAt: iso(v.createdAt)!,
      startedAt: iso(v.startedAt),
      finishedAt: iso(v.finishedAt),
    };
  }

  /** One campaign of this key's realm; a foreign or other-realm id is the same 404. */
  private async load(a: V1Actor, id: string): Promise<CampaignView> {
    const mine = await this.tenant(a, (tx) => idsInRealm(tx, a, 'campaign', 'campaigns', [id]));
    if (!mine.has(id)) throw ApiError.notFound('Campaign');
    return this.campaigns.get(a, id);
  }

  /** A move that needs the revision the person saw: read it now, and once more if someone changed it between. */
  private async move<T>(a: V1Actor, id: string, run: (revision: number) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      const current = await this.load(a, id);
      try {
        return await run(current.revision);
      } catch (error) {
        if (attempt === 0 && error instanceof ApiError && error.code === 'stale_revision') continue;
        throw error;
      }
    }
  }

  private async note(a: V1Actor, id: string, verb: string) {
    await this.audit.record({
      organizationId: a.organizationId, actorUserId: a.userId, eventType: `campaigns.${verb}_by_api`,
      resourceType: 'campaign', resourceId: id, metadata: { apiKeyId: a.apiKeyId, source: 'api' },
    });
  }

  @Post('campaigns')
  @RequirePermission('campaigns.create')
  async create(@Req() req: RequestWithAuth, @Res({ passthrough: true }) reply: FastifyReply, @Body() body: unknown) {
    const input = parse(V1CampaignCreate, body);
    const a = v1Actor(req);
    if (Object.keys(input.details ?? {}).length > 20) throw ApiError.validation([{ field: 'details', message: 'Up to 20 details.' }]);
    const out = await withIdempotency(this.database, a, req, async () => {
      // The assistant and the lists must be this key's own kind: a practice key never reaches live people.
      const ok = await this.tenant(a, async (tx) => ({
        agent: await idsInRealm(tx, a, 'agent', 'agents', [input.agentId]),
        lists: await idsInRealm(tx, a, 'list', 'contact_lists', [...input.listIds, ...(input.leaveOutListIds ?? [])]),
      }));
      if (!ok.agent.has(input.agentId)) throw ApiError.validation([{ field: 'agentId', message: 'Choose one of your assistants.' }]);
      const missing = [...input.listIds, ...(input.leaveOutListIds ?? [])].find((id) => !ok.lists.has(id));
      if (missing) throw ApiError.validation([{ field: input.listIds.includes(missing) ? 'listIds' : 'leaveOutListIds', message: 'Choose lists from your own.' }]);

      const settings: Partial<CampaignSettings> & Pick<CampaignSettings, 'name' | 'agentId' | 'listIds'> = {
        name: input.name,
        agentId: input.agentId,
        listIds: input.listIds,
        ...(input.leaveOutListIds ? { leaveOutListIds: input.leaveOutListIds } : {}),
        ...(input.startAt ? { startsAt: new Date(input.startAt) } : {}),
        ...(input.endDate ? { endsAt: endOf(input.endDate) } : {}),
        ...(input.days ? { days: [...new Set(input.days)] } : {}),
        ...(input.hours ? { startHour: input.hours.start, endHour: input.hours.end } : {}),
        ...(input.maxCallsPerDay ? { callsPerDay: input.maxCallsPerDay } : {}),
        ...(input.maxConcurrent ? { callsAtOnce: input.maxConcurrent } : {}),
        ...(input.extraTries !== undefined ? { extraTries: input.extraTries } : {}),
        ...(input.minutesBudget ? { budgetMinutes: input.minutesBudget } : {}),
        ...(input.details ? { details: input.details } : {}),
      };
      const created = await withPublicErrors(() => this.campaigns.create(a, settings));
      if (a.practice) await this.tenant(a, (tx) => markPractice(tx, a.organizationId, 'campaign', [created.id]));
      return { status: 201, body: await this.view(a, created) };
    });
    void reply.status(out.status);
    return out.body;
  }

  @Get('campaigns')
  @RequirePermission('campaigns.read')
  async list(@Req() req: RequestWithAuth, @Query() query: Record<string, unknown>) {
    const a = v1Actor(req);
    const q = parse(ListQuery, query);
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.tenant(a, (tx) =>
      tx.execute<{ id: string; created_at: string }>(sql`
        select c.id, c.created_at::text from campaigns c
        where c.organization_id = ${a.organizationId} and ${inRealm('campaign', a.practice, 'c.id')}
          ${q.status ? sql`and c.state = ${q.status}` : sql``}
          ${after ? sql`and (c.created_at, c.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
        order by c.created_at desc, c.id desc limit ${q.limit + 1}`),
    );
    const more = rows.length > q.limit;
    const shown = more ? rows.slice(0, q.limit) : rows;
    const last = shown[shown.length - 1];
    const views = await Promise.all(shown.map((r) => this.campaigns.get(a, r.id)));
    return {
      campaigns: await Promise.all(views.map((v) => this.view(a, v))),
      nextCursor: more && last ? encodeCursor({ createdAt: last.created_at, id: last.id }) : null,
    };
  }

  @Get('campaigns/:id')
  @RequirePermission('campaigns.read')
  async get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const a = v1Actor(req);
    return this.view(a, await this.load(a, parse(Id, id)));
  }

  /** Starts now, or schedules it when `startAt` was set and is still ahead. The count the app would show is read just before. */
  @Post('campaigns/:id/start')
  @HttpCode(200)
  @RequirePermission('campaigns.run')
  async start(@Req() req: RequestWithAuth, @Param('id') rawId: string) {
    const a = v1Actor(req);
    const id = parse(Id, rawId);
    const out = await withPublicErrors(async () => {
      let willCall = (await this.campaigns.previewOf(a, id).catch(() => null))?.willCall ?? 0;
      for (let attempt = 0; ; attempt += 1) {
        const current = await this.load(a, id);
        const at = current.startsAt && new Date(current.startsAt).getTime() > Date.now() ? new Date(current.startsAt) : undefined;
        try {
          return await this.campaigns.start(a, id, { revision: current.revision, willCall, ...(at ? { at } : {}), ...(a.practice ? { practice: true } : {}) });
        } catch (error) {
          // The count moved while we looked (a person opted out): take the new one once.
          const now = error instanceof ApiError && error.code === 'count_changed' ? Number(error.details?.['willCall']) : NaN;
          if (attempt === 0 && Number.isFinite(now)) { willCall = now; continue; }
          if (attempt === 0 && error instanceof ApiError && error.code === 'stale_revision') continue;
          throw error;
        }
      }
    });
    if (!out.already) await this.note(a, id, 'started');
    return this.view(a, out.campaign);
  }

  @Post('campaigns/:id/pause')
  @HttpCode(200)
  @RequirePermission('campaigns.run')
  async pause(@Req() req: RequestWithAuth, @Param('id') rawId: string) {
    const a = v1Actor(req);
    const id = parse(Id, rawId);
    const out = await withPublicErrors(() => this.move(a, id, (revision) => this.campaigns.pause(a, id, revision)));
    if (!out.already) await this.note(a, id, 'paused');
    return this.view(a, out.campaign);
  }

  @Post('campaigns/:id/resume')
  @HttpCode(200)
  @RequirePermission('campaigns.run')
  async resume(@Req() req: RequestWithAuth, @Param('id') rawId: string) {
    const a = v1Actor(req);
    const id = parse(Id, rawId);
    const out = await withPublicErrors(() => this.move(a, id, (revision) => this.campaigns.resume(a, id, { revision })));
    if (!out.already) await this.note(a, id, 'resumed');
    return this.view(a, out.campaign);
  }

  @Post('campaigns/:id/cancel')
  @HttpCode(200)
  @RequirePermission('campaigns.run')
  async cancel(@Req() req: RequestWithAuth, @Param('id') rawId: string) {
    const a = v1Actor(req);
    const id = parse(Id, rawId);
    const out = await withPublicErrors(() => this.move(a, id, (revision) => this.campaigns.cancel(a, id, revision)));
    if (!out.already) await this.note(a, id, 'cancelled');
    return this.view(a, out.campaign);
  }

  @Post('campaigns/:id/retry')
  @HttpCode(200)
  @RequirePermission('campaigns.run')
  async retry(@Req() req: RequestWithAuth, @Param('id') rawId: string, @Body() body: unknown) {
    const a = v1Actor(req);
    const id = parse(Id, rawId);
    const { reasons } = parse(V1CampaignRetry, body);
    const mapped = [...new Set(reasons.flatMap((r) => RETRY_REASONS[r] ?? []))];
    const out = await withPublicErrors(() => this.move(a, id, (revision) => this.campaigns.retry(a, id, { revision, reasons: mapped })));
    if (!out.already) await this.note(a, id, 'retried');
    return this.view(a, out.campaign);
  }

  @Get('campaigns/:id/results')
  @RequirePermission('campaigns.read')
  async results(@Req() req: RequestWithAuth, @Param('id') rawId: string, @Query() query: Record<string, unknown>) {
    const a = v1Actor(req);
    const id = parse(Id, rawId);
    const q = parse(ResultsQuery, query);
    await this.load(a, id);
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.tenant(a, (tx) =>
      tx.execute<{
        id: string; contact_id: string | null; state: string; tries: number; updated_at: string;
        outcome: string | null; call_id: string | null; last_at: string | null;
      }>(sql`
        select p.id, p.contact_id, p.state, p.tries, p.updated_at::text, vs.outcome, vs.started_at::text as last_at,
               (select cr.id from call_requests cr where cr.voice_session_id = p.last_voice_session_id and cr.organization_id = p.organization_id limit 1) as call_id
        from campaign_people p left join voice_sessions vs on vs.id = p.last_voice_session_id and vs.organization_id = p.organization_id
        where p.campaign_id = ${id} and p.organization_id = ${a.organizationId}
          ${q.outcome ? sql`and vs.outcome = ${q.outcome}` : sql``}
          ${after ? sql`and (p.updated_at, p.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
        order by p.updated_at desc, p.id desc limit ${q.limit + 1}`),
    );
    const more = rows.length > q.limit;
    const shown = more ? rows.slice(0, q.limit) : rows;
    const last = shown[shown.length - 1];
    return {
      results: shown.map((r) => ({
        contactId: r.contact_id,
        status: PERSON_STATUS[r.state] ?? r.state,
        outcome: r.outcome,
        callId: r.call_id,
        attempts: r.tries,
        lastAttemptAt: iso(r.last_at),
      })),
      nextCursor: more && last ? encodeCursor({ createdAt: last.updated_at, id: last.id }) : null,
    };
  }
}
