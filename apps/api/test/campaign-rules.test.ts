/**
 * The campaign rules that need no database: what becomes of a person when a call ends (BRD 03 section 4.5), and when the
 * campaign's own days and hours let a call go (H5, H8, H9).
 */
import { describe, expect, it } from 'vitest';

import { nextCampaignOpening, nextOpening } from '../src/integrations/calling-hours.js';
import { AUTO_WAIT_MS } from '../src/integrations/follow-ups.js';
import { settle, type EndedCall } from '../src/campaigns/retries.js';

const now = new Date('2027-01-04T05:00:00Z');
const call = (over: Partial<EndedCall>): EndedCall => ({
  requestStatus: 'placed',
  requestReason: null,
  sessionStatus: 'ended',
  failureReason: null,
  callbackAt: null,
  stopped: false,
  ...over,
});
const fresh = { tries: 0, extra: 0, callbacks: 0 };
const two = { extraTries: 2 };

describe('what becomes of a person when their call ends', () => {
  it('an answered call is done; one still going is left alone', () => {
    expect(settle(call({}), fresh, two, now)).toEqual({ kind: 'done', usedTry: true });
    expect(settle(call({ sessionStatus: 'active' }), fresh, two, now).kind).toBe('live');
    expect(settle(call({ sessionStatus: null, requestStatus: 'placing' }), fresh, two, now).kind).toBe('live');
  });

  it('waits are the ones single calls use: busy and a dropped call 30 minutes, no answer and voicemail 3 hours', () => {
    const at = (failureReason: string) => {
      const s = settle(call({ sessionStatus: 'failed', failureReason }), fresh, two, now);
      return s.kind === 'retry' ? s.at.getTime() - now.getTime() : null;
    };
    expect(at('busy')).toBe(AUTO_WAIT_MS['busy']);
    expect(at('network')).toBe(30 * 60_000);
    expect(at('no_answer')).toBe(3 * 3_600_000);
    expect(at('voicemail')).toBe(3 * 3_600_000);
    expect(at('no_answer')!).toBeGreaterThan(at('busy')!);
  });

  it('short waits (switch T1) divide them', () => {
    const s = settle(call({ sessionStatus: 'failed', failureReason: 'no_answer' }), fresh, two, now, 3600);
    expect(s.kind === 'retry' && s.at.getTime() - now.getTime()).toBe(3_000);
  });

  it('1 + extra tries calls in all, then no connect with the last reason', () => {
    const ring = call({ sessionStatus: 'failed', failureReason: 'no_answer' });
    expect(settle(ring, { ...fresh, tries: 1 }, two, now).kind).toBe('retry');
    expect(settle(ring, { ...fresh, tries: 2 }, two, now)).toMatchObject({ kind: 'no_connect', reason: 'no_answer', usedTry: true });
    // No extra tries at all: the first call is the only one.
    expect(settle(ring, fresh, { extraTries: 0 }, now).kind).toBe('no_connect');
    // One more try given by hand with Retry.
    expect(settle(ring, { tries: 3, extra: 1, callbacks: 0 }, two, now).kind).toBe('no_connect');
    expect(settle(ring, { tries: 2, extra: 1, callbacks: 0 }, two, now).kind).toBe('retry');
  });

  it('never tried again: a wrong number, an unreachable line, a blocked call; a person who said stop; a cancelled campaign', () => {
    expect(settle(call({ sessionStatus: 'failed', failureReason: 'invalid_number' }), fresh, two, now)).toMatchObject({ kind: 'no_connect', reason: 'invalid_number' });
    expect(settle(call({ sessionStatus: 'failed', failureReason: 'line_not_connected' }), fresh, two, now)).toMatchObject({ kind: 'no_connect', reason: 'unreachable' });
    expect(settle(call({ sessionStatus: 'failed', failureReason: 'carrier_blocked' }), fresh, two, now)).toMatchObject({ kind: 'no_connect', reason: 'carrier_blocked' });
    expect(settle(call({ stopped: true }), fresh, two, now)).toMatchObject({ kind: 'skipped', reason: 'opted_out' });
    expect(settle(call({ sessionStatus: 'failed', failureReason: 'busy' }), fresh, { extraTries: 2, cancelled: true }, now).kind).toBe('no_connect');
  });

  it('"call me later" is not an extra try, has its own limit of 3, and is never sooner than 5 minutes', () => {
    const later = call({ sessionStatus: 'failed', failureReason: 'callback_requested', callbackAt: new Date(now.getTime() + 60_000) });
    const s = settle(later, { ...fresh, tries: 3 }, { extraTries: 0 }, now);
    expect(s).toMatchObject({ kind: 'retry', reason: 'callback_requested', usedTry: false, callback: true });
    expect(s.kind === 'retry' && s.at.getTime() - now.getTime()).toBe(5 * 60_000);
    expect(settle(later, { ...fresh, callbacks: 3 }, two, now).kind).toBe('done');
  });

  it('a request that ended with no call: gate answers leave the person out; a bad number is no connect; our own fault is a try', () => {
    const none = (requestStatus: string, requestReason: string | null) => settle(call({ sessionStatus: null, requestStatus, requestReason }), fresh, two, now);
    expect(none('skipped', 'no_consent')).toMatchObject({ kind: 'skipped', reason: 'no_consent', usedTry: false });
    expect(none('skipped', 'end_date')).toMatchObject({ kind: 'skipped', reason: 'end_date' });
    expect(none('cancelled', 'opted_out')).toMatchObject({ kind: 'skipped', reason: 'opted_out' });
    expect(none('cancelled', 'cancelled')).toMatchObject({ kind: 'skipped', reason: 'cancelled' });
    expect(none('failed', 'invalid_number')).toMatchObject({ kind: 'no_connect', reason: 'invalid_number' });
    expect(none('failed', 'not_found')).toMatchObject({ kind: 'skipped', reason: 'deleted' });
    expect(none('failed', 'internal_error')).toMatchObject({ kind: 'retry', reason: 'engine_error', usedTry: true });
  });
});

describe('the campaign\'s days and hours (India time unless the person has a zone)', () => {
  const weekdays = { days: [1, 2, 3, 4, 5], startHour: 10, endHour: 17 };

  it('Saturday: the next opening is Monday 10 am', () => {
    const saturday = new Date('2027-01-02T06:30:00Z');
    expect(nextCampaignOpening(saturday, weekdays)?.toISOString()).toBe('2027-01-04T04:30:00.000Z');
    expect(nextCampaignOpening(new Date('2027-01-04T06:30:00Z'), weekdays)).toBeNull();
  });

  it('a start at 8 am with hours from 10 am: the first call is at 10 am', () => {
    expect(nextCampaignOpening(new Date('2027-01-04T02:30:00Z'), weekdays)?.toISOString()).toBe('2027-01-04T04:30:00.000Z');
  });

  it('the end hour is not included', () => {
    expect(nextCampaignOpening(new Date('2027-01-04T11:30:00Z'), weekdays)?.toISOString()).toBe('2027-01-05T04:30:00.000Z');
  });

  it('a person in London with 9 to 5 is open from 09:00 London, India time with no zone', () => {
    const h = { days: [0, 1, 2, 3, 4, 5, 6], startHour: 9, endHour: 17 };
    const at0830 = new Date('2027-01-05T08:30:00Z');
    expect(nextCampaignOpening(at0830, h, 'Europe/London')?.toISOString()).toBe('2027-01-05T09:00:00.000Z');
    expect(nextCampaignOpening(at0830, h)).toBeNull();
    expect(nextCampaignOpening(new Date('2027-01-05T17:00:00Z'), h, 'Europe/London')?.toISOString()).toBe('2027-01-06T09:00:00.000Z');
  });

  it('the campaign can narrow the company\'s hours and never widen them', () => {
    // The company calls 9 am to 8 pm; the campaign says 7 am to 11 pm: 7 am is still closed.
    const wide = { days: [0, 1, 2, 3, 4, 5, 6], startHour: 7, endHour: 23 };
    const early = new Date('2027-01-05T01:30:00Z'); // 7:00 IST
    expect(nextOpening(early, wide, { startHour: 9, endHour: 20 })?.toISOString()).toBe('2027-01-05T03:30:00.000Z');
    expect(nextOpening(new Date('2027-01-05T07:00:00Z'), wide, { startHour: 9, endHour: 20 })).toBeNull();
  });

  it('a campaign with no day at all is never answered "open"', () => {
    expect(nextCampaignOpening(now, { days: [], startHour: null, endHour: null })!.getTime()).toBeGreaterThan(now.getTime() + 7 * 86_400_000);
  });
});
