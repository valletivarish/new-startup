import { describe, expect, it } from 'vitest';
import type { VoiceSession } from '../../lib/api';
import { liveCalls, liveCallsInterval } from './live-calls-model';

const s = (id: string, status: VoiceSession['status'], startedAt: string) => ({ id, status, startedAt }) as VoiceSession;

describe('liveCalls', () => {
  it('keeps only calls in progress, oldest first', () => {
    const out = liveCalls([
      s('c', 'active', '2026-10-22T10:05:00Z'),
      s('x', 'ended', '2026-10-22T10:00:00Z'),
      s('y', 'failed', '2026-10-22T10:01:00Z'),
      s('a', 'pending', '2026-10-22T10:02:00Z'),
    ]);
    expect(out.map((c) => c.id)).toEqual(['a', 'c']);
  });
  it('is empty (so the strip hides) with nothing live or nothing loaded', () => {
    expect(liveCalls([s('x', 'ended', '2026-10-22T10:00:00Z')])).toEqual([]);
    expect(liveCalls(undefined)).toEqual([]);
  });
  it('polls every 5s while a call is on and every 30s otherwise', () => {
    expect(liveCallsInterval(true)).toBe(5000);
    expect(liveCallsInterval(false)).toBe(30000);
  });
});
