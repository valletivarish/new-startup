import { describe, expect, it } from 'vitest';
import {
  BULK_CONFIRM_AT,
  defaultCallFor,
  defaultStageFor,
  needsTypedConfirm,
  peopleListFilters,
  SEARCH_AT,
  showFindAndCall,
  showSelectColumn,
  visibleDecisionStages,
} from './people-filters';

describe('people filters', () => {
  it('Review asks the server for answered, undecided people; People for everyone', () => {
    const review = peopleListFilters({ stage: defaultStageFor('review'), fit: 'all', call: defaultCallFor('review'), q: '' });
    expect(review).toEqual({ status: 'new', fit: undefined, call: 'completed', q: undefined });
    const people = peopleListFilters({ stage: defaultStageFor('people'), fit: 'all', call: defaultCallFor('people'), q: ' ' });
    expect(people).toEqual({ status: undefined, fit: undefined, call: undefined, q: undefined });
  });

  it('asks for the typed confirmation at 24 people and not at 23', () => {
    expect(BULK_CONFIRM_AT).toBe(24);
    expect(needsTypedConfirm(23)).toBe(false);
    expect(needsTypedConfirm(24)).toBe(true);
  });

  describe('decision options', () => {
    const stages = ['new', 'screening', 'reviewed', 'declined'] as const;
    it('hides options nobody is in, keeps the ones with people', () => {
      const totals = { all: 3, new: 2, screening: 1, reviewed: 0, declined: 0 };
      expect(visibleDecisionStages(stages, totals, 'all')).toEqual(['new', 'screening']);
      expect(visibleDecisionStages(stages, { all: 7, new: 5, screening: 1, reviewed: 1 }, 'all')).toEqual([
        'new',
        'screening',
        'reviewed',
      ]);
    });
    it('keeps the chosen option even at 0, so the filter in use stays visible', () => {
      const totals = { all: 2, new: 0, screening: 0, reviewed: 2, declined: 0 };
      expect(visibleDecisionStages(stages, totals, 'new')).toEqual(['new', 'reviewed']);
    });
    it('shows every option when the counts are unknown', () => {
      expect(visibleDecisionStages(stages, null, 'all')).toEqual([...stages]);
    });
    it('shows nothing extra when everyone is undecided and nothing is chosen', () => {
      expect(visibleDecisionStages(stages, { all: 3, new: 0, screening: 0, reviewed: 0 }, 'all')).toEqual([]);
    });
  });

  describe('search and call-status filter', () => {
    it('appear above 8 people, not at 8', () => {
      expect(SEARCH_AT).toBe(8);
      expect(showFindAndCall(2, false)).toBe(false);
      expect(showFindAndCall(8, false)).toBe(false);
      expect(showFindAndCall(9, false)).toBe(true);
    });
    it('stay while a search or call filter is active, so it can be cleared', () => {
      expect(showFindAndCall(2, true)).toBe(true);
    });
  });

  it('shows the select column from 2 people', () => {
    expect(showSelectColumn(1)).toBe(false);
    expect(showSelectColumn(2)).toBe(true);
  });
});

describe('visibleDecisionStages when one option holds everyone', () => {
  it('hides the filter while viewing All', () => {
    expect(visibleDecisionStages(['new', 'screening', 'reviewed', 'declined'], { all: 2, new: 2 }, 'all')).toEqual([]);
  });
  it('keeps the chosen option visible', () => {
    expect(visibleDecisionStages(['new', 'screening', 'reviewed', 'declined'], { all: 2, new: 2 }, 'new')).toEqual(['new']);
  });
});
