import type { JobReadiness } from '../../lib/api';
import type { Readiness } from '../../components/jobs/setup';

export type ReadinessAction = { label: string; href: string };

const CALLING_NUMBER = 'calling-number';

/** Real phone calls are stopped only by the calling number: test calls still work, the job's status is untouched. */
export function callsAreTestOnly(r: Pick<JobReadiness, 'canTestCall' | 'canCallForReal'> | undefined): boolean {
  return r !== undefined && r.canTestCall && !r.canCallForReal;
}

/**
 * The calling number as the Set up checklist words it. 'unknown' when this person may not see
 * that step, or the answer could not be read: nothing then claims either way.
 */
export function lineOf(r: JobReadiness | undefined, failed = false): Readiness['line'] {
  if (!r) return failed ? 'unknown' : 'checking';
  const step = r.steps.find((s) => s.id === CALLING_NUMBER);
  return !step ? 'unknown' : step.done ? 'connected' : 'not-connected';
}

/** The first unfinished step that stops a test call, as the one thing to do next in Set up. */
export function setupGap(r: JobReadiness | undefined): ReadinessAction | null {
  const step = r?.steps.find((s) => !s.done && s.blocks === 'test' && s.action);
  return step?.action ?? null;
}
