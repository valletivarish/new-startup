/**
 * Calling hours. Each company sets the hours of the day, India time (Asia/Kolkata, UTC+05:30,
 * no DST), in which HRVoice may phone its candidates: 9 am to 8 pm unless they change it, and
 * any hour of the day if they choose 0 to 24 (organizations.calling_start_hour / calling_end_hour).
 */

import { sql, withoutTenantContext, type Database } from '@platform/db';

const IST_OFFSET_MS = 330 * 60_000;
const hourIn = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: 'numeric',
  hourCycle: 'h23',
});

/** Whole hours, India time: calls go out from startHour up to, not including, endHour. */
export interface CallingWindow {
  readonly startHour: number;
  readonly endHour: number;
}

export const DEFAULT_CALLING_WINDOW: CallingWindow = { startHour: 9, endHour: 20 };

export const isAnyHour = (w: CallingWindow): boolean => w.startHour === 0 && w.endHour === 24;

/** Midnight IST of the IST calendar day containing `t`, as a UTC instant. */
export function istMidnight(t: Date): Date {
  const day = Math.floor((t.getTime() + IST_OFFSET_MS) / 86_400_000);
  return new Date(day * 86_400_000 - IST_OFFSET_MS);
}

/** SQL for the start of today, IST: the one day boundary every daily count and limit uses (the database's current_date is UTC). */
export const IST_DAY_START = sql`(date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`;

/** null inside the window; otherwise the next time it opens. */
export function nextCallingTime(now: Date, w: CallingWindow = DEFAULT_CALLING_WINDOW): Date | null {
  const hour = Number(hourIn.format(now));
  if (hour >= w.startHour && hour < w.endHour) return null;
  const openToday = new Date(istMidnight(now).getTime() + w.startHour * 3_600_000);
  return hour < w.startHour ? openToday : new Date(openToday.getTime() + 86_400_000);
}

/** 9 -> "9 am", 20 -> "8 pm", 0 and 24 -> "midnight", 12 -> "noon". */
export function hourLabel(hour: number): string {
  if (hour % 24 === 0) return 'midnight';
  if (hour === 12) return 'noon';
  return hour < 12 ? `${hour} am` : `${hour - 12} pm`;
}

/** Fits after "Calls go out": "between 9 am and 8 pm India time", or "at any hour". */
export function windowLabel(w: CallingWindow): string {
  return isAnyHour(w)
    ? 'at any hour'
    : `between ${hourLabel(w.startHour)} and ${hourLabel(w.endHour)} India time`;
}

/** The company's own calling hours. */
export async function callingWindow(database: Database, organizationId: string): Promise<CallingWindow> {
  const rows = await withoutTenantContext(database.db, (tx) =>
    tx.execute<{ calling_start_hour: number; calling_end_hour: number }>(sql`
      select calling_start_hour, calling_end_hour from organizations where id = ${organizationId}
    `),
  );
  const r = rows[0];
  return r ? { startHour: Number(r.calling_start_hour), endHour: Number(r.calling_end_hour) } : DEFAULT_CALLING_WINDOW;
}

/** A campaign's own days (0 Sunday to 6 Saturday) and whole hours, end not included; null hours = the company's own. */
export interface CampaignHours {
  readonly days: readonly number[];
  readonly startHour: number | null;
  readonly endHour: number | null;
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>();
/** The weekday, hour, minute and second on a wall clock in `zone`. An unknown zone reads as India time (a contact's zone is checked on import). */
function wallClock(t: Date, zone: string): { dow: number; hour: number; minute: number; second: number } {
  let f = zoneFormats.get(zone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' });
    } catch {
      return wallClock(t, 'Asia/Kolkata');
    }
    zoneFormats.set(zone, f);
  }
  const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, x.value]));
  return {
    dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(p['weekday'])),
    hour: Number(p['hour']),
    minute: Number(p['minute']),
    second: Number(p['second']),
  };
}

const openAt = (c: ReturnType<typeof wallClock>, h: CampaignHours) =>
  h.days.includes(c.dow) && (h.startHour === null || h.endHour === null || (c.hour >= h.startHour && c.hour < h.endHour));

/**
 * null inside the campaign's days and hours as the person's clock reads them (H8, H9; India time when they have no
 * zone); otherwise the next whole hour it opens. Looks 8 days ahead; a campaign with no day at all answers 8 days on, never "open".
 */
export function nextCampaignOpening(now: Date, h: CampaignHours, zone = 'Asia/Kolkata'): Date | null {
  let t = now;
  if (openAt(wallClock(t, zone), h)) return null;
  for (let i = 0; i < 8 * 24 + 1; i++) {
    const c = wallClock(t, zone);
    t = new Date(t.getTime() + (60 - c.minute) * 60_000 - c.second * 1000);
    if (openAt(wallClock(t, zone), h)) return t;
  }
  // No opening within 8 days (no day chosen): look again then, never "open now".
  return t;
}

/**
 * When a call to this person may next go: the campaign's days and hours on their clock, and the company's hours on
 * India time (the gate's rule). null: now. ponytail: the company's hours stay on India time for everyone; a zone
 * other than India only narrows them (real calls outside India wait for F14).
 */
export function nextOpening(now: Date, h: CampaignHours, workspace: CallingWindow, zone = 'Asia/Kolkata'): Date | null {
  let t = now;
  for (let i = 0; i < 20; i++) {
    const a = nextCampaignOpening(t, h, zone);
    const b = nextCallingTime(t, workspace);
    if (!a && !b) return i === 0 ? null : t;
    t = new Date(Math.max((a ?? t).getTime(), (b ?? t).getTime()));
  }
  return t;
}
