import { describe, expect, it } from 'vitest';
import type { VoiceSession } from '../../lib/api';
import { liveCalls } from './live-calls';

const session = (over: Partial<VoiceSession>) => ({ id: 'x', status: 'active', channel: 'phone', ...over }) as VoiceSession;

describe('liveCalls', () => {
  it('keeps phone calls that are ringing or on the line', () => {
    const list = [
      session({ id: 'a', status: 'pending' }),
      session({ id: 'b', status: 'active' }),
      session({ id: 'c', status: 'ended' }),
      session({ id: 'd', status: 'failed' }),
    ];
    expect(liveCalls(list).map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('leaves out browser tests, which belong to whoever is running them', () => {
    expect(liveCalls([session({ channel: 'browser_demo' }), session({ channel: null })])).toEqual([]);
  });
});
