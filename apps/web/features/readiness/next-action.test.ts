import { describe, expect, it } from 'vitest';
import { nextAction, noAnswersYet, openingTab, resolveHref } from './next-action';

const none = { total: 0, notCalled: 0, notConnected: 0, toReview: 0 };
const counts = (c: Partial<typeof none>) => ({ ...none, ...c });
const gap = (label: string) => ({ label, href: '/jobs/{job}/setup' });

describe('nextAction', () => {
  it('a setup gap from the server comes first, whatever the funnel says', () => {
    const n = nextAction(gap('Add the job description'), counts({ total: 5, toReview: 2 }), 'abc');
    expect(n).toEqual({ label: 'Add the job description', href: '/jobs/abc/setup', tab: 'setup' });
  });

  it('puts the job into the server href: {job} is the URL id', () => {
    expect(resolveHref('/jobs/{job}/people', 'v1.xyz')).toBe('/jobs/v1.xyz/people');
    expect(resolveHref('/settings/calling?back=job', 'v1.xyz')).toBe('/settings/calling?back=job');
  });

  it('then for people', () => {
    expect(nextAction(null, none, 'abc')).toEqual({ label: 'Add people', href: '/jobs/abc/people', tab: 'people' });
  });

  it('then for answers to review, ahead of calling', () => {
    expect(nextAction(null, counts({ total: 10, notCalled: 6, toReview: 3 }), 'abc')).toEqual({
      label: 'Review 3 answers',
      href: '/jobs/abc/review',
      tab: 'review',
    });
    expect(nextAction(null, counts({ total: 10, toReview: 1 }), 'abc').label).toBe('Review 1 answer');
  });

  it('then for retrying calls that did not connect, ahead of calling', () => {
    expect(nextAction(null, counts({ total: 10, notCalled: 3, notConnected: 5 }), 'abc')).toEqual({
      label: "Retry 5 calls that didn’t connect",
      href: '/jobs/abc/people',
      tab: 'people',
    });
  });

  it('counts above 100 are exact', () => {
    expect(nextAction(null, counts({ total: 900, toReview: 340 }), 'abc').label).toBe('Review 340 answers');
  });

  it('then for calling people who have not been called', () => {
    expect(nextAction(null, counts({ total: 10, notCalled: 6 }), 'abc')).toMatchObject({
      label: 'Start calling',
      tab: 'people',
    });
    // Real calls off: no button says Start calling.
    expect(nextAction(null, counts({ total: 10, notCalled: 6 }), 'abc', true).label).toBe('Hear a practice call');
  });

  it('otherwise says all caught up', () => {
    expect(nextAction(null, counts({ total: 4 }), 'abc')).toMatchObject({
      label: 'All caught up',
      tab: 'people',
    });
  });
});

describe('openingTab', () => {
  it('opens a draft on Set up and every other job on People', () => {
    expect(openingTab('draft')).toBe('setup');
    expect(openingTab('open')).toBe('people');
    expect(openingTab('closed')).toBe('people');
  });

  it('Review is empty only when the exact funnel has nothing to review', () => {
    expect(noAnswersYet(counts({ total: 3 }))).toBe(true);
    expect(noAnswersYet(counts({ total: 250, notCalled: 250 }))).toBe(true);
    expect(noAnswersYet(counts({ total: 3, toReview: 1 }))).toBe(false);
    expect(noAnswersYet(undefined)).toBe(false);
  });
});
