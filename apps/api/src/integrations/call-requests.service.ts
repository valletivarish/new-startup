/**
 * Queued calls: an intent to screen one candidate for one job (/v1, link, Zoho, careers page, follow-ups),
 * or to call one contact with one agent (campaigns). request() checks the call gate where a person is
 * waiting and enqueues; place() (the CALL_QUEUE worker) asks the gate again, holds a call that must wait
 * for calling hours, then dials through the same voice path the dashboard uses.
 */

import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import type { JobsService } from '../hiring/jobs.service.js';
import { assertNotSampleForRealCall } from '../hiring/sample-job.js';
import type { ReadinessService } from '../hiring/readiness/readiness.service.js';
import type { CallJob, JobQueue } from '../jobs/queue.js';
import type { VoiceSessionService } from '../providers/elevenlabs/voice-session.service.js';
import { assertNotClosedInZoho } from '../connectors/zoho/guard.js';
import { createCampaignDialer } from '../campaigns/dial.js';
import type { PracticeSwitches } from '../campaigns/practice-switches.js';
import { candidateTarget, contactTarget, recordCustomerConsent, type CallTarget } from '../contacts/call-targets.js';
import type { AgentCalls, CallGate, CallPurpose, GateReason } from '../contacts/types.js';
import { assertWithinLimits } from './call-limits.js';
import { createCallGate, gateRefusal } from './call-gate.js';
import type { DndChecker } from './dnd.js';
import { emitRequestFailed } from './events.js';
import { createFollowUps, followUpStaleReason } from './follow-ups.js';
import { recordingLink, toV1Result, type V1Result } from './public-mappers.js';

export interface CallActor {
  readonly organizationId: string;
  readonly userId: string;
}

export type CallSource = 'api' | 'dashboard' | 'link' | 'zoho' | 'embed' | 'follow_up' | 'campaign';

export interface V1CallRequest {
  id: string;
  status: string;
  reason: string | null;
  notBefore: string | null;
  candidateId: string;
  jobId: string;
  result: V1Result | null;
}

export interface CallRequestsService {
  request(
    actor: CallActor & { apiKeyId: string | null; isTest: boolean },
    input: { jobId: string; candidateId: string; source: CallSource; notBefore?: Date; /** They agreed again, today. */ consent?: true },
  ): Promise<V1CallRequest>;
  /** Worker side. Safe to run twice: only a queued/scheduled row is picked up. */
  place(job: CallJob): Promise<void>;
  get(
    actor: CallActor & { allowTranscript: boolean; allowRecording: boolean },
    id: string,
  ): Promise<V1CallRequest>;
  /** Fails `placing` rows abandoned for 10+ minutes (crash or deploy mid-place). */
  sweepStuckPlacing(now: Date): Promise<number>;
  /**
   * Gives queue jobs to follow-ups days ahead once they are due within a day, and picks up again
   * a queued or scheduled row that is overdue (its queue job was lost). Returns how many it queued.
   */
  sweepFollowUps(now: Date): Promise<number>;
}

export interface CallRequestsDeps {
  database: Database;
  voice: Pick<VoiceSessionService, 'startOutboundPhoneCall'>;
  jobs: Pick<JobsService, 'get' | 'getCandidateResults'>;
  /** When set, a live API request for a job that cannot place phone calls is refused at once (409). */
  readiness?: Pick<ReadinessService, 'assertCanCallForReal'>;
  /** enqueueWebhook delivers `call.failed` for requests that end without a call. */
  queue: (Pick<JobQueue, 'enqueueCall'> & Partial<Pick<JobQueue, 'enqueueWebhook'>>) | null;
  /** Asked for promotional calls only (the gate); hiring calls need no do-not-disturb answer. */
  dnd?: DndChecker;
  /** Every outgoing call passes it (ADR-013). Built from `dnd` and `countryCodes` when not given. */
  gate?: CallGate;
  /** Calling codes the default gate dials (CALL_COUNTRY_CODES). */
  countryCodes?: readonly string[];
  serviceConsentDays?: number;
  /** Places a call of an agent to a contact (calls/agent-calls.service.ts). Unwired: such requests fail, never pretend. */
  agentCalls?: AgentCalls;
  /** The practice switches a campaign call honours (T1, T4, T7, T9). Unwired: none are on. */
  switches?: Pick<PracticeSwitches, 'read'>;
  now?: () => Date;
  /** A stuck request of a campaign was failed: the campaign settles its person (cancelled and paused ones are not ticked). */
  onCampaignRequestFailed?: (organizationId: string, campaignId: string) => Promise<void>;
  /** Public API base URL, for recording links. */
  apiUrl?: string;
  logger?: { warn(obj: object, msg: string): void };
  /** Test-key placement on the fake line (OwnLoopService.placeTestCall). Unwired → `test_mode_unavailable`. */
  placeTest?: (
    actor: CallActor,
    target: { jobId: string; candidateId: string },
  ) => Promise<{ voiceSessionId: string }>;
}

/** Real time, except a fixed CALLING_HOURS_NOW (ISO) outside production. */
export function defaultCallClock(env: NodeJS.ProcessEnv = process.env): () => Date {
  const fixed = env['NODE_ENV'] !== 'production' ? env['CALLING_HOURS_NOW'] : undefined;
  return fixed ? () => new Date(fixed) : () => new Date();
}

type Row = {
  id: string;
  status: string;
  reason: string | null;
  not_before: string | null;
  /** Null for a call of an agent to a contact: such a row has agent_id and contact_id instead (0054). */
  candidate_id: string | null;
  job_id: string | null;
  agent_id: string | null;
  contact_id: string | null;
  purpose: CallPurpose;
  source: CallSource;
  is_test: boolean;
  voice_session_id: string | null;
  /** What POST /v1/calls sent as `variables`: told to the assistant on this call. */
  variables?: Record<string, string> | null;
  campaign_id: string | null;
  campaign_person_id: string | null;
  follow_up_reason: string | null;
  /** How the call ended, once it has (read from its voice session). */
  call_status?: string | null;
  call_failure?: string | null;
};

const GATE_REASONS: ReadonlySet<GateReason> = new Set([
  'calls_blocked', 'invalid_number', 'country_not_allowed', 'platform_blocked_number', 'opted_out',
  'no_consent', 'consent_expired', 'promotional_not_allowed', 'dnd', 'outside_calling_hours',
]);

/** Gate answers that are not worth refusing a request for: place() handles them (hours wait, the rest skip or fail). */
const PLACE_TIME_REASONS: ReadonlySet<GateReason> = new Set(['no_consent', 'consent_expired', 'invalid_number', 'outside_calling_hours']);

/** No user acts in the sweeper; the nil uuid is the system-actor sentinel. */
const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

/** Dials the carrier certainly did not take before the request gives up, and the minutes to wait after each. */
const DIAL_TRIES = 3;
const DIAL_RETRY_MINUTES = [2, 10];

const COLUMNS = sql`id, status, reason, not_before, candidate_id, job_id, agent_id, contact_id, purpose, source, is_test, voice_session_id, variables`;

/** What the integration sees: a call that was placed is completed or failed once it has ended, not "placed" for ever. */
function toV1(row: Row, result: V1Result | null = null): V1CallRequest {
  let { status, reason } = row;
  if (status === 'placed' && row.call_status) {
    // A "call me later" is a call that was answered.
    if (row.call_status === 'ended' || row.call_failure === 'callback_requested') status = 'completed';
    else if (row.call_status === 'failed') {
      status = 'failed';
      reason = row.call_failure ?? 'call_failed';
    }
  }
  return {
    id: row.id,
    status,
    reason,
    notBefore: row.not_before ? new Date(row.not_before).toISOString() : null,
    candidateId: row.candidate_id ?? '',
    jobId: row.job_id ?? '',
    result,
  };
}

export function createCallRequestsService(deps: CallRequestsDeps): CallRequestsService {
  const { database, voice, jobs, queue } = deps;
  const now = deps.now ?? defaultCallClock();
  const gate = deps.gate ?? createCallGate({ database, ...(deps.dnd ? { dnd: deps.dnd } : {}), ...(deps.countryCodes ? { countryCodes: deps.countryCodes } : {}), ...(deps.serviceConsentDays ? { serviceConsentDays: deps.serviceConsentDays } : {}) });
  const followUps = createFollowUps({ database, queue, now, ...(deps.logger ? { logger: { error: (o, m) => deps.logger!.warn(o, m) } } : {}) });
  const tenant = <T>(a: CallActor, fn: Parameters<typeof withTenantContext<T>>[2]) =>
    withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);
  const campaignDialer = createCampaignDialer({ database, queue, now, ...(deps.agentCalls ? { agentCalls: deps.agentCalls } : {}), ...(deps.switches ? { switches: deps.switches } : {}) });

  const emitFailed = (organizationId: string, id: string, reason: string) =>
    emitRequestFailed(database, queue, organizationId, id, reason, {
      error: (obj, msg) => deps.logger?.warn(obj, msg),
    });

  async function finish(
    a: CallActor,
    id: string,
    status: string,
    fields: { reason?: string; notBefore?: Date; voiceSessionId?: string } = {},
  ) {
    // A follow-up held for minutes or a pause keeps its time, so the person's page still shows it and HR can cancel it.
    const held = status === 'scheduled' && Boolean(fields.reason);
    const rows = await tenant(a, (tx) =>
      tx.execute<{ voice_session_id: string | null; source: string; job_id: string | null }>(sql`
        update call_requests
        set status = ${status}, reason = ${fields.reason ?? null},
            not_before = coalesce(${fields.notBefore?.toISOString() ?? null}::timestamptz,
                                  case when ${held}::boolean and source = 'follow_up' then not_before end),
            voice_session_id = coalesce(${fields.voiceSessionId ?? null}::uuid, voice_session_id),
            updated_at = now()
        where id = ${id} and organization_id = ${a.organizationId}
        returning voice_session_id, source, job_id
      `),
    );
    // A request that ends with no call never reaches the call-end paths: report it here.
    // A follow-up is not a call the integration asked for: the call it follows was already reported.
    // A call of an agent to a contact (no job) has no /v1 event: its results are read from the call itself.
    if ((status === 'skipped' || status === 'failed') && rows[0]?.job_id && !rows[0].voice_session_id && rows[0].source !== 'follow_up') {
      await emitFailed(a.organizationId, id, fields.reason ?? 'internal');
    }
  }

  return {
    async request(actor, input) {
      // Throws 404 for a job outside this org.
      await jobs.get(actor, input.jobId);
      await assertNotSampleForRealCall(database, actor, input.jobId);
      // Refuse at once (409 closed_in_ats) rather than queue a call that can never be placed.
      await assertNotClosedInZoho(database, actor, input.candidateId);
      // Test calls have their own daily and at-once limits (call-limits.ts), so only live calls are counted here.
      if (!actor.isTest) await assertWithinLimits(database, actor.organizationId, now());
      if (input.consent) await tenant(actor, (tx) => recordCustomerConsent(tx, actor, input.jobId, input.candidateId));
      // Someone is waiting for this answer, so a number that must not be called (stopped company, opt-out,
      // blocked number, country) is refused now. Missing consent and calling hours are decided when it is placed, as always.
      if (!actor.isTest) {
        const target = await tenant(actor, (tx) => candidateTarget(tx, actor.organizationId, input.candidateId));
        if (target) {
          const answer = await gate.check(actor, { phone: target.phone, purpose: 'service', consentedAt: target.consentedAt, at: now() });
          // An API client is also told at once that an agreement ran out: it can ask again with the same new yes.
          const wait = PLACE_TIME_REASONS.has(answer.ok ? 'no_consent' : answer.reason) && !(input.source === 'api' && !answer.ok && answer.reason === 'consent_expired');
          if (!answer.ok && !wait) throw gateRefusal(answer);
        }
      }
      // An integration hears "not connected" now, not from a failed call later. Link, embed and
      // Zoho requests keep their own paths: they queue, and place() fails them with the reason.
      if (!actor.isTest && input.source === 'api') {
        await deps.readiness?.assertCanCallForReal({ ...actor, permissions: new Set() }, input.jobId);
      }

      const row = await tenant(actor, async (tx) => {
        // A test key only calls test jobs and a live key only live ones.
        const cand = await tx.execute(sql`
          select 1 from candidates c join jobs j on j.id = c.job_id
          where c.id = ${input.candidateId} and c.job_id = ${input.jobId}
            and c.organization_id = ${actor.organizationId} and j.is_test = ${actor.isTest}
        `);
        if (cand.length === 0) throw ApiError.notFound('Candidate');
        const rows = await tx.execute<Row>(sql`
          insert into call_requests
            (organization_id, job_id, candidate_id, source, is_test, created_by_key_id,
             status, not_before, requested_by_user_id)
          values (${actor.organizationId}, ${input.jobId}, ${input.candidateId},
                  ${input.source}, ${actor.isTest}, ${actor.apiKeyId},
                  ${input.notBefore ? 'scheduled' : 'queued'},
                  ${input.notBefore?.toISOString() ?? null},
                  (select id from users where id = ${actor.userId}))
          returning ${COLUMNS}
        `);
        return rows[0]!;
      });
      // ponytail: with jobs disabled (tests) nothing places the call; the caller runs place().
      try {
        await queue?.enqueueCall({
          organizationId: actor.organizationId,
          userId: actor.userId,
          callRequestId: row.id,
        }, input.notBefore);
      } catch {
        await finish(actor, row.id, 'failed', { reason: 'enqueue_failed' });
        throw new ApiError('service_unavailable', 'Could not queue the call. Retry shortly.');
      }
      return toV1(row);
    },

    async place(job) {
      const a = { organizationId: job.organizationId, userId: job.userId };
      const id = job.callRequestId;
      // Claim the row so a duplicate job cannot dial twice.
      const claimed = await tenant(a, (tx) =>
        tx.execute<Row>(sql`
          update call_requests cr
          set status = 'placing', updated_at = now()
          where cr.id = ${id} and cr.organization_id = ${a.organizationId}
            and cr.status in ('queued', 'scheduled')
          returning cr.id, cr.status, cr.reason, cr.not_before, cr.candidate_id, cr.job_id, cr.agent_id,
                    cr.contact_id, cr.purpose, cr.source, cr.is_test, cr.voice_session_id,
                    cr.campaign_id, cr.campaign_person_id, cr.follow_up_reason, cr.variables
        `),
      );
      const row = claimed[0];
      if (!row) return;

      /** A call that must wait waits: scheduled for `at`, with its queue job. */
      const hold = async (at: Date) => {
        await finish(a, id, 'scheduled', { notBefore: at });
        // A fixed CALLING_HOURS_NOW can yield a 09:00 already past in real
        // time; enqueueing that would run at once and reschedule forever.
        if (at.getTime() > Date.now()) await queue?.enqueueCall(job, at);
        else deps.logger?.warn({ callRequestId: id, notBefore: at }, 'calls.schedule_in_past');
      };
      /** The gate said no: a wait for calling hours, a skipped call (nothing wrong with the data), or a failed one (the number is bad). */
      const refuse = async (reason: GateReason, until?: Date) => {
        if (until) return hold(until);
        return finish(a, id, reason === 'invalid_number' ? 'failed' : 'skipped', { reason });
      };

      try {
        // A follow-up waited hours or days: check the call is still wanted before anything else.
        if (row.source === 'follow_up') {
          const why = await tenant(a, (tx) => followUpStaleReason(tx, a.organizationId, id));
          if (why) return await finish(a, id, 'skipped', { reason: why });
        }

        // Calls run in the requester's name; one who left the company must not dial.
        const member = await tenant(a, (tx) =>
          tx.execute(sql`
            select 1 from organization_memberships
            where organization_id = ${a.organizationId} and user_id = ${a.userId}
              and status = 'active'
          `),
        );
        if (member.length === 0) return await finish(a, id, 'failed', { reason: 'creator_inactive' });

        // A campaign's call: still wanted, inside its hours and limits, one person one call; every "not now" is a wait (campaigns/dial.ts).
        if (row.source === 'campaign') return await campaignDialer.place(a, row, job, finish);

        const target: CallTarget | null = await tenant(a, (tx) =>
          row.candidate_id
            ? candidateTarget(tx, a.organizationId, row.candidate_id)
            : row.contact_id
              ? contactTarget(tx, a.organizationId, row.contact_id, row.purpose)
              : Promise.resolve(null),
        );
        if (!target) return await finish(a, id, 'failed', { reason: 'not_found' });

        // Test calls ring the fake line, not a person: only consent applies, never hours or the lists.
        // A practice key's call to a contact rings the practice line (no minutes, nobody's phone): the dial does it.
        if (row.is_test && row.agent_id && row.contact_id) {
          if (!deps.agentCalls) return await finish(a, id, 'failed', { reason: 'agent_calls_unavailable' });
          const placed = await deps.agentCalls.dial(a, {
            agentId: row.agent_id, contactId: row.contact_id, purpose: row.purpose, now: now(), practice: true,
            ...(row.variables ? { details: row.variables } : {}),
          });
          return await finish(a, id, 'placed', { voiceSessionId: placed.voiceSessionId });
        }
        if (row.is_test) {
          if (!target.consentedAt) return await finish(a, id, 'skipped', { reason: 'no_consent' });
          if (!deps.placeTest || !row.job_id || !row.candidate_id) {
            return await finish(a, id, 'failed', { reason: 'test_mode_unavailable' });
          }
          const placed = await deps.placeTest(a, { jobId: row.job_id, candidateId: row.candidate_id });
          return await finish(a, id, 'placed', { voiceSessionId: placed.voiceSessionId });
        }

        // The gate decides before anything is dialled; the dial asks it once more (an opt-out can arrive in between).
        const answer = await gate.check(a, { phone: target.phone, purpose: row.purpose, consentedAt: target.consentedAt, at: now() });
        // A dashboard request leaves the hours to the dial, which obeys CALLING_HOURS_ENFORCED (and holds the call if it must wait).
        if (!answer.ok && !(row.source === 'dashboard' && answer.reason === 'outside_calling_hours')) {
          return await refuse(answer.reason, answer.until);
        }

        if (row.job_id && row.candidate_id) {
          // startOutboundPhoneCall runs the limits itself (shared with the dashboard).
          const jobRow = await jobs.get(a, row.job_id);
          if (!jobRow.agentId) throw ApiError.agentRequired();
          const placed = await voice.startOutboundPhoneCall(a, jobRow.agentId, {
            jobId: row.job_id,
            candidateId: row.candidate_id,
            now: now(),
          });
          return await finish(a, id, 'placed', { voiceSessionId: placed.voiceSessionId });
        }
        if (row.agent_id && row.contact_id) {
          if (!deps.agentCalls) return await finish(a, id, 'failed', { reason: 'agent_calls_unavailable' });
          const placed = await deps.agentCalls.dial(a, {
            agentId: row.agent_id,
            contactId: row.contact_id,
            purpose: row.purpose,
            now: now(),
            ...(row.variables ? { details: row.variables } : {}),
          });
          return await finish(a, id, 'placed', { voiceSessionId: placed.voiceSessionId });
        }
        await finish(a, id, 'failed', { reason: 'not_found' });
      } catch (error) {
        // The gate said no inside the dial (an opt-out that arrived after the check above).
        const gateReason = error instanceof ApiError ? error.details?.['reason'] : undefined;
        if (typeof gateReason === 'string' && GATE_REASONS.has(gateReason as GateReason)) {
          const until = error instanceof ApiError ? error.details?.['until'] : undefined;
          return await refuse(gateReason as GateReason, typeof until === 'string' ? new Date(until) : undefined);
        }
        // Out of minutes or paused: wait for minutes or the resume (resumeHeldCalls), with a retry as a
        // safety net (half-hourly; six-hourly through a pause, which lasts days).
        if (error instanceof ApiError && (error.code === 'out_of_minutes' || error.code === 'membership_paused')) {
          await finish(a, id, 'scheduled', { reason: error.code });
          const wait = error.code === 'membership_paused' ? 6 * 60 : 30;
          await queue?.enqueueCall(job, new Date(Date.now() + wait * 60_000));
          return;
        }
        // A limit hit is a throttle: hold the call until the limit resets, then retry.
        const resetsAt = error instanceof ApiError ? error.details?.['resetsAt'] : undefined;
        if (typeof resetsAt === 'string') {
          const at = new Date(resetsAt);
          await finish(a, id, 'scheduled', { notBefore: at });
          // Never sooner than a minute in real time, so a fixed clock cannot spin.
          await queue?.enqueueCall(job, new Date(Math.max(at.getTime(), Date.now() + 60_000)));
          return;
        }
        // The carrier certainly did not take the dial (rate limited, never sent): wait, with growing gaps, and try again.
        // An unclear carrier error is not here: it could have rung, and asking again would ring twice.
        if (error instanceof ApiError && error.code === 'phone_line_unavailable') {
          const tries = await tenant(a, (tx) =>
            tx.execute<{ dial_tries: number }>(sql`
              update call_requests set dial_tries = dial_tries + 1
              where id = ${id} and organization_id = ${a.organizationId} returning dial_tries`),
          );
          const n = tries[0]?.dial_tries ?? DIAL_TRIES;
          if (n >= DIAL_TRIES) return await finish(a, id, 'failed', { reason: 'phone_line_unavailable' });
          const at = new Date(Date.now() + DIAL_RETRY_MINUTES[n - 1]! * 60_000);
          await finish(a, id, 'scheduled', { notBefore: at });
          await queue?.enqueueCall(job, at);
          return;
        }
        const reason = error instanceof ApiError ? error.code : 'internal';
        await finish(a, id, 'failed', { reason });
      }
    },

    async sweepStuckPlacing(at) {
      const cutoff = new Date(at.getTime() - 10 * 60_000).toISOString();
      // organizations is RLS-exempt; each org is then swept under its own context.
      const orgs = await withoutTenantContext(database.db, (tx) =>
        tx.execute<{ id: string }>(sql`select id from organizations`),
      );
      let swept = 0;
      // ponytail: one transaction per org; a security-definer sweep function if org count grows large.
      for (const org of orgs) {
        const rows = await tenant({ organizationId: org.id, userId: SYSTEM_USER }, async (tx) => {
          // A campaign call is linked to its request only when the dial ends. If the process died after the carrier took the call,
          // link it now so the campaign sees the real call and does not ring the person again.
          const session = (carrier: ReturnType<typeof sql>) => sql`
            select vs.id from voice_sessions vs
            where vs.organization_id = r.organization_id and vs.campaign_id = r.campaign_id and vs.contact_id = r.contact_id
              and vs.created_at >= r.created_at and ${carrier}
              and not exists (select 1 from call_requests o where o.voice_session_id = vs.id)
            order by vs.created_at desc limit 1`;
          await tx.execute(sql`
            update call_requests r set status = 'placed', voice_session_id = (${session(sql`vs.external_conversation_id is not null`)}), updated_at = now()
            where r.organization_id = ${org.id} and r.status = 'placing' and r.voice_session_id is null and r.updated_at < ${cutoff}::timestamptz
              and r.campaign_id is not null and exists (${session(sql`vs.external_conversation_id is not null`)})`);
          // No carrier call is known: the session left open would hold the campaign's budget for ever. It is no call on any page.
          // ponytail: a crash in the moment between the carrier's answer and saving its id looks the same; the person is then tried
          // again no sooner than any missed call. Asking the carrier for calls of this session would tell the two apart.
          await tx.execute(sql`
            update voice_sessions set status = 'failed', failure_reason = 'engine_error', ended_at = now(),
              provision_snapshot = coalesce(provision_snapshot, '{}'::jsonb) || '{"dialRefused": true}'::jsonb
            where id in (select (${session(sql`vs.external_conversation_id is null and vs.status = 'pending'`)}) from call_requests r
              where r.organization_id = ${org.id} and r.status = 'placing' and r.voice_session_id is null
                and r.updated_at < ${cutoff}::timestamptz and r.campaign_id is not null)`);
          return tx.execute<{ id: string; job_id: string | null; campaign_id: string | null }>(sql`
            update call_requests
            set status = 'failed', reason = 'internal_error', updated_at = now()
            where organization_id = ${org.id} and status = 'placing'
              and voice_session_id is null and updated_at < ${cutoff}::timestamptz
            returning id, job_id, campaign_id
          `);
        });
        // A contact's call has no /v1 event, as in finish().
        for (const r of rows) if (r.job_id) await emitFailed(org.id, r.id, 'internal_error');
        for (const id of new Set(rows.flatMap((r) => (r.campaign_id ? [r.campaign_id] : [])))) await deps.onCampaignRequestFailed?.(org.id, id);
        swept += rows.length;
      }
      return swept;
    },

    async sweepFollowUps(at) {
      const orgs = await withoutTenantContext(database.db, (tx) =>
        tx.execute<{ id: string }>(sql`select id from organizations`),
      );
      let queued = 0;
      // Overdue by 15 minutes and not given a job in the last 15: its job was lost. A request that was only
      // ever 'queued' (the process stopped between saving it and queueing it) is overdue from the time it was made.
      const cutoff = new Date(at.getTime() - 15 * 60_000).toISOString();
      // ponytail: one transaction per org, like sweepStuckPlacing; a security-definer function if org count grows large.
      for (const org of orgs) {
        const rows = await tenant({ organizationId: org.id, userId: SYSTEM_USER }, (tx) =>
          tx.execute<{ id: string; user_id: string; not_before: string | null; overdue: boolean }>(sql`
            update call_requests
            set queued_at = ${at.toISOString()}::timestamptz, updated_at = now()
            where organization_id = ${org.id} and status in ('queued', 'scheduled') and requested_by_user_id is not null
              and reason is null
              and ((source = 'follow_up' and status = 'scheduled' and queued_at is null and not_before is not null
                    and not_before <= ${new Date(at.getTime() + 86_400_000).toISOString()}::timestamptz)
                or (coalesce(not_before, created_at) < ${cutoff}::timestamptz and (queued_at is null or queued_at < ${cutoff}::timestamptz)))
            returning id, requested_by_user_id as user_id, not_before::text,
                      coalesce(not_before, created_at) < ${at.toISOString()}::timestamptz as overdue
          `),
        );
        for (const r of rows) {
          await queue?.enqueueCall(
            { organizationId: org.id, userId: r.user_id, callRequestId: r.id },
            r.overdue || !r.not_before ? undefined : new Date(r.not_before),
          );
        }
        queued += rows.length;

        // A "call me at 6" whose follow-up was never made (a restart lost the work after the call):
        // decide again. The unique index makes this safe next to the normal path.
        const lost = await tenant({ organizationId: org.id, userId: SYSTEM_USER }, (tx) =>
          tx.execute<{ id: string }>(sql`
            select vs.id from voice_sessions vs
            where vs.organization_id = ${org.id} and vs.failure_reason = 'callback_requested'
              and vs.job_id is not null -- a contact call has no follow-up to make
              and vs.ended_at between ${new Date(at.getTime() - 86_400_000).toISOString()}::timestamptz
                                  and ${new Date(at.getTime() - 10 * 60_000).toISOString()}::timestamptz
              -- A time they named that has long passed is not recovered: callbackTime would ring them at an unrelated hour.
              and (vs.callback_at is null or vs.callback_at > ${new Date(at.getTime() - 3_600_000).toISOString()}::timestamptz)
              and not exists (select 1 from call_requests cr where cr.follows_voice_session_id = vs.id)
          `),
        );
        // ponytail: a callback skipped on purpose (person reviewed) is re-checked for a day; add a marker if that cost shows.
        for (const v of lost) await followUps.afterCallEnded(org.id, v.id);
      }
      return queued;
    },

    async get(actor, id) {
      // Only a hiring call (a job and a candidate) is a /v1 call; a contact's call is read from the call itself.
      const rows = await tenant(actor, (tx) =>
        tx.execute<Row>(sql`
          select ${COLUMNS},
                 (select vs.status from voice_sessions vs where vs.id = call_requests.voice_session_id) as call_status,
                 (select vs.failure_reason from voice_sessions vs where vs.id = call_requests.voice_session_id) as call_failure
          from call_requests
          where id = ${id} and organization_id = ${actor.organizationId}
            and job_id is not null and candidate_id is not null
        `),
      );
      const row = rows[0];
      if (!row?.job_id || !row.candidate_id) throw ApiError.notFound('Call');
      if (!row.voice_session_id) return toV1(row);

      const [job, packet] = await Promise.all([
        jobs.get(actor, row.job_id),
        jobs.getCandidateResults(actor, row.job_id, row.candidate_id),
      ]);
      const session = packet.sessions.find((s) => s.voiceSessionId === row.voice_session_id);
      return toV1(
        row,
        session
          ? toV1Result(session, actor.allowTranscript, actor.allowRecording, {
              questions: job.screeningQuestions,
              ...(deps.apiUrl ? { recordingUrl: recordingLink(deps.apiUrl, row.id) } : {}),
            })
          : null,
      );
    },
  };
}

/** After minutes are added or a pause ends: every held call goes back to the queue, in its requester's name. */
export async function resumeHeldCalls(
  database: Database,
  queue: Pick<JobQueue, 'enqueueCall'> | null,
  organizationId: string,
): Promise<number> {
  const rows = await withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, (tx) =>
    tx.execute<{ id: string; user_id: string | null }>(sql`
      update call_requests set status = 'queued', reason = null, updated_at = now(),
          not_before = case when source = 'follow_up' then not_before end
      where organization_id = ${organizationId} and status = 'scheduled' and reason in ('out_of_minutes', 'membership_paused')
      returning id, requested_by_user_id as user_id
    `),
  );
  // ponytail: a request from before 0051 has no requester; its half-hourly retry places it.
  for (const r of rows) {
    if (r.user_id) await queue?.enqueueCall({ organizationId, userId: r.user_id, callRequestId: r.id });
  }
  return rows.length;
}
