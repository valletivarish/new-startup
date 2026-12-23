import type { CandidateStage } from '../../lib/api';
import { HIRING_USE_CASE, type UseCaseStage } from '../../lib/use-case-definitions';
import { getStateMeta } from '../../lib/status-labels';

/** A candidate's stage on a job: undecided ('new') first, then the decisions. Read from the use case's stage list. */
export const STAGES = HIRING_USE_CASE.stages.map((s) => s.value as CandidateStage);

export function isStage(value: string | null | undefined): value is CandidateStage {
  return (STAGES as readonly string[]).includes(value ?? '');
}

/** A stage's own words: what a big bulk change is typed out with, and what an empty filter says. */
export const stageWords = (stage: CandidateStage): UseCaseStage =>
  HIRING_USE_CASE.stages.find((s) => s.value === stage)!;

/** The stage in the use case's words; none yet reads as undecided ("No decision yet"). */
export function decisionLabel(
  stage: string | null | undefined,
  stages: readonly { value: string; label: string }[],
): string {
  return stages.find((s) => s.value === (stage || 'new'))?.label ?? 'Unknown';
}

/** The toast after a decision: "Shortlisted Priya Deshmukh", "Put 3 candidates on hold". */
export const decisionDone = (stage: CandidateStage, who: string): string => stageWords(stage).done(who);

export type StageTotals = { all: number; new: number; screening: number; reviewed: number; declined?: number };

/** The stage counts after people moved, so the filter counts stay true without a refetch. */
export function moveTotals(totals: StageTotals, moves: readonly { from: CandidateStage; to: CandidateStage }[]): StageTotals {
  const next = { ...totals };
  for (const { from, to } of moves) {
    next[from] = Math.max(0, (next[from] ?? 0) - 1);
    next[to] = (next[to] ?? 0) + 1;
  }
  return next;
}

/**
 * The reason, in the call map's words ("Didn’t connect · Rang out"), when the latest call never connected: nothing was said, so there
 * is no evidence to decide on. null when it did connect, or there was no call.
 */
export function noConnectReason(callStatus: string | null | undefined, failureReason: string | null | undefined): string | null {
  if (callStatus !== 'failed') return null;
  if (failureReason === 'callback_requested') return getStateMeta('call', failureReason).label;
  const reason = getStateMeta('call', failureReason);
  return (reason.family === 'failed' ? reason : getStateMeta('call', 'failed')).label;
}
