import type { FollowUp } from './api';

/*
  The call HRVoice has planned to a person, in words: "HRVoice will call again today at 6 pm. They
  asked to be called later." Times are India time, like the calling hours.
*/

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

const WHY: Record<FollowUp['reason'], string> = {
  callback_requested: 'They asked to be called later.',
  no_answer: 'They didn’t pick up.',
  busy: 'Their line was busy.',
  voicemail: 'The call reached voicemail.',
  network: 'The call didn’t connect.',
  engine_error: 'The call didn’t connect.',
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const istDay = (t: number) => Math.floor((t + IST_OFFSET_MS) / DAY_MS);

/** "6 pm", "6:30 pm". */
function clock(t: number): string {
  const m = Math.floor((t + IST_OFFSET_MS) / 60_000) % 1440;
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${h % 12 || 12}${min ? `:${String(min).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** "today at 6 pm", "tomorrow at 9 am", "Fri, 25 Dec at 11:30 am". */
export function whenLabel(at: string, now: Date = new Date()): string {
  const t = Date.parse(at);
  const days = istDay(t) - istDay(now.getTime());
  // A UTC reading of the India-shifted instant is the India calendar date.
  const d = new Date(t + IST_OFFSET_MS);
  const day = days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return `${day} at ${clock(t)}`;
}

/** What will happen and why, for the person's Call tab. */
export function followUpSentence(f: FollowUp, now?: Date): string {
  return `HRVoice will call again ${whenLabel(f.at, now)}. ${WHY[f.reason]}`;
}

/** The short form, for a row in a list. */
export function followUpShort(f: FollowUp, now?: Date): string {
  return `Calling again ${whenLabel(f.at, now)}`;
}

/** After the last try: nobody is waiting to ring them, so the person's page says so. */
export const NOT_REACHED_SENTENCE = 'HRVoice couldn’t reach them and has stopped calling.';

/** The short form, for a row in a list. */
export const NOT_REACHED_SHORT = 'Couldn’t reach them. Stopped calling';
