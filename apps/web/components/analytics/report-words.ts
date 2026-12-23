/** Words and dates of the Reports screens, kept apart so they can be tested. */

import { formatDuration } from '@/lib/format';
import type { CallNumbers, ReportFilter } from './reports-api';

export const DEFAULT_TZ = 'Asia/Kolkata';

export type PeriodKey = 'today' | '7d' | '30d' | 'month' | 'custom';

export const PERIODS: { value: PeriodKey; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'custom', label: 'Pick dates' },
];

export const ZONES: { value: string; label: string }[] = [
  { value: DEFAULT_TZ, label: 'India time' },
  { value: 'Asia/Dubai', label: 'Dubai' },
  { value: 'Asia/Singapore', label: 'Singapore' },
  { value: 'Europe/London', label: 'London' },
  { value: 'America/New_York', label: 'New York' },
  { value: 'UTC', label: 'UTC' },
];

/** Today's date ("2026-12-23") where `tz` is. */
export const dayIn = (tz: string, now: Date = new Date()): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);

const shift = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The first and last day of a period, in the chosen time zone. "Own dates" keeps whatever was typed. */
export function periodRange(period: PeriodKey, tz: string, own: { from?: string; to?: string } = {}, now: Date = new Date()): { from?: string; to?: string } {
  const today = dayIn(tz, now);
  switch (period) {
    case 'today':
      return { from: today, to: today };
    case '7d':
      return { from: shift(today, -6), to: today };
    case '30d':
      return { from: shift(today, -29), to: today };
    case 'month':
      return { from: `${today.slice(0, 8)}01`, to: today };
    default:
      return { ...(own.from ? { from: own.from } : {}), ...(own.to ? { to: own.to } : {}) };
  }
}

/** The filter as it is saved in the address: the period's name, not its days, so "last 7 days" stays that tomorrow. */
export interface ReportView {
  period: PeriodKey;
  from?: string;
  to?: string;
  tz: string;
  assistantId?: string;
  campaignId?: string;
}

export const DEFAULT_VIEW: ReportView = { period: '30d', tz: DEFAULT_TZ };

const isPeriod = (v: string | null): v is PeriodKey => PERIODS.some((p) => p.value === v);

const validZone = (z: string | null): boolean => {
  try {
    return !!z && !!new Intl.DateTimeFormat('en-CA', { timeZone: z });
  } catch {
    return false;
  }
};

export function viewFromSearch(search: string): ReportView {
  const p = new URLSearchParams(search);
  const period = p.get('period');
  const day = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(p.get(k) ?? '') ? (p.get(k) as string) : undefined);
  return {
    period: isPeriod(period) ? period : DEFAULT_VIEW.period,
    ...(day('from') ? { from: day('from') } : {}),
    ...(day('to') ? { to: day('to') } : {}),
    tz: validZone(p.get('tz')) ? p.get('tz')! : DEFAULT_TZ,
    ...(p.get('assistantId') ? { assistantId: p.get('assistantId')! } : {}),
    ...(p.get('campaignId') ? { campaignId: p.get('campaignId')! } : {}),
  };
}

/** The address of a view. Nothing that is the usual is written, so the plain page has a plain address. */
export function searchOfView(v: ReportView): string {
  const p = new URLSearchParams();
  if (v.period !== DEFAULT_VIEW.period) p.set('period', v.period);
  if (v.period === 'custom') {
    if (v.from) p.set('from', v.from);
    if (v.to) p.set('to', v.to);
  }
  if (v.tz !== DEFAULT_TZ) p.set('tz', v.tz);
  if (v.assistantId) p.set('assistantId', v.assistantId);
  if (v.campaignId) p.set('campaignId', v.campaignId);
  return p.toString();
}

/** What the server is asked: days, zone (left out for India) and the two filters. */
export function filterOfView(v: ReportView, now: Date = new Date()): ReportFilter {
  const range = periodRange(v.period, v.tz, v, now);
  return {
    ...range,
    ...(v.tz !== DEFAULT_TZ ? { tz: v.tz } : {}),
    ...(v.assistantId ? { assistantId: v.assistantId } : {}),
    ...(v.campaignId ? { campaignId: v.campaignId } : {}),
  };
}

/** The Calls page's address for the same filter, so its total is this page's number of calls. */
export function callsLink(f: ReportFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  const text = p.toString();
  return `/calls${text ? `?${text}` : ''}`;
}

export const countText = (n: number, one: string, many: string): string => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** A share as "62%", or a dash when there is nothing to divide. */
export const percentText = (n: number | null): string => (n === null ? '–' : `${n}%`);

/** A length as minutes and seconds ("1:05"), or a dash when no call was answered. */
export const lengthText = (seconds: number | null): string => formatDuration(seconds) || '–';

/** Minutes charged as a figure; null (this person may not see cost) is nothing at all. */
export const minutesFigure = (m: number | null): string | null => (m === null ? null : `${Math.round(m * 100) / 100}`);

export const rupeesFigure = (r: number | null): string | null =>
  r === null ? null : `₹${r.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The chart's days: every day from the first to the last, a day with no calls as 0. Calls are all that were made or taken. */
export function chartDays(byDay: { day: string; dialled: number; incoming: number }[], from?: string, to?: string): { start: number; day: number; calls: number }[] {
  if (byDay.length === 0 && !(from && to)) return [];
  const first = from ?? byDay[0]!.day;
  const last = to ?? byDay[byDay.length - 1]!.day;
  const have = new Map(byDay.map((d) => [d.day, d.dialled + d.incoming]));
  const days = [];
  for (let day = first; day <= last && days.length < 400; day = shift(day, 1)) {
    const start = Date.parse(`${day}T00:00:00Z`);
    days.push({ start, day: new Date(start).getUTCDate(), calls: have.get(day) ?? 0 });
  }
  return days;
}

/** Bars that add up: the result mix with its total. */
export const resultsTotal = (results: { count: number }[]): number => results.reduce((n, r) => n + r.count, 0);

/** "1 Dec to 23 Dec 2026", "23 Dec 2026", or "all time" for a period with no days. */
export function rangeLabel(from?: string, to?: string): string {
  const show = (day: string, year: boolean) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  if (from && to) return from === to ? show(from, true) : `${show(from, from.slice(0, 4) !== to.slice(0, 4))} to ${show(to, true)}`;
  if (from) return `from ${show(from, true)}`;
  if (to) return `up to ${show(to, true)}`;
  return 'all time';
}

/** A count with its share beside it: "6 (60%)", or the count alone when there is no share. */
export const withShare = (n: number, rate: number | null): string => (rate === null ? `${n}` : `${n} (${rate}%)`);

/** Two versions of one assistant, one line per measure. Cost is a line only when both versions carry it. */
export function compareRows(a: CallNumbers, b: CallNumbers): { label: string; a: string; b: string }[] {
  const rows = [
    { label: 'Calls', a: `${a.calls}`, b: `${b.calls}` },
    { label: 'Calls made', a: `${a.dialled}`, b: `${b.dialled}` },
    { label: 'Picked up', a: withShare(a.answered, a.answerRate), b: withShare(b.answered, b.answerRate) },
    { label: 'Talked to the end', a: withShare(a.completed, a.completionRate), b: withShare(b.completed, b.completionRate) },
    { label: 'Average length', a: lengthText(a.averageSeconds), b: lengthText(b.averageSeconds) },
    { label: 'Middle length', a: lengthText(a.medianSeconds), b: lengthText(b.medianSeconds) },
  ];
  if (a.goal || b.goal) rows.push({ label: `Goal: ${(a.goal ?? b.goal)!.label}`, a: a.goal ? withShare(a.goal.count, a.goal.rate) : '–', b: b.goal ? withShare(b.goal.count, b.goal.rate) : '–' });
  if (a.minutesCharged !== null && b.minutesCharged !== null) rows.push({ label: 'Minutes charged', a: minutesFigure(a.minutesCharged)!, b: minutesFigure(b.minutesCharged)! });
  return rows;
}
