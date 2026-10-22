import { describe, expect, it } from 'vitest';
import { draftOf, limitsFrom } from './limits-form';

describe('workspace limits form', () => {
  it('round-trips what the server holds, with a blank for "none"', () => {
    const held = { callsPerDay: 50, maxConcurrent: 3, monthlyCap: null, pricePerScreenInr: 20 };
    expect(draftOf(held)).toEqual({ callsPerDay: '50', maxConcurrent: '3', monthlyCap: '', pricePerScreenInr: '20' });
    expect(limitsFrom(draftOf(held))).toEqual({ limits: held });
  });

  it('reads a blank cap and a blank price as none', () => {
    expect(limitsFrom({ callsPerDay: '10', maxConcurrent: '1', monthlyCap: ' ', pricePerScreenInr: '' })).toEqual({
      limits: { callsPerDay: 10, maxConcurrent: 1, monthlyCap: null, pricePerScreenInr: null },
    });
  });

  it('names the first field that is wrong', () => {
    const ok = { callsPerDay: '10', maxConcurrent: '1', monthlyCap: '', pricePerScreenInr: '' };
    expect(limitsFrom({ ...ok, callsPerDay: '' })).toMatchObject({ field: 'callsPerDay' });
    expect(limitsFrom({ ...ok, callsPerDay: '2.5' })).toMatchObject({ field: 'callsPerDay' });
    expect(limitsFrom({ ...ok, maxConcurrent: '-1' })).toMatchObject({ field: 'maxConcurrent' });
    expect(limitsFrom({ ...ok, monthlyCap: 'many' })).toMatchObject({ field: 'monthlyCap' });
    expect(limitsFrom({ ...ok, pricePerScreenInr: 'free' })).toMatchObject({ field: 'pricePerScreenInr' });
  });
});
