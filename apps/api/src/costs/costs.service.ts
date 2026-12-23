/**
 * Call cost ledger + platform-admin cost reporting.
 *
 * recordCallCost   one ledger row per voice session (idempotent upsert),
 *                  written under the session's own organization context.
 * admin*           cross-company reads/writes, ONLY under
 *                  withPlatformAdminContext after the caller's email was
 *                  checked against PLATFORM_ADMIN_EMAILS.
 */

import {
  sql,
  withPlatformAdminContext,
  withTenantContext,
  type Database,
  type TenantTransaction,
} from '@platform/db';
import type { Env } from '../config.js';
import { ApiError } from '../errors.js';
import { effectiveRates, priceCall, type CallUsage, type Rates, type VoiceEngine } from './pricing.js';
import { productOfKind } from '../credits/rating.js';
import type { TtsModel, VoicePersona } from '../hiring/jobs.service.js';

const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

/** Usage + quality metrics reported by the own loop for one call. */
export interface LoopUsage {
  sttSeconds?: number | null;
  llmInputTokens?: number | null;
  llmOutputTokens?: number | null;
  /** Of llmInputTokens, those served from the model's cache. */
  llmCachedInputTokens?: number | null;
  ttsCharacters?: number | null;
  /** Of ttsCharacters, those Chirp spoke after the Gemini voice failed. */
  ttsFallbackCharacters?: number | null;
  responseP50Ms?: number | null;
  responseP90Ms?: number | null;
  interruptions?: number | null;
}

export type CallOutcome =
  | 'completed'
  | 'short'
  | 'no_answer'
  | 'busy'
  | 'voicemail'
  | 'callback_requested'
  | 'failed';

export interface CostService {
  isPlatformAdmin(email: string | null | undefined): boolean;
  recordCallCost(
    organizationId: string,
    voiceSessionId: string,
    extra?: { usage?: LoopUsage; telephonyBilledInr?: number | null },
  ): Promise<void>;
  adminListServices(userId: string): Promise<ServiceRow[]>;
  adminUpdateService(
    userId: string,
    key: string,
    patch: { rateInr?: number; supplierRate?: number; status?: 'in_use' | 'testing' | 'off'; notes?: string | null },
  ): Promise<ServiceRow>;
  adminSummary(userId: string, monthStart: string): Promise<CostSummary>;
  adminListCalls(userId: string, limit: number): Promise<LedgerCall[]>;
  /** L10: the month's cost per workspace and per assistant, from the rates saved on each call, and against the suppliers' bills if given. */
  adminAssistantCosts(userId: string, monthStart: string, billedInr?: number): Promise<AssistantCosts>;
  adminListOrganizations(userId: string): Promise<{ id: string; name: string }[]>;
  adminRateCall(userId: string, voiceSessionId: string, rating: number, note: string | null): Promise<void>;
  /** Pick a job's engine — in the admin's own active workspace (tenant RLS applies). */
  setJobEngine(
    organizationId: string,
    userId: string,
    jobId: string,
    engine: VoiceEngine,
    voice?: { persona?: VoicePersona; ttsModel?: TtsModel },
  ): Promise<void>;
}

export interface ServiceRow {
  key: string;
  name: string;
  vendor: string;
  usedFor: string;
  billing: string;
  /** What one unit costs in rupees: a dollar price already converted by the usd_inr row. */
  rateInr: number;
  /** INR, or USD when the supplier sells in dollars (then supplierRate is its dollar price). */
  currency: 'INR' | 'USD';
  supplierRate: number | null;
  status: string;
  notes: string | null;
  updatedAt: string;
}

export interface ArmSummary {
  engine: string;
  calls: number;
  completedScreens: number;
  minutes: number;
  totalInr: number;
  costPerMinute: number | null;
  costPerCompletedScreen: number | null;
  medianResponseMs: number | null;
  completionRate: number | null;
  avgRating: number | null;
  ratedCalls: number;
}

export interface CostSummary {
  monthStart: string;
  /** The one rupee rate every dollar price uses. */
  usdInr: number;
  /** Model input tokens this month and how many of them came from the cache (does caching work?). */
  llmInputTokens: number;
  llmCachedInputTokens: number;
  services: { key: string; name: string; vendor: string; status: string; billing: string; spendInr: number }[];
  usageTotalInr: number;
  fixedTotalInr: number;
  arms: ArmSummary[];
}

export interface AssistantCosts {
  monthStart: string;
  workspaces: {
    organizationId: string;
    organizationName: string;
    calls: number;
    totalInr: number;
    assistants: { assistantId: string; name: string; calls: number; totalInr: number }[];
  }[];
  /** The sum of every call line of the month. */
  totalInr: number;
  /** Set when the suppliers' bills total was given: how far the ledger is from it, and whether that is over 5 percent of the bill. */
  bill: { billedInr: number; differenceInr: number; differencePercent: number | null; flagged: boolean } | null;
}

export interface LedgerCall {
  voiceSessionId: string;
  organizationName: string;
  engine: string | null;
  outcome: string;
  connectedSeconds: number | null;
  telephonyCost: number | null;
  sttCost: number | null;
  llmCost: number | null;
  ttsCost: number | null;
  agentCost: number | null;
  totalCost: number | null;
  telephonyBilled: boolean;
  responseP50Ms: number | null;
  interruptions: number | null;
  qualityRating: number | null;
  qualityNote: string | null;
  createdAt: string;
}

const num = (v: unknown): number | null =>
  v === null || v === undefined || v === '' ? null : Number(v);

/** A screen counts as completed when the candidate actually spoke and the call ran 20s+. */
export function callOutcome(row: {
  status: string;
  failure_reason: string | null;
  duration_seconds: number | null;
  transcript: unknown;
}): CallOutcome {
  if (row.failure_reason === 'no_answer') return 'no_answer';
  if (row.failure_reason === 'busy') return 'busy';
  if (row.failure_reason === 'voicemail') return 'voicemail';
  // They picked up and asked to be called later: not a completed screening.
  if (row.failure_reason === 'callback_requested') return 'callback_requested';
  if (row.status === 'failed') return 'failed';
  const userSpoke =
    Array.isArray(row.transcript) &&
    row.transcript.some(
      (t) =>
        t &&
        typeof t === 'object' &&
        String((t as Record<string, unknown>)['role']) === 'user' &&
        String((t as Record<string, unknown>)['message'] ?? '').trim().length > 0,
    );
  return userSpoke && (row.duration_seconds ?? 0) >= 20 ? 'completed' : 'short';
}

export async function loadRates(tx: TenantTransaction): Promise<Rates> {
  const rows = await tx.execute<{ key: string; rate_inr: string; currency: string; supplier_rate: string | null }>(sql`
    select key, rate_inr::text, currency, supplier_rate::text from cost_services
  `);
  return effectiveRates(
    rows.map((r) => ({ key: r.key, rateInr: Number(r.rate_inr), currency: r.currency, supplierRate: num(r.supplier_rate) })),
  );
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

export function createCostService(database: Database, env: Env): CostService {
  const admins = new Set(
    env.PLATFORM_ADMIN_EMAILS.split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );

  const asAdmin = <T>(userId: string, fn: (tx: TenantTransaction) => Promise<T>) =>
    withPlatformAdminContext(database.db, userId, fn);

  return {
    isPlatformAdmin(email) {
      return Boolean(email) && admins.has(email!.trim().toLowerCase());
    },

    async recordCallCost(organizationId, voiceSessionId, extra = {}) {
      await withTenantContext(
        database.db,
        { organizationId, userId: SYSTEM_ACTOR_ID },
        async (tx) => {
          const rows = await tx.execute<{
            status: string;
            engine: VoiceEngine;
            failure_reason: string | null;
            duration_seconds: number | null;
            cost_credits: string | null;
            transcript: unknown;
            job_id: string | null;
            candidate_id: string | null;
            channel: string | null;
            is_test: boolean;
            tts_model: string | null;
            stt_provider: string | null;
            carrier: string | null;
            llm_model: string | null;
            kind: string | null;
          }>(sql`
            select vs.status, vs.engine, vs.failure_reason, vs.duration_seconds,
                   vs.cost_credits::text, vs.transcript, vs.job_id, vs.candidate_id,
                   s.channel, vs.is_test, vs.provision_snapshot->>'ttsModel' as tts_model,
                   vs.provision_snapshot->>'sttProvider' as stt_provider,
                   vs.provision_snapshot->>'phoneProvider' as carrier,
                   vs.provision_snapshot->>'llmModel' as llm_model,
                   vs.provision_snapshot->>'kind' as kind
            from voice_sessions vs
            left join agent_sessions s on s.id = vs.session_id
            where vs.id = ${voiceSessionId} and vs.organization_id = ${organizationId}
          `);
          const vs = rows[0];
          if (!vs) return;

          const prevRows = await tx.execute<{
            stt_seconds: number | null;
            tts_characters: number | null;
            tts_fallback_characters: number | null;
            llm_input_tokens: string | null;
            llm_output_tokens: string | null;
            llm_cached_input_tokens: string | null;
            response_p50_ms: number | null;
            response_p90_ms: number | null;
            interruptions: number | null;
            telephony_cost: string | null;
            telephony_billed: boolean;
          }>(sql`
            select stt_seconds, tts_characters, tts_fallback_characters, llm_input_tokens::text, llm_output_tokens::text, llm_cached_input_tokens::text,
                   response_p50_ms, response_p90_ms, interruptions,
                   telephony_cost::text, telephony_billed
            from call_cost_ledger
            where voice_session_id = ${voiceSessionId} and organization_id = ${organizationId}
          `);
          const prev = prevRows[0];
          const u = extra.usage ?? {};
          const pick = <T>(a: T | null | undefined, b: T | null | undefined) =>
            a !== null && a !== undefined ? a : (b ?? null);

          const usage: CallUsage = {
            engine: vs.engine,
            callSeconds: vs.duration_seconds ?? 0,
            telephonyBilledInr: pick(
              extra.telephonyBilledInr,
              prev?.telephony_billed ? num(prev.telephony_cost) : null,
            ),
            sttSeconds: pick(u.sttSeconds, prev?.stt_seconds),
            llmInputTokens: pick(u.llmInputTokens, num(prev?.llm_input_tokens)),
            llmOutputTokens: pick(u.llmOutputTokens, num(prev?.llm_output_tokens)),
            ttsCharacters: pick(u.ttsCharacters, prev?.tts_characters),
            llmCachedInputTokens: pick(u.llmCachedInputTokens, num(prev?.llm_cached_input_tokens)),
            llmModel: vs.llm_model,
            carrier: vs.carrier,
            ttsFallbackCharacters: pick(u.ttsFallbackCharacters, prev?.tts_fallback_characters),
            ttsModel: vs.tts_model,
            sttProvider: vs.stt_provider,
            providerCredits: num(vs.cost_credits),
          };
          const rates = await loadRates(tx);
          const priced = priceCall(usage, rates);
          // Test-key calls are free: keep the usage, zero every cost.
          const price = vs.is_test
            ? { ...priced, telephony: 0, stt: 0, llm: 0, tts: 0, agent: 0, total: 0 }
            : priced;
          const outcome = callOutcome(vs);
          const rateCard = JSON.stringify(rates);

          await tx.execute(sql`
            insert into call_cost_ledger (
              organization_id, voice_session_id, use_case, channel, outcome, job_id, candidate_id,
              engine, connected_seconds, billed_telephony_seconds,
              stt_seconds, tts_characters, tts_fallback_characters, llm_input_tokens, llm_output_tokens, llm_cached_input_tokens,
              provider_reported_cost, provider_cost_unit,
              telephony_cost, stt_cost, tts_cost, llm_cost, agent_cost, total_cost,
              telephony_billed, response_p50_ms, response_p90_ms, interruptions, rate_card, stt_provider,
              llm_model, carrier
            ) values (
              ${organizationId}, ${voiceSessionId}, ${productOfKind(vs.kind)}, ${vs.channel ?? 'phone'}, ${outcome},
              ${vs.job_id}, ${vs.candidate_id},
              ${vs.engine}, ${vs.duration_seconds}, ${Math.ceil((vs.duration_seconds ?? 0) / 60) * 60},
              ${usage.sttSeconds ?? null}, ${usage.ttsCharacters ?? null}, ${usage.ttsFallbackCharacters ?? null},
              ${usage.llmInputTokens ?? null}, ${usage.llmOutputTokens ?? null},
              ${usage.llmCachedInputTokens ?? null},
              ${usage.providerCredits ?? null}, ${usage.providerCredits !== null ? 'elevenlabs_credits' : null},
              ${price.telephony}, ${price.stt}, ${price.tts}, ${price.llm}, ${price.agent}, ${price.total},
              ${price.telephonyBilled},
              ${pick(u.responseP50Ms, prev?.response_p50_ms)},
              ${pick(u.responseP90Ms, prev?.response_p90_ms)},
              ${pick(u.interruptions, prev?.interruptions)},
              ${rateCard},
              ${vs.engine === 'elevenlabs_agent' ? null : vs.stt_provider === 'google' ? 'google' : 'deepgram'},
              ${vs.engine === 'elevenlabs_agent' ? null : (vs.llm_model ?? null)},
              ${vs.carrier ?? null}
            )
            on conflict (voice_session_id) do update set
              outcome = excluded.outcome,
              engine = excluded.engine,
              connected_seconds = excluded.connected_seconds,
              billed_telephony_seconds = excluded.billed_telephony_seconds,
              stt_seconds = excluded.stt_seconds,
              tts_characters = excluded.tts_characters,
              tts_fallback_characters = excluded.tts_fallback_characters,
              llm_input_tokens = excluded.llm_input_tokens,
              llm_output_tokens = excluded.llm_output_tokens,
              llm_cached_input_tokens = excluded.llm_cached_input_tokens,
              provider_reported_cost = excluded.provider_reported_cost,
              provider_cost_unit = excluded.provider_cost_unit,
              telephony_cost = excluded.telephony_cost,
              stt_cost = excluded.stt_cost,
              tts_cost = excluded.tts_cost,
              llm_cost = excluded.llm_cost,
              agent_cost = excluded.agent_cost,
              total_cost = excluded.total_cost,
              telephony_billed = excluded.telephony_billed,
              response_p50_ms = excluded.response_p50_ms,
              response_p90_ms = excluded.response_p90_ms,
              interruptions = excluded.interruptions,
              rate_card = excluded.rate_card,
              stt_provider = excluded.stt_provider,
              llm_model = excluded.llm_model,
              carrier = excluded.carrier,
              updated_at = now()
          `);
        },
      );
    },

    async adminListServices(userId) {
      return asAdmin(userId, async (tx) => {
        const rows = await tx.execute<Record<string, string | null>>(sql`
          select ${SERVICE_COLUMNS} from cost_services
          order by billing = 'monthly_fixed', vendor, key
        `);
        return toServices(rows);
      });
    },

    async adminUpdateService(userId, key, patch) {
      return asAdmin(userId, async (tx) => {
        const found = await tx.execute<{ currency: string }>(sql`select currency from cost_services where key = ${key}`);
        if (!found[0]) throw ApiError.notFound('Service');
        // A price kept in dollars is changed in dollars; the rupee rate is its own row.
        if (found[0].currency === 'USD' && patch.rateInr !== undefined) {
          throw ApiError.validation([{ field: 'rateInr', message: 'This price is in dollars. Change supplierRate instead.' }]);
        }
        if (found[0].currency !== 'USD' && patch.supplierRate !== undefined) {
          throw ApiError.validation([{ field: 'supplierRate', message: 'This price is in rupees. Change rateInr instead.' }]);
        }
        await tx.execute(sql`
          update cost_services set
            rate_inr = coalesce(${patch.rateInr ?? null}::numeric, rate_inr),
            supplier_rate = coalesce(${patch.supplierRate ?? null}::numeric, supplier_rate),
            status = coalesce(${patch.status ?? null}, status),
            notes = ${patch.notes === undefined ? sql`notes` : patch.notes},
            updated_at = now()
          where key = ${key}
        `);
        const rows = await tx.execute<Record<string, string | null>>(sql`select ${SERVICE_COLUMNS} from cost_services`);
        return toServices(rows).find((x) => x.key === key)!;
      });
    },

    async adminSummary(userId, monthStart) {
      return asAdmin(userId, async (tx) => {
        const allServices = toServices(
          await tx.execute<Record<string, string | null>>(sql`select ${SERVICE_COLUMNS} from cost_services`),
        );
        const tokens = await tx.execute<{ i: string; c: string }>(sql`
          select coalesce(sum(llm_input_tokens), 0)::text as i, coalesce(sum(llm_cached_input_tokens), 0)::text as c
          from call_cost_ledger
          where created_at >= ${monthStart}::date and created_at < (${monthStart}::date + interval '1 month')
        `);
        const sums = await tx.execute<Record<string, string | null>>(sql`
          select
            coalesce(sum(telephony_cost) filter (where carrier = 'plivo'), 0)::text as telephony_plivo,
            coalesce(sum(telephony_cost) filter (where carrier is distinct from 'plivo'), 0)::text as telephony,
            coalesce(sum(stt_cost) filter (where stt_provider is distinct from 'google'), 0)::text as stt,
            coalesce(sum(stt_cost) filter (where stt_provider = 'google'), 0)::text as stt_google,
            coalesce(sum(llm_cost) filter (where llm_model is distinct from 'gemini-3.5-flash-lite'), 0)::text as llm,
            coalesce(sum(llm_cost) filter (where llm_model = 'gemini-3.5-flash-lite'), 0)::text as llm_lite,
            coalesce(sum(tts_cost) filter (where engine = 'own_loop_elevenlabs_voice'), 0)::text as tts_el,
            coalesce(sum(tts_cost) filter (where engine = 'own_loop_sarvam_voice'), 0)::text as tts_sarvam,
            -- ponytail: Gemini Flash voice spend is summed under google_tts too (the ledger
            -- has no model column); add one if both models carry real traffic.
            coalesce(sum(tts_cost) filter (where engine = 'own_loop_google_voice'), 0)::text as tts_google,
            coalesce(sum(agent_cost), 0)::text as agent
          from call_cost_ledger
          where created_at >= ${monthStart}::date
            and created_at < (${monthStart}::date + interval '1 month')
        `);
        const s = sums[0] ?? {};
        const usageByKey: Record<string, number> = {
          exotel_minute: Number(s['telephony'] ?? 0),
          plivo_minute: Number(s['telephony_plivo'] ?? 0),
          deepgram_stt: Number(s['stt'] ?? 0),
          google_stt: Number(s['stt_google'] ?? 0),
          gemini_input: Number(s['llm'] ?? 0),
          gemini_flash_lite_input: Number(s['llm_lite'] ?? 0),
          elevenlabs_tts: Number(s['tts_el'] ?? 0),
          sarvam_tts: Number(s['tts_sarvam'] ?? 0),
          google_tts: Number(s['tts_google'] ?? 0),
          elevenlabs_agent: Number(s['agent'] ?? 0),
        };
        // Spend is reported once per model (on its input row) and rates that are not a spend line stay out.
        const NOT_A_SPEND_LINE = ['per_1m_tokens_out', 'per_1m_tokens_cached', 'exchange_rate', 'setting'];
        const serviceRows = allServices
          .filter((svc) => !NOT_A_SPEND_LINE.includes(svc.billing))
          .map((svc) => ({
            key: svc.key,
            name: svc.billing === 'per_1m_tokens_in' ? svc.name.replace(/ in$/, '') : svc.name,
            vendor: svc.vendor,
            status: svc.status,
            billing: svc.billing,
            spendInr:
              svc.billing === 'monthly_fixed'
                ? svc.status === 'off'
                  ? 0
                  : svc.rateInr
                : Math.round((usageByKey[svc.key] ?? 0) * 100) / 100,
          }));
        const usageTotalInr = serviceRows
          .filter((x) => x.billing !== 'monthly_fixed')
          .reduce((a, x) => a + x.spendInr, 0);
        const fixedTotalInr = serviceRows
          .filter((x) => x.billing === 'monthly_fixed')
          .reduce((a, x) => a + x.spendInr, 0);

        const calls = await tx.execute<{
          engine: string | null;
          outcome: string;
          connected_seconds: number | null;
          total_cost: string | null;
          response_p50_ms: number | null;
          quality_rating: number | null;
        }>(sql`
          select engine, outcome, connected_seconds, total_cost::text, response_p50_ms, quality_rating
          from call_cost_ledger
          where created_at >= ${monthStart}::date
            and created_at < (${monthStart}::date + interval '1 month')
        `);
        const arms = (['elevenlabs_agent', 'own_loop_elevenlabs_voice', 'own_loop_sarvam_voice'] as const).map(
          (engine): ArmSummary => {
            const mine = calls.filter((c) => (c.engine ?? 'elevenlabs_agent') === engine);
            const completed = mine.filter((c) => c.outcome === 'completed').length;
            const seconds = mine.reduce((a, c) => a + (c.connected_seconds ?? 0), 0);
            const total = mine.reduce((a, c) => a + Number(c.total_cost ?? 0), 0);
            const rated = mine.filter((c) => c.quality_rating !== null);
            const minutes = seconds / 60;
            return {
              engine,
              calls: mine.length,
              completedScreens: completed,
              minutes: Math.round(minutes * 10) / 10,
              totalInr: Math.round(total * 100) / 100,
              costPerMinute: minutes > 0 ? Math.round((total / minutes) * 100) / 100 : null,
              costPerCompletedScreen: completed > 0 ? Math.round((total / completed) * 100) / 100 : null,
              medianResponseMs: median(
                mine.map((c) => c.response_p50_ms).filter((v): v is number => v !== null),
              ),
              completionRate: mine.length > 0 ? Math.round((completed / mine.length) * 1000) / 10 : null,
              avgRating:
                rated.length > 0
                  ? Math.round((rated.reduce((a, c) => a + (c.quality_rating ?? 0), 0) / rated.length) * 10) / 10
                  : null,
              ratedCalls: rated.length,
            };
          },
        );
        return {
          monthStart,
          usdInr: allServices.find((x) => x.key === 'usd_inr')?.rateInr ?? 0,
          llmInputTokens: Number(tokens[0]?.i ?? 0),
          llmCachedInputTokens: Number(tokens[0]?.c ?? 0),
          services: serviceRows,
          usageTotalInr: Math.round(usageTotalInr * 100) / 100,
          fixedTotalInr: Math.round(fixedTotalInr * 100) / 100,
          arms,
        };
      });
    },

    async adminAssistantCosts(userId, monthStart, billedInr) {
      // A platform admin's context reads the ledger but not the calls or assistants, so each workspace is read in its own
      // context, as the system. ponytail: one query per workspace; a column for the assistant on the ledger row when there are hundreds.
      const orgs = await asAdmin(userId, (tx) => tx.execute<{ id: string; name: string }>(sql`select id, name from organizations order by name`));
      const workspaces: AssistantCosts['workspaces'] = [];
      for (const org of orgs) {
        const rows = await withTenantContext(database.db, { organizationId: org.id, userId: SYSTEM_ACTOR_ID }, (tx) =>
          tx.execute<{ agent_id: string; agent_name: string; calls: number; total: string }>(sql`
            select a.id as agent_id, a.name as agent_name, count(*)::int as calls, coalesce(sum(l.total_cost), 0)::text as total
            from call_cost_ledger l
            join voice_sessions vs on vs.id = l.voice_session_id
            join agent_sessions s on s.id = vs.session_id
            join agents a on a.id = s.agent_id
            where l.organization_id = ${org.id}
              -- The month in India time, like Reports (BRD 4.5).
              and (l.created_at at time zone 'Asia/Kolkata') >= ${monthStart}::date and (l.created_at at time zone 'Asia/Kolkata') < (${monthStart}::date + interval '1 month')
            group by a.id, a.name order by a.name`),
        );
        if (!rows.length) continue;
        workspaces.push({
          organizationId: org.id,
          organizationName: org.name,
          calls: rows.reduce((n, r) => n + r.calls, 0),
          totalInr: Math.round(rows.reduce((n, r) => n + Number(r.total), 0) * 100) / 100,
          assistants: rows.map((r) => ({ assistantId: r.agent_id, name: r.agent_name, calls: r.calls, totalInr: Math.round(Number(r.total) * 100) / 100 })),
        });
      }
      const totalInr = Math.round(workspaces.reduce((n, w) => n + w.totalInr, 0) * 100) / 100;
      const difference = billedInr === undefined ? 0 : Math.round((totalInr - billedInr) * 100) / 100;
      const percent = billedInr ? Math.round((Math.abs(difference) / billedInr) * 1000) / 10 : null;
      return {
        monthStart,
        workspaces,
        totalInr,
        bill: billedInr === undefined ? null : { billedInr, differenceInr: difference, differencePercent: percent, flagged: percent === null ? difference !== 0 : percent > 5 },
      };
    },

    async adminListOrganizations(userId) {
      return asAdmin(userId, async (tx) =>
        tx.execute<{ id: string; name: string }>(sql`select id, name from organizations order by name`),
      );
    },

    async adminListCalls(userId, limit) {
      return asAdmin(userId, async (tx) => {
        const rows = await tx.execute<Record<string, unknown>>(sql`
          select l.voice_session_id, o.name as organization_name, l.engine, l.outcome,
                 l.connected_seconds, l.telephony_cost::text, l.stt_cost::text, l.llm_cost::text,
                 l.tts_cost::text, l.agent_cost::text, l.total_cost::text, l.telephony_billed,
                 l.response_p50_ms, l.interruptions, l.quality_rating, l.quality_note,
                 l.created_at::text
          from call_cost_ledger l
          join organizations o on o.id = l.organization_id
          order by l.created_at desc
          limit ${Math.min(Math.max(limit, 1), 200)}
        `);
        return rows.map((r) => ({
          voiceSessionId: String(r['voice_session_id']),
          organizationName: String(r['organization_name'] ?? ''),
          engine: (r['engine'] as string | null) ?? null,
          outcome: String(r['outcome']),
          connectedSeconds: num(r['connected_seconds']),
          telephonyCost: num(r['telephony_cost']),
          sttCost: num(r['stt_cost']),
          llmCost: num(r['llm_cost']),
          ttsCost: num(r['tts_cost']),
          agentCost: num(r['agent_cost']),
          totalCost: num(r['total_cost']),
          telephonyBilled: Boolean(r['telephony_billed']),
          responseP50Ms: num(r['response_p50_ms']),
          interruptions: num(r['interruptions']),
          qualityRating: num(r['quality_rating']),
          qualityNote: (r['quality_note'] as string | null) ?? null,
          createdAt: String(r['created_at']),
        }));
      });
    },

    async setJobEngine(organizationId, userId, jobId, engine, voice = {}) {
      await withTenantContext(database.db, { organizationId, userId }, async (tx) => {
        const rows = await tx.execute<{ id: string }>(sql`
          update jobs set voice_engine = ${engine},
            voice_persona = coalesce(${voice.persona ?? null}, voice_persona),
            tts_model = coalesce(${voice.ttsModel ?? null}, tts_model),
            updated_at = now()
          where id = ${jobId} and organization_id = ${organizationId}
          returning id
        `);
        if (!rows[0]) throw ApiError.notFound('Job');
      });
    },

    async adminRateCall(userId, voiceSessionId, rating, note) {
      await asAdmin(userId, async (tx) => {
        const rows = await tx.execute<{ id: string }>(sql`
          update call_cost_ledger
          set quality_rating = ${rating}, quality_note = ${note}, updated_at = now()
          where voice_session_id = ${voiceSessionId}
          returning id
        `);
        if (!rows[0]) throw ApiError.notFound('Call');
      });
    },
  };
}

const SERVICE_COLUMNS = sql`key, name, vendor, used_for, billing, rate_inr::text, currency, supplier_rate::text, status, notes, updated_at::text`;

/** Admin rows with the rupee price of each (dollar prices converted by the usd_inr row). */
function toServices(rows: Record<string, string | null>[]): ServiceRow[] {
  const rates = effectiveRates(
    rows.map((r) => ({ key: String(r['key']), rateInr: Number(r['rate_inr'] ?? 0), currency: String(r['currency']), supplierRate: num(r['supplier_rate']) })),
  );
  return rows.map((r) => ({
    key: String(r['key']),
    name: String(r['name']),
    vendor: String(r['vendor']),
    usedFor: String(r['used_for']),
    billing: String(r['billing']),
    rateInr: rates[String(r['key'])]!,
    currency: r['currency'] === 'USD' ? 'USD' : 'INR',
    supplierRate: num(r['supplier_rate']),
    status: String(r['status']),
    notes: r['notes'] ?? null,
    updatedAt: String(r['updated_at']),
  }));
}
