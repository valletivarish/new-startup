import { describe, expect, it } from 'vitest';
import { freeLabel, istDate, lastDay, nonRefundable, purchaseLastDay } from './billing';

describe('billing', () => {
  it('says why a call used no minutes', () => {
    expect(freeLabel(null)).toBeNull();
    expect(freeLabel('short')).toBe('Free: 10 seconds or less');
    expect(freeLabel('voicemail')).toBe('Free: voicemail');
    expect(freeLabel('no_answer')).toBe('Free: not answered');
    expect(freeLabel('engine_error')).toBe('Free');
  });

  it('counts days in India time', () => {
    // 11 pm in India on 31 Dec is 17:30 UTC; midnight in India (18:30 UTC) is already 1 Jan.
    const elevenPmIst = Date.parse('2026-12-31T17:30:00Z');
    expect(istDate(elevenPmIst)).toBe('2026-12-31');
    expect(istDate(elevenPmIst, 1)).toBe('2027-01-01');
    expect(istDate(Date.parse('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
    // A membership stops at midnight India time; its last day is the day before.
    expect(lastDay('2027-01-30T18:30:00.000Z')).toBe('30 Jan 2027');
  });

  it('shows the last day a membership bought now, or as a renewal, would work', () => {
    const now = Date.parse('2027-01-01T06:00:00Z');
    expect(purchaseLastDay(now, 1, 30, null)).toBe('30 Jan 2027');
    expect(purchaseLastDay(now, 12, 30, null)).toBe('26 Dec 2027');
    expect(purchaseLastDay(now, 3, 30, '2027-01-30T18:30:00.000Z')).toBe('30 Apr 2027');
    expect(nonRefundable('30 Jan 2027')).toBe(
      'Non-refundable. You can cancel any time; your membership keeps working until 30 Jan 2027, and it won’t renew.',
    );
  });
});
