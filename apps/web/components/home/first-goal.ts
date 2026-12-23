import { useSyncExternalStore } from 'react';

/** What a new company said it came for. */
export type Goal = 'hiring' | 'customers' | 'phone';
const GOALS: readonly Goal[] = ['hiring', 'customers', 'phone'];
const goalKey = (orgId: string | undefined) => `first-goal.${orgId ?? ''}`;
const GOAL_EVENT = 'first-goal';

/** Saves the answer from outside the app's first screen (the last question of sign-up). */
export const saveFirstGoal = (orgId: string, goal: Goal) => window.localStorage.setItem(goalKey(orgId), goal);

/** The answer, kept in this browser. undefined until the browser has been read; null while unanswered. */
export function useFirstGoal(orgId: string | undefined): [Goal | null | undefined, (next: Goal | null) => void] {
  const saved = useSyncExternalStore(
    (cb) => (window.addEventListener(GOAL_EVENT, cb), () => window.removeEventListener(GOAL_EVENT, cb)),
    () => window.localStorage.getItem(goalKey(orgId)),
    () => undefined,
  );
  const choose = (next: Goal | null) => {
    window.localStorage[next ? 'setItem' : 'removeItem'](goalKey(orgId), next ?? '');
    window.dispatchEvent(new Event(GOAL_EVENT));
  };
  return [saved === undefined ? undefined : (GOALS.find((g) => g === saved) ?? null), choose];
}
