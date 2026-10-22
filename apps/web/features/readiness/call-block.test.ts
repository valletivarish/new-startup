import { describe, expect, it } from 'vitest';
import type { JobReadiness } from '../../lib/api';
import { callBlock } from './call-block';

const readiness = (steps: JobReadiness['steps']): JobReadiness => ({
  steps,
  nextAction: null,
  canTestCall: true,
  canCallForReal: true,
});

describe('callBlock', () => {
  it('says nothing until the server has answered', () => {
    expect(callBlock(undefined, undefined, 'j1')).toBeNull();
  });

  it('uses the first unfinished blocking step, in the server’s words, with its link for this job', () => {
    const r = readiness([
      { id: 'description', title: 'Job description', done: true, blocks: 'test' },
      { id: 'call-setup', title: 'Call setup', done: false, blocks: 'test', detail: 'No call setup is chosen yet.', action: { label: 'Finish setting up the call', href: '/jobs/{job}/setup' } },
      { id: 'calling-number', title: 'Calling number', done: false, blocks: 'phone', detail: 'Phone calls need your calling number.' },
    ]);
    expect(callBlock(r, 'Calls go out between 9 am and 8 pm India time.', 'j1')).toEqual({
      text: 'No call setup is chosen yet.',
      action: { label: 'Finish setting up the call', href: '/jobs/j1/setup' },
    });
  });

  it('falls back to the title when a step has no detail, and ignores steps that block nothing', () => {
    const r = readiness([
      { id: 'tip', title: 'Add a careers page', done: false, blocks: null },
      { id: 'calling-number', title: 'Calling number', done: false, blocks: 'phone' },
    ]);
    expect(callBlock(r, null, 'j1')).toEqual({ text: 'Calling number isn’t finished yet.' });
  });

  it('shows the dial’s refusal for this person when the job itself is ready', () => {
    const r = readiness([{ id: 'calling-number', title: 'Calling number', done: true, blocks: 'phone' }]);
    expect(callBlock(r, 'Daily call limit (50) reached.', 'j1')).toEqual({ text: 'Daily call limit (50) reached.' });
    expect(callBlock(r, null, 'j1')).toBeNull();
  });
});
