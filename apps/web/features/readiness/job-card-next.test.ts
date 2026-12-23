import { describe, expect, it } from 'vitest';
import type { Job } from '../../lib/api';
import type { JobFunnel } from '../../lib/hiring-people';
import { toPublicId } from '../../lib/public-id';
import { jobCardNext } from './job-card-next';
import { nextAction } from './next-action';

const base: Job = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Warehouse supervisor',
  description: '',
  status: 'draft',
  agentId: null,
  screeningQuestions: [],
  screeningLanguage: 'en',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  hasJdDocs: false,
};
const id = toPublicId(base.id);
const ready: Job = { ...base, status: 'open', description: 'Run the night shift.', agentId: 'a1' };
const gap = { label: 'Add the job description', href: '/jobs/{job}/setup' };
const funnel = (f: Partial<JobFunnel>): JobFunnel => ({ total: 0, notCalled: 0, notConnected: 0, toReview: 0, onHold: 0, movedForward: 0, ...f });

describe('jobCardNext', () => {
  it('a step still to finish in Set up comes from the server and links to that job', () => {
    const r = jobCardNext({ ...base, setupNext: gap }, undefined);
    expect(r?.label).toBe('Add the job description');
    expect(r?.href).toBe(`/jobs/${id}/setup`);
    // Setup comes first, whatever the people look like.
    expect(jobCardNext({ ...ready, setupNext: gap }, funnel({ total: 3, toReview: 2 }))?.label).toBe('Add the job description');
  });
  it('no people: Add people', () => {
    expect(jobCardNext({ ...ready, setupNext: null }, funnel({}))?.label).toBe('Add people');
  });
  it('undecided answers: Review N answers', () => {
    const r = jobCardNext(ready, funnel({ total: 6, notCalled: 2, toReview: 3 }));
    expect(r?.label).toBe('Review 3 answers');
    expect(r?.href).toBe(`/jobs/${id}/review`);
  });
  it('calls that did not connect: Retry N calls, after review and before calling', () => {
    expect(jobCardNext(ready, funnel({ total: 9, notCalled: 2, notConnected: 5 }))?.label).toBe("Retry 5 calls that didn’t connect");
    expect(jobCardNext(ready, funnel({ total: 9, notConnected: 1 }))?.label).toBe("Retry 1 call that didn’t connect");
    expect(jobCardNext(ready, funnel({ total: 9, notConnected: 5, toReview: 1 }))?.label).toBe('Review 1 answer');
  });
  it('the card and the job banner read one funnel, so they say the same thing, exact above 100', () => {
    const f = funnel({ total: 400, notCalled: 120, notConnected: 5, toReview: 130 });
    expect(jobCardNext(ready, f)).toEqual(nextAction(null, f, id));
    expect(nextAction(null, f, id).label).toBe('Review 130 answers');
    const retry = funnel({ total: 400, notConnected: 5 });
    expect(jobCardNext(ready, retry)).toEqual(nextAction(null, retry, id));
    expect(nextAction(null, retry, id).label).toBe("Retry 5 calls that didn’t connect");
  });
  it('not called: Start calling', () => {
    expect(jobCardNext(ready, funnel({ total: 4, notCalled: 4 }))?.label).toBe('Start calling');
    // While real calls are off nothing starts: the row says what does happen.
    expect(jobCardNext(ready, funnel({ total: 4, notCalled: 4 }), true)?.label).toBe('Hear a practice call');
  });
  it('everyone called and decided: All caught up', () => {
    expect(jobCardNext(ready, funnel({ total: 2, movedForward: 2 }))?.label).toBe('All caught up');
  });
  it('an unknown funnel (no access to people): Open the job, never nothing', () => {
    const r = jobCardNext(ready, undefined);
    expect(r?.label).toBe('Open the job');
    expect(r?.href).toBe(`/jobs/${id}`);
  });
  it('closed job: null', () => {
    expect(jobCardNext({ ...ready, status: 'closed' }, funnel({ total: 1 }))).toBeNull();
  });
});
