/**
 * A calendar for any assistant (BRD 05 J3, 01 M5): free times, booking, moving and cancelling on the workspace's connected
 * calendar through the same port the receptionist uses. The calendar here is an in-memory stand-in (the real one is checked
 * by connecting one in Settings), made slow or late to show up on purpose.
 */

import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenantContext } from '@platform/db';

import { MAX_WRITES_PER_CALL } from '../src/actions/run-action.js';
import { createCalendarTools, CALENDAR_TOOLS, MAX_CHANGES_PER_CALL, runCalendarTool, installCalendarTools } from '../src/receptionist/calendar-tools.js';
import type { Appointment, CalendarProvider } from '../src/receptionist/ports.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import type { Env } from '../src/config.js';
import { ENV } from '../src/tokens.js';
import { superDatabase } from './setup/fixtures.js';
import { appDatabase } from './setup/fixtures.js';

/** Tue, 15 Dec 2026, 9 am India time. */
const NOW = new Date('2026-12-15T03:30:00Z');
const HOURS = { openHour: 10, closeHour: 13, workDays: [1, 2, 3, 4, 5, 6] };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `slow`: every answer takes this long. `late`: a booking shows in the calendar only this long after it was made. */
function fakeCalendar(opts: { slow?: number; late?: number; busy?: { start: Date; end: Date }[] } = {}) {
  type E = Appointment & { callerPhone: string; visibleAt: number };
  const events: E[] = [];
  const seen = () => events.filter((e) => e.visibleAt <= Date.now());
  const calendar: CalendarProvider = {
    async busy(_c, from, to) {
      await wait(opts.slow ?? 0);
      return [...(opts.busy ?? []), ...seen()].filter((b) => b.start < to && b.end > from).map(({ start, end }) => ({ start, end }));
    },
    async eventsBetween(_c, from, to) {
      await wait(opts.slow ?? 0);
      return [...(opts.busy ?? []).map((b, i) => ({ ...b, id: `owner-${i}`, booked: false })), ...seen().map((e) => ({ ...e, booked: true }))].filter(
        (b) => b.start < to && b.end > from,
      );
    },
    async appointmentsFor(_c, phone, from) {
      await wait(opts.slow ?? 0);
      return events.filter((e) => e.callerPhone === phone && e.end > from);
    },
    async book(_c, a) {
      await wait(opts.slow ?? 0);
      const e: E = { id: randomUUID(), start: a.start, end: a.end, title: a.title, notes: a.notes, callerPhone: a.callerPhone, visibleAt: Date.now() + (opts.late ?? 0) };
      events.push(e);
      return e;
    },
    async move(_c, id, to) {
      await wait(opts.slow ?? 0);
      const e = events.find((x) => x.id === id)!;
      Object.assign(e, to);
      return e;
    },
    async cancel(_c, id) {
      await wait(opts.slow ?? 0);
      events.splice(events.findIndex((x) => x.id === id), 1);
    },
  };
  return { calendar, events };
}

let api: ApiHarness;
beforeAll(async () => {
  api = await startApi();
}, 120_000);
afterAll(async () => {
  await api?.close();
});

interface World {
  owner: TestActor;
  orgId: string;
  agentId: string;
  versionId: string;
}

/** A workspace with a published assistant that has the calendar on (publishing needs a calendar connected, so one is recorded first). */
async function world(calendar: Record<string, unknown> | null = { enabled: true, meetingMinutes: 30, noticeHours: 2, title: 'Site visit' }): Promise<World> {
  const owner = await registerUser(api, 'cal');
  const orgId = await createOrganization(api, owner, `cal-org-${Math.floor(Math.random() * 1e9)}`);
  const sup = superDatabase();
  await sup.db.execute(sql`
    insert into receptionists (organization_id, work_days, account_provider, account_email, account_token)
    values (${orgId}, '{1,2,3,4,5,6}', 'google', 'owner@city-foods.example.test', 'x')`);
  const created = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Booker', purpose: 'Book', description: 'x' } });
  const { id: agentId, versionId } = JSON.parse(created.body) as { id: string; versionId: string };
  const patch = await api.request({
    method: 'PATCH',
    url: `/agents/${agentId}/versions/${versionId}`,
    cookie: owner.cookie,
    payload: {
      configuration: {
        identity: { displayName: 'Maya' },
        purpose: 'Book a time.',
        conversation: { greeting: 'Hello.' },
        outcomes: [{ code: 'done', label: 'Done' }],
        calendar,
      },
    },
  });
  expect(patch.statusCode, patch.body).toBe(200);
  const pub = await api.request({ method: 'POST', url: `/agents/${agentId}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} });
  expect(pub.statusCode, pub.body).toBe(201);
  await sup.close();
  return { owner, orgId, agentId, versionId };
}

/** One live call: a contact and a voice session on the assistant. `callerPhone` makes it an incoming call from that number. */
async function liveCall(w: World, opts: { phone: string; zone?: string | null; practice?: boolean; incoming?: boolean }) {
  const sup = superDatabase();
  const contact = opts.phone
    ? await sup.db.execute<{ id: string }>(sql`
        insert into contacts (organization_id, name, phone, time_zone)
        values (${w.orgId}, 'Asha Rao', ${`+${opts.phone}`}, ${opts.zone ?? null}) returning id`)
    : [];
  const session = await sup.db.execute<{ id: string }>(sql`
    insert into agent_sessions (organization_id, agent_id, agent_version_id, channel) values (${w.orgId}, ${w.agentId}, ${w.versionId}, 'phone') returning id`);
  const vs = await sup.db.execute<{ id: string }>(sql`
    insert into voice_sessions (organization_id, session_id, provider, engine, status, contact_id, is_test, provision_snapshot)
    values (${w.orgId}, ${session[0]!.id}, 'own_loop', 'own_loop_google_voice', 'active', ${opts.incoming ? null : (contact[0]?.id ?? null)}, ${opts.practice ?? false},
            ${JSON.stringify(opts.incoming ? { kind: 'assistant', callerPhone: opts.phone } : { kind: 'assistant' })}::jsonb)
    returning id`);
  await sup.close();
  return { voiceSessionId: vs[0]!.id, organizationId: w.orgId, signal: new AbortController().signal };
}

const tools = (calendar: CalendarProvider | null, now = NOW) =>
  createCalendarTools({
    database: appDatabase(),
    receptionist: { openCalendar: async () => ({ calendar, calendarId: 'primary', hours: HOURS }) },
    now: () => now,
  });

const results = async (voiceSessionId: string) =>
  (await superDatabase().db.execute<{ r: Record<string, unknown> | null }>(sql`select results as r from voice_sessions where id = ${voiceSessionId}`))[0]!.r ?? {};

describe('the calendar tools', () => {
  it('offers only free times inside the hours, after the notice time, in the person\'s own time zone', async () => {
    const w = await world();
    const { calendar } = fakeCalendar({ busy: [{ start: new Date('2026-12-15T06:30:00Z'), end: new Date('2026-12-15T07:00:00Z') }] });
    const t = tools(calendar);
    const ist = await liveCall(w, { phone: '919810000701' });
    // Today (Tuesday): hours are 10 to 1 India time, two hours' notice from 9 am makes 11:00 the first start, and 12:00 (busy 12:00 to 12:30) is gone.
    const today = (await t.run(ist, 'calendar_find_times', { date: '2026-12-15' })).free as { start: string }[];
    expect(today.map((f) => f.start)).toEqual(['2026-12-15T11:00', '2026-12-15T11:30', '2026-12-15T12:30']);
    // Sunday is not a working day; yesterday (Monday) has gone.
    expect((await t.run(ist, 'calendar_find_times', { date: '2026-12-20' })).free).toEqual([]);
    expect((await t.run(ist, 'calendar_find_times', { date: '2026-12-14' })).free).toEqual([]);

    // The same Tuesday for a person in London: 10 am to 1 pm India time is 4:30 to 7:30 am there, and they hear it on their clock.
    const london = await liveCall(w, { phone: '919810000702', zone: 'Europe/London' });
    const tuesday = (await t.run(london, 'calendar_find_times', { date: '2026-12-16' })).free as { start: string; spoken: string }[];
    expect(tuesday[0]).toMatchObject({ start: '2026-12-16T04:30' });
    expect(tuesday[0]!.spoken).toMatch(/4:30 am/);
    expect(tuesday[0]!.spoken).toMatch(/GMT/);
    expect(tuesday).toHaveLength(6);
  });

  it('never books in the past, inside the notice time, outside the hours or over a busy time', async () => {
    const w = await world();
    const { calendar, events } = fakeCalendar({ busy: [{ start: new Date('2026-12-15T06:30:00Z'), end: new Date('2026-12-15T07:00:00Z') }] });
    const t = tools(calendar);
    const call = await liveCall(w, { phone: '919810000703' });
    const book = (start: string) => t.run(call, 'calendar_book', { start, name: 'Asha Rao' });
    expect(await book('2026-12-14T11:00')).toMatchObject({ ok: false, error: expect.stringMatching(/already passed/) });
    expect(await book('2026-12-15T10:00')).toMatchObject({ ok: false, error: expect.stringMatching(/2 hours notice. The earliest is Tue, 15 Dec, 11:00 am/) });
    expect(await book('2026-12-16T14:00')).toMatchObject({ ok: false, error: expect.stringMatching(/outside the times/) });
    expect(await book('2026-12-16T10:10')).toMatchObject({ ok: false, error: expect.stringMatching(/outside the times/) });
    expect(await book('2026-12-20T11:00')).toMatchObject({ ok: false, error: expect.stringMatching(/outside the times/) });
    expect(await book('2026-12-15T12:00')).toMatchObject({ ok: false, error: expect.stringMatching(/not free/) });
    expect(events).toHaveLength(0);

    const ok = await book('2026-12-15T12:30');
    expect(ok).toMatchObject({ ok: true, booked: 'Tue, 15 Dec, 12:30 pm' });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ title: 'Site visit', callerPhone: '919810000703' });
    expect(events[0]!.end.getTime() - events[0]!.start.getTime()).toBe(30 * 60_000);
    // Asking again for the same time is the same booking, not a second one.
    expect(await book('2026-12-15T12:30')).toMatchObject({ ok: true, say: 'Already booked.' });
    expect(events).toHaveLength(1);
    // The call's result keeps what happened.
    expect((await results(call.voiceSessionId))['calendar']).toMatchObject([{ kind: 'booked', when: 'Tue, 15 Dec, 12:30 pm', practice: false }]);
  });

  it('two calls choosing one time at the same moment make one booking, even when the calendar is slow', async () => {
    const w = await world();
    const { calendar, events } = fakeCalendar({ slow: 150 });
    const t = tools(calendar);
    const a = await liveCall(w, { phone: '919810000704' });
    const b = await liveCall(w, { phone: '919810000705' });
    const [ra, rb] = await Promise.all([
      t.run(a, 'calendar_book', { start: '2026-12-16T10:00' }),
      t.run(b, 'calendar_book', { start: '2026-12-16T10:00' }),
    ]);
    expect([ra['ok'], rb['ok']].sort()).toEqual([false, true]);
    expect(events).toHaveLength(1);
    // The one refused is told to offer another time, and another time works.
    const loser = ra['ok'] === true ? rb : ra;
    expect(loser['error']).toMatch(/not free any more/);
    expect(await t.run(ra['ok'] === true ? b : a, 'calendar_book', { start: '2026-12-16T10:30' })).toMatchObject({ ok: true });
    expect(events).toHaveLength(2);
  });

  it('a calendar that shows a new booking late does not let a second call take the same time', async () => {
    const w = await world();
    const { calendar, events } = fakeCalendar({ late: 60_000 });
    const t = tools(calendar);
    const a = await liveCall(w, { phone: '919810000706' });
    const b = await liveCall(w, { phone: '919810000707' });
    expect(await t.run(a, 'calendar_book', { start: '2026-12-16T11:00' })).toMatchObject({ ok: true });
    // The calendar still shows nothing there, but the time is held: it is neither offered nor bookable.
    expect(await t.run(b, 'calendar_book', { start: '2026-12-16T11:00' })).toMatchObject({ ok: false, error: expect.stringMatching(/not free any more/) });
    const offered = (await t.run(b, 'calendar_find_times', { date: '2026-12-16' })).free as { start: string }[];
    expect(offered.map((f) => f.start)).not.toContain('2026-12-16T11:00');
    expect(events).toHaveLength(1);
  });

  it('a person sees, moves and cancels only their own bookings, found by their number', async () => {
    const w = await world();
    const { calendar, events } = fakeCalendar();
    const t = tools(calendar);
    const asha = await liveCall(w, { phone: '919810000708' });
    const ravi = await liveCall(w, { phone: '919810000709', incoming: true });
    const booked = await t.run(asha, 'calendar_book', { start: '2026-12-16T10:00', name: 'Somebody Else' });
    const id = booked['booking_id'] as string;
    expect(await t.run(ravi, 'calendar_find_booking', {})).toMatchObject({ ok: true, bookings: [] });
    expect(await t.run(ravi, 'calendar_cancel', { booking_id: id })).toMatchObject({ ok: false, error: expect.stringMatching(/not one of this person/) });
    expect(await t.run(ravi, 'calendar_move', { booking_id: id, new_start: '2026-12-16T11:00' })).toMatchObject({ ok: false });
    expect(events).toHaveLength(1);
    expect(events[0]!.start.toISOString()).toBe('2026-12-16T04:30:00.000Z');

    const mine = (await t.run(asha, 'calendar_find_booking', {}))['bookings'] as { booking_id: string; when: string }[];
    expect(mine).toMatchObject([{ booking_id: id, when: 'Wed, 16 Dec, 10:00 am' }]);
    expect(await t.run(asha, 'calendar_move', { booking_id: id, new_start: '2026-12-16T11:00' })).toMatchObject({ ok: true, moved_to: 'Wed, 16 Dec, 11:00 am' });
    // The time it left is free for someone else at once.
    expect(await t.run(ravi, 'calendar_book', { start: '2026-12-16T10:00' })).toMatchObject({ ok: true });
    expect(await t.run(asha, 'calendar_cancel', { booking_id: id })).toMatchObject({ ok: true });
    expect(events).toHaveLength(1);
  });

  it('holds across servers, and one workspace never sees another\'s held times', async () => {
    const w = await world();
    const other = await world();
    const { calendar, events } = fakeCalendar({ slow: 100 });
    // Two separate tool runners, as two servers would be, each with its own calendar connection to the same calendar.
    const first = tools(calendar);
    const second = tools(calendar);
    const a = await liveCall(w, { phone: '919810000715' });
    const b = await liveCall(w, { phone: '919810000716' });
    const [ra, rb] = await Promise.all([first.run(a, 'calendar_book', { start: '2026-12-17T10:00' }), second.run(b, 'calendar_book', { start: '2026-12-17T10:00' })]);
    expect([ra['ok'], rb['ok']].sort()).toEqual([false, true]);
    expect(events).toHaveLength(1);

    // The other workspace has the same time free, and cannot read the claim rows at all.
    const c = await liveCall(other, { phone: '919810000717' });
    expect(await tools(fakeCalendar().calendar).run(c, 'calendar_book', { start: '2026-12-17T10:00' })).toMatchObject({ ok: true });
    const seen = await withTenantContext(appDatabase().db, { organizationId: other.orgId, userId: other.owner.userId }, (tx) =>
      tx.execute<{ organization_id: string }>(sql`select organization_id from calendar_claims`),
    );
    expect(new Set(seen.map((r) => r.organization_id))).toEqual(new Set([other.orgId]));
  });

  it('a caller whose number is not known cannot book, move or cancel', async () => {
    const w = await world();
    const { calendar, events } = fakeCalendar();
    const call = await liveCall(w, { phone: '' , incoming: true });
    const t = tools(calendar);
    expect(await t.run(call, 'calendar_book', { start: '2026-12-16T10:00' })).toMatchObject({ ok: false, error: expect.stringMatching(/number is not known/) });
    expect(events).toHaveLength(0);
    // Looking at free times needs no number.
    expect(await t.run(call, 'calendar_find_times', { date: '2026-12-16' })).toMatchObject({ ok: true });
  });

  it('a practice call writes nothing, says what it would have done, and marks it on the call', async () => {
    const w = await world();
    const { calendar, events } = fakeCalendar();
    const t = tools(calendar);
    const call = await liveCall(w, { phone: '919810000710', practice: true });
    const r = await t.run(call, 'calendar_book', { start: '2026-12-16T10:00', name: 'Asha Rao' });
    expect(r).toMatchObject({ ok: true, practice: true, booked: 'Wed, 16 Dec, 10:00 am' });
    expect(r['say']).toMatch(/practice call, so nothing was written to the calendar/);
    expect(events).toHaveLength(0);
    expect((await results(call.voiceSessionId))['calendar']).toMatchObject([{ kind: 'booked', practice: true }]);
    // Nothing was held either: a real call can still take the time.
    const real = await liveCall(w, { phone: '919810000711' });
    expect(await t.run(real, 'calendar_book', { start: '2026-12-16T10:00' })).toMatchObject({ ok: true });
    expect(events).toHaveLength(1);
  });

  it('says plainly when the calendar is off for the assistant, not connected, or does not answer', async () => {
    const off = await world(null);
    const call = await liveCall(off, { phone: '919810000712' });
    expect(await tools(fakeCalendar().calendar).run(call, 'calendar_find_times', { date: '2026-12-16' })).toMatchObject({ ok: false, error: expect.stringMatching(/not turned on/) });

    const w = await world();
    const live = await liveCall(w, { phone: '919810000713' });
    expect(await tools(null).run(live, 'calendar_find_times', { date: '2026-12-16' })).toMatchObject({ ok: false, error: expect.stringMatching(/not connected/) });
    const broken: CalendarProvider = { ...fakeCalendar().calendar, busy: async () => { throw new Error('boom'); } };
    expect(await tools(broken).run(live, 'calendar_find_times', { date: '2026-12-16' })).toMatchObject({ ok: false, error: expect.stringMatching(/did not respond/) });
    expect(await tools(fakeCalendar().calendar).run(live, 'calendar_find_times', { date: 'tomorrow' })).toMatchObject({ ok: false, error: 'Give the day as YYYY-MM-DD.' });
    expect(await tools(fakeCalendar().calendar).run(live, 'nope', {})).toMatchObject({ ok: false });
  });

  it('is reached through runCalendarTool once installed, and every tool name has a schema', async () => {
    expect(CALENDAR_TOOLS.map((x) => x.name)).toEqual(['calendar_find_times', 'calendar_book', 'calendar_find_booking', 'calendar_move', 'calendar_cancel']);
    const w = await world();
    const call = await liveCall(w, { phone: '919810000714' });
    installCalendarTools({ database: appDatabase(), receptionist: { openCalendar: async () => ({ calendar: fakeCalendar().calendar, calendarId: 'primary', hours: HOURS }) }, now: () => NOW });
    expect(await runCalendarTool(call, 'calendar_find_times', { date: '2026-12-16' })).toMatchObject({ ok: true });
  });

  it('a booking still being written at the call\'s time limit is told as not confirmed, not as not done', async () => {
    const w = await world();
    const call = await liveCall(w, { phone: '919810000715' });
    const { calendar, events } = fakeCalendar({ slow: 150 });
    installCalendarTools({ database: appDatabase(), receptionist: { openCalendar: async () => ({ calendar, calendarId: 'primary', hours: HOURS }) }, now: () => NOW });
    const sup = superDatabase();
    await sup.db.execute(sql`update voice_sessions set external_conversation_id = ${`call-${call.voiceSessionId}`}, provision_snapshot = provision_snapshot || '{"tools":["calendar_book"]}'::jsonb where id = ${call.voiceSessionId}`);
    const loop = createOwnLoopService(appDatabase(), api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, async () => {}, null, null, null, null, { toolDeadlineMs: 50 });
    const told = await loop.runCallTool(`call-${call.voiceSessionId}`, 'calendar_book', { start: '2026-12-16T10:00' });
    expect(told).toMatchObject({ ok: false, unsure: true });
    expect(told['error']).toBeUndefined();
    await wait(600);
    expect(events.length).toBeLessThanOrEqual(1);
    // The call's run log says "Not confirmed", and once the call has ended it is on the Needs a person list with the tool's name.
    const runs = (await results(call.voiceSessionId))['toolRuns'] as { name: string; outcome?: string }[];
    expect(runs).toMatchObject([{ name: 'calendar_book', status: 'timed_out', outcome: 'not_confirmed' }]);
    await sup.db.execute(sql`update voice_sessions set status = 'ended', ended_at = now(), duration_seconds = 30 where id = ${call.voiceSessionId}`);
    const listed = await api.request({ method: 'GET', url: '/calls?needsPerson=true', cookie: w.owner.cookie });
    expect(listed.statusCode, listed.body).toBe(200);
    const line = (JSON.parse(listed.body) as { items: { id: string; needsPerson: boolean; notConfirmed: string[]; result: { code: string } }[] }).items.find((i) => i.id === call.voiceSessionId);
    expect(line).toMatchObject({ needsPerson: true, notConfirmed: ['calendar_book'], result: { code: 'needs_person' } });
    // A call whose changes all went through is not on the list.
    const clean = await liveCall(w, { phone: '919810000717' });
    await sup.db.execute(sql`update voice_sessions set status = 'ended', ended_at = now(), duration_seconds = 30 where id = ${clean.voiceSessionId}`);
    const again = JSON.parse((await api.request({ method: 'GET', url: '/calls?needsPerson=true', cookie: w.owner.cookie })).body) as { items: { id: string }[] };
    expect(again.items.some((i) => i.id === clean.voiceSessionId)).toBe(false);
    await sup.close();
  });

  it('allows three changes to the calendar on one call; the fourth is refused with an offer of a message, and asking again for a booking made is still "Already booked"', async () => {
    expect(MAX_CHANGES_PER_CALL).toBe(MAX_WRITES_PER_CALL);
    const w = await world();
    const { calendar, events } = fakeCalendar();
    const t = tools(calendar);
    const call = await liveCall(w, { phone: '919810000718' });
    const book = (start: string) => t.run(call, 'calendar_book', { start });
    expect(await book('2026-12-16T10:00')).toMatchObject({ ok: true });
    expect(await book('2026-12-16T10:30')).toMatchObject({ ok: true });
    const third = await book('2026-12-16T11:00');
    expect(third).toMatchObject({ ok: true });

    const fourth = await book('2026-12-16T11:30');
    expect(fourth).toMatchObject({ ok: false, error: expect.stringMatching(/3 changes.*offer to take a message/) });
    expect(events).toHaveLength(3);
    // The refused time was not left held: another call can still have it.
    const other = await liveCall(w, { phone: '919810000719' });
    expect(await t.run(other, 'calendar_book', { start: '2026-12-16T11:30' })).toMatchObject({ ok: true });
    // The same booking asked for again is still answered "Already booked", not counted as a fourth.
    expect(await book('2026-12-16T10:00')).toMatchObject({ ok: true, say: 'Already booked.' });
    // A move and a cancel count too.
    expect(await t.run(call, 'calendar_move', { booking_id: third['booking_id'], new_start: '2026-12-16T12:00' })).toMatchObject({ ok: false, error: expect.stringMatching(/3 changes/) });
    expect(await t.run(call, 'calendar_cancel', { booking_id: third['booking_id'] })).toMatchObject({ ok: false, error: expect.stringMatching(/3 changes/) });
    expect(events).toHaveLength(4);
    // Looking is never limited.
    expect(await t.run(call, 'calendar_find_times', { date: '2026-12-17' })).toMatchObject({ ok: true });
  });
  it('tool calls arriving together on one call still make at most three changes', async () => {
    const w = await world();
    const { calendar, events } = fakeCalendar({ slow: 30 });
    const t = tools(calendar);
    const call = await liveCall(w, { phone: '919810000720' });
    const starts = ['10:00', '10:30', '11:00', '11:30', '12:00'];
    const done = await Promise.all(starts.map((s) => t.run(call, 'calendar_book', { start: `2026-12-16T${s}` })));
    expect(done.filter((r) => r.ok)).toHaveLength(3);
    expect(events).toHaveLength(3);
  });
});
