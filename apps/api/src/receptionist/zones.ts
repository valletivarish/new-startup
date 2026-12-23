/**
 * Time zones for calendar and call-back times: reading a wall-clock time a person says as an instant in their own zone,
 * and speaking an instant back on their clock. Workspace hours stay India time (integrations/calling-hours.ts).
 */

const IST = 'Asia/Kolkata';

const formats = new Map<string, Intl.DateTimeFormat>();
/** A zone name Intl knows; India time otherwise (a contact's zone is checked when it is saved, but old data may hold anything). */
export function knownZone(zone: string | null | undefined): string {
  if (!zone) return IST;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return zone;
  } catch {
    return IST;
  }
}

function wall(t: Date, zone: string) {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    formats.set(zone, f);
  }
  const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, x.value]));
  return { y: Number(p['year']), mo: Number(p['month']), d: Number(p['day']), h: Number(p['hour']), mi: Number(p['minute']) };
}

/** YYYY-MM-DDTHH:MM on the wall clock in `zone`: the form the model passes back. */
export function localString(t: Date, zone: string): string {
  const w = wall(t, zone);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${String(w.y).padStart(4, '0')}-${two(w.mo)}-${two(w.d)}T${two(w.h)}:${two(w.mi)}`;
}

const offsetAt = (t: Date, zone: string) => {
  const w = wall(t, zone);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi) - Math.floor(t.getTime() / 60_000) * 60_000;
};

/** The instant a wall-clock time is in `zone`; null when that time does not exist there (a clock change) or is not a real date. */
export function zonedInstant(local: string, zone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  let t = new Date(guess - offsetAt(new Date(guess), zone));
  t = new Date(guess - offsetAt(t, zone));
  return Number.isNaN(t.getTime()) || localString(t, zone) !== local ? null : t;
}

/** "Tue 16 Dec, 3:30 pm"; the zone's name is added when it is not India time, so a person in London hears which clock it is. */
export function spokenIn(d: Date, zone: string): string {
  return d
    .toLocaleString('en-IN', {
      timeZone: zone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      ...(zone === IST ? {} : { timeZoneName: 'short' }),
    })
    .replace(/\s?(am|pm)\b/i, (m) => ` ${m.trim().toLowerCase()}`);
}
