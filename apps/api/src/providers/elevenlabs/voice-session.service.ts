/**
 * Voice-session service for the ElevenLabs browser-voice integration.
 *
 * Responsibilities (all org-scoped, all RLS-enforced):
 *   1. Provision / sync a deployment for a published agent version.
 *   2. Start a test voice session (with cost-guard checks).
 *   3. Retrieve voice session state (result fields, status).
 *   4. Reconcile results from the provider API.
 *   5. Process webhook events (signature already verified by the controller).
 *
 * The service NEVER returns the conversationToken to callers; that token is
 * stored in the voice_sessions row but is only ever sent to the browser once —
 * in the response to the start-session request — via the controller.
 *
 * Cost guards enforced here:
 *   - Kill switch: ELEVENLABS_ENABLED must be true.
 *   - Max 1 active voice session per org at a time.
 *   - Per-session max minutes.
 *   - Daily session count limit.
 *   - Daily total minutes limit.
 */

import { llmConfig } from '../../llm/registry.js';
import {
  sql,
  withConversationLookupContext,
  withTenantContext,
  type Database,
} from '@platform/db';
import type { Env } from '../../config.js';
import { ApiError } from '../../errors.js';
import { assertNotClosedInZoho } from '../../connectors/zoho/guard.js';
import type { AuditService } from '../../audit/audit.service.js';
import type { Actor } from '../../agents/agents.service.js';
import { AgentConfiguration } from '../../agents/configuration.js';
import type { VoiceSessionAdapter } from './adapter.js';
import type {
  VoiceDeployment,
  VoiceSessionResult,
  VoiceSessionToken,
  KnowledgeSnapshot,
  VoiceProvisionSnapshot,
} from './types.js';
import { toE164Phone } from './phone-e164.js';
import { assertWithinLimits, assertWithinLimitsLocked, assertWithinTestLimits } from '../../integrations/call-limits.js';
import { assertCallsNotBlocked, createCallGate, gateRefusal } from '../../integrations/call-gate.js';
import { candidateTarget } from '../../contacts/call-targets.js';
import type { CallGate, CallHangUp } from '../../contacts/types.js';
import { buildVoiceProvisionConfig } from './provision-config.js';
import { referenceDocumentsBlock } from '../../hiring/guardrails.js';
import { LOOK_UP } from '../../calls/call-tools.js';
import { INLINE_DOCS_WORDS, languageOfText, lookUpNote, wordCount } from '../../knowledge/look-up.js';
import {
  COMPANY_DOCS_PROMPT_MAX,
  JD_PROMPT_MAX,
  JOB_DOCS_PROMPT_MAX,
  loadCompanySourceIds,
  loadPromptKnowledge,
  type KnowledgeIssue,
} from '../../knowledge/prompt-knowledge.js';
import { JOB_PURPOSE_BLOCKED_MESSAGE } from '../../hiring/job-purpose.js';
import type { RecordingStore } from '../own-loop/recordings.js';
import { buildVoiceProvisionSnapshot } from './provision-snapshot.js';
import type { CostService } from '../../costs/costs.service.js';
import type { Telephony } from '../../telephony/index.js';
import type { VoiceEngine } from '../../costs/pricing.js';
import type { CreditsService } from '../../credits/credits.service.js';
import { SCREENING_LANGUAGES, type ScreeningLanguage } from '../../hiring/jobs.service.js';
import { resolveVoice, resolveVoiceStyle, voiceName, voiceSpeaker } from '../../hiring/voice.js';
import { parseStoredRequirements, type JobRequirements } from '../../hiring/requirements.js';
import { assertNotSampleForRealCall, SAMPLE_TEST_CALLS_PER_DAY } from '../../hiring/sample-job.js';
import { IST_DAY_START, istMidnight } from '../../integrations/calling-hours.js';
import { localizeGreeting, sttProviderFor } from '../own-loop/call-language.js';

/** Longest a baseline (ElevenLabs) call may run: the provider setting, never above the 6-minute cap. */
export function baselineMaxCallSeconds(e: {
  ELEVENLABS_MAX_TEST_MINUTES: number;
  ELEVENLABS_MAX_PHONE_MINUTES: number;
  VOICE_MAX_CALL_SECONDS: number;
}): number {
  return Math.min(Math.max(e.ELEVENLABS_MAX_TEST_MINUTES, e.ELEVENLABS_MAX_PHONE_MINUTES) * 60, e.VOICE_MAX_CALL_SECONDS);
}

/** Google Chirp 3 HD voice id for a call: `<code>-IN-Chirp3-HD-<Name>`. A voice Google lacks gets Kore or Iapetus. */
export function googleVoiceId(language: string, persona: string): string {
  const name = voiceName(persona);
  const google = ELEVENLABS_VOICE_IDS[name.toLowerCase()] ? (voiceSpeaker(persona) === 'man' ? 'Iapetus' : 'Kore') : name;
  return `${language}-IN-Chirp3-HD-${google}`;
}

/** Catalog voices ElevenLabs speaks (Indian-accent library voices, usable by id without adding). */
export const ELEVENLABS_VOICE_IDS: Partial<Record<string, string>> = {
  anika: '90ipbRoKi4CpHXvKVtl0',
  tara: 'P7vsEyTOpZ6YUTulin8m',
  raju: '3gsg3cxXyFLcGIfNbM6C',
  aakash: 'MXGyTMlsvQgQ4BL0emIa',
};

/** The own-loop engine and voice for a call that isn't a screening (the receptionist), in English. */
export function plainCallVoice(persona: string): { engine: string; voiceId: string; premium: boolean } {
  const eleven = ELEVENLABS_VOICE_IDS[persona];
  return eleven
    ? { engine: 'own_loop_elevenlabs_voice', voiceId: eleven, premium: true }
    : { engine: 'own_loop_google_voice', voiceId: googleVoiceId('en', persona), premium: false };
}

/** A call that costs us more a minute (an ElevenLabs voice or the Google listener): billed at the premium rate (credits/rating.ts). */
export const isPremiumCall = (engine: string, sttProvider: string) =>
  engine === 'own_loop_elevenlabs_voice' || sttProvider === 'google';

/** Job / agent language tag ('en-IN', 'hi', 'ta-IN', …) → screening language code; unknown → en. */
export function screeningLanguageOf(tag: string): ScreeningLanguage {
  const code = tag.trim().toLowerCase().slice(0, 2);
  return (SCREENING_LANGUAGES as readonly string[]).includes(code) ? (code as ScreeningLanguage) : 'en';
}

// ---------------------------------------------------------------------------
// DB record shapes (raw SQL rows)
// ---------------------------------------------------------------------------

type DeploymentRecord = {
  id: string;
  organization_id: string;
  agent_version_id: string;
  provider: string;
  environment: string;
  external_agent_id: string;
  external_kb_doc_id: string | null;
  llm_model: string | null;
  llm_verified_at: string | null;
  created_at: string;
  updated_at: string;
};

type VoiceSessionRecord = {
  id: string;
  organization_id: string;
  session_id: string;
  deployment_id: string;
  provider: string;
  external_conversation_id: string | null;
  status: string;
  transcript: unknown;
  summary: string | null;
  structured_answers: unknown;
  duration_seconds: number | null;
  cost_credits: string | null;
  started_at: string;
  ended_at: string | null;
  webhook_received_at: string | null;
  created_at: string;
  job_id?: string | null;
  candidate_id?: string | null;
  agent_id?: string | null;
  agent_name?: string | null;
  job_title?: string | null;
  candidate_name?: string | null;
  session_channel?: string | null;
};

// ---------------------------------------------------------------------------
// Mappers
// ---------------------------------------------------------------------------

function toDeployment(r: DeploymentRecord): VoiceDeployment {
  return {
    id: r.id,
    agentVersionId: r.agent_version_id,
    provider: r.provider,
    environment: r.environment,
    externalAgentId: r.external_agent_id,
    externalKbDocId: r.external_kb_doc_id,
    llmModel: r.llm_model,
    llmVerifiedAt: r.llm_verified_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toSessionResult(r: VoiceSessionRecord): VoiceSessionResult {
  return {
    id: r.id,
    sessionId: r.session_id,
    deploymentId: r.deployment_id,
    provider: r.provider,
    externalConversationId: r.external_conversation_id,
    status: r.status as VoiceSessionResult['status'],
    transcript: Array.isArray(r.transcript) ? (r.transcript as VoiceSessionResult['transcript']) : null,
    summary: r.summary,
    structuredAnswers:
      r.structured_answers && typeof r.structured_answers === 'object' && !Array.isArray(r.structured_answers)
        ? (r.structured_answers as Record<string, unknown>)
        : null,
    durationSeconds: r.duration_seconds,
    costCredits: r.cost_credits !== null ? Number(r.cost_credits) : null,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    jobId: r.job_id ?? null,
    candidateId: r.candidate_id ?? null,
    agentId: r.agent_id ?? null,
    agentName: r.agent_name ?? null,
    jobTitle: r.job_title ?? null,
    candidateName: r.candidate_name ?? null,
    channel: r.session_channel === 'phone' ? 'phone' : 'browser_demo',
  };
}

// ---------------------------------------------------------------------------
// Service interface
// ---------------------------------------------------------------------------

export interface VoiceSessionService {
  /**
   * Provision or re-sync an ElevenLabs deployment for the agent's current
   * published version. Idempotent: calling it again updates the external agent.
   * Also returns the provision snapshot that should be frozen onto any
   * VoiceSession started with this provision outcome.
   */
  provisionDeployment(
    actor: Actor,
    agentId: string,
    options?: {
      knowledgeSnapshot?: KnowledgeSnapshot;
      voiceId?: string;
      /** When set, auto-resolve Job JD + must-ask (no picker at call time). */
      jobId?: string;
    },
  ): Promise<{
    deployment: VoiceDeployment;
    provisionSnapshot: VoiceProvisionSnapshot;
  }>;

  /**
   * Start a test voice session.
   * Enforces cost guards, creates the local session, gets the WebRTC token.
   * Returns { voiceSessionId, conversationToken } — the token goes directly
   * to the browser and is NOT stored in the response thereafter.
   */
  startVoiceSession(
    actor: Actor,
    agentId: string,
    options?: { jobId?: string; candidateId?: string },
  ): Promise<{ voiceSession: VoiceSessionResult } & VoiceSessionToken>;

  /**
   * Place a live outbound phone screen for a job/candidate pair.
   * Requires outbound phone configuration; never pretends success when blocked.
   */
  startOutboundPhoneCall(
    actor: Actor,
    agentId: string,
    /**
     * `now` is the clock the call limits are evaluated at (default: real time).
     * `testCallId`: a test-key call on the fake line — always the own loop
     * (Sarvam voice), is_test, no limits, no phone needed, and no dial: the
     * session goes live under this id and the caller starts the fake line.
     * `inbound`: the candidate rang us (an incoming call already on the line, see
     * OwnLoopService.answerIncomingCall). Same checks except calling hours (an incoming call
     * is answered at any hour), own loop only, and no dial: the session is keyed by the
     * carrier's call id so the media stream finds it.
     */
    options: {
      jobId: string;
      candidateId: string;
      now?: Date;
      testCallId?: string;
      inbound?: { callId: string; provider: string; calledNumber: string; answeredNumber?: string };
    },
  ): Promise<{ voiceSessionId: string; voiceSession: VoiceSessionResult }>;

  /** Whether live outbound dialing is configured for this deployment. */
  isOutboundConfigured(): boolean;

  /**
   * Whether real phone calls can be placed for a job whose voice engine is `voiceEngine`:
   * the same check the dialler runs (own-loop engines dial through the phone line, the
   * baseline through the voice provider's number). The one source for readiness and dialling.
   */
  isLineConnected(voiceEngine: string | null | undefined): boolean;

  /**
   * True when the operator has confirmed carrier business verification
   * unlocks any-resume dialing (TELEPHONY_OPEN_OUTBOUND=true).
   */
  isOpenOutbound(): boolean;

  /**
   * Get the current state of a voice session (no token, no internal state).
   */
  getVoiceSession(actor: Actor, voiceSessionId: string): Promise<VoiceSessionResult>;

  /** Recent voice sessions for the company desk (Calls page). */
  listVoiceSessions(
    actor: Actor,
    options?: { limit?: number; candidateId?: string; jobId?: string },
  ): Promise<readonly VoiceSessionResult[]>;

  /**
   * Pull the latest result from the provider and write it to the DB.
   * Safe to call multiple times (idempotent for ended sessions).
   */
  reconcileVoiceSession(actor: Actor, voiceSessionId: string): Promise<VoiceSessionResult>;

  /**
   * Mark an active/pending voice session ended so another screen can start.
   * Idempotent when already ended/failed.
   */
  endVoiceSession(actor: Actor, voiceSessionId: string): Promise<VoiceSessionResult>;

  /**
   * Stream the call recording for a voice session (provider audio bytes).
   * Requires an external conversation id; throws notFound when missing.
   */
  getVoiceSessionRecording(
    actor: Actor,
    voiceSessionId: string,
  ): Promise<{ body: Buffer; contentType: string }>;

  /**
   * Why a real phone call to this person can't go out right now, in the words the dial itself would
   * refuse with; null when nothing stands in the way. Runs the dial's own checks, so the two never disagree.
   */
  whyCannotCall(actor: Actor, jobId: string, candidateId: string, now?: Date): Promise<string | null>;

  /** Whether the call has a recording to play, so the dashboard never asks for one that isn't there. */
  hasVoiceSessionRecording(actor: Actor, voiceSessionId: string): Promise<boolean>;

  /**
   * Process a verified webhook event from ElevenLabs.
   * The controller verifies the signature; this method handles the payload.
   */
  handleWebhookEvent(organizationId: string | null, event: WebhookEvent): Promise<void>;
}

/** Normalized webhook event (after signature verification). */
export interface WebhookEvent {
  readonly type: string;
  readonly conversationId?: string;
  readonly agentId?: string;
  readonly data?: unknown;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

/** Nil uuid: the actor for provider-driven writes that have no human user. */
const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

export function createVoiceSessionService(
  database: Database,
  env: Env,
  audit: AuditService,
  adapter: VoiceSessionAdapter,
  costs?: Pick<CostService, 'recordCallCost'>,
  /** Own-loop phone line: dials through whichever carrier is set up. */
  telephony?: Pick<Telephony, 'isConfigured' | 'placeCall'>,
  /** Call ended: emits the client webhook event. Must not throw. */
  onCallEnded: (organizationId: string, voiceSessionId: string) => Promise<void> = async () => {},
  /** Own-loop calls keep their audio here; the provider's calls are fetched from the provider. */
  recordings?: Pick<RecordingStore, 'read' | 'has'>,
  /** Minutes: reserved before a real call's session is inserted, settled when it ends. */
  credits?: Pick<CreditsService, 'reserve' | 'assertCanDial' | 'assertTestMinutesLeft' | 'maxCallSeconds' | 'settle'>,
  /** Every outgoing call passes it (ADR-013). Built from the settings here when not given. */
  gateOverride?: CallGate,
  /** Ends a live call at the carrier. Not wired (telephony/): "End" then only closes the record, as before. */
  hangUp?: CallHangUp,
): VoiceSessionService {
  const gate =
    gateOverride ??
    createCallGate({ database, countryCodes: env.CALL_COUNTRY_CODES, serviceConsentDays: env.CONSENT_SERVICE_DAYS, hoursEnforced: env.CALLING_HOURS_ENFORCED });

  /** Ledger writes never break a call flow; the dashboard can be re-derived. */
  async function recordCost(organizationId: string, voiceSessionId: string): Promise<void> {
    try {
      await costs?.recordCallCost(organizationId, voiceSessionId);
    } catch {
      /* cost ledger is best-effort */
    }
    // ElevenLabs calls settle here, from the provider's duration; own-loop calls settle from the
    // bot's and carrier's figures (own-loop.service.ts). settle ignores calls still running.
    try {
      const engine = await withTenantContext(
        database.db,
        { organizationId, userId: SYSTEM_ACTOR_ID },
        (tx) => tx.execute<{ provider: string }>(sql`select provider from voice_sessions where id = ${voiceSessionId} and organization_id = ${organizationId}`),
      );
      if (engine[0]?.provider === 'elevenlabs') await credits?.settle(organizationId, voiceSessionId);
    } catch {
      /* settled again on the next end event or sweep */
    }
  }

  const recordingChecks = new Map<string, { has: boolean; at: number }>();

  /**
   * The gate for a candidate: workspace, number, country, opt-out, consent, hours (ADR-013). Asked when a
   * call is requested and again just before the dial, because an opt-out can arrive in between.
   */
  async function assertGateAllows(actor: Actor, candidateId: string | undefined, at: Date): Promise<void> {
    const target = candidateId
      ? await withTenantContext(
          database.db,
          { organizationId: actor.organizationId, userId: actor.userId },
          (tx) => candidateTarget(tx, actor.organizationId, candidateId),
        )
      : null;
    if (!target) throw ApiError.notFound('Job candidate');
    const answer = await gate.check(actor, { phone: target.phone, purpose: 'service', consentedAt: target.consentedAt, at });
    if (!answer.ok) throw gateRefusal(answer);
  }

  /** The checks every real phone call passes before anything is dialled (also run, dry, by whyCannotCall). */
  async function assertRealCallAllowed(
    actor: Actor,
    jobId: string,
    candidateId: string | undefined,
    at: Date,
    inbound = false,
  ): Promise<void> {
    // People closed in a connected hiring system are never dialled.
    if (candidateId) await assertNotClosedInZoho(database, actor, candidateId);
    await assertNotSampleForRealCall(database, actor, jobId);
    // An incoming call is answered at any hour and needs no consent, but a stopped company answers nothing.
    if (inbound) await assertCallsNotBlocked(database, actor.organizationId);
    else await assertGateAllows(actor, candidateId, at);
    guardEnabled();
    // Company call limits (org_call_limits) cover dashboard and /v1 calls alike. A look here; the dial counts again under a lock.
    await assertWithinLimits(database, actor.organizationId, at);
    // Minutes left (the dial itself re-checks under a lock).
    await credits?.assertCanDial(actor.organizationId, at);
    // A job flagged as not a hiring role (hiring/job-purpose.ts) never places a real candidate call.
    const flagged = await withTenantContext(
      database.db,
      { organizationId: actor.organizationId, userId: actor.userId },
      async (tx) =>
        tx.execute<{ purpose_check: string | null }>(sql`
          select purpose_check from jobs where id = ${jobId} and organization_id = ${actor.organizationId}`),
    );
    if (flagged[0]?.purpose_check === 'flagged') {
      throw new ApiError('forbidden', JOB_PURPOSE_BLOCKED_MESSAGE, undefined, { reason: 'job_purpose' });
    }
  }

  /** The engine a job's calls run on: its own, when the own loop is on, else the baseline. */
  function engineFor(jobEngine: string | null | undefined): VoiceEngine {
    return env.VOICE_OWN_LOOP_ENABLED && jobEngine ? (jobEngine as VoiceEngine) : 'elevenlabs_agent';
  }

  function lineConnected(engine: VoiceEngine): boolean {
    return engine !== 'elevenlabs_agent' ? Boolean(telephony?.isConfigured()) : adapter.isOutboundConfigured();
  }

  function guardEnabled(): void {
    if (!env.ELEVENLABS_ENABLED) {
      throw ApiError.forbidden(
        'Voice testing is disabled. Set ELEVENLABS_ENABLED=true to enable.',
      );
    }
  }

  async function loadDeployment(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    actor: Actor,
    agentVersionId: string,
    environment = 'test',
  ): Promise<DeploymentRecord | null> {
    const rows = await tx.execute<DeploymentRecord>(sql`
      select id, organization_id, agent_version_id, provider, environment,
             external_agent_id, external_kb_doc_id, llm_model,
             llm_verified_at::text, created_at::text, updated_at::text
      from voice_provider_deployments
      where agent_version_id = ${agentVersionId}
        and organization_id  = ${actor.organizationId}
        and provider = 'elevenlabs'
        and environment = ${environment}
    `);
    return rows[0] ?? null;
  }

  async function loadVoiceSession(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    actor: Actor,
    voiceSessionId: string,
  ): Promise<VoiceSessionRecord> {
    const rows = await tx.execute<VoiceSessionRecord>(sql`
      select vs.id, vs.organization_id, vs.session_id, vs.deployment_id, vs.provider,
             vs.external_conversation_id, vs.status,
             vs.transcript, vs.summary, vs.structured_answers,
             vs.duration_seconds, vs.cost_credits::text,
             vs.started_at::text, vs.ended_at::text, vs.webhook_received_at::text, vs.created_at::text,
             vs.job_id, vs.candidate_id,
             s.agent_id,
             s.channel as session_channel,
             a.name as agent_name,
             j.title as job_title,
             c.full_name as candidate_name
      from voice_sessions vs
      left join agent_sessions s on s.id = vs.session_id
      left join agents a on a.id = s.agent_id
      left join jobs j on j.id = vs.job_id
      left join candidates c on c.id = vs.candidate_id
      where vs.id = ${voiceSessionId}
        and vs.organization_id = ${actor.organizationId}
    `);
    const row = rows[0];
    if (!row) throw ApiError.notFound('VoiceSession');
    return row;
  }

  async function expireStaleVoiceSessions(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    organizationId: string,
  ): Promise<void> {
    const browserGraceMins = env.ELEVENLABS_MAX_TEST_MINUTES + 5;
    const phoneGraceMins = env.ELEVENLABS_MAX_PHONE_MINUTES + 10;
    await tx.execute(sql`
      update voice_sessions vs
      set
        status = 'ended',
        ended_at = coalesce(vs.ended_at, now())
      from agent_sessions s
      where vs.session_id = s.id
        and vs.organization_id = ${organizationId}
        and vs.status in ('active', 'pending')
        and (
          (
            s.channel = 'browser'
            and vs.started_at < now() - make_interval(mins => ${browserGraceMins})
          )
          or (
            s.channel = 'phone'
            and vs.started_at < now() - make_interval(mins => ${phoneGraceMins})
          )
        )
    `);
  }

  async function countVoiceUsage(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    organizationId: string,
  ): Promise<{
    activeBrowser: number;
    activePhone: number;
    todayBrowser: number;
    todayPhone: number;
    todayBrowserMinutes: number;
  }> {
    await expireStaleVoiceSessions(tx, organizationId);
    const rows = await tx.execute<{
      active_browser: string;
      active_phone: string;
      today_browser: string;
      today_phone: string;
      today_browser_minutes: string;
    }>(sql`
      select
        count(*) filter (
          where vs.status in ('active', 'pending') and s.channel = 'browser'
        ) as active_browser,
        count(*) filter (
          where vs.status in ('active', 'pending') and s.channel = 'phone' and not vs.is_test
        ) as active_phone,
        count(*) filter (
          where vs.started_at >= ${IST_DAY_START} and s.channel = 'browser'
        ) as today_browser,
        count(*) filter (
          where vs.started_at >= ${IST_DAY_START} and s.channel = 'phone' and not vs.is_test
        ) as today_phone,
        coalesce(
          sum(vs.duration_seconds) filter (
            where vs.started_at >= ${IST_DAY_START} and s.channel = 'browser'
          ),
          0
        ) / 60 as today_browser_minutes
      from voice_sessions vs
      join agent_sessions s on s.id = vs.session_id
      where vs.organization_id = ${organizationId}
    `);
    const r = rows[0]!;
    return {
      activeBrowser: Number(r.active_browser),
      activePhone: Number(r.active_phone),
      todayBrowser: Number(r.today_browser),
      todayPhone: Number(r.today_phone),
      todayBrowserMinutes: Number(r.today_browser_minutes),
    };
  }

  /**
   * Everything a screening call says and asks, resolved from the published
   * agent + job (JD, must-ask questions, language, knowledge). Shared by the
   * ElevenLabs agent and our own loop so every arm runs the same script.
   */
  async function resolveScreeningPlan(
    actor: Actor,
    agentId: string,
    options: { knowledgeSnapshot?: KnowledgeSnapshot; jobId?: string; /** Our own voice loop: documents past 350 words are looked up during the call. */ lookUp?: boolean } = {},
  ) {

      // Resolve the published agent version + its evaluation criteria.
      const agentRows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<{
            status: string;
            current_version_id: string | null;
            name: string;
            purpose: string;
            type: string;
          }>(sql`
            select status, current_version_id, name, purpose, type
            from agents
            where id = ${agentId} and organization_id = ${actor.organizationId}
          `),
      );
      const agent = agentRows[0];
      if (!agent) throw ApiError.notFound('Agent');
      if (agent.status !== 'published') {
        throw ApiError.conflict('Only a published agent can be provisioned for voice testing');
      }
      if (!agent.current_version_id) {
        throw ApiError.conflict('Agent has no published version');
      }
      const versionId = agent.current_version_id;

      const versionRows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<{ configuration: unknown }>(sql`
            select configuration
            from agent_versions
            where id = ${versionId}
              and organization_id = ${actor.organizationId}
          `),
      );
      const versionConfig = AgentConfiguration.safeParse(versionRows[0]?.configuration);
      const agentCriteria = versionConfig.success
        ? versionConfig.data.evaluation.criteria
        : [];
      const agentType =
        versionConfig.success ? versionConfig.data.agentType : agent.type;
      const transferPhones = versionConfig.success
        ? versionConfig.data.escalation.transferPhones
        : [];
      const configKnowledgeIds = versionConfig.success
        ? versionConfig.data.knowledge
            .map((k) => k.knowledgeSourceId)
            .filter((id) => typeof id === 'string' && id.length > 0)
        : [];
      const displayName = versionConfig.success
        ? versionConfig.data.identity.displayName
        : agent.name;
      const greeting = versionConfig.success
        ? versionConfig.data.conversation.greeting
        : '';
      let primaryLanguage = versionConfig.success
        ? versionConfig.data.identity.primaryLanguage
        : 'en-IN';

      const orgNameRows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<{ name: string }>(sql`
            select name
            from organizations
            where id = ${actor.organizationId}
          `),
      );
      const organizationName = (orgNameRows[0]?.name ?? '').trim();

      // Agent knowledge (compat / browser demo without job).
      const agentAttachedRows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<{ source_id: string }>(sql`
            select a.source_id
            from agent_knowledge_sources a
            join knowledge_sources s
              on s.id = a.source_id and s.organization_id = a.organization_id
            where a.agent_id = ${agentId}
              and a.organization_id = ${actor.organizationId}
              and s.status <> 'archived'
            order by a.position, a.created_at, a.id
          `),
      );
      const agentKnowledgeSourceIds = [
        ...new Set([
          ...agentAttachedRows.map((r) => r.source_id),
          ...configKnowledgeIds,
        ]),
      ];

      const companySourceIds = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadCompanySourceIds(tx, actor.organizationId),
      );

      let evaluationCriteria = agentCriteria;
      let knowledgeSourceIds = [
        ...new Set([...companySourceIds, ...agentKnowledgeSourceIds]),
      ];
      let usedJobScreening = false;
      let savedJobDescription = '';
      let requirements: JobRequirements | null = null;

      // Job owns JD + must-ask. Call/provision auto-resolves from jobId —
      // never ask HR to pick JD again at call time.
      const jobId = options.jobId;
      if (jobId) {
        const jobCtx = await withTenantContext(
          database.db,
          { organizationId: actor.organizationId, userId: actor.userId },
          async (tx) => {
            const jobs = await tx.execute<{
              screening_questions: unknown;
              screening_language: string;
              description: string | null;
              requirements: unknown;
            }>(sql`
              select screening_questions, screening_language, description, requirements
              from jobs
              where id = ${jobId} and organization_id = ${actor.organizationId}
            `);
            const job = jobs[0];
            if (!job) return null;

            const jobKnowledge = await tx.execute<{ source_id: string }>(sql`
              select j.source_id
              from job_knowledge_sources j
              join knowledge_sources s
                on s.id = j.source_id and s.organization_id = j.organization_id
              where j.job_id = ${jobId}
                and j.organization_id = ${actor.organizationId}
                and s.status <> 'archived'
            `);

            const questions: { id: string; label: string; required: boolean }[] =
              [];
            if (Array.isArray(job.screening_questions)) {
              for (const item of job.screening_questions) {
                if (!item || typeof item !== 'object' || Array.isArray(item)) {
                  continue;
                }
                const row = item as Record<string, unknown>;
                const id = typeof row.id === 'string' ? row.id.trim() : '';
                const label =
                  typeof row.label === 'string' ? row.label.trim() : '';
                if (id && label) {
                  questions.push({ id, label, required: true });
                }
              }
            }

            return {
              questions,
              language: job.screening_language,
              description: (job.description ?? '').trim(),
              requirements: parseStoredRequirements(job.requirements),
              knowledgeSourceIds: jobKnowledge.map((r) => r.source_id),
            };
          },
        );

        if (jobCtx) {
          const hasJobQuestions = jobCtx.questions.length > 0;
          const hasJobKnowledge = jobCtx.knowledgeSourceIds.length > 0;
          savedJobDescription = jobCtx.description;
          requirements = jobCtx.requirements;
          const hasSavedDescription = savedJobDescription.length >= 20;
          if (hasJobQuestions || hasJobKnowledge || hasSavedDescription) {
            usedJobScreening = true;
            if (hasJobQuestions) {
              evaluationCriteria = jobCtx.questions;
            }
            if (hasJobKnowledge) {
              knowledgeSourceIds = [
                ...new Set([
                  ...companySourceIds,
                  ...jobCtx.knowledgeSourceIds,
                ]),
              ];
            }
            if (jobCtx.language === 'en') {
              primaryLanguage = 'en-IN';
            } else if ((SCREENING_LANGUAGES as readonly string[]).includes(jobCtx.language)) {
              primaryLanguage = jobCtx.language;
            }
          }
        }

        if (!usedJobScreening) {
          // Compat: empty job screening falls back to agent config.
          await audit.record({
            organizationId: actor.organizationId,
            actorUserId: actor.userId,
            eventType: 'hiring.screening.fallback_agent',
            resourceType: 'job',
            resourceId: jobId,
            metadata: { agentId, reason: 'empty_job_screening' },
          });
        }
      }

      // Order when over budget: job description, then the job's own documents, then company
      // documents; each has its own budget so a long handbook never pushes the job text out.
      // Company documents ride once, as "Company facts"; the reference block carries only the
      // job's (or agent's) own documents. What was cut or skipped comes back as knowledgeIssues.
      const companySet = new Set(companySourceIds);
      const ownSourceIds = knowledgeSourceIds.filter((id) => !companySet.has(id));
      const knowledgeIssues: KnowledgeIssue[] = [];
      let knowledgeSnapshot = options.knowledgeSnapshot;
      if (!knowledgeSnapshot && ownSourceIds.length > 0) {
        const own = await withTenantContext(
          database.db,
          { organizationId: actor.organizationId, userId: actor.userId },
          async (tx) =>
            loadPromptKnowledge(tx, actor.organizationId, ownSourceIds, JOB_DOCS_PROMPT_MAX, 'job'),
        );
        knowledgeIssues.push(...own.issues);
        if (own.content) {
          knowledgeSnapshot = {
            name: usedJobScreening ? 'Job documents' : `${agent.name} screening docs`,
            content: own.content,
          };
        }
      }

      const company = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          loadPromptKnowledge(tx, actor.organizationId, companySourceIds, COMPANY_DOCS_PROMPT_MAX, 'company'),
      );
      let companyFacts = company.content;
      knowledgeIssues.push(...company.issues);

      // Documents past about 350 words are not pasted into every turn: the call looks them up (I6). The job
      // description below stays whole in the prompt either way.
      let lookUp: { language: string | null } | null = null;
      const ownContent = options.knowledgeSnapshot ? '' : (knowledgeSnapshot?.content ?? '');
      if (
        options.lookUp &&
        (wordCount(ownContent) + wordCount(companyFacts) > INLINE_DOCS_WORDS || knowledgeIssues.some((i) => i.reason === 'too_long'))
      ) {
        lookUp = { language: languageOfText(`${ownContent}\n${companyFacts}`) };
        companyFacts = '';
        if (!options.knowledgeSnapshot) knowledgeSnapshot = undefined;
        // Searched, so nothing is "left out": only a document still being read, or failed, is worth a warning.
        for (let n = knowledgeIssues.length - 1; n >= 0; n--) if (knowledgeIssues[n]!.reason === 'too_long') knowledgeIssues.splice(n, 1);
      }

      // Saved description is what HR wrote. Screens use it while the
      // searchable copy is still being filed.
      if (savedJobDescription.length >= 20) {
        if (savedJobDescription.length > JD_PROMPT_MAX) {
          knowledgeIssues.unshift({ document: 'the job description', reason: 'too_long', scope: 'job' });
        }
        const block = `## Role description\n${savedJobDescription.slice(0, JD_PROMPT_MAX)}`;
        knowledgeSnapshot = knowledgeSnapshot
          ? { ...knowledgeSnapshot, content: `${block}\n\n${knowledgeSnapshot.content}` }
          : { name: 'Role description', content: block };
      }

      const provisionFields = buildVoiceProvisionConfig({
        agentPurpose: agent.purpose,
        criteria: evaluationCriteria,
        agentType,
        transferPhones,
        displayName,
        organizationName,
        greeting,
        primaryLanguage,
        companyFacts,
        requirements,
      });
      const screeningLanguage = screeningLanguageOf(primaryLanguage);
      return {
        agent,
        versionId,
        jobId,
        evaluationCriteria,
        agentType,
        transferPhones,
        displayName,
        organizationName,
        greeting,
        primaryLanguage,
        companyFacts,
        knowledgeSnapshot,
        knowledgeSourceIds,
        knowledgeIssues,
        usedJobScreening,
        provisionFields,
        screeningLanguage,
        requirements,
        lookUp,
      };
  }

  /**
   * The job's opening line in the call language: reused from this job's last call
   * with the same English line and language (frozen in its snapshot), else
   * translated once by Gemini. Null (speak the English line) if that fails.
   */
  async function localizedFirstMessage(
    actor: Actor,
    jobId: string | null,
    language: string,
    english: string,
    voice: { voiceId: string | null; speaker?: 'woman' | 'man' },
  ): Promise<string | null> {
    if (jobId) {
      const rows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<{ text: string }>(sql`
            select provision_snapshot->>'firstMessageLocalized' as text
            from voice_sessions
            where organization_id = ${actor.organizationId} and job_id = ${jobId}
              and provision_snapshot->>'screeningLanguage' = ${language}
              and provision_snapshot->>'firstMessage' = ${english}
              and provision_snapshot->>'voiceId' is not distinct from ${voice.voiceId}
              and provision_snapshot->>'firstMessageLocalized' is not null
            order by created_at desc
            limit 1
          `),
      );
      if (rows[0]?.text) return rows[0].text;
    }
    return localizeGreeting(english, language, llmConfig(env), voice.speaker);
  }

  const service: VoiceSessionService = {
    async provisionDeployment(actor, agentId, options = {}) {
      guardEnabled();
      const {
        agent,
        versionId,
        jobId,
        evaluationCriteria,
        agentType,
        transferPhones,
        displayName,
        organizationName,
        greeting,
        primaryLanguage,
        companyFacts,
        knowledgeSnapshot,
        knowledgeSourceIds,
        usedJobScreening,
        provisionFields,
        screeningLanguage,
        requirements,
      } = await resolveScreeningPlan(actor, agentId, options);

      // Check for an existing deployment.
      const existing = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadDeployment(tx, actor, versionId),
      );

      const voiceId =
        (options.voiceId ?? env.ELEVENLABS_DEFAULT_VOICE_ID)?.trim() || null;
      const snapshotTransferPhones =
        provisionFields.builtInTools.transferToNumber?.params.transfers.map(
          (t) => t.transferDestination.phoneNumber,
        ) ?? [];

      // Provision or re-sync the voice agent (prompt + data_collection + tools).
      const { externalAgentId, externalKbDocId, llmModel } =
        await adapter.provisionAgent({
          agentName: agent.name,
          agentPurpose: agent.purpose,
          voiceId: voiceId ?? undefined,
          knowledgeSnapshot,
          existingExternalAgentId: existing?.external_agent_id,
          evaluationCriteria,
          agentType,
          maxDurationSeconds: baselineMaxCallSeconds(env),
          transferPhones,
          displayName,
          organizationName,
          greeting,
          primaryLanguage,
          companyFacts,
          requirements,
        });

      // Upsert the deployment row.
      const rows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<DeploymentRecord>(sql`
            insert into voice_provider_deployments
              (organization_id, agent_version_id, provider, environment,
               external_agent_id, external_kb_doc_id, llm_model, llm_verified_at)
            values (
              ${actor.organizationId}, ${versionId}, 'elevenlabs', 'test',
              ${externalAgentId}, ${externalKbDocId ?? null}, ${llmModel}, now()
            )
            on conflict (agent_version_id, provider, environment) do update set
              external_agent_id   = excluded.external_agent_id,
              external_kb_doc_id  = excluded.external_kb_doc_id,
              llm_model           = excluded.llm_model,
              llm_verified_at     = excluded.llm_verified_at,
              updated_at          = now()
            returning id, organization_id, agent_version_id, provider, environment,
                      external_agent_id, external_kb_doc_id, llm_model,
                      llm_verified_at::text, created_at::text, updated_at::text
          `),
      );
      const dep = rows[0];
      if (!dep) throw new Error('Deployment upsert returned no row');

      const provisionSnapshot = buildVoiceProvisionSnapshot({
        jobId: jobId ?? null,
        agentId,
        agentVersionId: versionId,
        usedJobScreening,
        evaluationCriteria,
        screeningLanguage,
        knowledgeSourceIds,
        knowledgeSnapshot: knowledgeSnapshot ?? null,
        agentPrompt: provisionFields.agentPrompt,
        firstMessage: provisionFields.firstMessage,
        transferPhones: snapshotTransferPhones,
        requirements,
        voiceId,
      });

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'voice.deployment.provisioned',
        resourceType: 'voice_provider_deployment',
        resourceId: dep.id,
        metadata: {
          agentId,
          versionId,
          externalAgentId,
          llmModel,
          ...(jobId
            ? {
                jobId,
                usedJobScreening,
                usedAgentFallback: provisionSnapshot.usedAgentFallback,
              }
            : {}),
        },
      });

      return {
        deployment: toDeployment(dep),
        provisionSnapshot,
      };
    },

    async startVoiceSession(actor, agentId, options = {}) {
      guardEnabled();
      const { jobId, candidateId } = options;

      // Resolve agent and its published version.
      const agentRows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<{
            status: string;
            current_version_id: string | null;
            name: string;
            purpose: string;
          }>(sql`
            select status, current_version_id, name, purpose
            from agents
            where id = ${agentId} and organization_id = ${actor.organizationId}
          `),
      );
      const agent = agentRows[0];
      if (!agent) throw ApiError.notFound('Agent');
      if (agent.status !== 'published') {
        throw ApiError.conflict('Only a published agent can start a voice session');
      }
      if (!agent.current_version_id) {
        throw ApiError.conflict('Agent has no published version');
      }
      const versionId = agent.current_version_id;

      // Always re-sync deployment so job/agent must-ask → data_collection stays current.
      const { deployment: provisioned, provisionSnapshot } =
        await this.provisionDeployment(actor, agentId, { jobId });
      const deployment = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadDeployment(tx, actor, versionId),
      );
      if (!deployment) throw new Error('Deployment not found after provisioning');
      // Prefer the freshly upserted row; fall back to reload if ids diverge.
      const deploymentId = provisioned.id || deployment.id;
      const snapshotJson = JSON.stringify(provisionSnapshot);

      // ---- Cost guards ----
      const voiceSession = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          // A person starting a test call has left their last one (closed tab, dropped network):
          // end it so it doesn't lock the company out until the stale-session sweep.
          await tx.execute(sql`
            update voice_sessions vs
            set status = 'ended', ended_at = coalesce(vs.ended_at, now())
            from agent_sessions s
            where vs.session_id = s.id
              and vs.organization_id = ${actor.organizationId}
              and vs.status in ('active', 'pending')
              and s.channel = 'browser'
              and s.started_by_user_id = ${actor.userId}
          `);
          const counts = await countVoiceUsage(tx, actor.organizationId);
          const testLeft = await credits?.assertTestMinutesLeft(tx, actor.organizationId);
          const testCap = credits && testLeft !== undefined ? Math.max(1, Math.min(Math.floor(testLeft), await credits.maxCallSeconds(tx, actor.organizationId))) : null;

          if (counts.activeBrowser >= 1) {
            throw ApiError.conflict(
              'A teammate is on a test call right now. Try again when they finish.',
            );
          }
          if (counts.todayBrowser >= env.ELEVENLABS_DAILY_TEST_SESSIONS) {
            throw ApiError.conflict(
              `Your company has used its ${env.ELEVENLABS_DAILY_TEST_SESSIONS} practice calls for today. Try again tomorrow.`,
            );
          }
          if (counts.todayBrowserMinutes >= env.ELEVENLABS_DAILY_TEST_MINUTES) {
            throw ApiError.conflict(
              `Your company has used its ${env.ELEVENLABS_DAILY_TEST_MINUTES} practice-call minutes for today. Try again tomorrow.`,
            );
          }

          if (jobId !== undefined || candidateId !== undefined) {
            if (!jobId || !candidateId) {
              throw ApiError.validation([
                {
                  field: 'jobId',
                  message: 'jobId and candidateId must be provided together',
                },
              ]);
            }

            const jobRows = await tx.execute<{ id: string; is_sample: boolean }>(sql`
              select id, is_sample from jobs
              where id = ${jobId} and organization_id = ${actor.organizationId}
            `);
            if (jobRows.length === 0) throw ApiError.notFound('Job');
            if (jobRows[0]!.is_sample) {
              // Founder decision 6: the voice quota is shared, so the sample is capped per workspace per day.
              // One workspace's sample starts take turns: the count below is read under this
              // lock and the session row is inserted before the transaction (and lock) ends.
              await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'sample-test-calls:' + actor.organizationId}))`);
              const today = await tx.execute<{ n: number }>(sql`
                select count(*)::int as n
                from voice_sessions vs
                join jobs sj on sj.id = vs.job_id and sj.is_sample
                join agent_sessions s on s.id = vs.session_id and s.channel = 'browser'
                where vs.organization_id = ${actor.organizationId} and vs.status <> 'failed'
                  and vs.started_at >= ${istMidnight(new Date()).toISOString()}::timestamptz`);
              if ((today[0]?.n ?? 0) >= SAMPLE_TEST_CALLS_PER_DAY) {
                throw ApiError.conflict(
                  `You can make ${SAMPLE_TEST_CALLS_PER_DAY} test calls a day on the sample job. Try again tomorrow, or add your own job.`,
                );
              }
            }

            const candidateRows = await tx.execute<{ id: string }>(sql`
              select id from candidates
              where id = ${candidateId}
                and job_id = ${jobId}
                and organization_id = ${actor.organizationId}
            `);
            if (candidateRows.length === 0) {
              throw ApiError.notFound('Job candidate');
            }
          }

          const sessionRows = await tx.execute<{ id: string }>(sql`
            insert into agent_sessions
              (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
            values (
              ${actor.organizationId}, ${agentId}, ${versionId}, 'browser', ${actor.userId}
            )
            returning id
          `);
          const localSessionId = sessionRows[0]?.id;
          if (!localSessionId) throw new Error('AgentSession insert returned no id');

          // Insert the voice_session row (status = pending) with frozen provision snapshot.
          const vsRows = await tx.execute<VoiceSessionRecord>(sql`
            insert into voice_sessions
              (organization_id, session_id, deployment_id, provider, status,
               job_id, candidate_id, provision_snapshot)
            values (
              ${actor.organizationId}, ${localSessionId}, ${deploymentId}, 'elevenlabs', 'pending',
              ${jobId ?? null}, ${candidateId ?? null},
              -- A test call may not run past the free test time left (the own-loop cap reads this).
              ${snapshotJson}::jsonb || jsonb_strip_nulls(jsonb_build_object('maxCallSeconds', ${testCap}::int))
            )
            returning id, organization_id, session_id, deployment_id, provider,
                      external_conversation_id, status,
                      transcript, summary, structured_answers,
                      duration_seconds, cost_credits::text,
                      started_at::text, ended_at::text, webhook_received_at::text, created_at::text
          `);
          const vs = vsRows[0];
          if (!vs) throw new Error('VoiceSession insert returned no row');
          return vs;
        },
      );

      // Get the WebRTC token AFTER committing the local session.
      let conversationToken: string;
      try {
        const token = await adapter.getWebrtcToken(deployment.external_agent_id);
        conversationToken = token.conversationToken;
      } catch (err) {
        await withTenantContext(
          database.db,
          { organizationId: actor.organizationId, userId: actor.userId },
          async (tx) =>
            tx.execute(sql`
              update voice_sessions
              set status = 'failed', ended_at = now()
              where id = ${voiceSession.id}
                and organization_id = ${actor.organizationId}
            `),
        );
        if (err instanceof ApiError) throw err;
        throw ApiError.conflict(
          'Could not start the browser voice session. Check that voice is enabled, then try again.',
        );
      }

      // Transition status to 'active' and store the token so we can reconcile later.
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute(sql`
            update voice_sessions
            set status = 'active'
            where id = ${voiceSession.id}
              and organization_id = ${actor.organizationId}
          `),
      );

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'voice.session.started',
        resourceType: 'voice_session',
        resourceId: voiceSession.id,
        metadata: {
          agentId,
          versionId,
          externalAgentId: deployment.external_agent_id,
          maxMinutes: env.ELEVENLABS_MAX_TEST_MINUTES,
          jobId: jobId ?? null,
          candidateId: candidateId ?? null,
        },
      });

      return {
        voiceSession: toSessionResult({ ...voiceSession, status: 'active' }),
        voiceSessionId: voiceSession.id,
        conversationToken,
      };
    },

    isOutboundConfigured() {
      return adapter.isOutboundConfigured();
    },

    isOpenOutbound() {
      return Boolean(env.TELEPHONY_OPEN_OUTBOUND);
    },

    isLineConnected(voiceEngine) {
      return lineConnected(engineFor(voiceEngine));
    },

    async startOutboundPhoneCall(actor, agentId, options) {
      const { jobId, candidateId, testCallId, inbound } = options;
      const isTest = testCallId !== undefined;
      const at = options.now ?? new Date();
      if (!isTest) await assertRealCallAllowed(actor, jobId, candidateId, at, Boolean(inbound));
      else if (candidateId) await assertNotClosedInZoho(database, actor, candidateId);
      if (isTest) {
        // Test calls run only on the own loop (no ElevenLabs needed) and have their own caps.
        if (!env.VOICE_OWN_LOOP_ENABLED) {
          throw ApiError.conflict('Test calls need the own voice loop, which is off on this deployment.');
        }
        await assertWithinTestLimits(database, actor.organizationId, at);
      }

      // Which engine runs this job's calls (admin-set per job; kill switch → baseline).
      const engineRows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<{ voice_engine: VoiceEngine; voice_persona: string | null; voice_style: string | null; org_default_voice: string | null; tts_model: string; purpose_check: string | null }>(sql`
            select voice_engine, voice_persona, voice_style, tts_model, purpose_check,
                   (select default_voice_id from organizations where id = jobs.organization_id) as org_default_voice
            from jobs
            where id = ${jobId} and organization_id = ${actor.organizationId}
          `),
      );
      const jobEngine = engineRows[0]?.voice_engine;
      const persona = resolveVoice(engineRows[0]?.voice_persona, engineRows[0]?.org_default_voice);
      // Test calls always run on the own loop: the job's own-loop engine, else Google.
      const picked: VoiceEngine = isTest
        ? jobEngine && jobEngine !== 'elevenlabs_agent'
          ? jobEngine
          : 'own_loop_google_voice'
        : engineFor(jobEngine);
      // A catalog voice ElevenLabs speaks takes the own loop's ElevenLabs voice.
      const engine: VoiceEngine =
        picked === 'own_loop_google_voice' && ELEVENLABS_VOICE_IDS[persona] ? 'own_loop_elevenlabs_voice' : picked;
      const catalogVoice = engine === 'own_loop_google_voice' || (engine === 'own_loop_elevenlabs_voice' && Boolean(ELEVENLABS_VOICE_IDS[persona]));
      const ownLoop = engine !== 'elevenlabs_agent';

      if (inbound && !ownLoop) {
        throw ApiError.conflict('Incoming calls run on the own voice loop, which is off for this job.');
      }
      if (!isTest && !lineConnected(engine)) {
        throw ApiError.conflict(
          'Real phone calls are not switched on for you yet. Practice calls work now.',
        );
      }

      const agentRows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<{
            status: string;
            current_version_id: string | null;
            name: string;
            purpose: string;
          }>(sql`
            select status, current_version_id, name, purpose
            from agents
            where id = ${agentId} and organization_id = ${actor.organizationId}
          `),
      );
      const agent = agentRows[0];
      if (!agent) throw ApiError.notFound('Agent');
      if (agent.status !== 'published' || !agent.current_version_id) {
        throw ApiError.conflict('Publish the hiring agent before placing a phone call.');
      }
      const versionId = agent.current_version_id;

      let provisionSnapshot: VoiceProvisionSnapshot;
      let deploymentId: string | null = null;
      let externalAgentId: string | null = null;
      if (ownLoop) {
        // Same script as the baseline, no provider agent: apps/voice runs it.
        const plan = await resolveScreeningPlan(actor, agentId, { jobId, lookUp: true });
        const voiceId =
          engine === 'own_loop_google_voice'
            ? googleVoiceId(plan.screeningLanguage, persona)
            : engine === 'own_loop_sarvam_voice'
              ? env.OWN_LOOP_SARVAM_VOICE
              : ELEVENLABS_VOICE_IDS[persona] ??
                (env.OWN_LOOP_ELEVENLABS_VOICE_ID.trim() || env.ELEVENLABS_DEFAULT_VOICE_ID?.trim() || null);
        const firstMessage = plan.provisionFields.firstMessage;
        const firstMessageLocalized =
          plan.screeningLanguage === 'en'
            ? null
            : await localizedFirstMessage(actor, plan.jobId ?? null, plan.screeningLanguage, firstMessage, {
                voiceId,
                // Hindi and others gender the speaker's verbs: match the Google persona.
                speaker: catalogVoice ? voiceSpeaker(persona) : undefined,
              });
        provisionSnapshot = buildVoiceProvisionSnapshot({
          jobId: plan.jobId ?? null,
          agentId,
          agentVersionId: plan.versionId,
          usedJobScreening: plan.usedJobScreening,
          evaluationCriteria: plan.evaluationCriteria,
          screeningLanguage: plan.screeningLanguage,
          knowledgeSourceIds: plan.knowledgeSourceIds,
          knowledgeSnapshot: plan.knowledgeSnapshot ?? null,
          // No provider knowledge base here: the reference text rides in the prompt.
          agentPrompt: [
            plan.provisionFields.agentPrompt,
            plan.knowledgeSnapshot ? referenceDocumentsBlock(plan.knowledgeSnapshot.content) : '',
            plan.lookUp ? lookUpNote(plan.lookUp.language, 'say you will check with the hiring team and they will get back to the candidate') : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
          ...(plan.lookUp ? { tools: [LOOK_UP] } : {}),
          firstMessage,
          ...(firstMessageLocalized ? { firstMessageLocalized } : {}),
          sttProvider: sttProviderFor(plan.screeningLanguage),
          premium: isPremiumCall(engine, sttProviderFor(plan.screeningLanguage)),
          transferPhones: [],
          requirements: plan.requirements,
          voiceId,
          ...(engine === 'own_loop_google_voice' ? { ttsModel: engineRows[0]?.tts_model ?? 'gemini_flash' } : {}),
          ...(catalogVoice
            ? { voiceStyle: resolveVoiceStyle(engineRows[0]?.voice_style), speaker: voiceSpeaker(persona) }
            : {}),
        });
      } else {
        // Always re-sync so data_collection matches job (or agent) must-ask questions.
        let provisioned;
        try {
          const result = await this.provisionDeployment(actor, agentId, { jobId });
          provisioned = result.deployment;
          provisionSnapshot = result.provisionSnapshot;
        } catch (err) {
          if (err instanceof ApiError) throw err;
          throw ApiError.conflict(
            'Could not prepare the phone line for this agent. Publish again, wait a moment, then retry Call phone.',
          );
        }
        const deployment = await withTenantContext(
          database.db,
          { organizationId: actor.organizationId, userId: actor.userId },
          async (tx) => loadDeployment(tx, actor, versionId),
        );
        if (!deployment) {
          throw ApiError.conflict(
            'Phone line is not ready for this agent yet. Publish the agent, then try Call phone again.',
          );
        }
        deploymentId = provisioned.id || deployment.id;
        externalAgentId = deployment.external_agent_id;
      }
      const snapshotJson = JSON.stringify(provisionSnapshot);

      const prepared = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          // Locks the company row: parallel dials take turns on the minutes check below.
          if (!isTest) await credits?.reserve(tx, actor.organizationId, at);
          // The limits below are counted under this lock whether or not minutes are enforced, so parallel dials take turns.
          if (!isTest) await tx.execute(sql`select 1 from organizations where id = ${actor.organizationId} for update`);
          let maxCallSeconds = credits ? await credits.maxCallSeconds(tx, actor.organizationId) : env.VOICE_MAX_CALL_SECONDS;
          // A test call may not run past the free test time left, same as a browser test.
          if (isTest && credits) {
            const testLeft = await credits.assertTestMinutesLeft(tx, actor.organizationId);
            maxCallSeconds = Math.max(1, Math.min(Math.floor(testLeft), maxCallSeconds));
          }
          const counts = await countVoiceUsage(tx, actor.organizationId);
          if (!isTest && counts.activePhone >= env.ELEVENLABS_MAX_CONCURRENT_PHONE) {
            // resetsAt lets the /v1 call worker hold the call instead of failing it.
            throw new ApiError(
              'conflict',
              `This company already has ${env.ELEVENLABS_MAX_CONCURRENT_PHONE} live phone screens in progress. End one on Calls before starting another.`,
              undefined,
              { resetsAt: new Date(Date.now() + 60_000).toISOString() },
            );
          }
          if (!isTest && counts.todayPhone >= env.ELEVENLABS_DAILY_PHONE_SESSIONS) {
            // Counted from midnight India time, like every other daily limit.
            throw new ApiError(
              'conflict',
              `Daily live phone screen limit (${env.ELEVENLABS_DAILY_PHONE_SESSIONS}) reached. Try again tomorrow.`,
              undefined,
              { resetsAt: new Date(istMidnight(at).getTime() + 86_400_000).toISOString() },
            );
          }
          // The company's own limits (org_call_limits) and the platform-wide cap, counted in the transaction that inserts the call.
          if (!isTest) await assertWithinLimitsLocked(tx, actor.organizationId, at, env.PLATFORM_MAX_CONCURRENT_CALLS);

          const jobRows = await tx.execute<{ id: string; agent_id: string | null }>(sql`
            select id, agent_id from jobs
            where id = ${jobId} and organization_id = ${actor.organizationId}
          `);
          const job = jobRows[0];
          if (!job) throw ApiError.notFound('Job');
          if (job.agent_id && job.agent_id !== agentId) {
            throw ApiError.conflict('This job is linked to a different hiring agent.');
          }

          const candidateRows = await tx.execute<{ id: string; phone: string | null }>(sql`
            select id, phone from candidates
            where id = ${candidateId}
              and job_id = ${jobId}
              and organization_id = ${actor.organizationId}
            for update
          `);
          const candidate = candidateRows[0];
          if (!candidate) throw ApiError.notFound('Job candidate');
          // The fake line never dials, so a test candidate needs no number.
          if (!candidate.phone && !isTest) {
            throw ApiError.validation([
              {
                field: 'phone',
                message: 'Add a mobile number for this candidate before calling.',
              },
            ]);
          }
          const e164 = candidate.phone ? toE164Phone(candidate.phone) : null;
          if (!e164 && !isTest) {
            throw ApiError.validation([
              {
                field: 'phone',
                message: 'That mobile number doesn’t look right. Use a 10-digit Indian mobile number, or one that starts with +91.',
              },
            ]);
          }

          // A practice call nobody finished (the page closed, the line dropped) must not block the next one.
          if (isTest) {
            await tx.execute(sql`
              update voice_sessions set status = 'failed', ended_at = now()
              where organization_id = ${actor.organizationId} and candidate_id = ${candidateId}
                and is_test and status in ('pending', 'active')
            `);
          }

          const liveForCandidate = await tx.execute<{ id: string }>(sql`
            select vs.id
            from voice_sessions vs
            join agent_sessions s on s.id = vs.session_id
            where vs.organization_id = ${actor.organizationId}
              and vs.candidate_id = ${candidateId}
              and vs.status in ('pending', 'active')
              -- A call that never connected (a browser call with no mic, a dial nobody streamed) goes stale
              -- with its plan (own-loop PLAN_WINDOW_SECONDS); it must not block the next one.
              and (vs.status = 'active' or vs.created_at > now() - interval '10 minutes')
              and s.channel = 'phone'
            limit 1
          `);
          if (liveForCandidate.length > 0) {
            throw ApiError.conflict(
              'A live phone screen is already in progress for this candidate. Wait for it to finish, or end it on Calls.',
            );
          }

          const sessionRows = await tx.execute<{ id: string }>(sql`
            insert into agent_sessions
              (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
            values (
              ${actor.organizationId}, ${agentId}, ${versionId}, 'phone', ${actor.userId}
            )
            returning id
          `);
          const localSessionId = sessionRows[0]?.id;
          if (!localSessionId) throw new Error('AgentSession insert returned no id');

          const vsRows = await tx.execute<VoiceSessionRecord>(sql`
            insert into voice_sessions
              (organization_id, session_id, deployment_id, provider, engine, status,
               job_id, candidate_id, provision_snapshot, is_test)
            values (
              ${actor.organizationId}, ${localSessionId}, ${deploymentId},
              ${ownLoop ? 'own_loop' : 'elevenlabs'}, ${engine}, 'pending',
              ${jobId}, ${candidateId},
              ${snapshotJson}::jsonb || jsonb_build_object('maxCallSeconds', ${maxCallSeconds}::int), ${isTest}
            )
            returning id, organization_id, session_id, deployment_id, provider,
                      external_conversation_id, status,
                      transcript, summary, structured_answers,
                      duration_seconds, cost_credits::text,
                      started_at::text, ended_at::text, webhook_received_at::text, created_at::text,
                      job_id, candidate_id
          `);
          const vs = vsRows[0];
          if (!vs) throw new Error('VoiceSession insert returned no row');
          return { vs, e164, maxCallSeconds };
        },
      );

      let dial: { accepted: boolean; externalConversationId: string | null; message?: string };
      /** Which carrier and caller ID an own-loop call went out on, kept on the session. */
      let placed:
        | { phoneProvider: string; callerNumber: string; direction?: 'inbound'; answeredNumber?: string }
        | null = null;
      try {
        // Again, now: an opt-out or a stop can arrive while the call is being prepared. A failure here ends the session like a failed dial.
        if (!isTest && !inbound) await assertGateAllows(actor, candidateId, at);
        if (isTest) {
          dial = { accepted: true, externalConversationId: testCallId };
        } else if (inbound) {
          placed = {
            phoneProvider: inbound.provider,
            callerNumber: inbound.calledNumber,
            direction: 'inbound',
            answeredNumber: inbound.answeredNumber ?? inbound.calledNumber,
          };
          dial = { accepted: true, externalConversationId: inbound.callId };
        } else if (ownLoop) {
          const call = await telephony!.placeCall(prepared.e164!, prepared.maxCallSeconds + 60, prepared.vs.id);
          placed = { phoneProvider: call.provider, callerNumber: call.from };
          dial = { accepted: true, externalConversationId: call.callId };
        } else {
          dial = await adapter.startOutboundPhoneCall({
            externalAgentId: externalAgentId!,
            toNumber: prepared.e164!,
          });
        }
      } catch (err) {
        await withTenantContext(
          database.db,
          { organizationId: actor.organizationId, userId: actor.userId },
          async (tx) =>
            tx.execute(sql`
              update voice_sessions
              set status = 'failed', ended_at = now()
              where id = ${prepared.vs.id}
                and organization_id = ${actor.organizationId}
            `),
        );
        throw err;
      }

      if (!dial.accepted) {
        await withTenantContext(
          database.db,
          { organizationId: actor.organizationId, userId: actor.userId },
          async (tx) =>
            tx.execute(sql`
              update voice_sessions
              set status = 'failed', ended_at = now()
              where id = ${prepared.vs.id}
                and organization_id = ${actor.organizationId}
            `),
        );
        await audit.record({
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          eventType: 'voice.session.outbound_failed',
          resourceType: 'voice_session',
          resourceId: prepared.vs.id,
          metadata: {
            agentId,
            jobId,
            candidateId,
            channel: 'phone',
            reason: dial.message || 'dial_not_accepted',
          },
        });
        throw ApiError.conflict(
          dial.message ||
            'The phone call could not be started. Check the phone line setup and try again.',
        );
      }

      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute(sql`
            update voice_sessions
            -- A browser practice call stays pending until its stream asks for the plan: one that never connects is no call.
            set status = case when ${isTest} then status else 'active' end,
                external_conversation_id = ${dial.externalConversationId},
                provision_snapshot = case when ${placed !== null}
                  then coalesce(provision_snapshot, '{}'::jsonb) || ${JSON.stringify(placed ?? {})}::jsonb
                  else provision_snapshot end
            where id = ${prepared.vs.id}
              and organization_id = ${actor.organizationId}
          `),
      );

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: inbound ? 'voice.session.inbound_answered' : 'voice.session.outbound_started',
        resourceType: 'voice_session',
        resourceId: prepared.vs.id,
        metadata: {
          agentId,
          jobId,
          candidateId,
          channel: 'phone',
        },
      });

      return {
        voiceSessionId: prepared.vs.id,
        voiceSession: toSessionResult({
          ...prepared.vs,
          status: 'active',
          external_conversation_id: dial.externalConversationId,
          job_id: jobId,
          candidate_id: candidateId,
          // Outbound inserts agent_sessions.channel='phone'; include it so
          // the immediate response does not look like a browser demo.
          session_channel: 'phone',
        }),
      };
    },

    async getVoiceSession(actor, voiceSessionId) {
      const row = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadVoiceSession(tx, actor, voiceSessionId),
      );
      return toSessionResult(row);
    },

    async listVoiceSessions(actor, options = {}) {
      const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
      const candidateId = options.candidateId;
      const jobId = options.jobId;
      const rows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<VoiceSessionRecord>(sql`
            select vs.id, vs.organization_id, vs.session_id, vs.deployment_id, vs.provider,
                   vs.external_conversation_id, vs.status,
                   vs.transcript, vs.summary, vs.structured_answers,
                   vs.duration_seconds, vs.cost_credits::text,
                   vs.started_at::text, vs.ended_at::text, vs.webhook_received_at::text, vs.created_at::text,
                   vs.job_id, vs.candidate_id,
                   s.agent_id,
                   s.channel as session_channel,
                   a.name as agent_name,
                   j.title as job_title,
                   c.full_name as candidate_name
            from voice_sessions vs
            left join agent_sessions s on s.id = vs.session_id
            left join agents a on a.id = s.agent_id
            left join jobs j on j.id = vs.job_id
            left join candidates c on c.id = vs.candidate_id
            where vs.organization_id = ${actor.organizationId}
              ${
                // The calls list (and Reports) leave the Sample job's calls out, and the
                // emptied calls of a deleted Sample; the job's own page and a person's
                // page still ask for them by id.
                candidateId || jobId
                  ? sql``
                  : sql`and vs.job_id is not null -- hiring calls only; an assistant's calls are in Calls
                        and not coalesce(j.is_sample, false)
                        and coalesce(vs.provision_snapshot->>'deletedSample', '') <> 'true'`
              }
              ${
                candidateId
                  ? sql`and vs.candidate_id = ${candidateId}`
                  : sql``
              }
              ${
                jobId
                  ? sql`and vs.job_id = ${jobId}`
                  : sql``
              }
            order by vs.started_at desc
            limit ${limit}
          `),
      );
      return rows.map(toSessionResult);
    },

    async reconcileVoiceSession(actor, voiceSessionId) {
      // Load the voice session.
      const vs = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadVoiceSession(tx, actor, voiceSessionId),
      );

      if (!vs.external_conversation_id) {
        // No conversation ID yet — nothing to reconcile.
        return toSessionResult(vs);
      }

      const hasAnswers =
        vs.structured_answers !== null &&
        typeof vs.structured_answers === 'object' &&
        !Array.isArray(vs.structured_answers) &&
        Object.keys(vs.structured_answers as Record<string, unknown>).length > 0;

      // Fully reconciled: ended with transcript + summary, and either answers
      // arrived or the post-call webhook already ran (no answers expected).
      if (
        vs.status === 'ended' &&
        vs.transcript !== null &&
        vs.summary !== null &&
        (hasAnswers || vs.webhook_received_at !== null)
      ) {
        return toSessionResult(vs);
      }

      const details = await adapter.fetchConversation(vs.external_conversation_id);

      const nowEnded =
        details.status === 'done' ||
        details.status === 'ended' ||
        details.status === 'completed';

      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await tx.execute(sql`
            update voice_sessions set
              status           = ${nowEnded ? 'ended' : vs.status},
              transcript       = coalesce(
                ${details.transcript ? JSON.stringify(details.transcript) : null}::jsonb,
                transcript
              ),
              summary          = coalesce(${details.summary ?? null}, summary),
              structured_answers = coalesce(
                ${
                  details.structuredAnswers
                    ? JSON.stringify(details.structuredAnswers)
                    : null
                }::jsonb,
                structured_answers
              ),
              duration_seconds = coalesce(${details.durationSeconds}, duration_seconds),
              cost_credits     = coalesce(${details.costCredits}, cost_credits),
              ended_at         = ${nowEnded ? sql`coalesce(ended_at, now())` : sql`ended_at`}
            where id = ${voiceSessionId}
              and organization_id = ${actor.organizationId}
          `);
        },
      );

      if (nowEnded) {
        await recordCost(actor.organizationId, voiceSessionId);
        await onCallEnded(actor.organizationId, voiceSessionId);
      }

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'voice.session.reconciled',
        resourceType: 'voice_session',
        resourceId: voiceSessionId,
        metadata: {
          durationSeconds: details.durationSeconds ?? 0,
          reconciled: true,
        },
      });

      // Reload with joins so channel / names stay correct on the Calls desk.
      return withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => toSessionResult(await loadVoiceSession(tx, actor, voiceSessionId)),
      );
    },

    async endVoiceSession(actor, voiceSessionId) {
      // A live phone call is hung up at the carrier first: closing only our record would leave the line open and billing.
      if (hangUp) {
        const live = await withTenantContext(
          database.db,
          { organizationId: actor.organizationId, userId: actor.userId },
          (tx) =>
            tx.execute<{ call_id: string; phone_provider: string | null }>(sql`
              select vs.external_conversation_id as call_id, vs.provision_snapshot->>'phoneProvider' as phone_provider
              from voice_sessions vs join agent_sessions s on s.id = vs.session_id
              where vs.id = ${voiceSessionId} and vs.organization_id = ${actor.organizationId}
                and vs.status in ('pending', 'active') and vs.provider = 'own_loop' and not vs.is_test
                and s.channel = 'phone' and vs.external_conversation_id is not null
            `),
        );
        if (live[0]) {
          try {
            await hangUp.hangUp(live[0].call_id, live[0].phone_provider);
          } catch {
            throw new ApiError('service_unavailable', 'Could not hang up the call. Try again in a moment.');
          }
        }
      }
      const updated = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const existing = await loadVoiceSession(tx, actor, voiceSessionId);
          if (existing.status === 'ended' || existing.status === 'failed') {
            return existing;
          }
          const rows = await tx.execute<VoiceSessionRecord>(sql`
            update voice_sessions set
              -- A browser call that never connected did not happen: "Didn't connect", not a call on the list.
              status = case when status = 'pending' and provider = 'own_loop' then 'failed' else 'ended' end,
              failure_reason = case when status = 'pending' and provider = 'own_loop' then 'engine_error' else failure_reason end,
              ended_at = coalesce(ended_at, now())
            where id = ${voiceSessionId}
              and organization_id = ${actor.organizationId}
            returning id, organization_id, session_id, deployment_id, provider,
                      external_conversation_id, status,
                      transcript, summary, structured_answers,
                      duration_seconds, cost_credits::text,
                      started_at::text, ended_at::text, webhook_received_at::text, created_at::text,
                      job_id, candidate_id
          `);
          return rows[0] ?? existing;
        },
      );

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'voice.session.ended_by_user',
        resourceType: 'voice_session',
        resourceId: voiceSessionId,
        metadata: { status: updated.status },
      });

          // Pull transcript/summary from the voice provider when the screen ends.
      if (updated.external_conversation_id && updated.status !== 'failed') {
        try {
          return await service.reconcileVoiceSession(actor, voiceSessionId);
        } catch {
          return toSessionResult(updated);
        }
      }

      return toSessionResult(updated);
    },

    async getVoiceSessionRecording(actor, voiceSessionId) {
      const vs = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadVoiceSession(tx, actor, voiceSessionId),
      );
      if (vs.provider === 'own_loop') {
        const own = await recordings?.read(actor, voiceSessionId);
        if (!own) throw ApiError.notFound('Call recording');
        return own;
      }
      if (!vs.external_conversation_id) {
        throw ApiError.notFound('Call recording');
      }
      try {
        return await adapter.fetchConversationAudio(vs.external_conversation_id);
      } catch {
        throw ApiError.notFound('Call recording');
      }
    },

    async whyCannotCall(actor, jobId, candidateId, now) {
      try {
        await assertRealCallAllowed(actor, jobId, candidateId, now ?? new Date());
        return null;
      } catch (e) {
        if (e instanceof ApiError) return e.message;
        throw e;
      }
    },

    async hasVoiceSessionRecording(actor, voiceSessionId) {
      const vs = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadVoiceSession(tx, actor, voiceSessionId),
      );
      if (vs.provider === 'own_loop') return (await recordings?.has(actor, voiceSessionId)) ?? false;
      const id = vs.external_conversation_id;
      if (!id) return false;
      const known = recordingChecks.get(id);
      // A recording that exists keeps existing; a missing one may still be processing, so look again after a while.
      if (known && (known.has || Date.now() - known.at < 5 * 60_000)) return known.has;
      const has = await adapter.conversationHasAudio(id).catch(() => false);
      recordingChecks.set(id, { has, at: Date.now() });
      return has;
    },

    async handleWebhookEvent(organizationId, event) {
      // Find the voice session by external conversation ID (no tenant context:
      // the webhook does not know which org it belongs to — we look it up).
      if (!event.conversationId) return;

      // The webhook knows no organization: look the session up under the
      // conversation-id policy (0022), then write under that session's org.
      const conversationId = event.conversationId;
      const rows = await withConversationLookupContext(database.db, conversationId, (tx) =>
        tx.execute<{ id: string; organization_id: string; status: string }>(sql`
          select id, organization_id, status
          from voice_sessions
          where external_conversation_id = ${conversationId}
          limit 1
        `),
      );
      const vs = rows[0];
      if (!vs) return; // Unknown conversation — ignore.

      const targetOrgId = organizationId ?? vs.organization_id;
      if (vs.organization_id !== targetOrgId) return; // Org mismatch — ignore.

      const asOrg = <T>(fn: Parameters<typeof withTenantContext<T>>[2]) =>
        withTenantContext(
          database.db,
          { organizationId: vs.organization_id, userId: SYSTEM_ACTOR_ID },
          fn,
        );

      const endedTypes = new Set([
        'post_call_transcription',
        'conversation.ended',
        'call.ended',
        'conversation_ended',
      ]);
      const failedTypes = new Set(['call_initiation_failure']);
      const startedTypes = new Set([
        'conversation.started',
        'call.started',
        'conversation_started',
      ]);

      if (endedTypes.has(event.type)) {
        const details = extractWebhookConversationDetails(event.data);
        await asOrg((tx) => tx.execute(sql`
          update voice_sessions set
            status              = 'ended',
            ended_at            = coalesce(ended_at, now()),
            webhook_received_at = now(),
            transcript          = coalesce(
              ${details.transcript ? JSON.stringify(details.transcript) : null}::jsonb,
              transcript
            ),
            summary             = coalesce(${details.summary}, summary),
            structured_answers  = coalesce(
              ${
                details.structuredAnswers
                  ? JSON.stringify(details.structuredAnswers)
                  : null
              }::jsonb,
              structured_answers
            ),
            duration_seconds    = coalesce(${details.durationSeconds}, duration_seconds),
            cost_credits        = coalesce(${details.costCredits}, cost_credits)
          where id = ${vs.id}
            and organization_id = ${vs.organization_id}
        `));
        await recordCost(vs.organization_id, vs.id);
        await onCallEnded(vs.organization_id, vs.id);
        await audit.record({
          organizationId: vs.organization_id,
          actorUserId: null,
          eventType: 'voice.session.webhook_ended',
          resourceType: 'voice_session',
          resourceId: vs.id,
          metadata: {
            conversationId: event.conversationId,
            eventType: event.type,
            hasTranscript: Boolean(details.transcript),
          },
        });
        return;
      }

      if (failedTypes.has(event.type)) {
        const data =
          event.data && typeof event.data === 'object'
            ? (event.data as Record<string, unknown>)
            : {};
        // The reasons that mean the person was not reached; the rest stay unrecorded as before.
        const said = String(data['failure_reason'] ?? '');
        const notReached = ['no_answer', 'busy', 'voicemail', 'network'].includes(said) ? said : null;
        const failed = await asOrg((tx) => tx.execute<{ id: string }>(sql`
          update voice_sessions set
            status              = 'failed',
            failure_reason      = coalesce(failure_reason, ${notReached}),
            ended_at            = coalesce(ended_at, now()),
            webhook_received_at = now()
          where id = ${vs.id}
            and organization_id = ${vs.organization_id}
            and status <> 'ended'
          returning id
        `));
        // Same end-of-call work as every other path: the event, and calling again when nobody picked up.
        if (failed.length > 0) await onCallEnded(vs.organization_id, vs.id);
        await audit.record({
          organizationId: vs.organization_id,
          actorUserId: null,
          eventType: 'voice.session.webhook_failed',
          resourceType: 'voice_session',
          resourceId: vs.id,
          metadata: {
            conversationId: event.conversationId,
            failureReason: String(data['failure_reason'] ?? 'unknown'),
          },
        });
        return;
      }

      if (startedTypes.has(event.type)) {
        await asOrg((tx) => tx.execute(sql`
          update voice_sessions set
            status              = 'active',
            webhook_received_at = now()
          where id = ${vs.id}
            and organization_id = ${vs.organization_id}
            and status = 'pending'
        `));
        return;
      }

      await audit.record({
        organizationId: vs.organization_id,
        actorUserId: null,
        eventType: 'voice.session.webhook_ignored',
        resourceType: 'voice_session',
        resourceId: vs.id,
        metadata: {
          conversationId: event.conversationId,
          eventType: event.type || 'unknown',
        },
      });
    },
  };

  return service;
}

/** Pull transcript / summary / answers from a post_call_transcription data blob. */
function extractWebhookConversationDetails(data: unknown): {
  transcript: ReadonlyArray<{ role: string; message: string }> | null;
  summary: string | null;
  structuredAnswers: Record<string, unknown> | null;
  durationSeconds: number | null;
  costCredits: number | null;
} {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      transcript: null,
      summary: null,
      structuredAnswers: null,
      durationSeconds: null,
      costCredits: null,
    };
  }
  const r = data as Record<string, unknown>;
  const meta = (r['metadata'] as Record<string, unknown> | undefined) ?? {};
  const analysis = (r['analysis'] as Record<string, unknown> | undefined) ?? {};

  const turns: { role: string; message: string }[] = [];
  const transcript = (r['transcript'] ?? r['turns']) as unknown[] | undefined;
  if (Array.isArray(transcript)) {
    for (const t of transcript) {
      if (!t || typeof t !== 'object') continue;
      const turn = t as Record<string, unknown>;
      turns.push({
        role: String(turn['role'] ?? turn['speaker'] ?? 'agent'),
        message: String(turn['message'] ?? turn['text'] ?? ''),
      });
    }
  }

  const structuredAnswers: Record<string, unknown> = {};
  const rawCollection = analysis['data_collection_results'];
  if (rawCollection && typeof rawCollection === 'object' && !Array.isArray(rawCollection)) {
    for (const [key, value] of Object.entries(rawCollection as Record<string, unknown>)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const entry = value as Record<string, unknown>;
        structuredAnswers[key] =
          entry['value'] ?? entry['answer'] ?? entry['result'] ?? value;
      } else {
        structuredAnswers[key] = value;
      }
    }
  }

  const durationSeconds =
    typeof meta['call_duration_secs'] === 'number'
      ? Math.round(meta['call_duration_secs'] as number)
      : typeof r['call_duration_secs'] === 'number'
        ? Math.round(r['call_duration_secs'] as number)
        : null;
  const costCredits =
    typeof meta['cost'] === 'number'
      ? (meta['cost'] as number)
      : typeof r['cost'] === 'number'
        ? (r['cost'] as number)
        : null;
  const summary =
    typeof analysis['transcript_summary'] === 'string'
      ? (analysis['transcript_summary'] as string)
      : typeof r['summary'] === 'string'
        ? (r['summary'] as string)
        : null;

  return {
    transcript: turns.length > 0 ? turns : null,
    summary,
    structuredAnswers:
      Object.keys(structuredAnswers).length > 0 ? structuredAnswers : null,
    durationSeconds,
    costCredits,
  };
}
