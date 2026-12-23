/**
 * The words and small rules of the campaign screens, kept apart from the components so they can be tested: the state line,
 * how far along it is, India-time dates, the questions before Start, and the settings that changed. Plain English
 * (.claude/skills/website-copy). Which buttons and settings exist is the server's call (`actions`, `editable`), never ours.
 */

import { formatPhone } from '@/lib/format';
import type { Campaign, CampaignState, Counts, Estimate, Preview, Settings } from './api';

export const STATE_WORD: Record<CampaignState, string> = {
  draft: 'Not started',
  scheduled: 'Scheduled',
  running: 'Running',
  paused: 'Paused',
  finished: 'Finished',
  cancelled: 'Cancelled',
};

export const STATES = Object.keys(STATE_WORD) as CampaignState[];

export const PRACTICE_LINE = 'Practice: no real phone rings.';
export const NOBODY = 'No one in these lists can be called right now.';

/** A number as the server sent it: a full one is spaced like a mobile, a hidden one (••••1234) stays as it is. */
export const phoneText = (p: string | null): string => (p?.startsWith('+') ? formatPhone(p) : (p ?? ''));

export const peopleWord = (n: number): string => (n === 1 ? '1 person' : `${n.toLocaleString('en-IN')} people`);
export const minutesWord = (n: number): string => `${n.toLocaleString('en-IN')} ${n === 1 ? 'minute' : 'minutes'}`;
/** What `minutesUsed` is: the minutes charged for real calls, or the minutes talked on the practice line. */
export const minutesUsedWords = (c: Pick<Campaign, 'practice'>): { label: string; note?: string } =>
  c.practice ? { label: 'Practice minutes', note: 'Calls of 10 seconds or less and voicemail are not counted.' } : { label: 'Minutes charged' };

/** A campaign opens on Set up while it is being prepared, on Progress once it has begun. */
export const openTab = (c: Pick<Campaign, 'state'>): 'setup' | 'progress' => (c.state === 'draft' || c.state === 'scheduled' ? 'setup' : 'progress');
export const openPath = (c: Pick<Campaign, 'id' | 'state'>): string => `/campaigns/${c.id}/${openTab(c)}`;

// India time. The server and every person of a company read the same clock. --------------------------------------------

const IST = 'Asia/Kolkata';
const parts = (iso: string) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p['year']}-${p['month']}-${p['day']}`, time: `${p['hour']}:${p['minute']}` };
};

/** "2026-12-24T10:00": what a date and time box holds for this moment, read on India's clock. */
export const toInput = (iso: string | null): string => {
  if (!iso) return '';
  const p = parts(iso);
  return `${p.date}T${p.time}`;
};
/** The moment a date and time box means: its text is India time. */
export const fromInput = (value: string): string | null => (value ? new Date(`${value}:00+05:30`).toISOString() : null);
/** "2026-12-31": the day of a moment, in India. */
export const dayInput = (iso: string | null): string => (iso ? parts(iso).date : '');
/** An end date runs to the end of that day, India time. */
export const endOfDay = (day: string): string | null => (day ? new Date(`${day}T23:59:00+05:30`).toISOString() : null);

const hour12 = (h: number, m: number) => `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;

/** "5 Jan, 10 am": a moment on India's clock, with the year when it is not this one. */
export function when(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  const d = new Date(iso);
  const day = d.toLocaleDateString('en-IN', { timeZone: IST, day: 'numeric', month: 'short', ...(parts(iso).date.slice(0, 4) === parts(now.toISOString()).date.slice(0, 4) ? {} : { year: 'numeric' }) });
  const [h, m] = parts(iso).time.split(':').map(Number) as [number, number];
  return `${day}, ${hour12(h, m)}`;
}

export const hourLabel = (h: number): string => (h % 24 === 0 ? 'midnight' : h === 12 ? 'noon' : hour12(h, 0));

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Monday first, as a week is read here. The numbers are the server's: 0 is Sunday. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0].map((n) => ({ value: n, label: DAYS[n]!.slice(0, 3), long: DAYS[n]! }));

export function daysText(days: readonly number[]): string {
  if (days.length === 7) return 'every day';
  const sorted = WEEK.filter((d) => days.includes(d.value));
  return sorted.map((d) => d.long).join(', ');
}

// Header and progress ------------------------------------------------------------------------------------------------------

/** The one plain line under the name. The server's own words for a wait or a pause win. */
export function statusLine(c: Campaign): string {
  const line: string[] = [];
  switch (c.state) {
    case 'draft':
      line.push('Nobody is called until you start it.');
      break;
    case 'scheduled':
      line.push(c.startsAt ? `Starts ${when(c.startsAt)}, India time.` : 'Waiting for its start time.');
      break;
    case 'running':
      line.push(c.waitingText ?? 'Calling people now.');
      break;
    case 'paused':
      line.push(c.pauseText ?? 'Paused. No new calls start until you resume it.');
      break;
    case 'finished':
      line.push(`Finished${c.finishedAt ? ` ${when(c.finishedAt)}, India time` : ''}. Nobody is left to call.`);
      break;
    case 'cancelled':
      line.push(`Cancelled${c.finishedAt ? ` ${when(c.finishedAt)}, India time` : ''}. People not yet called were not called.`);
      break;
  }
  if (c.practice && c.state !== 'draft') line.push(c.state === 'finished' || c.state === 'cancelled' ? 'This was a practice. No real phone rang.' : PRACTICE_LINE);
  return line.join(' ');
}

/** The people who will be called or were: everyone except those left out. */
export const toCall = (n: Counts): number => n.people - n.skipped;
/** Everyone who has been rung at least once and is no longer on the line: a person waiting for a second try was called. */
export const called = (n: Counts): number => n.done + n.noConnect + n.retry;

/** "12 of 480 called", or what a draft has instead. */
export function calledText(c: Pick<Campaign, 'state' | 'counts'>): string {
  if (c.state === 'draft') return 'Not started';
  return `${called(c.counts).toLocaleString('en-IN')} of ${toCall(c.counts).toLocaleString('en-IN')} called`;
}

/** The six counts, in the order a call goes through them. They add up to the people. */
export const SIX: { key: keyof Omit<Counts, 'people'>; label: string; help: string }[] = [
  { key: 'waiting', label: 'Waiting', help: 'Not called yet' },
  { key: 'calling', label: 'On a call now', help: 'Ringing or talking' },
  { key: 'retry', label: 'Will try again', help: 'Called, with another try to come' },
  { key: 'done', label: 'Finished', help: 'No more calls needed' },
  { key: 'noConnect', label: 'Did not connect', help: 'Nobody picked up, busy, not reachable or the call failed' },
  { key: 'skipped', label: 'Not called', help: 'Left out, or not allowed to be called' },
];

/** How long is left. Under 10 finished calls the server gives no number, and we do not make one up. */
export function timeLeft(c: Pick<Campaign, 'state' | 'minutesLeftEstimate'> & { counts?: Pick<Counts, 'waiting' | 'calling' | 'done' | 'noConnect'> }): string | null {
  if (c.state !== 'running') return null;
  // Only people to ring again later are left: the wait is not call time, "Next call" says when.
  if (c.counts && c.counts.waiting === 0 && c.counts.calling === 0) return null;
  if (c.minutesLeftEstimate === null) {
    // With 10 calls finished the server holds the number back only while the next call waits for a later time: "Next call" says when.
    if (c.counts && c.counts.done + c.counts.noConnect >= 10) return null;
    return 'Not enough calls yet';
  }
  return c.minutesLeftEstimate < 1 ? 'Less than a minute' : `About ${minutesWord(c.minutesLeftEstimate)}`;
}

/** "Last updated 12 seconds ago", from a whole number of seconds. */
export function ago(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 5) return 'Last updated just now';
  if (s < 60) return `Last updated ${s} seconds ago`;
  const m = Math.floor(s / 60);
  return `Last updated ${m} ${m === 1 ? 'minute' : 'minutes'} ago`;
}

// Moves that need a word first ---------------------------------------------------------------------------------------------

export const startQuestion = (n: number): string => `Call ${peopleWord(n)} now?`;

/** What a left-out reason says after a count: "4 have not said yes to calls". */
const LEFT_OUT_SAY: Record<string, string> = {
  no_consent: 'have not said yes to calls',
  opted_out: 'are on your do-not-call list',
  invalid_number: 'have a number that can’t be called',
  platform_blocked_number: 'have a number we can’t call',
  promotional_not_allowed: 'cannot get sales calls yet',
  in_more_than_one_list: 'are on more than one list, and are called once',
  left_out: 'are on a list you left out',
  in_other_campaign: 'are in another campaign that is running',
};
/** "1 of 5 will be called. 4 have not said yes to calls." */
export function leftOutText(p: Pick<Preview, 'people' | 'willCall' | 'reasons'>): string {
  const n = (x: number) => x.toLocaleString('en-IN');
  return [`${n(p.willCall)} of ${n(p.people)} will be called.`, ...p.reasons.map((r) => `${n(r.count)} ${r.code === 'missing_detail' ? `have ${r.label.charAt(0).toLowerCase()}${r.label.slice(1)}` : (LEFT_OUT_SAY[r.code] ?? `are left out (${r.label.charAt(0).toLowerCase()}${r.label.slice(1)})`)}.`)].join(' ');
}
export const changedQuestion = (n: number): string => `The count changed to ${n.toLocaleString('en-IN')}. Start with ${n.toLocaleString('en-IN')}?`;

export function startBody(c: Pick<Campaign, 'practice'>, practice: boolean): string {
  return `HRVoice starts calling now, inside your calling hours and limits. You can pause or cancel at any time. ${practice || c.practice ? PRACTICE_LINE : 'These are real phone calls and use your minutes.'}`;
}

export const cancelBody = (c: Pick<Campaign, 'counts'>): string => {
  const left = c.counts.waiting + c.counts.retry;
  return `${left === 0 ? 'Nobody is waiting to be called.' : `${peopleWord(left)} not yet called will not be called.`} Calls already on the line finish and are saved. This can’t be undone, and a cancelled campaign can’t be started again. You can make a copy of it.`;
};

/** The words the server puts in its refusals, read back. The API sends a name and a count only inside the sentence. */
export const staleName = (message: string): string => /^Changed by (.+?),? reload/i.exec(message.trim())?.[1] ?? 'someone else';
export const staleText = (name: string): string => `Changed by ${name}. Reload to see it.`;
export const changedCount = (message: string): number | null => {
  const n = /changed to ([\d,]+)/i.exec(message)?.[1];
  return n ? Number(n.replace(/,/g, '')) : null;
};

/** A moment too far or too near for the Schedule box: now and 60 days ahead, as the box wants them. */
export const scheduleRange = (now: Date): { min: string; max: string } => ({ min: toInput(now.toISOString()), max: toInput(new Date(now.getTime() + 60 * 86_400_000).toISOString()) });

// Estimate -----------------------------------------------------------------------------------------------------------------

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** The estimate as short lines; the last may be a warning (second item of the pair). */
export function estimateLines(e: Estimate): { lines: string[]; warning: string | null } {
  const lines: string[] = [];
  const range = <T extends number>(a: T | null, b: T, f: (n: T) => string) => (a === null || a === b ? f(b) : `${f(a)} to ${f(b)}`);
  // A role without usage or billing access gets no minutes or rupees from the server: say nothing about them.
  if (e.maxMinutes !== null) {
    if (!e.hasHistory) lines.push(e.maxMinutes === 0 ? 'No call history yet.' : `No call history yet. At most ${minutesWord(e.maxMinutes)}.`);
    else lines.push(`${e.minMinutes === null || e.minMinutes === e.maxMinutes ? '' : `${e.minMinutes} to `}${minutesWord(e.maxMinutes)}.`);
  }
  if (e.maxRupees !== null) lines.push(`About ${range(e.minRupees, e.maxRupees, rupees)} at your plan rate, before GST.`);
  if (e.minutesLeft !== null) lines.push(`You have ${minutesWord(e.minutesLeft)} left.`);
  return { lines, warning: e.enoughMinutes ? null : 'You may not have enough minutes. The campaign pauses when they run out, and you can add minutes and resume.' };
}

// Failures by reason --------------------------------------------------------------------------------------------------------

/** Why a person did not connect or was not called after Start, and whether another try may be asked for (the server decides in the end). */
export const FAILURES: { code: string; label: string; retry: boolean; state: 'no_connect' | 'skipped' }[] = [
  { code: 'no_answer', label: 'Did not pick up', retry: true, state: 'no_connect' },
  { code: 'busy', label: 'Line was busy', retry: true, state: 'no_connect' },
  { code: 'voicemail', label: 'Went to voicemail', retry: true, state: 'no_connect' },
  { code: 'network', label: 'Call dropped', retry: true, state: 'no_connect' },
  { code: 'engine_error', label: 'Failed on our side', retry: true, state: 'no_connect' },
  { code: 'unreachable', label: 'Number not reachable', retry: true, state: 'no_connect' },
  { code: 'carrier_blocked', label: 'Blocked by the phone company', retry: true, state: 'no_connect' },
  { code: 'invalid_number', label: 'Number can’t be called', retry: false, state: 'no_connect' },
  { code: 'opted_out', label: 'On your do-not-call list', retry: false, state: 'skipped' },
  { code: 'consent_expired', label: 'Said yes too long ago', retry: false, state: 'skipped' },
  { code: 'no_consent', label: 'Have not said yes to calls', retry: false, state: 'skipped' },
  { code: 'dnd', label: 'On the national do-not-disturb list', retry: false, state: 'skipped' },
  { code: 'calls_blocked', label: 'Calls are blocked for your company', retry: false, state: 'skipped' },
  { code: 'country_not_allowed', label: 'Country not allowed', retry: false, state: 'skipped' },
  { code: 'platform_blocked_number', label: 'We can’t call this number', retry: false, state: 'skipped' },
  { code: 'promotional_not_allowed', label: 'Promotional calls not allowed', retry: false, state: 'skipped' },
  { code: 'end_date', label: 'Not called: end date reached', retry: false, state: 'skipped' },
  { code: 'cancelled', label: 'Not called: campaign cancelled', retry: false, state: 'skipped' },
  { code: 'deleted', label: 'Person deleted', retry: false, state: 'skipped' },
  { code: 'failed', label: 'Call failed', retry: false, state: 'skipped' },
];

/** A reason a person chose Try again for, saved as the codes ("no_answer, busy"), said in words. */
export const reasonsText = (reason: string | null): string | null =>
  reason ? reason.split(',').map((r) => FAILURES.find((f) => f.code === r.trim())?.label ?? r.trim().replace(/_/g, ' ')).join(', ') : null;

// Details the assistant's words use ---------------------------------------------------------------------------------------

/** Spoken without a value from us: the name is read as "there" when missing, the company is always known. */
const BUILT_IN = new Set(['first_name', 'name', 'company']);

/** Each {{detail}} in the texts that nothing built in supplies, lower case, once. */
export function usedDetails(texts: readonly (string | null | undefined)[]): string[] {
  const keys = new Set<string>();
  for (const t of texts) for (const m of (t ?? '').matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) if (!BUILT_IN.has(m[1]!.toLowerCase())) keys.add(m[1]!.toLowerCase());
  return [...keys].slice(0, 30);
}
export const detailName = (key: string): string => key.replace(/_/g, ' ');

export const DETAIL_NAME = /^[A-Za-z0-9_]{1,40}$/;
export const MAX_DETAILS = 20;

/** Problems with the campaign's own details before they are sent: blank-valued rows are simply not sent. */
export function detailProblem(rows: readonly { name: string; value: string }[]): string | null {
  const named = rows.filter((r) => r.name.trim() || r.value.trim());
  if (named.length > MAX_DETAILS) return 'Up to 20 details.';
  for (const r of named) {
    if (!DETAIL_NAME.test(r.name.trim())) return 'Use 1 to 40 letters, numbers or underscores for a detail’s name.';
    if (r.value.trim().length > 500) return 'A detail can be up to 500 characters.';
  }
  const names = named.map((r) => r.name.trim().toLowerCase());
  return new Set(names).size === names.length ? null : 'Each detail needs its own name.';
}
export const detailsOf = (rows: readonly { name: string; value: string }[]): Record<string, string> =>
  Object.fromEntries(rows.filter((r) => r.name.trim() && r.value.trim()).map((r) => [r.name.trim(), r.value.trim()]));

// Settings -------------------------------------------------------------------------------------------------------------------

/** What the Set up form holds. Numbers stay text while they are typed. */
export interface Form {
  name: string;
  agentId: string;
  listIds: string[];
  leaveOutListIds: string[];
  rows: { name: string; value: string }[];
  startsAt: string | null;
  endsAt: string | null;
  days: number[];
  startHour: number | null;
  endHour: number | null;
  callsAtOnce: string;
  callsPerDay: string;
  extraTries: string;
  budgetMinutes: string;
  callingNumberId: string | null;
}

export const formOf = (c: Campaign): Form => ({
  name: c.name,
  agentId: c.assistant?.id ?? '',
  listIds: c.lists.map((l) => l.id),
  leaveOutListIds: c.leaveOut.map((l) => l.id),
  rows: Object.entries(c.details).map(([name, value]) => ({ name, value })),
  startsAt: c.startsAt,
  endsAt: c.endsAt,
  days: c.days,
  startHour: c.startHour,
  endHour: c.endHour,
  callsAtOnce: String(c.callsAtOnce),
  callsPerDay: c.callsPerDay === null ? '' : String(c.callsPerDay),
  extraTries: String(c.extraTries),
  budgetMinutes: c.budgetMinutes === null ? '' : String(c.budgetMinutes),
  callingNumberId: c.callingNumber?.id ?? null,
});

/** A number typed in Limits that the server would refuse: it must be a whole number of 1 or more (the optional ones may be empty). */
export function numberProblems(f: Pick<Form, 'callsAtOnce' | 'callsPerDay' | 'budgetMinutes'>): Partial<Record<'callsAtOnce' | 'callsPerDay' | 'budgetMinutes', string>> {
  const bad = (s: string, optional: boolean) => !(optional && s.trim() === '') && !/^[1-9]\d*$/.test(s.trim());
  const say = 'Use a whole number, 1 or more.';
  return {
    ...(bad(f.callsAtOnce, false) ? { callsAtOnce: say } : {}),
    ...(bad(f.callsPerDay, true) ? { callsPerDay: say } : {}),
    ...(bad(f.budgetMinutes, true) ? { budgetMinutes: say } : {}),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const whole = (s: string): number | null => (s.trim() === '' ? null : Number(s));
const sortedNumbers = (n: readonly number[]) => [...n].sort((a, b) => a - b);
const sortedText = (n: readonly string[]) => [...n].sort();

/** Only what differs from the saved campaign, and only what the server says may change. */
export function changes(c: Campaign, f: Form): Settings {
  const out: Settings = {};
  const can = (s: Campaign['editable'][number]) => c.editable.includes(s);
  const base = formOf(c);
  if (can('name') && f.name.trim() !== c.name) out.name = f.name.trim();
  if (can('agentId') && f.agentId !== base.agentId) out.agentId = f.agentId;
  if (can('listIds') && !same(sortedText(f.listIds), sortedText(base.listIds))) out.listIds = f.listIds;
  if (can('leaveOutListIds') && !same(sortedText(f.leaveOutListIds), sortedText(base.leaveOutListIds))) out.leaveOutListIds = f.leaveOutListIds;
  if (can('details') && !same(detailsOf(f.rows), c.details)) out.details = detailsOf(f.rows);
  if (can('startsAt') && f.startsAt !== c.startsAt) out.startsAt = f.startsAt;
  if (can('endsAt') && f.endsAt !== c.endsAt) out.endsAt = f.endsAt;
  if (can('days') && !same(sortedNumbers(f.days), sortedNumbers(c.days))) out.days = f.days;
  if ((can('startHour') || can('endHour')) && (f.startHour !== c.startHour || f.endHour !== c.endHour)) {
    out.startHour = f.startHour;
    out.endHour = f.endHour;
  }
  if (can('callsAtOnce') && f.callsAtOnce !== base.callsAtOnce) out.callsAtOnce = Number(f.callsAtOnce);
  if (can('callsPerDay') && f.callsPerDay !== base.callsPerDay) out.callsPerDay = whole(f.callsPerDay);
  if (can('extraTries') && f.extraTries !== base.extraTries) out.extraTries = Number(f.extraTries);
  if (can('budgetMinutes') && f.budgetMinutes !== base.budgetMinutes) out.budgetMinutes = whole(f.budgetMinutes);
  if (can('callingNumberId') && f.callingNumberId !== base.callingNumberId) out.callingNumberId = f.callingNumberId;
  return out;
}

/** Why a setting cannot be changed now. The server's `editable` says which; this says why. */
export const lockedWhy = (state: CampaignState): string =>
  state === 'finished' || state === 'cancelled' ? `A ${state} campaign can’t be changed. Make a copy to run it again.` : `Can’t be changed while the campaign is ${state}.`;

// History --------------------------------------------------------------------------------------------------------------------

/** An old or new value as a person reads it: dates on India's clock, days by name, hours as times. */
export function valueText(field: string | null, value: string | null): string {
  if (value === null || value === '' || value === 'none') return 'Not set';
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value)) return when(value);
  if (field === 'Days') return daysText(value.split(',').map((x) => Number(x.trim())));
  if ((field === 'Start hour' || field === 'End hour') && /^\d+$/.test(value)) return hourLabel(Number(value));
  return value;
}

// People ---------------------------------------------------------------------------------------------------------------------

export const PERSON_STATE: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }> = {
  waiting: { label: 'Waiting', tone: 'neutral' },
  calling: { label: 'On a call now', tone: 'info' },
  retry: { label: 'Will try again', tone: 'warning' },
  done: { label: 'Finished', tone: 'success' },
  no_connect: { label: 'Did not connect', tone: 'danger' },
  skipped: { label: 'Not called', tone: 'neutral' },
};

/** Why people were left out when the campaign began, in the server's words (the preview's reasons). */
const LEFT_OUT: { code: string; label: string }[] = [
  { code: 'in_more_than_one_list', label: 'In more than one chosen list' },
  { code: 'left_out', label: 'In a list you left out' },
  { code: 'missing_detail', label: 'Missing a detail the assistant needs' },
  { code: 'in_other_campaign', label: 'Already in another running campaign' },
];

/** Every reason the People filter offers (a reason in both lists is listed once, from FAILURES). */
export const REASON_CHOICES = [...FAILURES.map(({ code, label }) => ({ code, label })), ...LEFT_OUT];

/** The reasons under four plain names; a code that is in none of them is listed under Other. */
export const REASON_GROUPS: { label: string; codes: string[] }[] = [
  { label: 'Did not pick up', codes: ['no_answer', 'busy', 'voicemail', 'network', 'unreachable'] },
  { label: 'Not allowed to call', codes: ['opted_out', 'consent_expired', 'no_consent', 'dnd', 'calls_blocked', 'country_not_allowed', 'platform_blocked_number', 'promotional_not_allowed', 'invalid_number'] },
  { label: 'Problem on our side', codes: ['engine_error', 'failed', 'carrier_blocked'] },
  { label: 'Left out of the campaign', codes: ['in_more_than_one_list', 'left_out', 'missing_detail', 'in_other_campaign', 'end_date', 'cancelled', 'deleted'] },
];
