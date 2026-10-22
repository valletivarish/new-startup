import type { CandidateStage, FitLane } from '../../lib/api';

export type BoardMode = 'people' | 'review';
export type StageFilter = 'all' | CandidateStage;
export type CallFilter = 'all' | 'not_called' | 'calling' | 'completed' | 'failed';

// From this many people at once, a bulk decision asks to be typed out first.
export const BULK_CONFIRM_AT = 24;
export const needsTypedConfirm = (count: number): boolean => count >= BULK_CONFIRM_AT;

/** Review opens on answered calls nobody has decided on yet; People on everyone. */
export const defaultStageFor = (mode: BoardMode): StageFilter => (mode === 'review' ? 'new' : 'all');
export const defaultCallFor = (mode: BoardMode): CallFilter => (mode === 'review' ? 'completed' : 'all');

/** The filters the server applies to the people list: all of them, so a page is never filtered after the fact. */
export function peopleListFilters(f: { stage: StageFilter; fit: FitLane | 'all'; call: CallFilter; q: string }) {
  return {
    status: f.stage === 'all' ? undefined : f.stage,
    fit: f.fit === 'all' ? undefined : f.fit,
    call: f.call === 'all' ? undefined : f.call,
    q: f.q.trim() || undefined,
  };
}

/** Search and the call-status filter earn their place above this many people, or while one is in use. */
export const SEARCH_AT = 8;
export const showFindAndCall = (total: number, filterActive: boolean): boolean => total > SEARCH_AT || filterActive;

/** Selecting several people only makes sense with at least two. */
export const showSelectColumn = (count: number): boolean => count >= 2;

/**
 * The decision options worth showing beside "All": the ones with people in them, plus the one
 * chosen right now. With unknown counts (a failed load) every option stays, never a guessed 0.
 */
export function visibleDecisionStages(
  stages: readonly CandidateStage[],
  totals: { all: number } & Partial<Record<CandidateStage, number>> | null,
  current: StageFilter,
): CandidateStage[] {
  if (!totals) return [...stages];
  const shown = stages.filter((s) => (totals[s] ?? 0) > 0 || s === current);
  // One option holding everyone says nothing "All" doesn't: show no filter at all.
  if (current === 'all' && shown.length === 1 && totals[shown[0]!] === totals.all) return [];
  return shown;
}
