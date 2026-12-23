import { describe, expect, it } from 'vitest';
import { monthKey, toDays, toOutcomes } from './report';
import { monthPeriod } from './usage';

const period = monthPeriod(0, new Date('2026-12-22T10:00:00Z'));

describe('report', () => {
  it('names the month the server is asked for', () => {
    expect(monthKey(period)).toBe('2026-12');
  });

  it('fills every day of the month, with days to come left unknown', () => {
    const days = toDays([{ day: '2026-12-03', calls: 200 }], period, Date.parse('2026-12-22T10:00:00Z'));
    expect(days).toHaveLength(31);
    expect(days[2]).toMatchObject({ day: 3, calls: 200 });
    expect(days[3]?.calls).toBe(0);
    expect(days[22]?.calls).toBeNull();
  });

  it('adds reasons with the same words and keeps the totals the server counted', () => {
    const out = toOutcomes({
      total: 200,
      connected: 150,
      notConnected: 50,
      inProgress: 0,
      minutes: 400,
      reasons: [
        { reason: 'no_answer', count: 30 },
        { reason: null, count: 15 },
        { reason: 'something_new', count: 5 },
      ],
    });
    expect(out.total).toBe(200);
    expect(out.reasons.map((r) => r.count)).toEqual([30, 20]);
  });
});
