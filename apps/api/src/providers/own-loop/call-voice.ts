/** Which engine, voice and listener one call uses, decided once when the call starts. */

import type { Env } from '../../config.js';
import { ELEVENLABS_VOICE_IDS, googleVoiceId, isPremiumCall } from '../elevenlabs/voice-session.service.js';
import { sttProviderFor, type SttProvider } from './call-language.js';

export interface CallVoice {
  engine: 'own_loop_elevenlabs_voice' | 'own_loop_google_voice';
  voiceId: string;
  sttProvider: SttProvider;
  /** Only for our own voices. */
  ttsModel?: 'gemini_flash';
  /** Costs us more a minute, so it is charged at the premium rate. */
  premium: boolean;
}

export function callVoice(language: string, persona: string): CallVoice {
  const eleven = ELEVENLABS_VOICE_IDS[persona];
  const engine = eleven ? 'own_loop_elevenlabs_voice' : 'own_loop_google_voice';
  const sttProvider = sttProviderFor(language);
  return {
    engine,
    voiceId: eleven ?? googleVoiceId(language, persona),
    sttProvider,
    ...(eleven ? {} : { ttsModel: 'gemini_flash' as const }),
    premium: isPremiumCall(engine, sttProvider),
  };
}

/** The same persona in our own voice: what speaks when the premium voice cannot. */
export function plainVoice(language: string, persona: string): CallVoice {
  const sttProvider = sttProviderFor(language);
  const engine = 'own_loop_google_voice' as const;
  return { engine, voiceId: googleVoiceId(language, persona), sttProvider, premium: isPremiumCall(engine, sttProvider) };
}

/** Where a browser joins a call by voice. */
export const browserStreamUrl = (env: Env): string =>
  `${(env.VOICE_PUBLIC_URL || env.VOICE_SERVICE_URL).replace(/\/$/, '').replace(/^http/, 'ws')}/voice/exotel`;
