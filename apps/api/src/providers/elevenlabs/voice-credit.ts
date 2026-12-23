/** Whether the premium voices can speak right now: used by the open demo, which has no backup voice. */

import type { Env } from '../../config.js';
import type { VoiceEngine } from '../../costs/pricing.js';

/** How a call spoken by a premium voice is priced. */
export const PREMIUM_VOICE_ENGINE: VoiceEngine = 'own_loop_elevenlabs_voice';

/** Characters left this month; null when it cannot be told (not allowed to read it, or a slow answer) or there is no end. No key: 0. */
export async function premiumVoiceCredit(env: Env, fetcher: typeof fetch = fetch): Promise<number | null> {
  if (!env.ELEVENLABS_API_KEY) return 0;
  try {
    const res = await fetcher('https://api.elevenlabs.io/v1/user/subscription', {
      headers: { 'xi-api-key': env.ELEVENLABS_API_KEY },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return null;
    const s = (await res.json()) as { character_count?: number; character_limit?: number; can_extend_character_limit?: boolean };
    if (typeof s.character_limit !== 'number' || typeof s.character_count !== 'number' || s.can_extend_character_limit) return null;
    return s.character_limit - s.character_count;
  } catch {
    return null;
  }
}
