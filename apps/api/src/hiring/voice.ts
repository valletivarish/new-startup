/**
 * The voices HRVoice offers (docs/voice-selection.md, widened 14 Dec 2026): eight voices, all available
 * in every Indian language we call in, plus four Indian-accent voices from a second voice engine
 * (14 Dec 2026; which engine speaks each voice lives in the provider adapter). Anika is the default
 * since 23 Dec 2026: the most natural in our test calls. She is a premium voice (1.5 minutes a minute), so jobs
 * made before that keep the voice they had (migration 0059).
 * The web app keeps the same list in apps/web/lib/voices.ts; the database checks it (migration 0046).
 */
export const VOICES = {
  kore: { name: 'Kore', speaker: 'woman' },
  sulafat: { name: 'Sulafat', speaker: 'woman' },
  aoede: { name: 'Aoede', speaker: 'woman' },
  despina: { name: 'Despina', speaker: 'woman' },
  iapetus: { name: 'Iapetus', speaker: 'man' },
  achird: { name: 'Achird', speaker: 'man' },
  umbriel: { name: 'Umbriel', speaker: 'man' },
  sadaltager: { name: 'Sadaltager', speaker: 'man' },
  anika: { name: 'Anika', speaker: 'woman' },
  tara: { name: 'Tara', speaker: 'woman' },
  raju: { name: 'Raju', speaker: 'man' },
  aakash: { name: 'Aakash', speaker: 'man' },
} as const;

export const VOICE_PERSONAS = Object.keys(VOICES) as [keyof typeof VOICES, ...(keyof typeof VOICES)[]];
export type VoicePersona = keyof typeof VOICES;
export const DEFAULT_VOICE: VoicePersona = 'anika';

/** How the call sounds: the voice's delivery and the script's tone. Null on a job = warm. */
export const VOICE_STYLES = ['warm', 'professional', 'upbeat'] as const;
export type VoiceStyle = (typeof VOICE_STYLES)[number];
export const DEFAULT_VOICE_STYLE: VoiceStyle = 'warm';

const isVoice = (v: string): v is VoicePersona => Object.hasOwn(VOICES, v);

/**
 * The one place a call's voice is decided: the voice chosen on the job, else the workspace's
 * default voice, else the engine's default. (The engine record carries no voice of its own.)
 */
export function resolveVoice(jobVoice: string | null | undefined, workspaceDefault: string | null | undefined): VoicePersona {
  for (const v of [jobVoice, workspaceDefault]) if (v && isVoice(v)) return v;
  return DEFAULT_VOICE;
}

export function resolveVoiceStyle(style: string | null | undefined): VoiceStyle {
  return (VOICE_STYLES as readonly string[]).includes(style ?? '') ? (style as VoiceStyle) : DEFAULT_VOICE_STYLE;
}

/** The voice's own name, as the voice engine knows it ("Kore"). */
export function voiceName(persona: string): string {
  return VOICES[isVoice(persona) ? persona : DEFAULT_VOICE].name;
}

/** Hindi and others gender the speaker's own verbs: the voice decides which form. */
export function voiceSpeaker(persona: string): 'woman' | 'man' {
  return VOICES[isVoice(persona) ? persona : DEFAULT_VOICE].speaker;
}
