/** Number rules in plain words: a sentence for each rule, times in and out of the form, and rules that can never be reached. */

export interface Rule {
  days: number[] | null; // 0 Sunday to 6 Saturday; null = every day
  fromMinute: number | null; // null with toMinute = all day
  toMinute: number | null;
  timeZone: string | null; // null = India time
  listId: string | null;
  action: 'assistant' | 'person';
  agentId: string | null;
  personNumber: string | null;
}

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** Monday first, as people read a week. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export const ZONES: { value: string | null; label: string }[] = [
  { value: null, label: 'India time' },
  { value: 'Asia/Dubai', label: 'Dubai time' },
  { value: 'Asia/Singapore', label: 'Singapore time' },
  { value: 'Europe/London', label: 'London time' },
  { value: 'America/New_York', label: 'New York time' },
  { value: 'America/Los_Angeles', label: 'Los Angeles time' },
  { value: 'Australia/Sydney', label: 'Sydney time' },
];
export const zoneWords = (zone: string | null) => ZONES.find((z) => z.value === zone)?.label ?? zone ?? 'India time';

/** 1200 -> "8 pm", 510 -> "8:30 am", 0 or 1440 -> "midnight", 720 -> "noon". */
export function clockWords(minute: number): string {
  const m = minute % 1440;
  if (m === 0) return 'midnight';
  if (m === 720) return 'noon';
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** "Monday to Friday", "Saturday and Sunday", "Monday, Wednesday and Friday", "Every day". */
export function daysWords(days: number[] | null): string {
  const set = new Set(days ?? []);
  if (!days || set.size === 7) return 'Every day';
  const ordered = WEEK_ORDER.filter((d) => set.has(d));
  const runs: number[][] = [];
  for (const d of ordered) {
    const last = runs[runs.length - 1];
    if (last && WEEK_ORDER.indexOf(d as never) === WEEK_ORDER.indexOf(last[last.length - 1] as never) + 1) last.push(d);
    else runs.push([d]);
  }
  const parts = runs.flatMap((r) => (r.length >= 3 ? [`${DAY_NAMES[r[0]!]} to ${DAY_NAMES[r[r.length - 1]!]}`] : r.map((d) => DAY_NAMES[d]!)));
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export const timeWords = (r: Pick<Rule, 'fromMinute' | 'toMinute'>) =>
  r.fromMinute === null || r.toMinute === null ? 'all day' : `${clockWords(r.fromMinute)} to ${clockWords(r.toMinute)}`;

export interface Names {
  agent: (id: string | null) => string;
  list: (id: string | null) => string;
}

/** "Monday to Friday, 8 pm to 9 am: Closed hours assistant answers". */
export function ruleSentence(r: Rule, names: Names): string {
  const when = [r.days || r.fromMinute !== null ? `${daysWords(r.days)}, ${timeWords(r)}` : 'At any time'];
  if (r.timeZone && (r.days || r.fromMinute !== null)) when.push(zoneWords(r.timeZone));
  if (r.listId) when.push(`only people on ${names.list(r.listId)}`);
  const who = r.action === 'person' ? `A person${r.personNumber ? ` at ${r.personNumber}` : ''} answers` : `${names.agent(r.agentId)} answers`;
  return `${when.join(', ')}: ${who}`;
}

/** The minutes of the week a rule holds in, as booleans. A window across midnight belongs to the day it started on. */
function slots(r: Rule): Uint8Array {
  const out = new Uint8Array(7 * 1440);
  for (let d = 0; d < 7; d++) {
    if (r.days && !r.days.includes(d)) continue;
    if (r.fromMinute === null || r.toMinute === null) out.fill(1, d * 1440, (d + 1) * 1440);
    else if (r.fromMinute < r.toMinute) out.fill(1, d * 1440 + r.fromMinute, d * 1440 + r.toMinute);
    else {
      out.fill(1, d * 1440 + r.fromMinute, (d + 1) * 1440);
      const next = (d + 1) % 7;
      out.fill(1, next * 1440, next * 1440 + r.toMinute);
    }
  }
  return out;
}

const hasClock = (r: Rule) => r.days !== null || r.fromMinute !== null;

/**
 * For each rule, the position (0-based) of an earlier rule that already takes every call it would, or null.
 * Rules in different time zones are only compared when the earlier one has no days or times at all.
 */
export function unreachable(rules: Rule[]): (number | null)[] {
  const cache = rules.map((r) => slots(r));
  return rules.map((b, j) => {
    for (let i = 0; i < j; i++) {
      const a = rules[i]!;
      if (a.listId && a.listId !== b.listId) continue;
      if (hasClock(a) && (a.timeZone ?? null) !== (b.timeZone ?? null)) continue;
      if (!hasClock(a)) return i;
      const sa = cache[i]!;
      const sb = cache[j]!;
      let covered = true;
      for (let k = 0; k < sb.length; k++) if (sb[k] && !sa[k]) { covered = false; break; }
      if (covered) return i;
    }
    return null;
  });
}

export const unreachableWords = (above: number) =>
  `This rule can never be reached. Rule ${above + 1} above it already takes every call it would.`;

/** "20:00" <-> 1200. 00:00 as an end time is the end of the day (1440). */
export const minuteFromTime = (t: string, end = false): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return end && v === 0 ? 1440 : v;
};
export const timeFromMinute = (m: number | null): string => {
  if (m === null) return '';
  const v = m % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
};
