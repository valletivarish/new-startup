/**
 * Calls for any agent about any subject (ADR-011, ADR-012, ADR-013).
 *
 *   dial          one agent to one contact on the phone. Session rows, frozen plan, the gate, limits,
 *                 minutes and the one-live-call-per-person rule are all settled here; then telephony.placeCall.
 *   startBrowser  the same agent heard in the browser, with nobody behind it (a test; skips the gate and
 *                 minutes like startBrowserCall does for a job). Works on the draft when asked.
 *   answerIncoming  a call to a calling number assigned to an assistant: that assistant answers with its own greeting.
 *   request       the dashboard's Call button: a call_requests row and a queue job. The queue worker's
 *                 place() calls dial() above, so the gate runs again just before the carrier.
 *
 * Recruitment keeps its own path (startOutboundPhoneCall); both reach the same tables.
 */

import { randomUUID } from 'node:crypto';
import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';

import { AgentConfiguration } from '../agents/configuration.js';
import type { AuditService } from '../audit/audit.service.js';
import type { Env } from '../config.js';
import { claimPerson, isOnCall } from '../campaigns/person-claim.js';
import { contactTarget } from '../contacts/call-targets.js';
import type { AgentCalls, CallActor, CallGate, CallPurpose, CampaignDial } from '../contacts/types.js';
import type { CreditsService } from '../credits/credits.service.js';
import { ApiError } from '../errors.js';
import { resolveVoice, resolveVoiceStyle, voiceSpeaker } from '../hiring/voice.js';
import { gateRefusal } from '../integrations/call-gate.js';
import { assertCampaignLimitsLocked, assertPracticeAtOnceLocked, assertWithinLimits, assertWithinLimitsLocked, assertWithinTestLimits } from '../integrations/call-limits.js';
import { callingWindow } from '../integrations/calling-hours.js';
import { callBackAt, callbackTime } from '../integrations/follow-ups.js';
import type { JobQueue } from '../jobs/queue.js';
import { documentsForCall } from '../knowledge/look-up.js';
import { assistantSourceIds } from '../knowledge/sources-for.js';
import { llmConfig } from '../llm/registry.js';
import { localizeGreeting } from '../providers/own-loop/call-language.js';
import { browserStreamUrl, callVoice } from '../providers/own-loop/call-voice.js';
import { buildVoiceProvisionSnapshot } from '../providers/elevenlabs/provision-snapshot.js';
import type { Telephony } from '../telephony/index.js';
import type { PhoneProviderId } from '../telephony/phone-provider.js';
import type { Handover } from '../telephony/handover.js';
import type { NumberRulesService } from '../telephony/number-rules.js';
import { compilePlan, type AssistantPlan } from './compile-plan.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

export interface AgentCallsService extends AgentCalls {
  startBrowser(
    actor: CallActor,
    agentId: string,
    options?: { version?: 'published' | 'draft' },
  ): Promise<{ voiceSessionId: string; callId: string; streamUrl: string }>;
  /** Queue a call to one contact. Refused at once when the gate says it can never go out. */
  request(
    actor: CallActor,
    agentId: string,
    contactId: string,
    opts?: { notBefore?: Date | null; api?: ApiCallRequest },
  ): Promise<{ id: string; status: 'queued' | 'scheduled'; notBefore: string | null }>;
  /**
   * A person asked on an assistant's call to be rung back: queued as a call request for that contact, through the same
   * gate as any call. Null when the call has nobody to ring (a practice call) or its assistant is not live.
   * `notBefore` is the time they named.
   */
  callBack(
    organizationId: string,
    voiceSessionId: string,
    notBefore: Date | null,
  ): Promise<{ id: string; status: 'queued' | 'scheduled'; notBefore: string | null } | null>;
  /**
   * 'answered': a session now waits under call.callId for the media stream. 'refused': the number is an assistant's but
   * it cannot answer (not published, no minutes left): the caller hears the short message. 'paused': the membership is
   * paused. null: not an assistant's number, so the older incoming paths decide.
   */
  answerIncoming(call: IncomingAssistantCall): Promise<'answered' | 'refused' | 'paused' | null>;
}

/** What POST /v1/calls adds to a request: the key behind it, practice or live, and what it sent along. */
export interface ApiCallRequest {
  keyId: string | null;
  practice: boolean;
  variables?: Record<string, string> | undefined;
  metadata?: Record<string, string> | undefined;
}

/** A call that rang a calling number (digits, country code first). */
export interface IncomingAssistantCall {
  provider: string;
  callId: string;
  callerPhone: string;
  calledNumber: string;
}

export interface AgentCallsDeps {
  database: Database;
  env: Env;
  gate: CallGate;
  telephony: Pick<Telephony, 'placeCall' | 'isConfigured'> | null;
  credits?: Pick<CreditsService, 'reserve' | 'maxCallSeconds' | 'assertCanDial' | 'assertTestMinutesLeft'>;
  audit: Pick<AuditService, 'record'>;
  queue: Pick<JobQueue, 'enqueueCall'> | null;
  now?: () => Date;
  /**
   * The practice line (a campaign in a workspace with no calling line, switch T9): the voice service plays a call
   * under `callId` with nobody's phone ringing. Unwired: a practice campaign call fails, it never pretends.
   */
  practiceLine?: (callId: string, language: string) => Promise<void>;
  /** An incoming call: which rule of the number answers it (04 F5). Unwired: the number's own assistant always answers. */
  rules?: Pick<NumberRulesService, 'resolve'>;
  /** A rule that passes the call to a person (04 F6). Only reached while hand-over is on. */
  handover?: Pick<Handover, 'request'>;
  /** An incoming call began: tells the endpoints that chose `call.started`. Must not throw. */
  onStarted?: (organizationId: string, voiceSessionId: string) => Promise<void>;
}

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

interface Loaded {
  agent: { id: string; status: string; name: string };
  versionId: string;
  config: AgentConfiguration;
  company: string;
  defaultVoice: string | null;
  sourceIds: string[];
}

export function createAgentCallsService(deps: AgentCallsDeps): AgentCallsService {
  const { database, env, gate } = deps;
  const now = deps.now ?? (() => new Date());
  const tenant = <T>(a: CallActor, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);

  async function load(actor: CallActor, agentId: string, which: 'published' | 'draft', versionId?: string | null): Promise<Loaded> {
    return tenant(actor, async (tx) => {
      const agents = await tx.execute<{
        id: string; status: string; name: string; current_version_id: string | null; company: string; default_voice: string | null;
      }>(sql`
        select a.id, a.status, a.name, a.current_version_id, o.name as company, o.default_voice_id as default_voice
        from agents a join organizations o on o.id = a.organization_id
        where a.id = ${agentId} and a.organization_id = ${actor.organizationId}
      `);
      const agent = agents[0];
      if (!agent) throw ApiError.notFound('Agent');
      const versions =
        which === 'draft'
          ? await tx.execute<{ id: string; configuration: unknown }>(sql`
              select id, configuration from agent_versions
              where agent_id = ${agentId} and organization_id = ${actor.organizationId} and status = 'draft'`)
          : agent.status === 'published' && agent.current_version_id
            ? await tx.execute<{ id: string; configuration: unknown }>(sql`
                select id, configuration from agent_versions
                where id = ${versionId ?? agent.current_version_id} and agent_id = ${agentId} and organization_id = ${actor.organizationId}`)
            : [];
      const version = versions[0];
      if (!version) {
        throw new ApiError('conflict', which === 'draft' ? 'This assistant has no draft to test.' : 'Publish this assistant before it makes calls.', undefined, which === 'draft' ? undefined : { reason: 'agent_not_published' });
      }
      const parsed = AgentConfiguration.safeParse(version.configuration);
      if (!parsed.success) throw ApiError.conflict('This assistant\'s settings are not complete. Open it and save it again.');
      const config = parsed.data;

      // Company information, in the assistant's order: what its settings name, what is attached to it, what the company filed (I7).
      const sourceIds = await assistantSourceIds(tx, actor.organizationId, agentId, config.knowledge.map((k) => k.knowledgeSourceId));
      return {
        agent: { id: agent.id, status: agent.status, name: agent.name },
        versionId: version.id,
        config,
        company: agent.company.trim(),
        defaultVoice: agent.default_voice,
        sourceIds,
      };
    });
  }

  /** The plan for one call, frozen as a voice session's snapshot. */
  async function freeze(
    actor: CallActor,
    loaded: Loaded,
    contact: { name: string; language: string | null; fields: Record<string, unknown> } | null,
    /** A call back asked for on this call will be placed: only when a contact is behind it. */
    canCallBack: boolean,
    contactId: string | null = null,
    details?: Record<string, string>,
  ) {
    // On a repeat call the assistant is told what came of the last one, as information (E7).
    const lastCall = contactId
      ? (
          await tenant(actor, (tx) =>
            tx.execute<{ ended_at: string; outcome: string | null; summary: string | null }>(sql`
              select ended_at::text, outcome, summary from voice_sessions
              where organization_id = ${actor.organizationId} and contact_id = ${contactId} and not is_test
                and status = 'ended' and ended_at is not null and (outcome is not null or summary is not null)
              order by ended_at desc limit 1`),
          )
        )[0]
      : undefined;
    // Small documents ride in the prompt; larger ones are looked up during the call (never pasted).
    const documents = await tenant(actor, (tx) => documentsForCall(tx, actor.organizationId, loaded.sourceIds));
    const plan = compilePlan({
      config: loaded.config,
      contact,
      company: loaded.company,
      documents: documents.inline,
      ...(details && Object.keys(details).length > 0 ? { details } : {}),
      ...(lastCall ? { lastCall: { at: new Date(lastCall.ended_at), outcome: lastCall.outcome, summary: lastCall.summary } } : {}),
      ...(documents.lookUp ? { lookUp: { language: documents.language } } : {}),
      canCallBack,
    });

    const persona = resolveVoice(plan.voice, loaded.defaultVoice);
    const { engine, ...voice } = callVoice(plan.language, persona);
    const speaker = voiceSpeaker(persona);
    // The opening in the call language; null (the English line) when the translation fails.
    const localized = plan.language === 'en' ? null : await localizeGreeting(plan.firstMessage, plan.language, llmConfig(env), speaker);
    // The company's own last line, in the call language too: spoken if the model hangs up without a goodbye.
    const closingLocalized =
      plan.language === 'en' || !plan.closing ? null : await localizeGreeting(plan.closing, plan.language, llmConfig(env), speaker);

    const snapshot = {
      ...buildVoiceProvisionSnapshot({
        jobId: null,
        agentId: loaded.agent.id,
        agentVersionId: loaded.versionId,
        usedJobScreening: false,
        evaluationCriteria: plan.questions,
        screeningLanguage: plan.language,
        knowledgeSourceIds: loaded.sourceIds,
        agentPrompt: plan.prompt,
        firstMessage: plan.firstMessage,
        ...(localized ? { firstMessageLocalized: localized } : {}),
        ...voice,
        transferPhones: [],
        voiceStyle: resolveVoiceStyle(plan.style),
        speaker,
      }),
      kind: plan.kind,
      closing: plan.closing,
      ...(closingLocalized ? { closingLocalized } : {}),
      pace: plan.pace,
      canCallBack: plan.canCallBack,
      // Every field with its type: the results are read back against these after the call.
      fields: loaded.config.fields,
      outcomes: plan.outcomes,
      fallback: plan.fallback,
      tools: plan.tools,
      // Who pass_to_person rings: only on assistants that pass calls on, so other calls keep their snapshot as it was.
      ...(plan.handover ? { handover: plan.handover } : {}),
      // The web actions this call may run, pinned with the published version (actions/pin.ts).
      ...(plan.actions.length > 0 ? { actions: plan.actions } : {}),
      callPurpose: plan.callPurpose,
    };
    return { plan, engine, snapshot };
  }

  /** The session rows for one call; the company's minutes are checked in the same transaction. */
  async function openSession(
    actor: CallActor,
    loaded: Loaded,
    frozen: Awaited<ReturnType<typeof freeze>>,
    opts: { contactId: string | null; isTest: boolean; at: Date; inbound?: boolean; campaign?: CampaignDial },
  ) {
    return tenant(actor, async (tx) => {
      // Locks the company row: parallel dials take turns on the minutes check and the live-call check below.
      if (!opts.isTest) await deps.credits?.reserve(tx, actor.organizationId, opts.at);
      // The company's limits and the platform-wide cap, counted under the lock: the look in dial() is only a quick early refusal.
      // Incoming calls are not held back by the outgoing limits: the incoming guard already limits each caller.
      if (!opts.isTest && !opts.inbound) await assertWithinLimitsLocked(tx, actor.organizationId, opts.at, env.PLATFORM_MAX_CONCURRENT_CALLS);
      const workspaceSeconds = deps.credits ? await deps.credits.maxCallSeconds(tx, actor.organizationId) : env.VOICE_MAX_CALL_SECONDS;
      // The assistant's own length, never above the workspace's longest call (lowering the workspace lowers it too).
      // Practice runs on the free minutes, then on the company's own (06 O2); with neither left it is refused here, under the lock.
      const practiceSeconds = opts.isTest ? await deps.credits?.assertTestMinutesLeft(tx, actor.organizationId) : undefined;
      const maxCallSeconds = Math.max(1, Math.min(workspaceSeconds, frozen.plan.maxCallSeconds ?? workspaceSeconds, practiceSeconds ?? workspaceSeconds));
      const campaign = opts.campaign;
      if (campaign) {
        // A real call took the company lock above; a practice one takes it here, so the checks below are counted in turn.
        await tx.execute(sql`select 1 from organizations where id = ${actor.organizationId} for update`);
        await assertCampaignLimitsLocked(tx, campaign, opts.at);
        if (opts.isTest) await assertPracticeAtOnceLocked(tx, actor.organizationId, opts.at);
      }
      if (opts.contactId) {
        // One person, one call: claimed under the same lock as the limits. A campaign waits for its turn; a person's own call is refused.
        const claim = await claimPerson(tx, {
          organizationId: actor.organizationId,
          contactId: opts.contactId,
          kind: !campaign ? 'hand' : campaign.callback ? 'callback' : 'campaign',
          ...(campaign ? { campaign: { id: campaign.id, startedAt: campaign.startedAt } } : {}),
          now: opts.at,
          practice: opts.isTest,
          ...(campaign?.gapMs ? { gapMs: campaign.gapMs } : {}),
        });
        if (!claim.ok) {
          if (!campaign) throw ApiError.conflict('On a call now. This person is already on a call. Wait for it to finish, or end it on Calls.');
          throw new ApiError('call_limit_reached', 'This person cannot be called yet.', undefined, { resetsAt: claim.until.toISOString(), waitReason: claim.reason });
        }
      }
      const sessions = await tx.execute<{ id: string }>(sql`
        insert into agent_sessions (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
        values (${actor.organizationId}, ${loaded.agent.id}, ${loaded.versionId}, 'phone', (select id from users where id = ${actor.userId}))
        returning id`);
      const snapshot = JSON.stringify({ ...frozen.snapshot, maxCallSeconds });
      const rows = await tx.execute<{ id: string }>(sql`
        insert into voice_sessions
          (organization_id, session_id, provider, engine, status, contact_id, provision_snapshot, is_test, campaign_id, started_at)
        values (${actor.organizationId}, ${sessions[0]!.id}, 'own_loop', ${frozen.engine}, 'pending',
                ${opts.contactId}, ${snapshot}::jsonb, ${opts.isTest}, ${campaign?.id ?? null}, ${opts.at.toISOString()}::timestamptz)
        returning id`);
      return { voiceSessionId: rows[0]!.id, maxCallSeconds };
    });
  }

  const fail = (actor: CallActor, voiceSessionId: string, refused = false) =>
    tenant(actor, (tx) =>
      tx.execute(sql`
        update voice_sessions set status = 'failed', failure_reason = 'engine_error', ended_at = now(),
          -- A dial the carrier refused rang nobody: it is no call, and uses nothing of the day's allowance (calls-list.ts callsBase).
          provision_snapshot = case when ${refused} then coalesce(provision_snapshot, '{}'::jsonb) || '{"dialRefused": true}'::jsonb else provision_snapshot end
        where id = ${voiceSessionId} and organization_id = ${actor.organizationId}`),
    );

  /** `streamComes`: a browser practice call stays pending until its stream asks for the plan (own-loop getCallPlan), so one that never connects is not counted or shown. */
  const goLive = (actor: CallActor, voiceSessionId: string, callId: string, placed: Record<string, unknown>, streamComes = false) =>
    tenant(actor, (tx) =>
      tx.execute(sql`
        update voice_sessions set status = case when ${streamComes} then status else 'active' end, external_conversation_id = ${callId},
          provision_snapshot = coalesce(provision_snapshot, '{}'::jsonb) || ${JSON.stringify(placed)}::jsonb
        where id = ${voiceSessionId} and organization_id = ${actor.organizationId}`),
    );

  async function loadContact(actor: CallActor, contactId: string, purpose: CallPurpose) {
    const rows = await tenant(actor, (tx) =>
      tx.execute<{ id: string; name: string; phone: string; language: string | null; fields: Record<string, unknown> }>(sql`
        select c.id, c.name, c.phone, c.language, c.fields
        from contacts c where c.id = ${contactId} and c.organization_id = ${actor.organizationId}`),
    );
    const target = await tenant(actor, (tx) => contactTarget(tx, actor.organizationId, contactId, purpose));
    if (!rows[0] || !target) throw ApiError.notFound('Contact');
    // The Sample job's person is not real: nothing phones it, as on every other real-call path.
    const sample = await tenant(actor, (tx) =>
      tx.execute(sql`
        select 1 from candidates c join jobs j on j.id = c.job_id
        where c.contact_id = ${contactId} and c.organization_id = ${actor.organizationId} and j.is_sample limit 1`),
    );
    if (sample.length > 0) throw ApiError.conflict('This is the sample person from the sample job. It never phones anyone.');
    return { ...rows[0], consentedAt: target.consentedAt };
  }

  /** The gate, as an error a person can read. `resetsAt` lets the queue hold a call that only waits for calling hours. */
  async function passGate(actor: CallActor, contact: Awaited<ReturnType<typeof loadContact>>, purpose: CallPurpose, at: Date) {
    const answer = await gate.check(actor, { phone: contact.phone, purpose, consentedAt: contact.consentedAt, at });
    if (answer.ok) return;
    const refusal = gateRefusal(answer);
    // resetsAt lets the queue hold a call that only waits for calling hours.
    throw new ApiError(refusal.code, refusal.message, refusal.fields, {
      ...refusal.details,
      ...(answer.until ? { resetsAt: answer.until.toISOString() } : {}),
    });
  }

  /** A calling number of this company that can carry the call: active, and answered by this assistant or by none yet. */
  async function ownLine(actor: CallActor, numberId: string, agentId: string): Promise<{ from: string; provider: PhoneProviderId }> {
    const rows = await tenant(actor, (tx) =>
      tx.execute<{ number: string; provider: PhoneProviderId; agent_id: string | null }>(sql`
        select number, provider, agent_id from calling_numbers
        where id = ${numberId} and organization_id = ${actor.organizationId} and status = 'active'`),
    );
    const n = rows[0];
    // A call back to a number another assistant answers would reach the wrong assistant (F12).
    if (!n || (n.agent_id && n.agent_id !== agentId)) {
      throw new ApiError('service_unavailable', 'This campaign’s calling number is not available. Choose another in the campaign’s settings.');
    }
    return { from: `+${n.number}`, provider: n.provider };
  }

  const purposeOf = (config: AgentConfiguration, asked: CallPurpose): CallPurpose =>
    config.callPurpose === 'promotional' ? 'promotional' : asked;

  return {
    async dial(actor, call) {
      const at = call.now ?? now();
      const campaign = call.campaign;
      // A practice call (a campaign with no calling line, switch T9) goes to the practice line: nobody's phone rings.
      const practice = campaign?.practice === true || call.practice === true;
      if (!env.VOICE_OWN_LOOP_ENABLED) throw ApiError.conflict('Calls need the voice service, which is off on this deployment.');
      if (practice ? !deps.practiceLine : !deps.telephony?.isConfigured()) {
        throw ApiError.conflict(
          practice
            ? 'The practice line is not connected on this deployment.'
            : 'Live phone calling is not connected for this company yet. Test the assistant in the browser for now.',
        );
      }
      // A campaign calls with the version saved at Start, not whatever was published since.
      const loaded = await load(actor, call.agentId, 'published', campaign?.agentVersionId);
      // A promotional agent is never dialled as a service call.
      const purpose = purposeOf(loaded.config, call.purpose);
      const contact = await loadContact(actor, call.contactId, purpose);
      await passGate(actor, contact, purpose, at);
      if (!practice) await assertWithinLimits(database, actor.organizationId, at);
      if (!practice) await deps.credits?.assertCanDial(actor.organizationId, at);
      // The campaign's own line, when it names one: an active number of this company, answered by this assistant (or none yet).
      const line = !practice && campaign?.callingNumberId ? await ownLine(actor, campaign.callingNumberId, call.agentId) : null;

      const frozen = await freeze(actor, loaded, { name: contact.name, language: contact.language, fields: contact.fields }, true, contact.id, campaign?.details ?? call.details);
      const { voiceSessionId, maxCallSeconds } = await openSession(actor, loaded, frozen, { contactId: contact.id, isTest: practice, at, ...(campaign ? { campaign } : {}) });
      let askedCarrier = false;
      try {
        // An opt-out can arrive while the plan was being prepared: ask again just before the carrier.
        await passGate(actor, await loadContact(actor, call.contactId, purpose), purpose, now());
        askedCarrier = true;
        if (practice) {
          const callId = `test-${randomUUID()}`;
          await goLive(actor, voiceSessionId, callId, {});
          await deps.practiceLine!(callId, frozen.plan.language);
        } else {
          const placed = await deps.telephony!.placeCall(contact.phone, maxCallSeconds + 60, voiceSessionId, undefined, line ?? undefined);
          await goLive(actor, voiceSessionId, placed.callId, { phoneProvider: placed.provider, callerNumber: placed.from });
        }
      } catch (err) {
        await fail(actor, voiceSessionId, !askedCarrier || (err instanceof ApiError && err.code === 'phone_line_unavailable'));
        throw err;
      }
      await deps.audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.call.started',
        resourceType: 'voice_session',
        resourceId: voiceSessionId,
        metadata: { agentId: call.agentId, contactId: call.contactId, purpose, ...(campaign ? { campaignId: campaign.id } : {}) },
      });
      return { voiceSessionId };
    },

    async startBrowser(actor, agentId, options = {}) {
      if (!env.VOICE_OWN_LOOP_ENABLED) throw ApiError.conflict('Practice calls are not available for your company yet.');
      const at = now();
      await assertWithinTestLimits(database, actor.organizationId, at);
      const loaded = await load(actor, agentId, options.version ?? 'published');
      const frozen = await freeze(actor, loaded, null, false);
      const { voiceSessionId } = await openSession(actor, loaded, frozen, { contactId: null, isTest: true, at });
      const callId = `test-${randomUUID()}`;
      await goLive(actor, voiceSessionId, callId, {}, true);
      await deps.audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.test_call.started',
        resourceType: 'voice_session',
        resourceId: voiceSessionId,
        metadata: { agentId, version: options.version ?? 'published' },
      });
      // The unguessable test call id is the only key: the plan is served once, within the plan window.
      return { voiceSessionId, callId, streamUrl: browserStreamUrl(env) };
    },

    async request(actor, agentId, contactId, opts = {}) {
      const at = now();
      const loaded = await load(actor, agentId, 'published');
      const purpose = purposeOf(loaded.config, 'service');
      const contact = await loadContact(actor, contactId, purpose);
      const api = opts.api;
      // A person's own call never goes over one already live, from this app or the API (the dial checks again under the lock).
      if (await tenant(actor, (tx) => isOnCall(tx, actor.organizationId, contactId))) {
        throw ApiError.conflict('On a call now. This person is already on a call. Wait for it to finish, or end it on Calls.');
      }
      const answer = await gate.check(actor, { phone: contact.phone, purpose, consentedAt: contact.consentedAt, at });
      // Only "never" is refused now; a call that waits for calling hours is queued for then.
      if (!answer.ok && !answer.until) throw gateRefusal(answer);
      // Then what only a live API call needs now (05 4.4 "A refused call"): limits, a phone line, minutes.
      // The company's daily and at-once limits (practice: the practice limits) are an answer now, not only when the call is dialled.
      if (api) await (api.practice ? assertWithinTestLimits : assertWithinLimits)(database, actor.organizationId, at);
      if (api && !api.practice) {
        // A live call from the API is refused now, with a reason the developer can act on (05 4.4 "A refused call").
        if (!deps.telephony?.isConfigured()) {
          throw new ApiError('conflict', 'Live phone calling is not connected for this company yet. Use a practice key to try calls.', undefined, { reason: 'no_line' });
        }
        try {
          await deps.credits?.assertCanDial(actor.organizationId, at);
        } catch (err) {
          if (err instanceof ApiError && (err.code === 'out_of_minutes' || err.code === 'membership_paused')) {
            throw new ApiError('conflict', err.message, undefined, { reason: err.code });
          }
          throw err;
        }
      }
      const hours = !answer.ok ? answer.until! : null;
      // The person's own time, when it is later than the calling hours would allow.
      const wanted = opts.notBefore && opts.notBefore.getTime() > at.getTime() ? opts.notBefore : null;
      const until = hours && wanted ? (hours.getTime() > wanted.getTime() ? hours : wanted) : (hours ?? wanted);
      const row = await tenant(actor, async (tx) => {
        // The same person asked twice for the same assistant (a double click, two teammates) is one call, not two.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${agentId}:${contactId}`}))`);
        const open = await tx.execute<{ id: string; status: string; not_before: Date | null }>(sql`
          select id, status, not_before from call_requests
          where organization_id = ${actor.organizationId} and agent_id = ${agentId} and contact_id = ${contactId}
            and status in ('queued', 'scheduled') limit 1`);
        if (open[0]) return { ...open[0], existing: true };
        const rows = await tx.execute<{ id: string }>(sql`
          insert into call_requests
            (organization_id, agent_id, contact_id, purpose, source, is_test, status, not_before, requested_by_user_id,
             created_by_key_id, variables, metadata)
          values (${actor.organizationId}, ${agentId}, ${contactId}, ${purpose}, ${api ? 'api' : 'dashboard'}, ${api?.practice ?? false},
                  ${until ? 'scheduled' : 'queued'}, ${until?.toISOString() ?? null},
                  (select id from users where id = ${actor.userId}),
                  ${api?.keyId ?? null}::uuid, ${api?.variables ? JSON.stringify(api.variables) : null}::jsonb,
                  ${api?.metadata ? JSON.stringify(api.metadata) : null}::jsonb)
          returning id`);
        return { ...rows[0]!, existing: false };
      });
      if (row.existing) {
        const st = row as { status: string; not_before: Date | null };
        return { id: row.id, status: st.status as 'queued' | 'scheduled', notBefore: st.not_before ? new Date(st.not_before).toISOString() : null };
      }
      try {
        await deps.queue?.enqueueCall({ organizationId: actor.organizationId, userId: actor.userId, callRequestId: row.id }, until ?? undefined);
      } catch {
        await tenant(actor, (tx) =>
          tx.execute(sql`update call_requests set status = 'failed', reason = 'enqueue_failed', updated_at = now()
                         where id = ${row.id} and organization_id = ${actor.organizationId}`),
        );
        throw new ApiError('service_unavailable', 'Could not queue the call. Retry shortly.');
      }
      await deps.audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.call.requested',
        resourceType: 'call_request',
        resourceId: row.id,
        metadata: { agentId, contactId, purpose },
      });
      return { id: row.id, status: until ? 'scheduled' : 'queued', notBefore: until?.toISOString() ?? null };
    },

    async answerIncoming(call) {
      const rows = await withoutTenantContext(database.db, (tx) =>
        tx.execute<{ number_status: string; number_org: string | null; number_agent: string | null }>(sql`
          select number_status, number_org, number_agent from calling_number_lookup(${call.calledNumber})`),
      );
      const line = rows[0];
      if (!line || line.number_status !== 'active' || !line.number_org || !line.number_agent) return null;
      const actor: CallActor = { organizationId: line.number_org, userId: SYSTEM_USER };
      try {
        const at = now();
        // The number's rules decide who answers: by day and time, by the list the caller is on. None matching keeps its own assistant.
        const picked = (await deps.rules?.resolve(line.number_org, call.calledNumber, call.callerPhone, at).catch(() => null)) ?? { kind: 'default' as const };
        const loaded = await load(actor, picked.kind === 'assistant' ? picked.agentId : line.number_agent, 'published');
        const frozen = await freeze(actor, loaded, null, false);
        const { voiceSessionId } = await openSession(actor, loaded, frozen, { contactId: null, isTest: false, at, inbound: true });
        // Left pending: the plan fetch makes it active when the stream opens. recordCallAgreement reads callerPhone after the call.
        await tenant(actor, (tx) =>
          tx.execute(sql`
            update voice_sessions set external_conversation_id = ${call.callId},
              provision_snapshot = coalesce(provision_snapshot, '{}'::jsonb) || ${JSON.stringify({
                direction: 'inbound',
                callerPhone: call.callerPhone,
                callerNumber: `+${call.calledNumber}`,
                answeredNumber: `+${call.calledNumber}`,
                phoneProvider: call.provider,
              })}::jsonb
            where id = ${voiceSessionId} and organization_id = ${actor.organizationId}`),
        );
        // ponytail: a rule that passes the call to a person opens the assistant first and then asks for the hand-over; the real line decides how it joins.
        if (picked.kind === 'person') void deps.handover?.request({ organizationId: actor.organizationId, voiceSessionId }, picked.to, 'straight').catch(() => undefined);
        await deps.onStarted?.(actor.organizationId, voiceSessionId).catch(() => undefined);
        return 'answered';
      } catch (e) {
        return e instanceof ApiError && e.code === 'membership_paused' ? 'paused' : 'refused';
      }
    },

    async callBack(organizationId, voiceSessionId, notBefore) {
      const actor = { organizationId, userId: SYSTEM_USER };
      const rows = await tenant(actor, (tx) =>
        tx.execute<{ agent_id: string | null; contact_id: string | null; is_test: boolean; campaign_id: string | null; time_zone: string | null }>(sql`
          select a.agent_id, vs.contact_id, vs.is_test, vs.campaign_id, ct.time_zone
          from voice_sessions vs join agent_sessions a on a.id = vs.session_id and a.organization_id = vs.organization_id
          left join contacts ct on ct.id = vs.contact_id and ct.organization_id = vs.organization_id
          where vs.id = ${voiceSessionId} and vs.organization_id = ${organizationId}`),
      );
      const row = rows[0];
      if (!row?.agent_id || !row.contact_id || row.is_test) return null;
      // A campaign's person is rung back by the campaign itself (campaigns/retries.ts), at the same time and through the
      // same gate: a second request here would be a call back and a campaign try for one call.
      if (row.campaign_id) {
        return { id: voiceSessionId, status: 'scheduled', notBefore: callbackTime(notBefore, now()).toISOString() };
      }
      // Placed at the time they named on their own clock, inside the company's calling hours; outside them it waits for the next opening (J8).
      const placeAt = notBefore ? callBackAt(notBefore, now(), await callingWindow(database, organizationId), row.time_zone) : null;
      return this.request(actor, row.agent_id, row.contact_id, { notBefore: placeAt });
    },
  };
}

export type { AssistantPlan };
