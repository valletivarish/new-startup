import { callStateKey, getStateMeta } from './status-labels';
import type { CallOutcomes, DayCalls, UsagePeriod } from './usage';

/** One month of calls as the server counted them (GET /hiring/reports; apps/api hiring/reports.ts). */
export interface ReportCounts {
  total: number;
  connected: number;
  notConnected: number;
  inProgress: number;
  minutes: number;
  reasons: { reason: string | null; count: number }[];
}
export interface ReportDay {
  day: string;
  calls: number;
}

/** "2026-12", the month the server is asked for: the period's own year and month. */
export const monthKey = (period: UsagePeriod): string => period.start.toISOString().slice(0, 7);

/** The server's counts in the shape the outcome bars read; reasons with the same words are added together. */
export function toOutcomes(counts: ReportCounts): CallOutcomes {
  const reasons = new Map<string, CallOutcomes['reasons'][number]>();
  for (const { reason, count } of counts.reasons) {
    const key = callStateKey({ callStatus: 'failed', failureReason: reason }) ?? 'failed';
    const { label } = getStateMeta('call', key);
    const row = reasons.get(label) ?? { key, label, count: 0 };
    row.count += count;
    reasons.set(label, row);
  }
  return {
    total: counts.total,
    connected: counts.connected,
    notConnected: counts.notConnected,
    inProgress: counts.inProgress,
    reasons: [...reasons.values()].sort((a, b) => b.count - a.count),
  };
}

/** Every day of the month for the chart; a day that hasn't come yet is unknown (null), never 0. */
export function toDays(byDay: readonly ReportDay[], period: UsagePeriod, now = Date.now()): DayCalls[] {
  const counted = new Map(byDay.map((d) => [d.day, d.calls]));
  const days: DayCalls[] = [];
  for (let start = period.start.getTime(); start < period.end.getTime(); start += 86_400_000) {
    const key = new Date(start).toISOString().slice(0, 10);
    days.push({ start, day: days.length + 1, calls: start > now ? null : (counted.get(key) ?? 0) });
  }
  return days;
}
