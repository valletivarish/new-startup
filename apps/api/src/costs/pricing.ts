/**
 * Per-call pricing — pure. Usage counts × the INR rates in `cost_services`.
 *
 * Telephony is billed in the carrier's pulse (Exotel: a started minute, Plivo: a started 30 seconds),
 * unless the carrier's own billed price for the call is known, which always wins. A supplier that
 * sells in dollars is kept in dollars and converted by the one `usd_inr` rate (effectiveRates).
 */

export type VoiceEngine =
  | 'elevenlabs_agent'
  | 'own_loop_elevenlabs_voice'
  | 'own_loop_sarvam_voice'
  | 'own_loop_google_voice';

export const VOICE_ENGINES: readonly VoiceEngine[] = [
  'elevenlabs_agent',
  'own_loop_elevenlabs_voice',
  'own_loop_sarvam_voice',
  'own_loop_google_voice',
];

/** New jobs' engine (migration 0033 column default). */
export const DEFAULT_VOICE_ENGINE: VoiceEngine = 'own_loop_google_voice';

/** Own-loop engine → cost_services key of its voice. */
export const TTS_RATE_KEY: Record<Exclude<VoiceEngine, 'elevenlabs_agent'>, string> = {
  own_loop_elevenlabs_voice: 'elevenlabs_tts',
  own_loop_sarvam_voice: 'sarvam_tts',
  own_loop_google_voice: 'google_tts',
};

/** cost_services.key → rate_inr */
export type Rates = Readonly<Record<string, number>>;

/** A cost_services row as stored: dollar rows carry the supplier's price in `supplierRate`. */
export interface RateRow {
  key: string;
  rateInr: number;
  currency: string;
  supplierRate: number | null;
}

/** The rupee price of every row: dollar prices times the one `usd_inr` rate. */
export function effectiveRates(rows: readonly RateRow[]): Rates {
  const usd = rows.find((r) => r.key === 'usd_inr')?.rateInr;
  return Object.fromEntries(
    rows.map((r) => {
      if (r.currency !== 'USD') return [r.key, r.rateInr];
      if (usd === undefined) throw new Error(`cost_services has a dollar price (${r.key}) but no usd_inr row`);
      return [r.key, Math.round((r.supplierRate ?? 0) * usd * 1e6) / 1e6];
    }),
  );
}

/** Carrier → its rate key and pulse in seconds. Exotel bills a started minute, Plivo a started 30 seconds. */
const CARRIERS: Record<string, { key: string; pulse: number }> = {
  exotel: { key: 'exotel_minute', pulse: 60 },
  plivo: { key: 'plivo_minute', pulse: 30 },
};
export const DEFAULT_CARRIER = 'exotel';

/**
 * The voice service's model when a call does not name one (bot.py GEMINI_MODEL_DEFAULT). A model
 * with no rates of its own is priced as this one: the dearer, so a margin is never overstated.
 */
export const DEFAULT_LLM_MODEL = 'gemini-3.5-flash';
/** Model → the cost_services keys of its input, output and cached-input prices. */
export const LLM_RATE_KEYS: Record<string, { input: string; output: string; cached: string }> = {
  'gemini-3.5-flash': { input: 'gemini_input', output: 'gemini_output', cached: 'gemini_cached' },
  'gemini-3.5-flash-lite': { input: 'gemini_flash_lite_input', output: 'gemini_flash_lite_output', cached: 'gemini_flash_lite_cached' },
};

export interface CallUsage {
  engine: VoiceEngine;
  callSeconds: number;
  /** The carrier's billed price for this call, when fetched. */
  telephonyBilledInr?: number | null;
  /** Which carrier placed the call (provision_snapshot.phoneProvider); none means Exotel, the older rows. */
  carrier?: string | null;
  sttSeconds?: number | null;
  /** Which STT listened (own loop): google is priced on google_stt, anything else on deepgram_stt. */
  sttProvider?: string | null;
  llmInputTokens?: number | null;
  llmOutputTokens?: number | null;
  /** Of llmInputTokens, those the model served from its cache (cheaper). */
  llmCachedInputTokens?: number | null;
  /** The model that answered; none means DEFAULT_LLM_MODEL. */
  llmModel?: string | null;
  ttsCharacters?: number | null;
  /** Of ttsCharacters, those spoken by Chirp after a Gemini line failed (own_loop_google_voice). */
  ttsFallbackCharacters?: number | null;
  /** Google voice model (own_loop_google_voice): gemini_flash is priced on its own rate. */
  ttsModel?: string | null;
  /** ElevenLabs credits for the conversation (baseline arm). */
  providerCredits?: number | null;
}

export interface CallPrice {
  telephony: number;
  telephonyBilled: boolean;
  stt: number | null;
  llm: number | null;
  tts: number | null;
  agent: number | null;
  total: number;
}

const r = (rates: Rates, key: string) => rates[key] ?? 0;
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

export function priceCall(u: CallUsage, rates: Rates): CallPrice {
  const billed = typeof u.telephonyBilledInr === 'number';
  const carrier = CARRIERS[u.carrier ?? DEFAULT_CARRIER] ?? CARRIERS[DEFAULT_CARRIER]!;
  // A call nobody answered has no connected time; it costs its ring pulses (0 until the carrier says it bills ringing).
  const pulses = u.callSeconds > 0 ? Math.ceil(u.callSeconds / carrier.pulse) : r(rates, 'ring_pulses');
  const telephony = billed ? u.telephonyBilledInr! : pulses * ((r(rates, carrier.key) * carrier.pulse) / 60);

  if (u.engine === 'elevenlabs_agent') {
    const agent = (u.providerCredits ?? 0) * r(rates, 'elevenlabs_agent');
    return {
      telephony: round4(telephony),
      telephonyBilled: billed,
      stt: null,
      llm: null,
      tts: null,
      agent: round4(agent),
      total: round4(telephony + agent),
    };
  }

  const stt =
    ((u.sttSeconds ?? 0) / 60) * r(rates, u.sttProvider === 'google' ? 'google_stt' : 'deepgram_stt');
  const keys = LLM_RATE_KEYS[u.llmModel ?? DEFAULT_LLM_MODEL] ?? LLM_RATE_KEYS[DEFAULT_LLM_MODEL]!;
  const inTokens = Math.max(0, u.llmInputTokens ?? 0);
  const cached = Math.min(inTokens, Math.max(0, u.llmCachedInputTokens ?? 0));
  const llm =
    ((inTokens - cached) / 1_000_000) * r(rates, keys.input) +
    (cached / 1_000_000) * (rates[keys.cached] ?? r(rates, keys.input)) +
    ((u.llmOutputTokens ?? 0) / 1_000_000) * r(rates, keys.output);
  // A Gemini call's lines that fell back to Chirp are priced at Chirp's rate (the voice actually used).
  const chars = u.ttsCharacters ?? 0;
  const gemini = u.engine === 'own_loop_google_voice' && u.ttsModel === 'gemini_flash';
  const fallback = gemini ? Math.min(chars, Math.max(0, u.ttsFallbackCharacters ?? 0)) : 0;
  const tts =
    ((chars - fallback) / 1_000) * r(rates, gemini ? 'gemini_flash_tts' : TTS_RATE_KEY[u.engine]) +
    (fallback / 1_000) * r(rates, TTS_RATE_KEY.own_loop_google_voice);
  return {
    telephony: round4(telephony),
    telephonyBilled: billed,
    stt: round4(stt),
    llm: round4(llm),
    tts: round4(tts),
    agent: null,
    total: round4(telephony + stt + llm + tts),
  };
}
