/**
 * The receptionist's business tools, independent of who provides them (the same shape as
 * telephony/phone-provider.ts and llm/registry.ts). Product code imports only these
 * interfaces; each vendor is one adapter in ./adapters, picked by wiring.
 *
 *   CalendarProvider     free and busy times, and the appointments HRVoice books for callers
 *   CallLog              one row per call in a place the owner already looks (a sheet)
 *   ToolsAccountProvider the owner signs in once; the account opens a calendar and a call log
 */

export interface TimeRange {
  start: Date;
  end: Date;
}

export interface Appointment extends TimeRange {
  id: string;
  title: string;
  /** What the owner wrote on the appointment, read back to the caller ("bring your reports"). */
  notes: string;
}

export interface CalendarProvider {
  busy(calendarId: string, from: Date, to: Date): Promise<TimeRange[]>;
  /** Every event overlapping [from, to); `booked` = HRVoice booked it for a caller. Used to re-check a slot after booking. */
  eventsBetween(calendarId: string, from: Date, to: Date): Promise<(TimeRange & { id: string; booked: boolean })[]>;
  /** Upcoming appointments HRVoice booked for this caller (matched by phone, never by name). */
  appointmentsFor(calendarId: string, callerPhone: string, from: Date): Promise<Appointment[]>;
  book(
    calendarId: string,
    a: TimeRange & { title: string; notes: string; callerPhone: string },
  ): Promise<Appointment>;
  move(calendarId: string, id: string, to: TimeRange): Promise<Appointment>;
  cancel(calendarId: string, id: string): Promise<void>;
}

export interface CallLog {
  /** Create the log if there is none yet; returns its id. */
  create(title: string, header: string[]): Promise<string>;
  append(logId: string, row: string[]): Promise<void>;
}

export interface ToolsAccount {
  calendar: CalendarProvider;
  log: CallLog;
}

export interface ToolsAccountProvider {
  /** Stored with the connection, so the right adapter opens it later. */
  readonly id: string;
  /** What the owner connects, in their words ("Google Calendar and Google Sheets"). */
  readonly label: string;
  configured(): boolean;
  authorizeUrl(state: string, redirectUri: string): string;
  /** Finish sign-in: the account's email and a long-lived secret (stored sealed). */
  connect(code: string, redirectUri: string): Promise<{ email: string; secret: string }>;
  open(secret: string): ToolsAccount;
}
