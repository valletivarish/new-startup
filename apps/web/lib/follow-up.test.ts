import { describe, expect, it } from 'vitest';
import { followUpSentence, followUpShort, whenLabel } from './follow-up';

// 11:00 am India time on Tue 22 Dec 2026.
const now = new Date('2026-12-22T11:00:00+05:30');
const at = (iso: string) => new Date(iso).toISOString();

describe('follow-up wording', () => {
  it('says today, tomorrow or the date, in India time', () => {
    expect(whenLabel(at('2026-12-22T18:00:00+05:30'), now)).toBe('today at 6 pm');
    expect(whenLabel(at('2026-12-23T09:00:00+05:30'), now)).toBe('tomorrow at 9 am');
    expect(whenLabel(at('2026-12-25T11:30:00+05:30'), now)).toBe('Fri, 25 Dec at 11:30 am');
    // 10:30 pm in India is still the same day there, whatever the viewer's own time zone is.
    expect(whenLabel(at('2026-12-22T22:30:00+05:30'), now)).toBe('today at 10:30 pm');
    expect(whenLabel(at('2026-12-22T00:00:00+05:30'), now)).toBe('today at 12 am');
    expect(whenLabel(at('2026-12-22T12:00:00+05:30'), now)).toBe('today at 12 pm');
  });

  it('says what will happen and why', () => {
    const f = { id: 'x', at: at('2026-12-22T18:00:00+05:30'), reason: 'callback_requested' as const };
    expect(followUpSentence(f, now)).toBe('HRVoice will call again today at 6 pm. They asked to be called later.');
    expect(followUpSentence({ ...f, reason: 'no_answer' }, now)).toBe('HRVoice will call again today at 6 pm. They didn’t pick up.');
    expect(followUpShort(f, now)).toBe('Calling again today at 6 pm');
  });
});
