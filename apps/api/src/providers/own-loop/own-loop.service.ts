/**
 * Own voice loop — the Nest side of apps/voice.
 *
 *   getCallPlan       apps/voice asks what to say on a call it just received
 *                     (by the carrier's call id). Only a recent, still-live
 *                     own-loop session answers; anything else is 404.
 *   saveCallResult    apps/voice posts the transcript + usage when a call ends;
 *                     we extract answers/summary and price the call.
 *   refreshCarrier    the carrier's status callback: final status, length and
 *                     billed price come from the carrier's API, never the body.
 *   answerIncomingCall  a candidate rang us: match the caller to a candidate with a
 *                     pending or missed call and start that job's screening on this call
 *                     (no dial). The shared numbers follow the latest call we made to that
 *                     mobile; a number assigned to a company (inbound_numbers) is theirs.
 *   placeTestCall     a test-key call: the same session as a real own-loop call
 *                     (is_test, id `test-<uuid>`), then apps/voice plays recorded
 *                     candidate answers into it instead of Exotel dialing.
 *
 *   runCallTool       a tool the call's pinned plan lists (stop_calling is on every call); each run is kept
 *                     on the call (results.toolRuns) and a tool that answers after its deadline writes nothing.
 *   processCallResult after a result is saved, from the job queue: answers, outcome and summary for any
 *                     subject, then the call-ended event. Safe to run twice.
 *
 * Every lookup by call id runs under the conversation-id policy (0022); every
 * write runs under the session's own organization.
 */

import type { PlatformAlerts } from '../../observability/platform-alerts.js';
import { llmConfig } from '../../llm/registry.js';
import { randomUUID } from 'node:crypto';

import {
  sql,
  withConversationLookupContext,
  withTenantContext,
  withoutTenantContext,
  type Database,
} from '@platform/db';
import type { Env } from '../../config.js';
import { ApiError } from '../../errors.js';
import { recordCallAgreement } from '../../contacts/call-targets.js';
import { callingWindow, type CallingWindow } from '../../integrations/calling-hours.js';
import type { CostService, LoopUsage } from '../../costs/costs.service.js';
import type { CreditsService } from '../../credits/credits.service.js';
import { extractScreeningResult } from '../../hiring/screening-extract.js';
import { AgentConfiguration } from '../../agents/configuration.js';
import { askedNotToBeCalled, extractCallResults } from '../../calls/results.js';
import type { AgentCallsService } from '../../calls/agent-calls.service.js';
import { keepArguments, LOOK_UP, lookUpAnswer, mayRun, NOT_PASSED_ON, pinnedActions, PASS_TO_PERSON, STOP_CALLING, takeMessage, TOOL_DEADLINE_MS, toolSchemasFor, USER_TURNS_ARG, type ToolRun } from '../../calls/call-tools.js';
import { createActionRunner, type ActionRunner, type RunReport } from '../../actions/run-action.js';
import { emitEvent } from '../../integrations/events.js';
import { RING_SECONDS, type Handover } from '../../telephony/handover.js';
import { isCalendarTool, runCalendarTool } from '../../receptionist/calendar-tools.js';
import { searchPassages, searchTerms } from '../../knowledge/look-up.js';
import type { Suppressions } from '../../contacts/types.js';
import type { CallResultJob, JobQueue } from '../../jobs/queue.js';
import type { VoiceSessionService } from '../elevenlabs/voice-session.service.js';
import type { CallOutcome } from '../../telephony/index.js';
import type { RecordingStore } from './recordings.js';
import { phoneDigits } from '../../organizations/company-phone.js';
import type { ReceptionistService } from '../../receptionist/receptionist.service.js';
import { CALENDAR_DOWN, type ToolSchema } from '../../receptionist/tools.js';

const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';
/** A stream must open within this long of the dial, or the call id is stale. */
const PLAN_WINDOW_SECONDS = 600;

/** The phone line as the own loop sees it (telephony/Telephony implements it). */
export interface CallCarrier {
  /** `provider` is the carrier that placed the call (provision_snapshot.phoneProvider). */
  getCallOutcome(callId: string, provider?: string | null): Promise<CallOutcome>;
}

export interface CallPlan {
  voiceSessionId: string;
  engine: string;
  language: string;
  prompt: string;
  firstMessage: string;
  /** Assistant: the company's own last line; empty = the general goodbye. */
  closing: string;
  voiceId: string | null;
  /** Google voice model: chirp3_hd | gemini_flash (other engines: chirp3_hd, unused). */
  ttsModel: string;
  /** Google voice: warm | professional | upbeat. */
  voiceStyle: string;
  /** How fast the voice speaks. */
  pace: 'slower' | 'normal' | 'faster';
  /** Google voice: the voice's gender (null = other engines, unknown). */
  speaker: 'woman' | 'man' | null;
  /** Who listens: deepgram (Nova-3) | google (Speech-to-Text, languages Nova-3 lacks). */
  sttProvider: 'deepgram' | 'google';
  questions: { id: string; label: string }[];
  maxCallSeconds: number;
  /** Record both sides and upload the audio when the call ends (VOICE_RECORDING_ENABLED). */
  record: boolean;
  /** screening: a candidate; receptionist: a business's caller (tools, no questions); assistant: any agent's call. */
  kind: 'screening' | 'receptionist' | 'assistant';
  /** Assistant: the results a call can end with; the model's end_call reasons. */
  outcomes: { code: string; label: string; when: string }[];
  /** Assistant: what to do when it cannot answer. */
  fallback: 'take_message' | 'offer_callback' | null;
  /** The functions this call's plan pins; apps/voice posts each to /internal/voice/calls/:callId/tools/:name. */
  tools: ToolSchema[];
  /** The company's own calling hours (India time, whole hours, endHour exclusive): never promise a call outside them. */
  callingHours: CallingWindow;
  /** False when nothing would place the call back (an incoming call that is not a screening), so it must not be promised. */
  canCallBack: boolean;
}

export type EndedReason =
  | 'completed'
  | 'candidate_hung_up'
  | 'silence'
  | 'voicemail'
  | 'max_duration'
  | 'engine_error'
  /** The person asked to be called later (see callbackAt). */
  | 'callback_requested';

export interface CallResult {
  transcript: { role: 'agent' | 'user'; message: string; timeInCallSecs?: number }[];
  durationSeconds: number;
  endedReason: EndedReason;
  /** With callback_requested: the time they named, ISO 8601 with +05:30; null when they named none. */
  callbackAt?: string | null;
  /** The question the model could not answer when it asked for a call back (assistant calls). */
  couldNotAnswer?: string;
  /** The person asked not to be called again. Carried on the result too, so it is saved even if the tool route failed. */
  stopCalling?: boolean;
  /** The outcome code the model ended the call with, when the plan has outcomes. Extraction decides; this is the fallback. */
  outcome?: string | null;
  /** Parts of the call that moved to a backup supplier: the voice service reports them so the admins hear of it. */
  failedSuppliers?: ('listening' | 'thinking' | 'speaking')[];
  usage: LoopUsage;
}

export interface OwnLoopService {
  getCallPlan(callId: string): Promise<CallPlan>;
  saveCallResult(callId: string, result: CallResult): Promise<void>;
  /** Queue worker side: answers, outcome and summary, the call-ended event, the carrier's price. Safe to run twice. */
  processCallResult(job: CallResultJob): Promise<void>;
  /** Resolves when every saved result has been worked through (tests, shutdown). */
  drain(): Promise<void>;
  /** The call's audio, uploaded by apps/voice after its result. Ignored while recording is off. */
  saveRecording(callId: string, audio: { body: Buffer; contentType: string }): Promise<void>;
  /** True once the carrier reports the call final (or there is nothing to refresh). */
  refreshCarrier(callId: string): Promise<boolean>;
  /**
   * A carrier that only learns its own call id on answer (Plivo): move the
   * session from the dial id to that call id. True when `dialId` is a live
   * own-loop call of voice session `voiceSessionId`.
   */
  rekeyCall(dialId: string, voiceSessionId: string, carrierCallId: string): Promise<boolean>;
  /**
   * An incoming call is on the line. 'screen' when a screening session now waits under
   * `callId` for the media stream; 'unknown' when the caller is not a candidate with a pending
   * or missed call (or the screen cannot start), so the line plays the short message.
   * 'reception' when the company that was rung has the receptionist on: it answers instead.
   */
  /** 'paused': the company's membership is paused, so the caller hears that the line isn't taking calls. */
  answerIncomingCall(call: IncomingCall): Promise<'screen' | 'reception' | 'assistant' | 'unknown' | 'paused'>;
  /** A receptionist call's tool, while the call is live. */
  runCallTool(callId: string, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  placeTestCall(
    actor: { organizationId: string; userId: string },
    target: { jobId: string; candidateId: string },
  ): Promise<{ voiceSessionId: string }>;
  /** A test call the person speaks themselves: the browser opens `streamUrl` and talks as the phone line would. */
  startBrowserCall(
    actor: { organizationId: string; userId: string },
    target: { jobId: string; candidateId: string },
  ): Promise<{ voiceSessionId: string; callId: string; streamUrl: string }>;
}

export interface IncomingCall {
  provider: string;
  /** The carrier's id for this call; the media stream asks for the plan by it. */
  callId: string;
  /** Caller's number as the carrier reports it (any format). */
  from: string;
  /** The number they rang: a shared HRVoice number or one assigned to a company. */
  to: string;
  /** The number they dialled before a forward, when the carrier passes it on (a company's own number). */
  forwardedFrom?: string;
}


/** What placeTestCall needs: the shared session path and a way to reach apps/voice. */
export interface TestLine {
  voice: Pick<VoiceSessionService, 'startOutboundPhoneCall'>;
  fetch?: typeof fetch;
}

type SessionRow = {
  id: string;
  organization_id: string;
  status: string;
  engine: string;
  provider: string;
  provision_snapshot: Record<string, unknown> | null;
  age_seconds: string;
};

const SUPPLIER_WORDS = { listening: 'the part that listens', thinking: 'the part that thinks', speaking: 'the voice' } as const;

export function createOwnLoopService(
  database: Database,
  env: Env,
  costs: Pick<CostService, 'recordCallCost'>,
  carrier: CallCarrier | null,
  /** Call ended: emits the client webhook event. Must not throw. */
  onCallEnded: (organizationId: string, voiceSessionId: string) => Promise<void> = async () => {},
  testLine: TestLine | null = null,
  recordings: Pick<RecordingStore, 'enabled' | 'accepts' | 'save'> | null = null,
  receptionist: (Pick<ReceptionistService, 'answer' | 'runTool' | 'afterCall'> & Partial<Pick<ReceptionistService, 'notifyMessage'>>) | null = null,
  credits: Pick<CreditsService, 'settle'> | null = null,
  extras: {
    /** Where a saved result's work waits so a restart cannot lose it; null = worked in this process. */
    queue?: Pick<JobQueue, 'enqueueCallResult'> | null;
    /** "Stop calling me": saves the number and cancels what is queued for it. */
    suppressions?: Pick<Suppressions, 'addFromCall'> | null;
    /** Tools wait this long before the call is told they did not answer. */
    toolDeadlineMs?: number;
    /** Tells the platform admins when calls fail on our side. */
    alerts?: Pick<PlatformAlerts, 'raise'> | null;
    /** Places the call back a person asked for on an assistant's call. */
    callBacks?: Pick<AgentCallsService, 'callBack' | 'answerIncoming'> | null;
    /** Runs a call's web actions; tests give one that plays a slow or failing customer system. */
    actions?: ActionRunner | null;
    /** An assistant's call has begun (call.started). Not waited for; must not throw. */
    onStarted?: ((organizationId: string, voiceSessionId: string) => Promise<void>) | null;
    /** Passes a live call to a person (pass_to_person). Null: none, so the tool says nobody could be connected. */
    handover?: Pick<Handover, 'request'> | null;
  } = {},
): OwnLoopService {
  const { queue = null, suppressions = null, alerts = null, callBacks = null } = extras;
  const toolDeadlineMs = extras.toolDeadlineMs ?? TOOL_DEADLINE_MS;
  const actionRunner =
    extras.actions ??
    createActionRunner({
      database,
      allowPrivate: env.ACTIONS_ALLOW_PRIVATE,
      emit: (organizationId, type, data, onceKey) => emitEvent(database, queue as Partial<JobQueue> | null, organizationId, type, data, { onceKey }),
    });
  /** Minutes: a failed settle is retried by the next figure (the carrier's status callback). */
  async function settle(row: SessionRow, figure?: { source: 'bot' | 'carrier'; seconds: number }) {
    try {
      await credits?.settle(row.organization_id, row.id, figure);
    } catch {
      /* settled again by the next figure */
    }
  }

  async function lookup(callId: string): Promise<SessionRow | null> {
    if (!callId.trim()) return null;
    const rows = await withConversationLookupContext(database.db, callId, (tx) =>
      tx.execute<SessionRow>(sql`
        select id, organization_id, status, engine, provider, provision_snapshot,
               extract(epoch from now() - started_at)::text as age_seconds
        from voice_sessions
        where external_conversation_id = ${callId}
        limit 1
      `),
    );
    const row = rows[0];
    return row && row.provider === 'own_loop' ? row : null;
  }

  const phoneProvider = (row: SessionRow) => {
    const p = row.provision_snapshot?.['phoneProvider'];
    return typeof p === 'string' ? p : null;
  };

  const asOrg = <T>(organizationId: string, fn: Parameters<typeof withTenantContext<T>>[2]) =>
    withTenantContext(database.db, { organizationId, userId: SYSTEM_ACTOR_ID }, fn);

  async function priceWithCarrier(row: SessionRow, callId: string): Promise<void> {
    if (!carrier) return;
    try {
      const outcome = await carrier.getCallOutcome(callId, phoneProvider(row));
      if (outcome.final && outcome.priceInr !== null) {
        await costs.recordCallCost(row.organization_id, row.id, {
          telephonyBilledInr: outcome.priceInr,
        });
      }
    } catch {
      /* billed price arrives later via the status callback */
    }
  }

  /** Saved results still being worked through in this process (no queue, or the queue refused the job). */
  const pending = new Set<Promise<void>>();

  const saveResultFields = (row: SessionRow, set: ReturnType<typeof sql>) =>
    asOrg(row.organization_id, (tx) => tx.execute(sql`update voice_sessions set ${set} where id = ${row.id} and organization_id = ${row.organization_id}`));

  /**
   * After a call's result is saved: its answers and summary, the call-ended event, the carrier's price.
   * Runs from the queue, so it must be safe to run twice: the writes replace, the event fires once per call.
   */
  async function afterCall(row: SessionRow, callId: string, transcript: CallResult['transcript']): Promise<void> {
    const snap = row.provision_snapshot ?? {};
    // First, so a number saved here is already blocked when the call-ended work decides whether to call back.
    const stopCheck = await checkStopRequest(row, transcript).catch((err: unknown) => err as Error);
    if (snap['kind'] === 'receptionist') {
      // A receptionist call has no questions to extract: its record is the actions it took.
      await receptionist?.afterCall(row.organization_id, row.id);
    } else if (snap['kind'] === 'assistant') {
      const fields = AgentConfiguration.shape.fields.safeParse(snap['fields']);
      const outcomes = Array.isArray(snap['outcomes']) ? (snap['outcomes'] as { code: string; label: string; when: string }[]) : [];
      const found = await extractCallResults(
        { fields: fields.success ? fields.data : [], outcomes, transcript },
        llmConfig(env),
      );
      if (found) {
        // The run log (results.toolRuns) stays: only the fields are replaced.
        // A retry replaces the earlier run's "needs a person" too; silence and time-limit results stay,
        // and so does the mark of a hand-over that failed (nobody was reached) unless a later one worked.
        await saveResultFields(
          row,
          sql`results = (case when results->>'systemResult' = 'needs_person'
                    and not (jsonb_path_exists(coalesce(results, '{}'::jsonb), '$.toolRuns[*] ? (@.name == "pass_to_person" && @.status == "failed")')
                             and not jsonb_path_exists(coalesce(results, '{}'::jsonb), '$.toolRuns[*] ? (@.name == "pass_to_person" && @.status == "ok")'))
                  then results - 'systemResult' else coalesce(results, '{}'::jsonb) end)
                || jsonb_build_object('fields', ${JSON.stringify(found.fields)}::jsonb)
                || ${found.askedForPerson ? '{"systemResult":"needs_person"}' : '{}'}::jsonb,
              summary = ${found.summary},
              outcome = coalesce(${found.outcome}, outcome)`,
        );
      }
      await onCallEnded(row.organization_id, row.id);
    } else {
      const questions = (Array.isArray(snap['evaluationCriteria']) ? snap['evaluationCriteria'] : [])
        .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
        .map((c) => ({ id: String(c['id'] ?? ''), label: String(c['label'] ?? '') }));
      const extracted = await extractScreeningResult(
        { questions, transcript, language: String(snap['screeningLanguage'] ?? 'en') },
        llmConfig(env),
      );
      if (extracted.summary || Object.keys(extracted.answers).length > 0) {
        await saveResultFields(row, sql`summary = ${extracted.summary}, structured_answers = ${JSON.stringify(extracted.answers)}::jsonb`);
      }
      await onCallEnded(row.organization_id, row.id);
    }
    await priceWithCarrier(row, callId);
    // The queue tries the job again: everything above is safe to repeat, and a request to stop must not be lost.
    if (stopCheck) throw stopCheck;
  }

  /** A call back asked for on an assistant call is placed for real; what happened is kept on the result (never a promise nothing keeps). */
  async function placeCallBack(row: SessionRow, at: string | null): Promise<void> {
    let status: Record<string, unknown>;
    try {
      const placed = await callBacks?.callBack(row.organization_id, row.id, at ? new Date(at) : null);
      status = placed ? { status: placed.status, at: placed.notBefore } : { status: 'not_placed', reason: 'Nobody to ring back from this call.' };
    } catch (err) {
      status = { status: 'not_placed', reason: err instanceof ApiError ? err.message : 'The call back could not be queued.' };
    }
    await saveResultFields(row, sql`results = jsonb_set(coalesce(results, '{}'::jsonb), '{callBack}', ${JSON.stringify(status)}::jsonb)`).catch(() => {});
  }

  /** Real calls where stop_calling was not used: read the person's words once more, and save the request if it is there. */
  async function checkStopRequest(row: SessionRow, transcript: CallResult['transcript']): Promise<void> {
    if (!suppressions) return;
    const rows = await asOrg(row.organization_id, (tx) =>
      tx.execute<{ due: boolean }>(sql`
        select not is_test and not exists (select 1 from suppressions s where s.voice_session_id = vs.id) as due
        from voice_sessions vs where vs.id = ${row.id} and vs.organization_id = ${row.organization_id}`),
    );
    if (rows[0]?.due && (await askedNotToBeCalled(transcript, llmConfig(env)))) await stopCalling(row);
  }

  /** "Stop calling me": from the tool route, the call's result, or the check after the call; repeats are no-ops. */
  async function stopCalling(row: SessionRow): Promise<boolean> {
    if (!suppressions) {
      console.error('own_loop.stop_calling_unrecorded', { voiceSessionId: row.id });
      return false;
    }
    await suppressions.addFromCall(row.organization_id, row.id);
    return true;
  }

  /** How many times this call already ran a tool that succeeded (take_message is capped per call). */
  async function countRuns(row: SessionRow, name: string): Promise<number> {
    const rows = await asOrg(row.organization_id, (tx) =>
      tx.execute<{ n: number }>(sql`
        select count(*)::int as n from voice_sessions vs, jsonb_array_elements(coalesce(vs.results->'toolRuns', '[]'::jsonb)) r
        where vs.id = ${row.id} and vs.organization_id = ${row.organization_id}
          and r->>'name' = ${name} and r->>'status' = 'ok'`),
    );
    return rows[0]?.n ?? 0;
  }

  /** The same refusal (tool, arguments, reason) is already on the call's record: a looping assistant adds nothing more. */
  async function refusalRecorded(row: SessionRow, name: string, args: object, reason: string | undefined): Promise<boolean> {
    const rows = await asOrg(row.organization_id, (tx) =>
      tx.execute<{ n: number }>(sql`
        select count(*)::int as n from voice_sessions vs, jsonb_array_elements(coalesce(vs.results->'toolRuns', '[]'::jsonb)) r
        where vs.id = ${row.id} and vs.organization_id = ${row.organization_id}
          and r->>'name' = ${name} and r->>'outcome' = 'denied' and coalesce(r->>'reason', '') = ${reason ?? ''}
          and r->'arguments' = ${JSON.stringify(args)}::jsonb`),
    );
    return (rows[0]?.n ?? 0) > 0;
  }

  /** The person the plan pinned is rung and joined to the call; when that does not happen the caller stays and the call is left for the team. */
  async function passToPerson(row: SessionRow, snap: Record<string, unknown>): Promise<Record<string, unknown>> {
    const to = snap['handover'] as { to?: unknown; mode?: unknown } | undefined;
    const done =
      typeof to?.to === 'string' && extras.handover
        ? await extras.handover.request({ organizationId: row.organization_id, voiceSessionId: row.id }, to.to, to.mode === 'introduced' ? 'introduced' : 'straight').catch(() => null)
        : null;
    // Asked again while the first is ringing or connected: that one stands, nothing is marked.
    if (done && !done.ok && done.reason === 'already_ringing') return { ok: true, say: 'The person is already being connected. Say nothing more and wait.' };
    if (done?.ok) return { ok: true, say: 'The person is being connected. Say you are connecting them, then stop talking.' };
    // A line that did not connect marked the call itself; a refusal before ringing leaves the same mark.
    await saveResultFields(row, sql`results = coalesce(results, '{}'::jsonb) || '{"systemResult":"needs_person"}'::jsonb`).catch(() => undefined);
    return { ok: false, say: NOT_PASSED_ON };
  }

  /** One more entry in a list kept on the call's result (toolRuns, messages, couldNotAnswer). */
  async function appendToResults(row: SessionRow, key: 'toolRuns' | 'messages' | 'couldNotAnswer' | 'sources', entry: object): Promise<void> {
    await saveResultFields(
      row,
      sql`results = jsonb_set(coalesce(results, '{}'::jsonb), ${`{${key}}`}::text[],
            coalesce(results->(${key}::text), '[]'::jsonb) || ${JSON.stringify([entry])}::jsonb)`,
    );
  }
  const recordToolRun = (row: SessionRow, run: ToolRun) => appendToResults(row, 'toolRuns', run);

  /** The company's documents for this call, searched for a question; what the model gets back stays out of the saved call. */
  async function lookUp(row: SessionRow, snap: Record<string, unknown>, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const question = typeof args['question'] === 'string' ? args['question'].replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    if (!question) return { ok: false, error: 'Ask what they want to know first.' };
    const ids = (Array.isArray(snap['knowledgeSourceIds']) ? snap['knowledgeSourceIds'] : []).filter(
      (id): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id),
    );
    const words = typeof args['search_words'] === 'string' ? args['search_words'] : undefined;
    // Search the text that was live when the call began, so a document replaced during the call does not change its answers (I8).
    const passages = await asOrg(row.organization_id, (tx) =>
      searchPassages(tx, row.organization_id, ids, searchTerms(question, words), { startedSecondsAgo: Number(row.age_seconds) }),
    );
    // Which document and page each answer came from, kept on the result (I7).
    const at = new Date().toISOString();
    for (const p of passages) await appendToResults(row, 'sources', { documentId: p.documentId, document: p.document, page: p.page, at });
    // Nothing covers it: the question is kept on the result as "Could not answer".
    if (passages.length === 0) await appendToResults(row, 'couldNotAnswer', { question, at: new Date().toISOString() });
    const fallback = snap['fallback'] === 'take_message' || snap['fallback'] === 'offer_callback' ? snap['fallback'] : null;
    return lookUpAnswer(passages, fallback);
  }

  async function processCallResult(job: CallResultJob): Promise<void> {
    const row = await lookup(job.callId);
    if (!row || row.id !== job.voiceSessionId) return;
    const saved = await asOrg(row.organization_id, (tx) =>
      tx.execute<{ transcript: CallResult['transcript'] | null }>(sql`
        select transcript from voice_sessions where id = ${row.id} and organization_id = ${row.organization_id}`),
    );
    await afterCall(row, job.callId, Array.isArray(saved[0]?.transcript) ? saved[0]!.transcript : []);
  }

  /** A test session on the own loop under a fresh `test-` call id, as a real call would get. */
  async function openTestSession(
    actor: { organizationId: string; userId: string },
    { jobId, candidateId }: { jobId: string; candidateId: string },
  ) {
    if (!testLine) throw ApiError.conflict('Test calls are not available on this deployment.');
    const jobs = await withTenantContext(database.db, actor, (tx) =>
      tx.execute<{ agent_id: string | null }>(sql`
        select agent_id from jobs where id = ${jobId} and organization_id = ${actor.organizationId}
      `),
    );
    if (!jobs[0]) throw ApiError.notFound('Job');
    if (!jobs[0].agent_id) throw ApiError.agentRequired();

    const callId = `test-${randomUUID()}`;
    const { voiceSessionId } = await testLine.voice.startOutboundPhoneCall(actor, jobs[0].agent_id, {
      jobId,
      candidateId,
      testCallId: callId,
    });
    return { voiceSessionId, callId, row: await lookup(callId) };
  }

  return {
    async getCallPlan(callId) {
      const row = await lookup(callId);
      if (
        !row ||
        !['pending', 'active'].includes(row.status) ||
        Number(row.age_seconds) > PLAN_WINDOW_SECONDS
      ) {
        throw ApiError.notFound('Call');
      }
      const snap = row.provision_snapshot ?? {};
      const criteria = Array.isArray(snap['evaluationCriteria']) ? snap['evaluationCriteria'] : [];
      const started = await asOrg(row.organization_id, (tx) =>
        tx.execute(sql`
          update voice_sessions set status = 'active'
          where id = ${row.id} and organization_id = ${row.organization_id} and status = 'pending'
          returning id
        `),
      );
      // Only the request that really started the call says so, and the call does not wait for it.
      if (started.length > 0 && snap['kind'] === 'assistant') void extras.onStarted?.(row.organization_id, row.id)?.catch(() => undefined);
      return {
        voiceSessionId: row.id,
        engine: row.engine,
        language: String(snap['screeningLanguage'] ?? 'en'),
        prompt: String(snap['agentPrompt'] ?? ''),
        firstMessage: String(snap['firstMessageLocalized'] ?? snap['firstMessage'] ?? ''),
        // The company's last line must be in the call's language: the English one is only spoken in English calls.
        closing: String(
          (String(snap['screeningLanguage'] ?? 'en') === 'en' ? snap['closing'] : snap['closingLocalized']) ?? '',
        ),
        voiceId: typeof snap['voiceId'] === 'string' ? snap['voiceId'] : null,
        ttsModel: snap['ttsModel'] === 'gemini_flash' ? 'gemini_flash' : 'chirp3_hd',
        voiceStyle: typeof snap['voiceStyle'] === 'string' ? snap['voiceStyle'] : 'warm',
        pace: snap['pace'] === 'slower' || snap['pace'] === 'faster' ? snap['pace'] : 'normal',
        speaker: snap['speaker'] === 'man' || snap['speaker'] === 'woman' ? snap['speaker'] : null,
        sttProvider: snap['sttProvider'] === 'google' ? 'google' : 'deepgram',
        questions: criteria
          .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
          .map((c) => ({ id: String(c['id'] ?? ''), label: String(c['label'] ?? '') }))
          .filter((q) => q.id && q.label),
        // The company's cap, frozen on the session when it was reserved.
        maxCallSeconds: Number(snap['maxCallSeconds']) || env.VOICE_MAX_CALL_SECONDS,
        record: Boolean(recordings?.enabled),
        kind: snap['kind'] === 'receptionist' || snap['kind'] === 'assistant' ? snap['kind'] : 'screening',
        outcomes: Array.isArray(snap['outcomes']) ? (snap['outcomes'] as CallPlan['outcomes']) : [],
        fallback: snap['fallback'] === 'take_message' || snap['fallback'] === 'offer_callback' ? snap['fallback'] : null,
        // From the plan pinned when the call was reserved, not from the kind of call.
        tools: toolSchemasFor(snap),
        callingHours: await callingWindow(database, row.organization_id),
        // An assistant says so itself (a practice call has nobody to ring); an incoming call that is not a screening has none.
        canCallBack:
          snap['kind'] === 'assistant' && typeof snap['canCallBack'] === 'boolean'
            ? snap['canCallBack']
            : snap['direction'] !== 'inbound' || (snap['kind'] ?? 'screening') === 'screening',
      };
    },

    async saveCallResult(callId, result) {
      const row = await lookup(callId);
      if (!row) throw ApiError.notFound('Call');
      const failed = result.endedReason === 'engine_error';
      // Asked to be called later: not a completed screening, so it is stored as a call that did not connect.
      const callback = result.endedReason === 'callback_requested';
      const failureReason =
        result.endedReason === 'voicemail' ? 'voicemail' : failed ? 'engine_error' : callback ? 'callback_requested' : null;
      const transcript = result.transcript.filter((t) => t.message.trim());
      // How a safety net ended the call (04 section 4.4); the Calls page shows it.
      const net = result.endedReason === 'silence' ? { systemResult: 'no_reply' } : result.endedReason === 'max_duration' ? { systemResult: 'timed_out' } : {};

      // The second path of "stop calling me": the voice service sends it with the result even when its tool
      // post failed. Before the claim, so a result that is sent again after a failure here still lands it.
      if (result.stopCalling) await stopCalling(row);
      const codes = Array.isArray(row.provision_snapshot?.['outcomes'])
        ? (row.provision_snapshot['outcomes'] as { code: string }[]).map((o) => o.code)
        : [];
      const hint = result.outcome && codes.includes(result.outcome) ? result.outcome : null;

      // A voice that spoke through its backup also says the main one failed; the others are reported by name.
      const down = new Set(result.failedSuppliers ?? []);
      if ((result.usage.ttsFallbackCharacters ?? 0) > 0) down.add('speaking');
      // A premium voice that broke during the call is charged as a standard one. A dearer listener still counts.
      const standardRate = down.has('speaking') && row.provision_snapshot?.['sttProvider'] !== 'google';

      // Exactly once: the first save claims the call. apps/voice posts again when a save is slow or
      // its connection drops; that retry finds the call claimed and changes nothing.
      const claimed = await asOrg(row.organization_id, (tx) =>
        tx.execute(sql`
          update voice_sessions set
            status = ${failed || callback ? 'failed' : 'ended'},
            failure_reason = coalesce(${failureReason}, failure_reason),
            callback_at = ${callback ? (result.callbackAt ?? null) : null}::timestamptz,
            outcome = coalesce(${hint}, outcome),
            results = case when ${Object.keys(net).length > 0} then coalesce(results, '{}'::jsonb) || ${JSON.stringify(net)}::jsonb else results end,
            transcript = ${JSON.stringify(transcript)}::jsonb,
            provision_snapshot = case when ${standardRate} then provision_snapshot - 'premium' else provision_snapshot end,
            duration_seconds = ${Math.max(0, Math.round(result.durationSeconds))},
            ended_at = coalesce(ended_at, now()),
            webhook_received_at = now()
          where id = ${row.id} and organization_id = ${row.organization_id} and webhook_received_at is null
          returning id
        `),
      );
      if (claimed.length === 0) return;

      if (failed) void alerts?.raise('engine_error');
      for (const part of down) void alerts?.raise('voice_supplier', { text: SUPPLIER_WORDS[part] });

      // Ringing us, or asking to be rung later, is an agreement to be called back about it (a few days: the gate's rule).
      const incoming = row.provision_snapshot?.['direction'] === 'inbound';
      if ((incoming || callback) && !result.stopCalling) {
        await asOrg(row.organization_id, (tx) => recordCallAgreement(tx, row.organization_id, row.id));
      }

      if (callback && row.provision_snapshot?.['kind'] === 'assistant' && !result.stopCalling) {
        const question = (result.couldNotAnswer ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
        if (question) await appendToResults(row, 'couldNotAnswer', { question, at: new Date().toISOString() }).catch(() => {});
        await placeCallBack(row, result.callbackAt ?? null);
      }

      await settle(row, { source: 'bot', seconds: result.durationSeconds });
      await costs.recordCallCost(row.organization_id, row.id, { usage: result.usage });
      // Answers take up to a minute (the model is retried with backoff), longer than apps/voice waits:
      // they are worked out after the response, from the job queue so a restart cannot lose them.
      const job = { organizationId: row.organization_id, voiceSessionId: row.id, callId };
      try {
        if (!queue) throw new Error('no queue');
        await queue.enqueueCallResult(job);
      } catch {
        // No queue (tests), or it refused the job: work it in this process, as before.
        const work = afterCall(row, callId, transcript).catch((err: unknown) => {
          console.error('own_loop.after_call_failed', { voiceSessionId: row.id, err: (err as Error).message });
        });
        pending.add(work);
        void work.finally(() => pending.delete(work));
      }
    },

    processCallResult,

    async drain() {
      while (pending.size) await Promise.all([...pending]);
    },

    async saveRecording(callId, audio) {
      const row = await lookup(callId);
      if (!row) throw ApiError.notFound('Call');
      if (!recordings?.enabled) return;
      // Wrong kind or size is the caller's to fix (422); a storage failure propagates as a 5xx so apps/voice retries.
      // The company's cap, frozen on the session when it was reserved.
      const cap = Number(row.provision_snapshot?.['maxCallSeconds']) || undefined;
      if (!recordings.accepts(audio, cap)) {
        throw ApiError.validation([{ field: 'audioBase64', message: 'Not an audio file a call this long can produce.' }]);
      }
      await recordings.save({ organizationId: row.organization_id, voiceSessionId: row.id }, audio, cap);
    },

    async runCallTool(callId, name, given) {
      // How many times the person has spoken, as the voice service counts: the proof a change waited for a yes.
      // Taken out first so no tool, and no saved argument list, ever sees it.
      const { [USER_TURNS_ARG]: turns, ...args } = given;
      const userTurns = typeof turns === 'number' && Number.isInteger(turns) && turns >= 0 ? turns : null;
      const row = await lookup(callId);
      const snap = row?.provision_snapshot ?? {};
      // Only a tool the call's pinned plan lists (stop_calling is on every call).
      if (!row || row.status !== 'active' || !mayRun(snap, name)) throw ApiError.notFound('Call');

      const started = Date.now();
      const abort = new AbortController();
      const action: { report: RunReport | null; ran: boolean } = { report: null, ran: false };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<Record<string, unknown>>((resolve) => {
        // The phone rings for up to RING_SECONDS when a call is passed on, so that tool waits longer than the others.
        timer = setTimeout(() => {
          // A tool that answers after this must not write: its work checks the signal before each write.
          abort.abort();
          // A calendar change already on its way may still land: it is "not confirmed", never "not done".
          resolve(
            isCalendarTool(name) && name !== 'calendar_find_times'
              ? { ok: false, unsure: true, say: 'You do not know whether the calendar was changed. Do not say it was done, and do not try it again. Offer to take a message instead.' }
              : { ok: false, error: 'That took too long and was not done. Offer to take a message instead.' },
          );
        }, name === PASS_TO_PERSON ? Math.max(toolDeadlineMs, (RING_SECONDS + 6) * 1000) : toolDeadlineMs);
      });
      const work = (async (): Promise<Record<string, unknown>> => {
        if (name === STOP_CALLING) return { ok: await stopCalling(row), say: 'Noted. Tell them they will not be called again, then end the call.' };
        if (name === LOOK_UP) return lookUp(row, snap, args);
        if (name === PASS_TO_PERSON) return passToPerson(row, snap);
        // The calendar any assistant can have (receptionist/calendar-tools.ts): its own checks, run for this call.
        if (snap['kind'] === 'assistant' && isCalendarTool(name)) {
          return runCalendarTool({ organizationId: row.organization_id, voiceSessionId: row.id, signal: abort.signal }, name, args);
        }
        const pinned = snap['kind'] === 'assistant' ? pinnedActions(snap).find((a) => a.name === name) : undefined;
        if (pinned) {
          // One of the plan's web actions: its own limits, its own record (action_runs), and the call's signal cuts it off.
          const ran = await actionRunner.run({ organizationId: row.organization_id, voiceSessionId: row.id, snapshot: snap, userTurns, signal: abort.signal }, pinned, args);
          action.report = ran.report;
          action.ran = true;
          return ran.result;
        }
        if (snap['kind'] === 'assistant') {
          if (name !== 'take_message') return { ok: false, error: `There is no tool called ${name.slice(0, 40)}.` };
          const { saved, ...answer } = takeMessage(args, await countRuns(row, name));
          if (saved && !abort.signal.aborted) {
            // Kept on the call's result, and sent to the people the workspace chose for messages.
            const at = new Date().toISOString();
            await appendToResults(row, 'messages', { message: saved.message, ...(saved.question ? { question: saved.question } : {}), at });
            if (saved.question) await appendToResults(row, 'couldNotAnswer', { question: saved.question, at });
            void receptionist?.notifyMessage?.(row.organization_id, row.id, saved);
          }
          return answer;
        }
        if (!receptionist) throw ApiError.notFound('Call');
        return receptionist.runTool(row.organization_id, row.id, name, args, abort.signal);
      })();
      let result: Record<string, unknown>;
      try {
        result = await Promise.race([work, late]);
      } catch (err) {
        if (err instanceof ApiError) throw err;
        result = { ok: false, error: 'That did not work just now. Offer to take a message instead.' };
      } finally {
        clearTimeout(timer);
        void work.catch(() => {});
      }
      // An action that made no run (a read-back, a repeat, a wrong input) is not a run on the call's timeline.
      if (action.ran && !action.report && !abort.signal.aborted) return result;
      if (action.report?.status === 'denied' && (await refusalRecorded(row, name, keepArguments(args), action.report.reason ?? undefined).catch(() => false))) return result;
      // The calendar did not answer: the person is left without a time, so the call is for the team to follow up.
      const calendarDown = isCalendarTool(name) && result['error'] === CALENDAR_DOWN;
      if (calendarDown) await saveResultFields(row, sql`results = coalesce(results, '{}'::jsonb) || '{"systemResult":"needs_person"}'::jsonb`).catch(() => undefined);
      await recordToolRun(row, {
        name,
        arguments: keepArguments(args),
        status: abort.signal.aborted ? 'timed_out' : result['ok'] === true ? 'ok' : 'failed',
        at: new Date(started).toISOString(),
        ms: Date.now() - started,
        // A calendar change that stopped waiting may still have landed: shown as "Not confirmed", like an action's.
        ...(isCalendarTool(name) && result['unsure'] === true ? { outcome: 'not_confirmed' as const } : {}),
        ...(calendarDown ? { outcome: 'failed' as const, reason: 'Your calendar did not answer. Check it in Settings, then Connections.' } : {}),
        ...(action.report
          ? {
              outcome: action.report.status,
              ...(action.report.reason ? { reason: action.report.reason } : {}),
              ...(action.report.httpStatus ? { httpStatus: action.report.httpStatus } : {}),
            }
          : {}),
      }).catch((err: unknown) => console.error('own_loop.tool_run_not_recorded', { voiceSessionId: row.id, err: (err as Error).message }));
      return result;
    },

    async answerIncomingCall(call) {
      const called = phoneDigits(call.to);
      const forwardedFrom = call.forwardedFrom ? phoneDigits(call.forwardedFrom) : null;
      const callerPhone = phoneDigits(call.from);
      // A number assigned to an assistant is answered by that assistant, before any candidate or receptionist logic (04 F1).
      if (called && callerPhone && callBacks) {
        const mine = await callBacks.answerIncoming({ provider: call.provider, callId: call.callId, callerPhone, calledNumber: called }).catch(() => 'refused' as const);
        if (mine) return mine === 'answered' ? 'assistant' : mine === 'paused' ? 'paused' : 'unknown';
      }
      // Not a candidate with a call waiting: the company's receptionist, when it has one on.
      const paused = (e: unknown) => e instanceof ApiError && e.code === 'membership_paused';
      const reception = async (): Promise<'reception' | 'unknown' | 'paused'> => {
        if (!receptionist || !called || !callerPhone) return 'unknown';
        try {
          const ok = await receptionist.answer({ provider: call.provider, callId: call.callId, callerPhone, calledNumber: called, forwardedFrom });
          return ok ? 'reception' : 'unknown';
        } catch (e) {
          return paused(e) ? 'paused' : 'unknown';
        }
      };
      if (!testLine) return reception();
      const caller = call.from.replace(/\D/g, '').slice(-10);
      if (caller.length !== 10 || !called) return reception();
      const matches = await withoutTenantContext(database.db, (tx) =>
        tx.execute<{
          organization_id: string;
          candidate_id: string;
          job_id: string;
          eligible: boolean;
          company_phone: string | null;
        }>(sql`
          select organization_id, candidate_id, job_id, eligible, company_phone
          from incoming_call_match(${called}, ${caller}, ${forwardedFrom ?? ''})
        `),
      );
      const m = matches[0];
      if (!m?.eligible) return reception();
      // The screen runs in the name of whoever placed the last call to this candidate, else the job's creator.
      const owners = await asOrg(m.organization_id, (tx) =>
        tx.execute<{ agent_id: string | null; user_id: string | null }>(sql`
          select j.agent_id,
                 coalesce((
                   select s.started_by_user_id from voice_sessions vs
                   join agent_sessions s on s.id = vs.session_id
                   where vs.organization_id = ${m.organization_id} and vs.candidate_id = ${m.candidate_id}
                     and s.started_by_user_id is not null
                   order by vs.created_at desc limit 1
                 ), j.created_by_user_id) as user_id
          from jobs j where j.id = ${m.job_id} and j.organization_id = ${m.organization_id}
        `),
      );
      const owner = owners[0];
      if (!owner?.agent_id || !owner.user_id) return 'unknown';
      try {
        await testLine.voice.startOutboundPhoneCall(
          { organizationId: m.organization_id, userId: owner.user_id },
          owner.agent_id,
          {
            jobId: m.job_id,
            candidateId: m.candidate_id,
            inbound: {
              callId: call.callId,
              provider: call.provider,
              calledNumber: `+${called}`,
              // What the candidate dialled: the company's own number when the call came through it.
              answeredNumber: `+${m.company_phone ?? called}`,
            },
          },
        );
        return 'screen';
      } catch (e) {
        // Limits, a closed candidate, a live call already running: the caller hears the short message.
        return paused(e) ? 'paused' : 'unknown';
      }
    },

    async startBrowserCall(actor, target) {
      const { voiceSessionId, callId } = await openTestSession(actor, target);
      const base = (env.VOICE_PUBLIC_URL || env.VOICE_SERVICE_URL).replace(/\/$/, '').replace(/^http/, 'ws');
      // The unguessable test call id is the only key: the plan is served once, within PLAN_WINDOW_SECONDS.
      return { voiceSessionId, callId, streamUrl: `${base}/voice/exotel` };
    },

    async placeTestCall(actor, { jobId, candidateId }) {
      const { voiceSessionId, callId, row } = await openTestSession(actor, { jobId, candidateId });
      const language = String(row?.provision_snapshot?.['screeningLanguage'] ?? 'en');

      let status = 0;
      try {
        const res = await (testLine?.fetch ?? fetch)(
          `${env.VOICE_SERVICE_URL.replace(/\/$/, '')}/internal/test-call`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-voice-token': env.VOICE_INTERNAL_TOKEN },
            body: JSON.stringify({ callId, language }),
            signal: AbortSignal.timeout(5_000),
          },
        );
        status = res.status;
      } catch {
        /* voice service down: fail the session below */
      }
      if (status !== 202) {
        await asOrg(actor.organizationId, (tx) =>
          tx.execute(sql`
            update voice_sessions set status = 'failed', failure_reason = 'engine_error', ended_at = now()
            where id = ${voiceSessionId} and organization_id = ${actor.organizationId}
          `),
        );
        throw status === 429
          ? new ApiError('test_call_limit_reached', 'The test line is busy. Retry in a minute.')
          : new ApiError('service_unavailable', 'The test line is not reachable. Retry shortly.');
      }
      return { voiceSessionId };
    },

    async rekeyCall(dialId, voiceSessionId, carrierCallId) {
      const row = await lookup(dialId);
      if (
        !row ||
        row.id !== voiceSessionId ||
        !['pending', 'active'].includes(row.status) ||
        Number(row.age_seconds) > PLAN_WINDOW_SECONDS
      ) {
        return false;
      }
      await asOrg(row.organization_id, (tx) =>
        tx.execute(sql`
          update voice_sessions set external_conversation_id = ${carrierCallId}
          where id = ${row.id} and organization_id = ${row.organization_id}
            and external_conversation_id = ${dialId}
        `),
      );
      return true;
    },

    async refreshCarrier(callId) {
      const row = await lookup(callId);
      if (!row || !carrier) return true;
      const outcome = await carrier.getCallOutcome(callId, phoneProvider(row));
      if (!outcome.final) return false;
      if (outcome.failureReason && ['pending', 'active'].includes(row.status)) {
        await asOrg(row.organization_id, (tx) =>
          tx.execute(sql`
            update voice_sessions set
              status = 'failed',
              failure_reason = ${outcome.failureReason},
              duration_seconds = coalesce(duration_seconds, ${outcome.durationSeconds}),
              ended_at = coalesce(ended_at, now())
            where id = ${row.id} and organization_id = ${row.organization_id}
          `),
        );
        await onCallEnded(row.organization_id, row.id);
      }
      // No length from the carrier: settle from what the session holds, once it has ended.
      await settle(row, outcome.durationSeconds !== null ? { source: 'carrier', seconds: outcome.durationSeconds } : undefined);
      await costs.recordCallCost(row.organization_id, row.id, {
        telephonyBilledInr: outcome.priceInr,
      });
      return true;
    },
  };
}
