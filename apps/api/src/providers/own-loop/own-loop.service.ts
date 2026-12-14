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
 *   placeTestCall     a test-key call: the same session as a real own-loop call
 *                     (is_test, id `test-<uuid>`), then apps/voice plays recorded
 *                     candidate answers into it instead of Exotel dialing.
 *
 * Every lookup by call id runs under the conversation-id policy (0022); every
 * write runs under the session's own organization.
 */

import { llmConfig } from '../../llm/registry.js';
import { randomUUID } from 'node:crypto';

import {
  sql,
  withConversationLookupContext,
  withTenantContext,
  type Database,
} from '@platform/db';
import type { Env } from '../../config.js';
import { ApiError } from '../../errors.js';
import type { CostService, LoopUsage } from '../../costs/costs.service.js';
import { extractScreeningResult } from '../../hiring/screening-extract.js';
import type { VoiceSessionService } from '../elevenlabs/voice-session.service.js';
import type { CallOutcome } from '../../telephony/index.js';
import type { RecordingStore } from './recordings.js';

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
  voiceId: string | null;
  /** Google voice model: chirp3_hd | gemini_flash (other engines: chirp3_hd, unused). */
  ttsModel: string;
  /** Google voice: warm | professional | upbeat. */
  voiceStyle: string;
  /** Google voice: the voice's gender (null = other engines, unknown). */
  speaker: 'woman' | 'man' | null;
  /** Who listens: deepgram (Nova-3) | google (Speech-to-Text, languages Nova-3 lacks). */
  sttProvider: 'deepgram' | 'google';
  questions: { id: string; label: string }[];
  maxCallSeconds: number;
  /** Record both sides and upload the audio when the call ends (VOICE_RECORDING_ENABLED). */
  record: boolean;
}

export type EndedReason =
  | 'completed'
  | 'candidate_hung_up'
  | 'silence'
  | 'voicemail'
  | 'max_duration'
  | 'engine_error';

export interface CallResult {
  transcript: { role: 'agent' | 'user'; message: string; timeInCallSecs?: number }[];
  durationSeconds: number;
  endedReason: EndedReason;
  usage: LoopUsage;
}

export interface OwnLoopService {
  getCallPlan(callId: string): Promise<CallPlan>;
  saveCallResult(callId: string, result: CallResult): Promise<void>;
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
  placeTestCall(
    actor: { organizationId: string; userId: string },
    target: { jobId: string; candidateId: string },
  ): Promise<{ voiceSessionId: string }>;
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

export function createOwnLoopService(
  database: Database,
  env: Env,
  costs: Pick<CostService, 'recordCallCost'>,
  carrier: CallCarrier | null,
  /** Call ended: emits the client webhook event. Must not throw. */
  onCallEnded: (organizationId: string, voiceSessionId: string) => Promise<void> = async () => {},
  testLine: TestLine | null = null,
  recordings: Pick<RecordingStore, 'enabled' | 'accepts' | 'save'> | null = null,
): OwnLoopService {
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
      await asOrg(row.organization_id, (tx) =>
        tx.execute(sql`
          update voice_sessions set status = 'active'
          where id = ${row.id} and organization_id = ${row.organization_id} and status = 'pending'
        `),
      );
      return {
        voiceSessionId: row.id,
        engine: row.engine,
        language: String(snap['screeningLanguage'] ?? 'en'),
        prompt: String(snap['agentPrompt'] ?? ''),
        firstMessage: String(snap['firstMessageLocalized'] ?? snap['firstMessage'] ?? ''),
        voiceId: typeof snap['voiceId'] === 'string' ? snap['voiceId'] : null,
        ttsModel: snap['ttsModel'] === 'gemini_flash' ? 'gemini_flash' : 'chirp3_hd',
        voiceStyle: typeof snap['voiceStyle'] === 'string' ? snap['voiceStyle'] : 'warm',
        speaker: snap['speaker'] === 'man' || snap['speaker'] === 'woman' ? snap['speaker'] : null,
        sttProvider: snap['sttProvider'] === 'google' ? 'google' : 'deepgram',
        questions: criteria
          .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
          .map((c) => ({ id: String(c['id'] ?? ''), label: String(c['label'] ?? '') }))
          .filter((q) => q.id && q.label),
        maxCallSeconds: env.VOICE_MAX_CALL_SECONDS,
        record: Boolean(recordings?.enabled),
      };
    },

    async saveCallResult(callId, result) {
      const row = await lookup(callId);
      if (!row) throw ApiError.notFound('Call');
      const failed = result.endedReason === 'engine_error';
      const failureReason =
        result.endedReason === 'voicemail' ? 'voicemail' : failed ? 'engine_error' : null;
      const transcript = result.transcript.filter((t) => t.message.trim());

      // Answers first: a client that sees "ended" reads the results straight away.
      const snap = row.provision_snapshot ?? {};
      const questions = (Array.isArray(snap['evaluationCriteria']) ? snap['evaluationCriteria'] : [])
        .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
        .map((c) => ({ id: String(c['id'] ?? ''), label: String(c['label'] ?? '') }));
      const extracted = await extractScreeningResult(
        { questions, transcript, language: String(snap['screeningLanguage'] ?? 'en') },
        llmConfig(env),
      );
      const found = Boolean(extracted.summary) || Object.keys(extracted.answers).length > 0;

      await asOrg(row.organization_id, (tx) =>
        tx.execute(sql`
          update voice_sessions set
            status = ${failed ? 'failed' : 'ended'},
            failure_reason = coalesce(${failureReason}, failure_reason),
            transcript = ${JSON.stringify(transcript)}::jsonb,
            duration_seconds = ${Math.max(0, Math.round(result.durationSeconds))},
            ended_at = coalesce(ended_at, now()),
            webhook_received_at = now(),
            summary = case when ${found} then ${extracted.summary} else summary end,
            structured_answers = case when ${found} then ${JSON.stringify(extracted.answers)}::jsonb else structured_answers end
          where id = ${row.id} and organization_id = ${row.organization_id}
        `),
      );

      await costs.recordCallCost(row.organization_id, row.id, { usage: result.usage });
      await onCallEnded(row.organization_id, row.id);
      await priceWithCarrier(row, callId);
    },

    async saveRecording(callId, audio) {
      const row = await lookup(callId);
      if (!row) throw ApiError.notFound('Call');
      if (!recordings?.enabled) return;
      // Wrong kind or size is the caller's to fix (422); a storage failure propagates as a 5xx so apps/voice retries.
      if (!recordings.accepts(audio)) {
        throw ApiError.validation([{ field: 'audioBase64', message: 'Not an audio file a call this long can produce.' }]);
      }
      await recordings.save({ organizationId: row.organization_id, voiceSessionId: row.id }, audio);
    },

    async placeTestCall(actor, { jobId, candidateId }) {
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
      const row = await lookup(callId);
      const language = String(row?.provision_snapshot?.['screeningLanguage'] ?? 'en');

      let status = 0;
      try {
        const res = await (testLine.fetch ?? fetch)(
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
      await costs.recordCallCost(row.organization_id, row.id, {
        telephonyBilledInr: outcome.priceInr,
      });
      return true;
    },
  };
}
