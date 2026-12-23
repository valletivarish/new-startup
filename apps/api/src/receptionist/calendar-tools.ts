/**
 * The calendar as something any assistant can use on a call (BRD 05 J3, 01 M5): find free times, book, move and cancel
 * in the workspace's connected calendar, through the same port and adapter the receptionist uses (ports.ts).
 *
 * The call's own tool runner calls runCalendarTool; nothing else reaches the calendar. The person's number comes from the
 * call, never from the model, so a person only ever sees or changes their own bookings. Rules every booking meets:
 * not in the past, not inside the notice time, inside the hours the workspace set, never over a busy time, and one time
 * goes to one call (calendar_claims, held in the database so it holds across servers and a slow or late calendar).
 *
 * Times are read and spoken in the person's own time zone (the contact's; India time when there is none). The workspace's
 * hours are India time, like its calling hours.
 *
 * A practice call reads the calendar but writes nothing: it says what it would have done, and marks it on the call.
 *
 * ponytail: one calendar per workspace (the receptionist's connection), booking hours are the receptionist's hours (India time);
 * per-staff calendars and other suppliers are not in this version (BRD 05 section 7).
 */

import { z } from 'zod';
import { sql, withTenantContext, type Database } from '@platform/db';

import { CalendarSettings } from '../agents/configuration.js';
import { untrustedBlock } from '../hiring/guardrails.js';
import { istMidnight } from '../integrations/calling-hours.js';
import type { CalendarProvider, TimeRange } from './ports.js';
import type { ReceptionistService } from './receptionist.service.js';
import { CALENDAR_DOWN, type ToolSchema } from './tools.js';
import { knownZone, localString, spokenIn, zonedInstant } from './zones.js';

export type CalendarSettings = z.infer<typeof CalendarSettings>;

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const IST = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** How long a time stays held after a booking was written: a calendar can show a new booking late. */
const CLAIM_MINUTES = 15;
const DATE = '^\\d{4}-\\d{2}-\\d{2}$';
const START = '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$';
const ID = '^[A-Za-z0-9_-]{1,256}$';
const MAX_OFFERED = 8;

export const CALENDAR_TOOLS: ToolSchema[] = [
  {
    name: 'calendar_find_times',
    description: 'Free times to book on one day, in the person’s own time. Check this before offering any time.',
    properties: { date: { type: 'string', description: 'The day, YYYY-MM-DD, in the person’s own time.', pattern: DATE, maxLength: 10 } },
    required: ['date'],
  },
  {
    name: 'calendar_book',
    description: 'Book a free time for this person, after they confirmed the day and time.',
    properties: {
      start: { type: 'string', description: 'Start exactly as returned by calendar_find_times (YYYY-MM-DDTHH:MM).', pattern: START, maxLength: 16 },
      name: { type: 'string', description: 'The name the booking is for, if the person gave one.', maxLength: 80 },
      reason: { type: 'string', description: 'What it is for, in a few words.', maxLength: 200 },
    },
    required: ['start'],
  },
  {
    name: 'calendar_find_booking',
    description: 'This person’s upcoming bookings.',
    properties: {},
    required: [],
  },
  {
    name: 'calendar_move',
    description: 'Move one of this person’s bookings to a free time, after they confirmed it.',
    properties: {
      booking_id: { type: 'string', description: 'The id from calendar_find_booking.', pattern: ID, maxLength: 256 },
      new_start: { type: 'string', description: 'New start from calendar_find_times (YYYY-MM-DDTHH:MM).', pattern: START, maxLength: 16 },
    },
    required: ['booking_id', 'new_start'],
  },
  {
    name: 'calendar_cancel',
    description: 'Cancel one of this person’s bookings, after they confirmed it.',
    properties: { booking_id: { type: 'string', description: 'The id from calendar_find_booking.', pattern: ID, maxLength: 256 } },
    required: ['booking_id'],
  },
];

export const CALENDAR_TOOL_NAMES = CALENDAR_TOOLS.map((t) => t.name);
export const isCalendarTool = (name: string) => CALENDAR_TOOL_NAMES.includes(name);

/** One line a person can read out: control characters, markup and line breaks out, capped. */
const plain = (max: number) =>
  z
    .string()
    .max(max * 10)
    .transform((v) => v.normalize('NFKC').replace(/[\p{C}<>{}[\]`\\]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max));
const personName = z
  .string()
  .max(160)
  .transform((v) => v.normalize('NFKC').replace(/[^\p{L}\p{M}\s.'-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80));
const startAt = z.string().regex(new RegExp(START), 'Use a start from calendar_find_times, like 2026-12-16T11:00.');
const bookingId = z.string().regex(new RegExp(ID), 'Use a booking_id from calendar_find_booking.');

const ARGS = {
  calendar_find_times: z.object({ date: z.string().regex(new RegExp(DATE), 'Give the day as YYYY-MM-DD.') }),
  calendar_book: z.object({ start: startAt, name: personName.optional(), reason: plain(200).optional() }),
  calendar_find_booking: z.object({}),
  calendar_move: z.object({ booking_id: bookingId, new_start: startAt }),
  calendar_cancel: z.object({ booking_id: bookingId }),
} as const;

// ---- what a booking may be ------------------------------------------------------------------------------------

export interface BookingHours {
  /** India time, whole hours. */
  openHour: number;
  closeHour: number;
  /** ISO days, 1 = Monday. */
  workDays: number[];
}

/** Every time a booking of `minutes` may start in [from, to), inside the workspace's hours (India time). */
export function startsBetween(from: Date, to: Date, h: BookingHours, minutes: number): Date[] {
  const out: Date[] = [];
  const step = minutes * 60_000;
  for (let day = istMidnight(from).getTime(); day < to.getTime(); day += DAY) {
    const iso = ((new Date(day + IST_OFFSET_MS).getUTCDay() + 6) % 7) + 1;
    if (!h.workDays.includes(iso)) continue;
    const close = day + h.closeHour * HOUR;
    for (let t = day + h.openHour * HOUR; t + step <= close; t += step) {
      if (t >= from.getTime() && t < to.getTime()) out.push(new Date(t));
    }
  }
  return out;
}

const overlaps = (a: TimeRange, b: TimeRange) => a.start < b.end && b.start < a.end;

// ---- running a tool -------------------------------------------------------------------------------------------

export interface CalendarCall {
  organizationId: string;
  voiceSessionId: string;
  /** Aborted when the call stopped waiting: nothing more is written after that. */
  signal: AbortSignal;
}

export interface CalendarToolsDeps {
  database: Database;
  receptionist: Pick<ReceptionistService, 'openCalendar'>;
  now?: () => Date;
  logger?: { warn(obj: object, msg: string): void };
}

const TAKEN = 'That time is not free any more. Call calendar_find_times again and offer another time.';
const NOT_ON = 'The calendar is not turned on for this assistant. Offer to take a message instead.';
const NOT_CONNECTED = 'The calendar is not connected. Offer to take a message instead.';
/** Bookings, moves and cancels together on one call: the same number web actions have (actions/run-action.ts MAX_WRITES_PER_CALL, which cannot be imported here: it imports this file's tool names). */
export const MAX_CHANGES_PER_CALL = 3;
const TOO_MANY = `This call has already made ${MAX_CHANGES_PER_CALL} changes to the calendar, which is the most a call can make. Do not try another. Say so, and offer to take a message instead.`;
const NO_NUMBER = 'This person’s number is not known, so a booking cannot be tied to them. Offer to take a message instead.';

type Result = Record<string, unknown>;

export function createCalendarTools(deps: CalendarToolsDeps) {
  const now = deps.now ?? (() => new Date());
  const asOrg = <T>(organizationId: string, fn: Parameters<typeof withTenantContext<T>>[2]) =>
    withTenantContext(deps.database.db, { organizationId, userId: SYSTEM_USER }, fn);

  async function loadCall(organizationId: string, voiceSessionId: string) {
    const rows = await asOrg(organizationId, (tx) =>
      tx.execute<{
        is_test: boolean;
        snapshot_phone: string | null;
        phone: string | null;
        time_zone: string | null;
        calendar: unknown;
      }>(sql`
        select vs.is_test, vs.provision_snapshot->>'callerPhone' as snapshot_phone, ct.phone, ct.time_zone,
               v.configuration->'calendar' as calendar
        from voice_sessions vs
        join agent_sessions s on s.id = vs.session_id and s.organization_id = vs.organization_id
        join agent_versions v on v.id = s.agent_version_id and v.organization_id = s.organization_id
        left join contacts ct on ct.id = vs.contact_id and ct.organization_id = vs.organization_id
        where vs.id = ${voiceSessionId} and vs.organization_id = ${organizationId}`),
    );
    const r = rows[0];
    if (!r) return null;
    const settings = CalendarSettings.safeParse(r.calendar);
    return {
      practice: r.is_test,
      // Digits with the country code first, as the calendar stores it: an incoming call's number, or the contact's.
      phone: (r.snapshot_phone ?? r.phone ?? '').replace(/\D/g, ''),
      zone: knownZone(r.time_zone),
      settings: settings.success ? settings.data : null,
    };
  }

  /** A time held for this call. Two calls asking for overlapping times take turns under one lock, so one is refused. */
  async function claim(organizationId: string, calendarId: string, slot: TimeRange, by: string, keep?: string) {
    return asOrg(organizationId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`claims:${organizationId}:${calendarId}`}))`);
      await tx.execute(sql`delete from calendar_claims where organization_id = ${organizationId} and expires_at <= now()`);
      const same = await tx.execute<{ id: string; appointment_id: string | null }>(sql`
        select id, appointment_id from calendar_claims
        where organization_id = ${organizationId} and calendar_id = ${calendarId} and claimed_by = ${by}::uuid
          and slot_start = ${slot.start.toISOString()}::timestamptz and slot_end = ${slot.end.toISOString()}::timestamptz`);
      if (same[0]) return { ok: true as const, id: same[0].id, appointmentId: same[0].appointment_id };
      const clash = await tx.execute(sql`
        select 1 from calendar_claims
        where organization_id = ${organizationId} and calendar_id = ${calendarId}
          and slot_start < ${slot.end.toISOString()}::timestamptz and slot_end > ${slot.start.toISOString()}::timestamptz
          ${keep ? sql`and appointment_id is distinct from ${keep}` : sql``}
        limit 1`);
      if (clash.length > 0) return { ok: false as const };
      const made = await tx.execute<{ id: string }>(sql`
        insert into calendar_claims (organization_id, calendar_id, slot_start, slot_end, claimed_by, expires_at)
        values (${organizationId}, ${calendarId}, ${slot.start.toISOString()}::timestamptz, ${slot.end.toISOString()}::timestamptz,
                ${by}::uuid, now() + make_interval(mins => ${CLAIM_MINUTES}))
        returning id`);
      return { ok: true as const, id: made[0]!.id, appointmentId: null };
    });
  }

  const release = (organizationId: string, id: string) =>
    asOrg(organizationId, (tx) => tx.execute(sql`delete from calendar_claims where id = ${id} and organization_id = ${organizationId}`));

  /** The booking is written: the claim now names it, and any older claim on it (before a move) goes. */
  const settleClaim = (organizationId: string, calendarId: string, id: string, appointmentId: string) =>
    asOrg(organizationId, async (tx) => {
      await tx.execute(sql`
        delete from calendar_claims where organization_id = ${organizationId} and calendar_id = ${calendarId}
          and appointment_id = ${appointmentId} and id <> ${id}`);
      await tx.execute(sql`
        update calendar_claims set appointment_id = ${appointmentId}, expires_at = now() + make_interval(mins => ${CLAIM_MINUTES})
        where id = ${id} and organization_id = ${organizationId}`);
    });

  const dropClaims = (organizationId: string, calendarId: string, appointmentId: string) =>
    asOrg(organizationId, (tx) =>
      tx.execute(sql`delete from calendar_claims where organization_id = ${organizationId} and calendar_id = ${calendarId} and appointment_id = ${appointmentId}`),
    );

  /**
   * Runs the steps between taking a time and finishing with it. If one throws before anything was sent to the calendar the time
   * is let go at once; once a write was sent it stays held until its claim runs out, because the write may still land.
   */
  async function whileHeld<T>(organizationId: string, id: string, fn: (sent: () => void) => Promise<T>): Promise<T> {
    let written = false;
    try {
      return await fn(() => (written = true));
    } catch (err) {
      if (!written) await release(organizationId, id).catch(() => undefined);
      throw err;
    }
  }

  /** Times other calls are holding right now. */
  const heldBy = (organizationId: string, calendarId: string, from: Date, to: Date, me: string) =>
    asOrg(organizationId, async (tx) => {
      const rows = await tx.execute<{ slot_start: Date; slot_end: Date }>(sql`
        select slot_start, slot_end from calendar_claims
        where organization_id = ${organizationId} and calendar_id = ${calendarId} and expires_at > now() and claimed_by <> ${me}::uuid
          and slot_start < ${to.toISOString()}::timestamptz and slot_end > ${from.toISOString()}::timestamptz`);
      return rows.map((r): TimeRange => ({ start: new Date(r.slot_start), end: new Date(r.slot_end) }));
    });

  /** Bookings, moves and cancels this call has made so far (practice ones count too: the limit is the same). */
  const changesMade = async (organizationId: string, voiceSessionId: string) =>
    Number(
      (
        await asOrg(organizationId, (tx) =>
          tx.execute<{ n: number }>(sql`
            select coalesce(jsonb_array_length(results->'calendar'), 0) as n from voice_sessions
            where id = ${voiceSessionId} and organization_id = ${organizationId}`),
        )
      )[0]?.n ?? 0,
    );

  /** What happened on the call, kept on its result so the call's page can show it. */
  const record = (organizationId: string, voiceSessionId: string, entry: { kind: 'booked' | 'moved' | 'cancelled'; when: string; practice: boolean }) =>
    asOrg(organizationId, (tx) =>
      tx.execute(sql`
        update voice_sessions
        set results = jsonb_set(coalesce(results, '{}'::jsonb), '{calendar}',
              coalesce(results->'calendar', '[]'::jsonb) || ${JSON.stringify([{ ...entry, at: now().toISOString() }])}::jsonb)
        where id = ${voiceSessionId} and organization_id = ${organizationId}`),
    );

  const inLine = new Map<string, Promise<void>>();

  async function run(ctx: CalendarCall, name: string, rawArgs: Record<string, unknown>): Promise<Result> {
    if (!isCalendarTool(name)) return { ok: false, error: `There is no tool called ${name.slice(0, 40)}.` };
    const parsed = ARGS[name as keyof typeof ARGS].safeParse(rawArgs ?? {});
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Those details are not valid.' };
    const args = parsed.data as Record<string, string | undefined>;

    const call = await loadCall(ctx.organizationId, ctx.voiceSessionId);
    if (!call?.settings) return { ok: false, error: NOT_ON };
    const open = await deps.receptionist.openCalendar(ctx.organizationId);
    if (!open.calendar) return { ok: false, error: NOT_CONNECTED };

    const { settings, zone, phone, practice } = call;
    const cal: CalendarProvider = open.calendar;
    const calendarId = open.calendarId;
    const hours = open.hours;
    const minutes = settings.meetingMinutes;
    const at = now();
    const earliest = new Date(at.getTime() + settings.noticeHours * HOUR);
    // Only checked before a write is sent: once it is sent it is recorded and told as done, whoever stopped waiting.
    const alive = () => {
      if (ctx.signal.aborted) throw new Error('The call stopped waiting for this action.');
    };
    const slotOf = (start: Date): TimeRange => ({ start, end: new Date(start.getTime() + minutes * 60_000) });
    const spoken = (d: Date) => spokenIn(d, zone);

    /** Why this start cannot be booked, or null when it is a real, bookable time (the calendar itself is asked later). */
    const problemWith = (local: string): { start: Date } | { error: string } => {
      const start = zonedInstant(local, zone);
      if (!start) return { error: 'That is not a real time on that day. Use a time from calendar_find_times.' };
      if (start.getTime() <= at.getTime()) return { error: 'That time has already passed. Offer a later time from calendar_find_times.' };
      if (start < earliest) {
        return {
          error: `Bookings need ${settings.noticeHours} hour${settings.noticeHours === 1 ? '' : 's'} notice. The earliest is ${spoken(earliest)}. Offer a later time from calendar_find_times.`,
        };
      }
      if (startsBetween(start, new Date(start.getTime() + 1), hours, minutes).length === 0) {
        return { error: 'That is outside the times that can be booked. Offer a time from calendar_find_times.' };
      }
      return { start };
    };

    /** Anything in the calendar over this time, other than the booking being moved. */
    const clashes = async (slot: TimeRange, except?: string) =>
      (await cal.eventsBetween(calendarId, slot.start, slot.end)).some((e) => e.id !== except && overlaps(e, slot));

    const mineById = async (id: string) => (await cal.appointmentsFor(calendarId, phone, at)).find((a) => a.id === id);
    const notYours = { ok: false, error: 'That is not one of this person’s bookings. Use calendar_find_booking.' };

    switch (name) {
      case 'calendar_find_times': {
        const dayStart = zonedInstant(`${args['date']}T00:00`, zone);
        if (!dayStart) return { ok: false, error: 'Give a real day as YYYY-MM-DD.' };
        const next = new Date(Date.UTC(+args['date']!.slice(0, 4), +args['date']!.slice(5, 7) - 1, +args['date']!.slice(8, 10) + 1));
        const dayEnd = zonedInstant(`${next.toISOString().slice(0, 10)}T00:00`, zone) ?? new Date(dayStart.getTime() + DAY);
        const from = new Date(Math.max(dayStart.getTime(), earliest.getTime(), at.getTime() + 1));
        const starts = from < dayEnd ? startsBetween(from, dayEnd, hours, minutes) : [];
        if (starts.length === 0) {
          return { ok: true, free: [], say: `No times can be booked that day${settings.noticeHours ? ` (bookings need ${settings.noticeHours} hours notice)` : ''}. Offer another day.` };
        }
        const span = { start: starts[0]!, end: new Date(starts[starts.length - 1]!.getTime() + minutes * 60_000) };
        const busy = [...(await cal.busy(calendarId, span.start, span.end)), ...(await heldBy(ctx.organizationId, calendarId, span.start, span.end, ctx.voiceSessionId))];
        const free = starts.filter((s) => !busy.some((b) => overlaps(b, slotOf(s))));
        if (free.length === 0) return { ok: true, free: [], say: 'Nothing is free that day. Offer another day.' };
        return { ok: true, free: free.slice(0, MAX_OFFERED).map((d) => ({ start: localString(d, zone), spoken: spoken(d) })) };
      }

      case 'calendar_find_booking': {
        if (!phone) return { ok: false, error: NO_NUMBER };
        const list = await cal.appointmentsFor(calendarId, phone, at);
        if (list.length === 0) {
          return { ok: true, bookings: [], say: practice ? 'No bookings are tied to this practice call.' : 'No upcoming booking for this number.' };
        }
        return {
          ok: true,
          bookings: list.map((a) => ({
            booking_id: a.id,
            when: spoken(a.start),
            // Only what the owner wrote, not the lines we added when booking.
            note: a.notes
              .split('\n')
              .filter((l) => !/^(Phone|Reason|Name):|^Booked by /.test(l))
              .join(' ')
              .trim(),
          })),
        };
      }

      case 'calendar_book': {
        if (!phone) return { ok: false, error: NO_NUMBER };
        const p = problemWith(args['start']!);
        if ('error' in p) return { ok: false, error: p.error };
        const slot = slotOf(p.start);
        const who = args['name'] ? ` for ${args['name']}` : '';

        const held = await claim(ctx.organizationId, calendarId, slot, ctx.voiceSessionId);
        if (!held.ok) return { ok: false, error: TAKEN };
        // The same call asking again for the same time: it is already booked, not booked twice.
        if (held.appointmentId) return { ok: true, booked: spoken(slot.start), booking_id: held.appointmentId, say: 'Already booked.' };
        if ((await changesMade(ctx.organizationId, ctx.voiceSessionId)) >= MAX_CHANGES_PER_CALL) {
          await release(ctx.organizationId, held.id);
          return { ok: false, error: TOO_MANY };
        }
        return whileHeld(ctx.organizationId, held.id, async (sent) => {
          if (await clashes(slot)) {
            await release(ctx.organizationId, held.id);
            return { ok: false, error: TAKEN };
          }
          if (practice) {
            await release(ctx.organizationId, held.id);
            await record(ctx.organizationId, ctx.voiceSessionId, { kind: 'booked', when: spoken(slot.start), practice: true });
            return {
              ok: true,
              practice: true,
              booked: spoken(slot.start),
              say: `This is a practice call, so nothing was written to the calendar. On a real call this would book ${spoken(slot.start)}${who}. Tell the person it would be booked.`,
            };
          }
          alive();
          sent();
          const a = await cal.book(calendarId, {
            ...slot,
            title: settings.title,
            notes: [`Phone: +${phone}`, args['name'] ? `Name: ${args['name']}` : '', args['reason'] ? `Reason: ${args['reason']}` : '', 'Booked by an assistant on a call.']
              .filter(Boolean)
              .join('\n'),
            callerPhone: phone,
          });
          // Written, so it is held until the calendar shows it; then one more look for anything that landed in the same time.
          await settleClaim(ctx.organizationId, calendarId, held.id, a.id);
          if (await clashes(slot, a.id)) {
            await cal.cancel(calendarId, a.id);
            await dropClaims(ctx.organizationId, calendarId, a.id);
            return { ok: false, error: TAKEN };
          }
          await record(ctx.organizationId, ctx.voiceSessionId, { kind: 'booked', when: spoken(a.start), practice: false });
          return { ok: true, booked: spoken(a.start), booking_id: a.id };
        });
      }

      case 'calendar_move': {
        if (!phone) return { ok: false, error: NO_NUMBER };
        const mine = await mineById(args['booking_id']!);
        if (!mine) return notYours;
        const p = problemWith(args['new_start']!);
        if ('error' in p) return { ok: false, error: p.error };
        const slot = slotOf(p.start);
        const held = await claim(ctx.organizationId, calendarId, slot, ctx.voiceSessionId, mine.id);
        if (!held.ok) return { ok: false, error: TAKEN };
        if ((await changesMade(ctx.organizationId, ctx.voiceSessionId)) >= MAX_CHANGES_PER_CALL) {
          await release(ctx.organizationId, held.id);
          return { ok: false, error: TOO_MANY };
        }
        return whileHeld(ctx.organizationId, held.id, async (sent) => {
          if (await clashes(slot, mine.id)) {
            await release(ctx.organizationId, held.id);
            return { ok: false, error: TAKEN };
          }
          if (practice) {
            await release(ctx.organizationId, held.id);
            await record(ctx.organizationId, ctx.voiceSessionId, { kind: 'moved', when: spoken(slot.start), practice: true });
            return {
              ok: true,
              practice: true,
              moved_to: spoken(slot.start),
              say: `This is a practice call, so nothing was changed in the calendar. On a real call this would move the booking to ${spoken(slot.start)}.`,
            };
          }
          alive();
          sent();
          const moved = await cal.move(calendarId, mine.id, slot);
          await settleClaim(ctx.organizationId, calendarId, held.id, mine.id);
          if (await clashes(slot, mine.id)) {
            await cal.move(calendarId, mine.id, { start: mine.start, end: mine.end });
            await dropClaims(ctx.organizationId, calendarId, mine.id);
            return { ok: false, error: TAKEN };
          }
          await record(ctx.organizationId, ctx.voiceSessionId, { kind: 'moved', when: spoken(moved.start), practice: false });
          return { ok: true, moved_to: spoken(moved.start) };
        });
      }

      case 'calendar_cancel': {
        if (!phone) return { ok: false, error: NO_NUMBER };
        const mine = await mineById(args['booking_id']!);
        if (!mine) return notYours;
        if ((await changesMade(ctx.organizationId, ctx.voiceSessionId)) >= MAX_CHANGES_PER_CALL) return { ok: false, error: TOO_MANY };
        if (practice) {
          await record(ctx.organizationId, ctx.voiceSessionId, { kind: 'cancelled', when: spoken(mine.start), practice: true });
          return {
            ok: true,
            practice: true,
            say: `This is a practice call, so nothing was changed in the calendar. On a real call this would cancel the booking on ${spoken(mine.start)}.`,
          };
        }
        alive();
        await cal.cancel(calendarId, mine.id);
        await dropClaims(ctx.organizationId, calendarId, mine.id);
        await record(ctx.organizationId, ctx.voiceSessionId, { kind: 'cancelled', when: spoken(mine.start), practice: false });
        return { ok: true, cancelled: spoken(mine.start) };
      }
    }
    return { ok: false, error: `There is no tool called ${name.slice(0, 40)}.` };
  }

  return {
    /** What the model is told. Never throws: a calendar that fails or is slow is "down", and the person is offered a message. */
    async run(ctx: CalendarCall, name: string, args: Record<string, unknown>): Promise<Result> {
      // One tool at a time per call, so the limit of changes is counted after the one before has been written.
      // ponytail: in this process only; a call lives in one process. Add a database lock if calls ever move between them.
      const before = inLine.get(ctx.voiceSessionId) ?? Promise.resolve();
      const mine = before.then(async (): Promise<Result> => {
        try {
          return await run(ctx, name, args);
        } catch (err) {
          deps.logger?.warn({ err: (err as Error).message, tool: name }, 'calendar.tool_failed');
          return { ok: false, error: CALENDAR_DOWN };
        }
      });
      const tail = mine.then(() => undefined);
      inLine.set(ctx.voiceSessionId, tail);
      void tail.then(() => inLine.get(ctx.voiceSessionId) === tail && inLine.delete(ctx.voiceSessionId));
      return mine;
    },
  };
}

let installed: ReturnType<typeof createCalendarTools> | null = null;
/** Wiring (app.module.ts) installs the one instance the call's tool runner reaches through runCalendarTool. */
export function installCalendarTools(deps: CalendarToolsDeps): void {
  installed = createCalendarTools(deps);
}

/** The tool runner's entry (build-r4.md): what the model is told for one calendar tool on one call. */
export async function runCalendarTool(ctx: CalendarCall, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!installed) return { ok: false, error: CALENDAR_DOWN };
  return installed.run(ctx, name, args);
}

/** The words that go into the call's instructions when the assistant has a calendar. */
export function calendarNote(c: CalendarSettings, now: Date, zone?: string | null): string {
  const z = knownZone(zone);
  const clock = zone ? (z === IST ? ' (India time)' : ` (${z})`) : '';
  return [
    `You can book, move and cancel bookings in the company's calendar for the person you are speaking with. A booking is ${c.meetingMinutes} minutes${c.noticeHours ? ` and must start at least ${c.noticeHours} hour${c.noticeHours === 1 ? '' : 's'} from now` : ''}. It appears in the calendar as:\n${untrustedBlock('booking title', c.title, 80)}`,
    `Today is ${spokenIn(now, z).replace(/,\s*\d{1,2}:\d{2}.*$/, '')} (${localString(now, z).slice(0, 10)}). Every time you hear, say or pass to a tool is in the person's own time${clock}.`,
    'Never guess a time: use calendar_find_times before you offer one, and calendar_find_booking before you talk about an existing booking. Offer two or three times, not a long list. Before you book, move or cancel, say the day and time back and wait for a clear yes. If a tool says a time is not free, offer another; never say it is booked unless the tool says so.',
  ].join('\n\n');
}
