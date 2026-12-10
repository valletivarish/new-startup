import type { VoicePersona } from './jobs.service.js';

/** The approved voices (docs/voice-selection.md): Kore (female, the default) and Iapetus (male). */
const APPROVED: readonly string[] = ['kore', 'iapetus'];
export const DEFAULT_VOICE: VoicePersona = 'kore';

/**
 * The one place a call's voice is decided: the voice chosen on the job, else the workspace's
 * default voice, else the engine's default. (The engine record carries no voice of its own.)
 */
export function resolveVoice(jobVoice: string | null | undefined, workspaceDefault: string | null | undefined): VoicePersona {
  for (const v of [jobVoice, workspaceDefault]) if (v && APPROVED.includes(v)) return v as VoicePersona;
  return DEFAULT_VOICE;
}
