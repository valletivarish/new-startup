import type { VoiceSession } from '../../lib/api';

/** Calls happening now, oldest first so the card order doesn't jump as new ones start. */
export function liveCalls(sessions: readonly VoiceSession[] | undefined): VoiceSession[] {
  return (sessions ?? [])
    .filter((s) => s.status === 'pending' || s.status === 'active')
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
}

/** Ask often while a call is on, rarely while none is. */
export const liveCallsInterval = (live: boolean) => (live ? 5_000 : 30_000);
