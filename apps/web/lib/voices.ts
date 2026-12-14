/**
 * The voices HRVoice offers and how each call can sound. Same list as the API
 * (apps/api/src/hiring/voice.ts) and the database check (migration 0046).
 * Preview clips: public/audio/voices/<voice>-<style>.mp3, the opening line of a call in that voice and style.
 */

export const VOICES = {
  kore: { name: 'Kore', gender: 'Female', sound: 'Clear and steady' },
  sulafat: { name: 'Sulafat', gender: 'Female', sound: 'Warm' },
  aoede: { name: 'Aoede', gender: 'Female', sound: 'Relaxed' },
  despina: { name: 'Despina', gender: 'Female', sound: 'Smooth' },
  anika: { name: 'Anika', gender: 'Female', sound: 'Bright and helpful' },
  tara: { name: 'Tara', gender: 'Female', sound: 'Natural and expressive' },
  iapetus: { name: 'Iapetus', gender: 'Male', sound: 'Clear and steady' },
  achird: { name: 'Achird', gender: 'Male', sound: 'Friendly' },
  umbriel: { name: 'Umbriel', gender: 'Male', sound: 'Easy-going' },
  sadaltager: { name: 'Sadaltager', gender: 'Male', sound: 'Calm and assured' },
  raju: { name: 'Raju', gender: 'Male', sound: 'Down-to-earth' },
  aakash: { name: 'Aakash', gender: 'Male', sound: 'Conversational and steady' },
} as const;

export type VoicePersona = keyof typeof VOICES;
export const VOICE_IDS = Object.keys(VOICES) as VoicePersona[];
export const DEFAULT_VOICE: VoicePersona = 'kore';

export const VOICE_STYLES = {
  warm: { label: 'Warm', hint: 'Friendly and encouraging, takes its time' },
  professional: { label: 'Professional', hint: 'Calm and clear, little small talk' },
  upbeat: { label: 'Upbeat', hint: 'Lively and cheerful, never rushed' },
} as const;

export type VoiceStyle = keyof typeof VOICE_STYLES;
export const DEFAULT_VOICE_STYLE: VoiceStyle = 'warm';

/** "Kore (female)": how a voice is named in a sentence. */
export const voiceLabel = (v: VoicePersona) => `${VOICES[v].name} (${VOICES[v].gender.toLowerCase()})`;

export const previewUrl = (v: VoicePersona, s: VoiceStyle) => `/audio/voices/${v}-${s}.mp3`;
