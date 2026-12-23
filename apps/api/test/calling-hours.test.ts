import { describe, expect, it } from 'vitest';

import { hourLabel, nextCallingTime, windowLabel } from '../src/integrations/calling-hours.js';

const ist = (iso: string) => new Date(`${iso}+05:30`);

describe('nextCallingTime (09:00–20:00 Asia/Kolkata)', () => {
  it('is null inside calling hours', () => {
    expect(nextCallingTime(ist('2026-10-16T10:00:00'))).toBeNull();
    expect(nextCallingTime(ist('2026-10-16T19:59:30'))).toBeNull();
  });

  it('holds until the next 09:00 IST outside them', () => {
    expect(nextCallingTime(ist('2026-10-16T20:00:00'))).toEqual(ist('2026-10-17T09:00:00'));
    expect(nextCallingTime(ist('2026-10-16T03:00:00'))).toEqual(ist('2026-10-16T09:00:00'));
    expect(nextCallingTime(ist('2026-10-31T21:00:00'))).toEqual(ist('2026-11-01T09:00:00'));
  });
});

describe('a company\'s own calling hours', () => {
  it('uses the hours the company set', () => {
    const late = { startHour: 12, endHour: 23 };
    expect(nextCallingTime(ist('2026-10-16T22:30:00'), late)).toBeNull();
    expect(nextCallingTime(ist('2026-10-16T10:00:00'), late)).toEqual(ist('2026-10-16T12:00:00'));
    expect(nextCallingTime(ist('2026-10-16T23:00:00'), late)).toEqual(ist('2026-10-17T12:00:00'));
  });

  it('never holds a call when the company calls at any hour', () => {
    const anyHour = { startHour: 0, endHour: 24 };
    for (const t of ['00:00:00', '03:15:00', '12:00:00', '23:59:59']) {
      expect(nextCallingTime(ist(`2026-10-16T${t}`), anyHour)).toBeNull();
    }
  });

  it('says the hours in plain words', () => {
    expect(windowLabel({ startHour: 9, endHour: 20 })).toBe('between 9 am and 8 pm India time');
    expect(windowLabel({ startHour: 0, endHour: 24 })).toBe('at any hour');
    expect([0, 9, 12, 13, 24].map(hourLabel)).toEqual(['midnight', '9 am', 'noon', '1 pm', 'midnight']);
  });
});
