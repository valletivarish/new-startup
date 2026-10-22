import { describe, expect, it } from 'vitest';
import type { JobReadiness } from '../../lib/api';
import { callsAreTestOnly, lineOf, setupGap } from './model';

const step = (id: string, done: boolean, blocks: JobReadiness['steps'][number]['blocks'], action?: boolean) => ({
  id,
  title: id,
  done,
  blocks,
  ...(action ? { action: { label: `Do ${id}`, href: `/jobs/{job}/${id}` } } : {}),
});
const r = (steps: JobReadiness['steps'], canTestCall: boolean, canCallForReal: boolean): JobReadiness => ({
  steps,
  nextAction: null,
  canTestCall,
  canCallForReal,
});

describe('callsAreTestOnly', () => {
  it('is true only when test calls work and real calls do not', () => {
    expect(callsAreTestOnly(r([], true, false))).toBe(true);
    expect(callsAreTestOnly(r([], true, true))).toBe(false);
    // Nothing is set up yet: the Next banner leads, not the number.
    expect(callsAreTestOnly(r([], false, false))).toBe(false);
    expect(callsAreTestOnly(undefined)).toBe(false);
  });
});

describe('lineOf', () => {
  it('reads the calling number step', () => {
    expect(lineOf(r([step('calling-number', true, 'phone')], true, true))).toBe('connected');
    expect(lineOf(r([step('calling-number', false, 'phone')], true, false))).toBe('not-connected');
  });
  it('says nothing is known when this person cannot see the step or the answer failed', () => {
    expect(lineOf(r([step('description', true, 'test')], true, true))).toBe('unknown');
    expect(lineOf(undefined)).toBe('checking');
    expect(lineOf(undefined, true)).toBe('unknown');
  });
});

describe('setupGap', () => {
  it('is the first unfinished step that stops a test call', () => {
    const steps = [step('description', true, 'test', true), step('call-setup', false, 'test', true), step('people', false, null, true)];
    expect(setupGap(r(steps, false, false))).toEqual({ label: 'Do call-setup', href: '/jobs/{job}/call-setup' });
  });
  it('is null when only people or the number are left', () => {
    const steps = [step('description', true, 'test'), step('people', false, null, true), step('calling-number', false, 'phone', true)];
    expect(setupGap(r(steps, true, false))).toBeNull();
    expect(setupGap(undefined)).toBeNull();
  });
});
