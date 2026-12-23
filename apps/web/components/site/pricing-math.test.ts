import { describe, expect, it } from 'vitest';
import {
  EXTRA_PER_MINUTE,
  GST_PERCENT,
  PLANS,
  RECRUITER_SCREEN_COST,
  TERMS,
  TYPICAL_MINUTES,
  formatInr,
  monthlyMinutes,
  perMinute,
  planFor,
  recruiterTimeEstimate,
  termPrice,
  withGst,
} from './pricing-math';

describe('pricing maths', () => {
  it('publishes ₹4 extra minutes, 18% GST and a typical 5-minute screening at about ₹20', () => {
    expect([EXTRA_PER_MINUTE, GST_PERCENT, RECRUITER_SCREEN_COST]).toEqual([4, 18, 65]);
    expect(TYPICAL_MINUTES * EXTRA_PER_MINUTE).toBe(20);
  });
  it('prices the plans at ₹4.00, ₹3.60 and ₹3.50 a minute, with 5% and 7% off for 6 and 12 months', () => {
    expect(PLANS.map(perMinute)).toEqual([4, 3.6, 3.5]);
    expect(TERMS.map((t) => [t.months, t.discountPercent, t.pauseDays])).toEqual([
      [1, 0, 0],
      [3, 0, 10],
      [6, 5, 20],
      [12, 7, 45],
    ]);
  });
  it('turns screenings into minutes and finds the cheapest plan for them', () => {
    expect(monthlyMinutes(200, 5)).toBe(1000);
    expect(monthlyMinutes(2.6, 5)).toBe(15);
    expect(planFor(400)).toEqual({ plan: PLANS[0], extraMinutes: 0, total: 2000 });
    expect(planFor(600)).toEqual({ plan: PLANS[0], extraMinutes: 250, total: 3000 }); // extra minutes start at ₹1,000
    expect(planFor(1000)).toEqual({ plan: PLANS[0], extraMinutes: 500, total: 4000 });
    expect(planFor(1800)).toEqual({ plan: PLANS[1], extraMinutes: 0, total: 7200 }); // 2,000 cheaper than Starter + 1,300
    expect(planFor(8000)).toEqual({ plan: PLANS[2], extraMinutes: 3000, total: 29500 });
    // six months take 5% off the plan, never off the extra minutes
    expect(planFor(1000, TERMS[2])).toEqual({ plan: PLANS[0], extraMinutes: 500, total: 3900 });
    expect(PLANS.map((p) => termPrice(p, TERMS[3]))).toEqual([1860, 6696, 16275]);
    expect(planFor(Number.NaN)).toEqual({ plan: PLANS[0], extraMinutes: 0, total: 2000 });
  });
  it('adds 18% GST, rounded to the nearest rupee', () => {
    expect(withGst(2000)).toBe(2360);
    expect(withGst(20)).toBe(24); // 23.6
    expect(withGst(0)).toBe(0);
  });
  it('estimates recruiter time at ₹65 a screen, to the nearest ₹50', () => {
    expect(recruiterTimeEstimate(100)).toBe(6500);
    expect(recruiterTimeEstimate(1)).toBe(50); // 65 -> 50
  });
  it('formats rupees with Indian digit grouping', () => {
    expect(formatInr(2360)).toBe('₹2,360');
    expect(formatInr(100000)).toBe('₹1,00,000');
  });
});
