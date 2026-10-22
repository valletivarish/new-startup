/** Rows as the log shows them: newest first, with repeats of the same view folded into one. */
export interface GroupableEvent {
  id: string;
  actorUserId: string | null;
  eventType: string;
  createdAt: string;
}

export interface EventGroup<T> {
  event: T;
  /** How many identical views this row stands for (1 = just itself). */
  count: number;
  /** When the earliest of them happened. */
  firstAt: string;
}

/** Page visits repeat as someone moves around; a change never folds into another. */
const FOLDS = new Set(['authz.sensitive_access']);
const WINDOW_MS = 30 * 60_000;

/**
 * Folds neighbouring page visits by the same person with the same sentence (`label`) that happened
 * within 30 minutes of each other. Input is newest first; each group shows its newest event.
 */
export function groupRepeats<T extends GroupableEvent>(events: readonly T[], label: (e: T) => string): EventGroup<T>[] {
  const out: EventGroup<T>[] = [];
  for (const event of events) {
    const last = out.at(-1);
    if (
      last &&
      FOLDS.has(event.eventType) &&
      last.event.eventType === event.eventType &&
      last.event.actorUserId === event.actorUserId &&
      label(last.event) === label(event) &&
      Date.parse(last.firstAt) - Date.parse(event.createdAt) <= WINDOW_MS
    ) {
      last.count += 1;
      last.firstAt = event.createdAt;
    } else {
      out.push({ event, count: 1, firstAt: event.createdAt });
    }
  }
  return out;
}
