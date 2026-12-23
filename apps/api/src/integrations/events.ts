/**
 * Events. emitEvent records one webhook_deliveries row per endpoint that chose the event and queues it; every other
 * emitter below builds its payload and ends there. emitCallEvent runs from every call-end path, which can repeat
 * (reconcile), so it emits at most once per call. Hiring payloads are byte for byte what they were before assistants
 * existed (test/webhooks-events.test.ts keeps a stored copy).
 */

import { randomUUID } from 'node:crypto';
import { sql, withTenantContext, type Database } from '@platform/db';

import { callOutcome } from '../costs/costs.service.js';
import { createJobsService } from '../hiring/jobs.service.js';
import type { JobQueue } from '../jobs/queue.js';
import { recordingLink, toV1Result } from './public-mappers.js';

/** The first three are the events every older endpoint knows; the others reach only endpoints that chose them (J2). */
export const WEBHOOK_EVENTS = [
  'call.completed',
  'call.failed',
  'ticket.updated',
  'call.started',
  'call.analyzed',
  'campaign.finished',
  'minutes.low',
  'action.completed',
  'action.failed',
  'contact.created',
  'contact.updated',
  'contact.opted_out',
  'contact.deleted',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
/** What an endpoint is given when it is made without a choice: nothing new. */
export const ORIGINAL_EVENTS: readonly WebhookEvent[] = ['call.completed', 'call.failed', 'ticket.updated'];

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

type Logger = { error(obj: object, msg: string): void };
type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];
type WebhookQueue = { enqueueWebhook?: JobQueue['enqueueWebhook'] } | null;

/**
 * An assistant's call or contact event says whether it was made with a practice key (05 N11): `livemode` false.
 * A recruitment event has no `agentId` and keeps today's bytes, `isTest` in `data` as before.
 */
function livemodeOf(data: Record<string, unknown>): { livemode: boolean } | Record<string, never> {
  return hasRealm(data) && typeof data['isTest'] === 'boolean' ? { livemode: !data['isTest'] } : {};
}

/** An assistant's call event names its assistant; a contact event names the person and where they came from. */
const hasRealm = (data: Record<string, unknown>): boolean => 'agentId' in data || ('contactId' in data && 'source' in data);

/** A practice call's events go only to practice endpoints, every other event only to live ones (N11). */
const practiceOf = (data: Record<string, unknown>): boolean => hasRealm(data) && data['isTest'] === true;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether the event belongs to a practice call or campaign, and the data to send. A call event says so itself
 * (`practiceOf`); an action event only names the voice session, a campaign event only the campaign, so the
 * database says. An action event also carries the id /v1 clients know the call by.
 */
async function realmOf(tx: Tx, organizationId: string, type: WebhookEvent, data: Record<string, unknown>) {
  const id = type.startsWith('action.') ? data['callId'] : type === 'campaign.finished' ? data['campaignId'] : null;
  if (typeof id !== 'string' || !UUID.test(id)) return { practice: practiceOf(data), data };
  if (type === 'campaign.finished') {
    const [c] = await tx.execute<{ is_test: boolean }>(sql`select is_test from campaigns where id = ${id} and organization_id = ${organizationId}`);
    return { practice: c?.is_test === true, data };
  }
  const [v] = await tx.execute<{ is_test: boolean; request_id: string | null }>(sql`
    select vs.is_test, (select cr.id from call_requests cr where cr.voice_session_id = vs.id and cr.organization_id = vs.organization_id limit 1) as request_id
    from voice_sessions vs where vs.id = ${id} and vs.organization_id = ${organizationId}`);
  return v ? { practice: v.is_test, data: { ...data, callId: v.request_id ?? id } } : { practice: false, data };
}

/** One delivery per subscribed endpoint, unless this call already has an event. Caller holds the call's advisory lock. */
async function recordOnce(
  tx: Tx,
  organizationId: string,
  type: 'call.completed' | 'call.failed',
  data: { callId: string } & Record<string, unknown>,
): Promise<string[]> {
  const seen = await tx.execute(sql`
    select 1 from webhook_deliveries
    where organization_id = ${organizationId} and payload->'data'->>'callId' = ${data.callId}
      and event in ('call.completed', 'call.failed')
    limit 1
  `);
  if (seen.length > 0) return [];
  const payload = { id: `evt_${randomUUID()}`, type, createdAt: new Date().toISOString(), ...livemodeOf(data), data };
  const rows = await tx.execute<{ id: string }>(sql`
    insert into webhook_deliveries (organization_id, endpoint_id, event, payload)
    select ${organizationId}, e.id, ${type}, ${JSON.stringify(payload)}::jsonb
    from webhook_endpoints e
    where e.organization_id = ${organizationId} and e.disabled_at is null and e.paused_at is null
      and ${type} = any(e.events) and e.is_test = ${practiceOf(data)}
    returning id
  `);
  return rows.map((r) => r.id);
}

async function enqueueAll(
  queue: WebhookQueue,
  organizationId: string,
  deliveryIds: string[],
  logger: Logger,
): Promise<void> {
  for (const deliveryId of deliveryIds) {
    // ponytail: a failed enqueue leaves the row pending; the resend route recovers it.
    await queue?.enqueueWebhook?.({ organizationId, deliveryId }).catch((error: unknown) =>
      logger.error({ err: (error as Error).message, deliveryId }, 'webhooks.enqueue_failed'),
    );
  }
}

/**
 * One delivery of `type` to each endpoint that chose it and is not paused, queued for sending. Never throws: a
 * webhook problem must not break the work that caused it. With `onceKey`, an endpoint is given that thing once
 * however often it is emitted (the database refuses the second row).
 */
export async function emitEvent(
  database: Database,
  queue: WebhookQueue,
  organizationId: string,
  type: WebhookEvent,
  data: Record<string, unknown>,
  opts: { onceKey?: string; logger?: Logger } = {},
): Promise<void> {
  const logger = opts.logger ?? { error: (obj, msg) => console.error(msg, obj) };
  try {
    const rows = await withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, async (tx) => {
      const realm = await realmOf(tx, organizationId, type, data);
      const payload = { id: `evt_${randomUUID()}`, type, createdAt: new Date().toISOString(), ...livemodeOf(realm.data), data: realm.data };
      return tx.execute<{ id: string }>(sql`
        insert into webhook_deliveries (organization_id, endpoint_id, event, payload, once_key)
        select ${organizationId}, e.id, ${type}, ${JSON.stringify(payload)}::jsonb, ${opts.onceKey ?? null}::text
        from webhook_endpoints e
        where e.organization_id = ${organizationId} and e.disabled_at is null and e.paused_at is null
          and ${type} = any(e.events) and e.is_test = ${realm.practice}
        on conflict (endpoint_id, once_key) where once_key is not null do nothing
        returning id
      `);
    });
    await enqueueAll(queue, organizationId, rows.map((r) => r.id), logger);
  } catch (error) {
    logger.error({ err: (error as Error).message, organizationId, type }, 'webhooks.emit_failed');
  }
}

/** `ticket.updated`: staff replied, status changed. Not de-duplicated: each change is its own event. */
export function emitTicketEvent(
  database: Database,
  queue: WebhookQueue,
  organizationId: string,
  data: { ticketId: string } & Record<string, unknown>,
  logger: Logger = { error: (obj, msg) => console.error(msg, obj) },
): Promise<void> {
  return emitEvent(database, queue, organizationId, 'ticket.updated', data, { logger });
}

type CallEventData = {
  jobId: string;
  candidateId: string;
  externalId: string | null;
  isTest: boolean;
  result: ReturnType<typeof toV1Result>;
};

/**
 * The event a call's voice session produces, or null when it is none (not a
 * job screen, or not ended). `dataFor(callId)` builds the payload data for the
 * client's call id (the recording link carries it).
 */
async function buildCallEvent(
  database: Database,
  a: { organizationId: string; userId: string },
  voiceSessionId: string,
  apiUrl: string | undefined,
): Promise<{ outcome: ReturnType<typeof callOutcome>; analyzed: boolean; dataFor: (callId: string) => CallEventData } | null> {
  const sessions = await withTenantContext(database.db, a, (tx) =>
    tx.execute<{
      status: string;
      failure_reason: string | null;
      duration_seconds: number | null;
      transcript: unknown;
      job_id: string | null;
      candidate_id: string | null;
      is_test: boolean;
      external_id: string | null;
      analyzed: boolean;
    }>(sql`
      select vs.status, vs.failure_reason, vs.duration_seconds, vs.transcript,
             vs.job_id, vs.candidate_id, vs.is_test, c.external_id,
             (vs.status = 'ended' and (vs.summary is not null or vs.structured_answers is not null)) as analyzed
      from voice_sessions vs left join candidates c on c.id = vs.candidate_id
      where vs.id = ${voiceSessionId} and vs.organization_id = ${a.organizationId}
    `),
  );
  const vs = sessions[0];
  // Only screens of a candidate for a job are events; browser test calls are not.
  if (!vs?.job_id || !vs.candidate_id || !['ended', 'failed'].includes(vs.status)) return null;
  const jobId = vs.job_id;
  const candidateId = vs.candidate_id;

  const jobs = createJobsService(database);
  const [job, packet] = await Promise.all([
    jobs.get(a, jobId),
    jobs.getCandidateResults(a, jobId, candidateId),
  ]);
  // The Sample job is a demo: its calls never leave as webhook events.
  if (job.isSample) return null;
  const session = packet.sessions.find((s) => s.voiceSessionId === voiceSessionId);
  if (!session) return null;

  return {
    outcome: callOutcome(vs),
    analyzed: vs.analyzed,
    dataFor: (callId) => ({
      jobId,
      candidateId,
      externalId: vs.external_id,
      isTest: vs.is_test,
      result: toV1Result(session, true, true, {
        questions: job.screeningQuestions,
        ...(apiUrl ? { recordingUrl: recordingLink(apiUrl, callId) } : {}),
      }),
    }),
  };
}

/** What an assistant's call event says (05 section 4.4): no job or candidate, the ids of the assistant and the person. */
type AssistantCallEventData = {
  agentId: string;
  contactId: string | null;
  campaignId: string | null;
  direction: 'inbound' | 'outbound';
  outcome: string | null;
  results: Record<string, unknown> | null;
  metadata: unknown;
  isTest: boolean;
};

type AssistantCall = {
  status: string;
  analyzed: boolean;
  outcome: ReturnType<typeof callOutcome>;
  data: AssistantCallEventData;
};

/** The call of an assistant (not a job screen, not the receptionist), or null. Any state: callers check `status`. */
async function loadAssistantCall(
  database: Database,
  a: { organizationId: string; userId: string },
  voiceSessionId: string,
): Promise<AssistantCall | null> {
  const rows = await withTenantContext(database.db, a, (tx) =>
    tx.execute<{
      status: string;
      failure_reason: string | null;
      duration_seconds: number | null;
      transcript: unknown;
      is_test: boolean;
      contact_id: string | null;
      campaign_id: string | null;
      outcome: string | null;
      fields: Record<string, unknown> | null;
      has_summary: boolean;
      direction: string | null;
      agent_id: string | null;
      metadata: unknown;
    }>(sql`
      select vs.status, vs.failure_reason, vs.duration_seconds, vs.transcript, vs.is_test, vs.contact_id,
             vs.campaign_id, vs.outcome, vs.results->'fields' as fields, vs.summary is not null as has_summary,
             vs.provision_snapshot->>'direction' as direction, s.agent_id,
             -- The calls API's own column (migration 0070); null until a call carries any.
             (select to_jsonb(cr)->'metadata' from call_requests cr
               where cr.voice_session_id = vs.id and cr.organization_id = vs.organization_id limit 1) as metadata
      from voice_sessions vs
      join agent_sessions s on s.id = vs.session_id and s.organization_id = vs.organization_id
      where vs.id = ${voiceSessionId} and vs.organization_id = ${a.organizationId}
        and vs.job_id is null and vs.provision_snapshot->>'kind' = 'assistant'
    `),
  );
  const r = rows[0];
  if (!r?.agent_id) return null;
  return {
    status: r.status,
    analyzed: r.status === 'ended' && (r.has_summary || r.outcome !== null || r.fields !== null),
    outcome: callOutcome(r),
    data: {
      agentId: r.agent_id,
      contactId: r.contact_id,
      campaignId: r.campaign_id,
      direction: r.direction === 'inbound' ? 'inbound' : 'outbound',
      outcome: r.outcome,
      results: r.fields,
      metadata: r.metadata ?? null,
      isTest: r.is_test,
    },
  };
}

/** The id a /v1 client knows this call by: its call request, or the voice session when it has none. */
async function clientCallId(tx: Tx, organizationId: string, voiceSessionId: string): Promise<string> {
  const req = await tx.execute<{ id: string }>(sql`
    select id from call_requests where voice_session_id = ${voiceSessionId} and organization_id = ${organizationId} limit 1`);
  return req[0]?.id ?? voiceSessionId;
}

const eventType = (outcome: string): 'call.completed' | 'call.failed' =>
  outcome === 'completed' ? 'call.completed' : 'call.failed';

/** Never throws: a webhook problem must not break the call flow that triggered it. */
export async function emitCallEvent(
  database: Database,
  queue: WebhookQueue,
  organizationId: string,
  voiceSessionId: string,
  logger: Logger = { error: (obj, msg) => console.error(msg, obj) },
  apiUrl?: string,
): Promise<void> {
  try {
    const a = { organizationId, userId: SYSTEM_USER };
    const hiring = await buildCallEvent(database, a, voiceSessionId, apiUrl);
    const assistant = hiring ? null : await loadAssistantCall(database, a, voiceSessionId);
    const built = hiring ?? (assistant && ['ended', 'failed'].includes(assistant.status) ? assistant : null);
    if (!built) return;
    const outcome = built.outcome;

    const sent = await withTenantContext(database.db, a, async (tx) => {
      // Serialise concurrent call-end paths for this call before the dedupe check.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'call-event:' + voiceSessionId}))`);
      const req = await tx.execute<{ id: string }>(sql`
        update call_requests
        set reason = coalesce(reason, ${outcome === 'completed' ? null : outcome}), updated_at = now()
        where voice_session_id = ${voiceSessionId} and organization_id = ${organizationId}
        returning id
      `);
      // /v1 clients know the call by its call request id; dashboard calls have none.
      const callId = req[0]?.id ?? voiceSessionId;
      const data = { callId, ...(hiring ? hiring.dataFor(callId) : assistant!.data) };
      return { data, deliveryIds: await recordOnce(tx, organizationId, eventType(outcome), data) };
    });

    await enqueueAll(queue, organizationId, sent.deliveryIds, logger);
    // Results are ready: said once, to endpoints that asked for it, with what call.completed carries.
    if (built.analyzed) {
      await emitEvent(database, queue, organizationId, 'call.analyzed', sent.data, {
        onceKey: `call.analyzed:${sent.data.callId}`,
        logger,
      });
    }
  } catch (error) {
    logger.error(
      { err: (error as Error).message, organizationId, voiceSessionId },
      'webhooks.emit_failed',
    );
  }
}

/** `call.started` for an assistant's call that has begun. Once per call; never throws. */
export async function emitCallStarted(
  database: Database,
  queue: WebhookQueue,
  organizationId: string,
  voiceSessionId: string,
  logger: Logger = { error: (obj, msg) => console.error(msg, obj) },
): Promise<void> {
  try {
    const a = { organizationId, userId: SYSTEM_USER };
    const call = await loadAssistantCall(database, a, voiceSessionId);
    if (!call) return;
    const callId = await withTenantContext(database.db, a, (tx) => clientCallId(tx, organizationId, voiceSessionId));
    // Nothing is known of the result yet.
    const { outcome: _outcome, results: _results, ...data } = call.data;
    await emitEvent(database, queue, organizationId, 'call.started', { callId, ...data }, { onceKey: `call.started:${callId}`, logger });
  } catch (error) {
    logger.error({ err: (error as Error).message, organizationId, voiceSessionId }, 'webhooks.emit_failed');
  }
}

/**
 * The latest call events for GET /v1/events, rebuilt from the most recent
 * ended screens in the shape webhooks deliver (connectors show them as sample
 * data). Ids are `evt_recent_<callId>`, not ids of real deliveries.
 */
export async function recentCallEvents(
  database: Database,
  a: { organizationId: string; userId: string; isTest: boolean },
  type: 'call.completed' | 'call.failed' | undefined,
  limit: number,
  apiUrl?: string,
): Promise<{ id: string; type: string; createdAt: string; data: { callId: string } & CallEventData }[]> {
  // ponytail: looks at the 25 latest ended screens only; a stored event log if clients need history.
  const rows = await withTenantContext(database.db, a, (tx) =>
    tx.execute<{ id: string; ended_at: string; call_id: string | null }>(sql`
      select vs.id, coalesce(vs.ended_at, vs.created_at)::text as ended_at,
             (select cr.id from call_requests cr
               where cr.voice_session_id = vs.id and cr.organization_id = vs.organization_id
               limit 1) as call_id
      from voice_sessions vs
      where vs.organization_id = ${a.organizationId} and vs.is_test = ${a.isTest}
        and vs.job_id is not null and vs.candidate_id is not null
        and vs.status in ('ended', 'failed')
      order by coalesce(vs.ended_at, vs.created_at) desc, vs.id desc
      limit 25
    `),
  );
  const out = [];
  for (const r of rows) {
    if (out.length >= limit) break;
    const built = await buildCallEvent(database, a, r.id, apiUrl);
    if (!built || (type && eventType(built.outcome) !== type)) continue;
    const callId = r.call_id ?? r.id;
    out.push({
      id: `evt_recent_${callId}`,
      type: eventType(built.outcome),
      createdAt: new Date(r.ended_at).toISOString(),
      data: { callId, ...built.dataFor(callId) },
    });
  }
  return out;
}

/**
 * `call.failed` for a call request that ended without a voice session (skipped
 * for DND/consent, refused, or failed to dial). Never throws; emits at most once.
 */
export async function emitRequestFailed(
  database: Database,
  queue: WebhookQueue,
  organizationId: string,
  callRequestId: string,
  reason: string,
  logger: Logger = { error: (obj, msg) => console.error(msg, obj) },
): Promise<void> {
  try {
    const deliveryIds = await withTenantContext(
      database.db,
      { organizationId, userId: SYSTEM_USER },
      async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'call-event:' + callRequestId}))`);
        const rows = await tx.execute<{
          job_id: string;
          candidate_id: string;
          is_test: boolean;
          external_id: string | null;
        }>(sql`
          select cr.job_id, cr.candidate_id, cr.is_test, c.external_id
          from call_requests cr left join candidates c on c.id = cr.candidate_id
          where cr.id = ${callRequestId} and cr.organization_id = ${organizationId}
        `);
        const cr = rows[0];
        if (!cr) return [];
        return recordOnce(tx, organizationId, 'call.failed', {
          callId: callRequestId,
          jobId: cr.job_id,
          candidateId: cr.candidate_id,
          externalId: cr.external_id,
          isTest: cr.is_test,
          result: {
            status: 'failed',
            startedAt: null,
            endedAt: null,
            durationSeconds: null,
            answers: [],
            summary: null,
            failureReason: reason,
          },
        });
      },
    );
    await enqueueAll(queue, organizationId, deliveryIds, logger);
  } catch (error) {
    logger.error(
      { err: (error as Error).message, organizationId, callRequestId },
      'webhooks.emit_failed',
    );
  }
}
