/**
 * Plain words for every reason a person was left out, a call did not connect or a campaign stopped (BRD 03 sections 4.4 to 4.7).
 * The one place the words live: the preview, the people tab, the files and the pause banner all read it.
 * No supplier names, and never a fixed calling hour (each workspace sets its own).
 */

const LABELS: Record<string, string> = {
  // Left out when the people are worked out (4.4), in the order they are applied.
  in_more_than_one_list: 'In more than one chosen list',
  left_out: 'In a list you left out',
  invalid_number: 'Number can’t be called',
  country_not_allowed: 'Number can’t be called',
  platform_blocked_number: 'We can’t call this number',
  opted_out: 'On your do-not-call list',
  no_consent: 'Have not said yes to calls',
  consent_expired: 'Have not said yes to calls',
  missing_detail: 'Missing a detail the assistant needs',
  promotional_not_allowed: 'Promotional calls not allowed',
  dnd: 'Promotional calls not allowed',
  in_other_campaign: 'Already in another running campaign',

  // How a call ended, or why a person was not called (4.5).
  no_answer: 'No answer',
  busy: 'Busy',
  voicemail: 'Voicemail',
  network: 'Call dropped',
  engine_error: 'Failed on our side',
  callback_requested: 'Asked to be called later',
  unreachable: 'Number not reachable',
  carrier_blocked: 'Blocked by the phone company',
  failed: 'Call failed',
  other: 'Other',
  cancelled: 'Not called: campaign cancelled',
  end_date: 'Not called: end date reached',
  deleted: 'Person deleted',
  outside_calling_hours: 'Waiting for calling hours',
  campaign_paused: 'Campaign paused',

  // Another campaign or a call has the person right now (4.6, item 7): they wait, no try is used.
  on_a_call: 'Already being called by another campaign',
  called_recently: 'Called recently by another campaign',
  called_three_times_today: 'Called 3 times today',

  // Why the system paused a campaign (4.3).
  out_of_minutes: 'Paused: out of minutes. Add minutes, then choose Resume.',
  budget_reached: 'Paused: reached its minutes budget. Calls already on the line will finish.',
  assistant_unavailable: 'Paused: the assistant was paused or archived.',
  workspace_suspended: 'Paused: calls from your company are stopped. Contact support.',
  line_disconnected: 'Paused: the phone line is disconnected.',
  system_errors: 'Paused: 5 calls in a row failed on our side. We’ve been told. Resume when ready.',
  checks_failed: 'Paused: the checks before starting did not pass.',
};

/** What a person reads for a code. An unknown code is made readable, never shown raw with underscores. */
export function reasonLabel(code: string | null | undefined): string {
  if (!code) return '';
  const known = LABELS[code];
  if (known) return known;
  const words = code.replace(/_/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

/** The pause banner for a campaign: the system's reason, or null when a person paused it. */
export function pauseText(reason: string | null | undefined): string | null {
  return reason ? reasonLabel(reason) : null;
}

/** "No answer after 3 tries", or the last reason when tries ran out (4.5). */
export function noConnectLabel(reason: string | null | undefined, tries: number): string {
  return reason === 'no_answer' || !reason ? `No answer after ${tries} ${tries === 1 ? 'try' : 'tries'}` : reasonLabel(reason);
}

const EVENT_LABELS: Record<string, string> = {
  created: 'Created',
  scheduled: 'Scheduled',
  unscheduled: 'Taken off its schedule',
  started: 'Started',
  paused: 'Paused',
  resumed: 'Resumed',
  cancelled: 'Cancelled',
  finished: 'Finished',
  retry_requested: 'Tried the unanswered again',
  setting: 'Changed a setting',
};
export const eventLabel = (event: string): string => EVENT_LABELS[event] ?? reasonLabel(event);

const FIELD_LABELS: Record<string, string> = {
  state: 'State',
  name: 'Name',
  agentId: 'Assistant',
  listIds: 'Lists',
  leaveOutListIds: 'Lists left out',
  details: 'Details for the assistant',
  startsAt: 'Start',
  endsAt: 'End date',
  days: 'Days',
  startHour: 'Start hour',
  endHour: 'End hour',
  callsAtOnce: 'Calls at once',
  callsPerDay: 'Calls per day',
  extraTries: 'Extra tries',
  budgetMinutes: 'Minutes budget',
  callingNumberId: 'Calling line',
};
export const fieldLabel = (field: string): string => FIELD_LABELS[field] ?? reasonLabel(field);
