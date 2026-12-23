import { VOICE_IDS, voiceLabel, type VoicePersona } from '@/lib/voices';
/**
 * Platform-owner cost dashboard client. Lives under app/admin because naming
 * the vendors we pay is its whole purpose, and only platform admins
 * (PLATFORM_ADMIN_EMAILS) ever reach it.
 */

import { call } from '@/lib/api';

export type VoiceEngine =
  | 'elevenlabs_agent'
  | 'own_loop_elevenlabs_voice'
  | 'own_loop_sarvam_voice'
  | 'own_loop_google_voice';
export const ENGINE_LABEL: Record<VoiceEngine, string> = {
  own_loop_google_voice: 'Our loop + Google voice (8 voices)',
  own_loop_sarvam_voice: 'Our loop + Sarvam voice',
  own_loop_elevenlabs_voice: 'Our loop + ElevenLabs voice',
  elevenlabs_agent: 'ElevenLabs agent (baseline)',
};
/** New jobs' engine; the only one with a persona and model to pick. */
export const GOOGLE_VOICE_ENGINE: VoiceEngine = 'own_loop_google_voice';
export type { VoicePersona } from '@/lib/voices';
export const PERSONA_LABEL = Object.fromEntries(VOICE_IDS.map((v) => [v, voiceLabel(v)])) as Record<VoicePersona, string>;
export type TtsModel = 'chirp3_hd' | 'gemini_flash';
export const TTS_MODEL_LABEL: Record<TtsModel, string> = {
  gemini_flash: 'Gemini 2.5 Flash (more expressive; en, hi, mr, te, ta, gu, kn, ml, pa)',
  chirp3_hd: 'Chirp 3 HD (fast, all languages)',
};
export interface CostServiceRow {
  key: string;
  name: string;
  vendor: string;
  usedFor: string;
  billing:
    | 'per_minute'
    | 'per_1k_chars'
    | 'per_1m_tokens_in'
    | 'per_1m_tokens_out'
    | 'per_1m_tokens_cached'
    | 'per_credit'
    | 'monthly_fixed'
    | 'exchange_rate'
    | 'setting';
  /** What one unit costs in rupees (a dollar price already converted by the rupee rate). */
  rateInr: number;
  /** USD when the supplier sells in dollars; then supplierRate is its dollar price and is what you edit. */
  currency: 'INR' | 'USD';
  supplierRate: number | null;
  status: 'in_use' | 'testing' | 'off';
  notes: string | null;
  updatedAt: string;
}
export interface CostArm {
  engine: VoiceEngine;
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
  /** Model input tokens this month, and how many came from the cache. */
  llmInputTokens: number;
  llmCachedInputTokens: number;
  services: { key: string; name: string; vendor: string; status: string; billing: string; spendInr: number }[];
  usageTotalInr: number;
  fixedTotalInr: number;
  arms: CostArm[];
}
export interface CostCall {
  voiceSessionId: string;
  organizationName: string;
  engine: VoiceEngine | null;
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
export const getCostSummary = (month?: string) =>
  call<{ summary: CostSummary }>(`/backend/admin/costs/summary${month ? `?month=${month}` : ''}`);
export const listCostServices = () => call<{ services: CostServiceRow[] }>('/backend/admin/costs/services');
export const updateCostService = (
  key: string,
  patch: { rateInr?: number; supplierRate?: number; status?: CostServiceRow['status']; notes?: string | null },
) =>
  call<{ service: CostServiceRow }>(`/backend/admin/costs/services/${encodeURIComponent(key)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
/** Platform admin only: which voice engine phones this job's candidates. */
export const setJobEngine = (
  jobId: string,
  engine: VoiceEngine,
  voice: { persona?: VoicePersona; ttsModel?: TtsModel } = {},
) =>
  call<{ ok: true; engine: VoiceEngine }>(`/backend/admin/costs/jobs/${jobId}/engine`, {
    method: 'POST',
    body: JSON.stringify({ engine, ...voice }),
  });
export const listCostCalls = () => call<{ calls: CostCall[] }>('/backend/admin/costs/calls');
export const rateCostCall = (voiceSessionId: string, rating: number, note: string | null) =>
  call<{ ok: true }>(`/backend/admin/costs/calls/${voiceSessionId}/rating`, {
    method: 'POST',
    body: JSON.stringify({ rating, note }),
  });

/** Per-company call limits and the longest call (platform admin only). */
export interface OrgLimits {
  callsPerDay: number;
  maxConcurrent: number;
  /** Completed screens a month; null is no cap. */
  monthlyCap: number | null;
  /** Longest hiring call in minutes; null is the 8-minute default. */
  maxCallMinutes: number | null;
}
export const getOrgLimits = (organizationId: string) =>
  call<{ limits: OrgLimits }>(`/backend/admin/costs/orgs/${organizationId}/limits`);
export const setOrgLimits = (organizationId: string, limits: OrgLimits) =>
  call<{ limits: OrgLimits }>(`/backend/admin/costs/orgs/${organizationId}/limits`, {
    method: 'PUT',
    body: JSON.stringify(limits),
  });
/** One row per company for a month: calls and minutes used, minutes left. Opened as a download. */
export const invoiceCsvUrl = (month: string) => `/backend/admin/costs/invoice.csv?month=${encodeURIComponent(month)}`;

/** A company's orders waiting for payment (platform admin only). */
export const getOrgBilling = (organizationId: string) =>
  call<{ orders: { id: string; description: string; totalInr: number; createdAt: string }[] }>(
    `/backend/admin/credits/orgs/${organizationId}`,
  );
/** A payment arrived outside the app (bank transfer, UPI): the order is fulfilled and its GST invoice issued. The amount is checked against the order. */
export const markOrderPaid = (input: { organizationId: string; orderId: string; paymentRef: string; paidInr?: number }) =>
  call<{ invoice: { number: string; totalInr: number } }>(`/backend/admin/credits/orders/${input.orderId}/paid`, {
    method: 'POST',
    body: JSON.stringify({ organizationId: input.organizationId, paymentRef: input.paymentRef, ...(input.paidInr ? { paidInr: input.paidInr } : {}) }),
  });
export const cancelOrgOrder = (input: { organizationId: string; orderId: string }) =>
  call<void>(`/backend/admin/credits/orders/${input.orderId}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ organizationId: input.organizationId }),
  });
/** A company's latest ledger rows, newest first. Minutes are negative when taken. */
export interface LedgerRow {
  id: string;
  at: string;
  kind: 'grant' | 'debit' | 'adjustment';
  minutes: number;
  source: string | null;
  product: string | null;
  seconds: number | null;
  voiceSessionId: string | null;
  note: string | null;
}
export const getOrgLedger = (organizationId: string) =>
  call<{ rows: LedgerRow[] }>(`/backend/admin/credits/orgs/${organizationId}/ledger?limit=20`);
/** A signed correction: plus adds minutes, minus takes them back. Needs a reason; it is audited. */
export const correctMinutes = (input: { organizationId: string; minutes: number; reason: string }) =>
  call<void>('/backend/admin/credits/correction', { method: 'POST', body: JSON.stringify(input) });
export const settleCallAgain = (input: { organizationId: string; voiceSessionId: string }) =>
  call<{ changed: boolean }>('/backend/admin/credits/settle', { method: 'POST', body: JSON.stringify(input) });
/** When the billing sweep (renewals, unbilled calls, expired orders) last ran. */
export interface SweepStatus {
  lastRunAt: string;
  ok: boolean;
  callsBilled: number;
  ordersExpired: number;
  error: string | null;
  stale: boolean;
}
export const getSweepStatus = () => call<{ sweep: SweepStatus | null }>('/backend/admin/credits/sweep');
/** Minutes for a billing error or a service failure: the only form a refund takes. */
export const giveMinutes = (input: { organizationId: string; minutes: number; reason: string }) =>
  call<void>('/backend/admin/credits/goodwill', { method: 'POST', body: JSON.stringify(input) });
