import { describe, expect, it } from 'vitest';
import { clockWords, daysWords, minuteFromTime, ruleSentence, timeFromMinute, unreachable, type Rule } from './rules-words';

const base: Rule = { days: null, fromMinute: null, toMinute: null, timeZone: null, listId: null, action: 'assistant', agentId: 'c', personNumber: null };
const names = { agent: (id: string | null) => (id === 'c' ? 'Closed hours assistant' : 'Front desk'), list: () => 'December customers' };

describe('number rule words', () => {
  it('writes times and days as people say them', () => {
    expect(clockWords(1200)).toBe('8 pm');
    expect(clockWords(540)).toBe('9 am');
    expect(clockWords(510)).toBe('8:30 am');
    expect(clockWords(1440)).toBe('midnight');
    expect(daysWords([1, 2, 3, 4, 5])).toBe('Monday to Friday');
    expect(daysWords([0, 6])).toBe('Saturday and Sunday');
    expect(daysWords([1, 3, 5])).toBe('Monday, Wednesday and Friday');
    expect(daysWords([1, 2, 3, 4, 5, 6, 0])).toBe('Every day');
    expect(daysWords(null)).toBe('Every day');
    expect(daysWords([5, 6, 0])).toBe('Friday to Sunday');
  });
  it('says what a rule means, overnight times included', () => {
    const r = { ...base, days: [1, 2, 3, 4, 5], fromMinute: 1200, toMinute: 540 };
    expect(ruleSentence(r, names)).toBe('Monday to Friday, 8 pm to 9 am: Closed hours assistant answers');
    expect(ruleSentence({ ...base, listId: 'x' }, names)).toBe('At any time, only people on December customers: Closed hours assistant answers');
    expect(ruleSentence({ ...base, timeZone: 'Asia/Dubai', days: [0], fromMinute: 0, toMinute: 1440 }, names)).toContain('Dubai time');
    expect(ruleSentence({ ...base, action: 'person', agentId: null, personNumber: '+919810000901' }, names)).toBe('At any time: A person at +919810000901 answers');
  });
  it('finds a rule that can never be reached', () => {
    const wide = { ...base, days: [1, 2, 3, 4, 5, 6], fromMinute: 540, toMinute: 1200 };
    const inside = { ...base, days: [2], fromMinute: 600, toMinute: 700 };
    const other = { ...base, days: [0], fromMinute: 600, toMinute: 700 };
    expect(unreachable([wide, inside, other])).toEqual([null, 0, null]);
    expect(unreachable([base, other])).toEqual([null, 0]);
    // A list on the earlier rule does not cover everyone.
    expect(unreachable([{ ...base, listId: 'x' }, other])).toEqual([null, null]);
    // Overnight: Friday 8 pm to 9 am holds on Saturday at 3 am.
    const night = { ...base, days: [5], fromMinute: 1200, toMinute: 540 };
    expect(unreachable([night, { ...base, days: [6], fromMinute: 0, toMinute: 300 }])).toEqual([null, 0]);
    expect(unreachable([night, { ...base, days: [5], fromMinute: 600, toMinute: 700 }])).toEqual([null, null]);
  });
  it('turns form times into minutes', () => {
    expect(minuteFromTime('20:00')).toBe(1200);
    expect(minuteFromTime('00:00', true)).toBe(1440);
    expect(minuteFromTime('')).toBeNull();
    expect(timeFromMinute(1440)).toBe('00:00');
    expect(timeFromMinute(510)).toBe('08:30');
  });
});
