import { listNames, outcomeText, plainName } from '../connections/words';
import type { CallDetail, CallLine, ResultGroup } from './api';

export const GROUP_TONE: Record<ResultGroup, 'success' | 'neutral' | 'danger'> = { answered: 'success', not_answered: 'neutral', failed: 'danger' };

/** What the Calls page says a call was: the assistant's own result when it chose one, else the system's. */
export const resultText = (c: Pick<CallLine, 'live' | 'result'>): string => (c.live ? 'On the call now' : (c.result?.label ?? ''));

/** The mark an assistant's result can carry; the words match the Set up form. */
export const flagText = (c: { result: { flag: 'callback_wanted' | 'follow_up' | null } | null } | null): string =>
  c?.result?.flag === 'callback_wanted' ? 'Call them back' : c?.result?.flag === 'follow_up' ? 'Follow up' : '';

/** A number as the Calls routes send it: already masked for people who may not see it. */
export function numberText(phone: string | null, format: (p: string) => string): string {
  if (!phone) return '';
  return phone.startsWith('•') ? phone : format(phone);
}

/** Who the call was with. A practice call has nobody behind it: someone on the team played the person. A role without Contacts is never sent the name, which is not the same as no one being there. */
export const whoText = (c: { who: { name: string } | null; practice: boolean; direction: 'in' | 'out' }, seesPeople = true): string =>
  c.who?.name ?? (c.practice ? 'Your team' : !seesPeople ? 'Name not shown to you' : c.direction === 'in' ? 'Unknown caller' : 'Person removed');

/** A saved answer as words; null when nothing was saved. */
export const savedText = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  if (Array.isArray(v)) return v.map((x) => savedText(x) ?? '').filter(Boolean).join(', ') || null;
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}: ${savedText(x) ?? ''}`).join(', ') || null;
  return String(v);
};

/** How one of the assistant's actions went: Done, Did not work, Not allowed, Not confirmed or Too slow. */
export const actionText = (run: { outcome?: string | null; status?: string | null }): string => outcomeText(run) || (run.status ?? '').replace(/_/g, ' ');

const BUILT_IN_NAMES: Record<string, string> = {
  calendar_find_times: 'Looked for free times',
  calendar_book: 'Booked a time',
  calendar_find_booking: 'Looked for their booking',
  calendar_move: 'Moved a booking',
  calendar_cancel: 'Cancelled a booking',
  look_up: 'Looked in your documents',
  take_message: 'Took a message',
};
/** An action's name in plain letters: "find_order" gives "Find order". */
export const actionName = (name: string): string => BUILT_IN_NAMES[name] ?? plainName(name);

/** "2026-12-16T10:00" as "Wed, 16 Dec, 10:00 am": the person's own clock, so no zone is applied. */
export function slotText(start: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(start);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!));
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(/^(\w+) /, '$1, ');
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).replace(' AM', ' am').replace(' PM', ' pm');
  return `${day}, ${time}`;
}

export const PRACTICE_CALENDAR = 'Practice: nothing was written to your calendar';

/** The bookings of a call as sentences. The server's list wins; without it a finished booking is read from the run's own time. */
export function bookingLines(d: Pick<CallDetail, 'calendar' | 'actions' | 'practice'>): { text: string; note: string | null }[] {
  const note = (practice: boolean) => (practice ? PRACTICE_CALENDAR : null);
  if (d.calendar?.length) {
    return d.calendar.map((c) => ({ text: `${c.kind === 'booked' ? 'Booked' : c.kind === 'moved' ? 'Moved to' : 'Cancelled'} ${c.when}`, note: note(c.practice) }));
  }
  return d.actions
    .filter((a) => a.name === 'calendar_book' && actionText(a) === 'Done' && typeof a.arguments?.start === 'string')
    .flatMap((a) => {
      const when = slotText(String(a.arguments!.start));
      return when ? [{ text: `Booked ${when}`, note: note(d.practice) }] : [];
    });
}

/** Why a call is in Needs you when a change was not confirmed. */
export const notConfirmedText = (names: readonly string[]): string =>
  `${listNames(names.map(actionName), 5)} may not have gone through. Check it in your own system, then mark this call as reviewed.`;

/** Where an answer came from: "Opening hours.pdf, page 2". */
export const sourceText = (s: { document: string; page: number | null }): string => (s.page ? `${s.document}, page ${s.page}` : s.document);

/** "monthly_budget" gives "Monthly budget": a saved value's name on the call page. */
export const fieldName = (key: string): string => {
  const text = key.replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`).replace(/_/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export const minutesText = (m: number): string => `${Math.round(m * 100) / 100} ${m === 1 ? 'minute' : 'minutes'}`;
export const rupeesText = (r: number | null): string => (r === null ? '' : `₹${r.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/** The first day of this month in India, as the usage route wants it: "2026-12". */
export function currentMonth(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}`;
}
