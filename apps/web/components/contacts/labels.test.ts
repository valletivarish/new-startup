import { describe, expect, it } from 'vitest';
import { timelineText, consentQuestion, filterChips, isUnfiltered, missingLine, outcomeLabel, cantCallLabel } from './labels';
import { contactQuery } from './api';
import { keyOf } from './setup-dialog';

describe('contacts words', () => {
  it('asks the right question for no agreement and for an expired one', () => {
    expect(consentQuestion('no_consent')?.title).toBe('Is it OK to call this person?');
    expect(consentQuestion('consent_expired')?.title).toBe('Is it still OK to call them?');
    expect(consentQuestion('opted_out')).toBeNull();
  });

  it('gives a queued call a line in the history', () => {
    const base = { type: 'call_request' as const, at: '2026-12-23T03:16:00Z', id: 'r', purpose: 'service', waiting: false };
    expect(timelineText({ ...base, status: 'queued', reason: null, notBefore: '2026-12-23T03:30:00Z' })).toMatch(/^Call lined up for .+/);
    expect(timelineText({ ...base, status: 'skipped', reason: 'no_consent', notBefore: null })).toBe('Call not placed · No consent');
    expect(timelineText({ ...base, status: 'queued', reason: 'held', notBefore: null })).toBe('Call waiting for calling hours');
  });

  it('says before the call what it will have to leave out', () => {
    const sam = { name: 'Sam', fields: { items: 'two pizzas', amount: 0, order_number: '' } };
    expect(missingLine(sam, ['appointment_time'])).toBe('We don’t have appointment time for Sam, so the call won’t mention it. Add it with Change details.');
    expect(missingLine(sam, ['order_number', 'items', 'amount', 'address'])).toBe('We don’t have order number or address for Sam, so the call won’t mention them. Add them with Change details.');
    expect(missingLine({ name: 'Sam', fields: { city: '   ' } }, ['city'])).toBe('We don’t have city for Sam, so the call won’t mention it. Add it with Change details.');
    expect(missingLine(sam, ['items', 'amount'])).toBeNull();
    expect(missingLine(sam, undefined)).toBeNull();
  });

  it('turns a result code into words', () => {
    expect(outcomeLabel('callback_wanted')).toBe('Call them back');
    expect(outcomeLabel(null)).toBe('');
  });

  it('builds the list address from combined filters, own fields included', () => {
    const q = contactQuery({ q: 'mum', tag: 'hot', blocked: false, fields: { plan: 'gold' } }, { limit: 50 });
    expect(new URLSearchParams(q).get('field.plan')).toBe('gold');
    expect(new URLSearchParams(q).get('blocked')).toBe('0');
    expect(contactQuery({})).toBe('');
  });

  it('shows the filters in effect', () => {
    expect(isUnfiltered({})).toBe(true);
    expect(filterChips({ tag: 'hot', consent: 'none' }, {})).toEqual(['Tag: hot', 'OK to call: Not asked yet']);
  });

  it('makes a field key an assistant can write', () => {
    expect(keyOf('Plan type')).toBe('plan_type');
    expect(keyOf('Appointment Time')).toBe('appointment_time');
    expect(keyOf('1st city')).toBe('f_1st_city');
  });

  it('shows a number taken off the do-not-call list in History', () => {
    expect(timelineText({ type: 'do_not_call_removed', at: '2026-12-23T10:00:00Z', id: 'x', byName: 'Meera Nair' })).toBe('Taken off your do-not-call list by Meera Nair');
    expect(timelineText({ type: 'do_not_call_removed', at: '2026-12-23T10:00:00Z', id: 'x', byName: null })).toBe('Taken off your do-not-call list');
  });
});

describe('cantCallLabel', () => {
  it('says why a number cannot be called', () => {
    expect(cantCallLabel({ phoneNote: 'A sample person. It never phones anyone.' })).toBe('Sample, never called');
    expect(cantCallLabel({ phoneNote: 'Can’t be called yet: we only call Indian numbers for now.' })).toBe('Not an Indian number');
  });
});
