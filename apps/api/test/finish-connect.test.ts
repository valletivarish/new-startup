/**
 * Connecting a calendar without the receptionist product (05 J3, 01 M5): the sign-in comes back to the page that asked, the
 * calendar item on Connections says who is signed in and what hours bookings use, and those hours can be changed there.
 * Who may connect: integrations.create (05 section 4.5); organization.update still works, as before.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { ReceptionistController } from '../src/receptionist/receptionist.controller.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';
import { addMember } from './setup/tool-fixtures.js';
import type { AgentWorld } from './setup/agent-fixtures.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let api: ApiHarness;
beforeAll(async () => {
  api = await startApi({ TOOLS_OAUTH_CLIENT_ID: 'client-id.example.test', TOOLS_OAUTH_CLIENT_SECRET: 'client-secret-for-tests' });
}, 120_000);
afterAll(async () => {
  await api?.close();
});

async function workspace() {
  const owner = await registerUser(api, 'cn');
  const orgId = await createOrganization(api, owner, `cn-org-${Math.floor(Math.random() * 1e9)}`);
  return { owner, orgId };
}

const connect = (cookie: string, payload?: object) => api.request({ method: 'POST', url: '/receptionist/connect', cookie, ...(payload ? { payload } : {}) });
const stateOf = (url: string) => new URL(url).searchParams.get('state')!;
const callback = (cookie: string, state: string) => api.request({ method: 'GET', url: `/receptionist/callback?state=${encodeURIComponent(state)}&error=access_denied`, cookie });
const items = async (cookie: string) =>
  Object.fromEntries((JSON.parse((await api.request({ method: 'GET', url: '/connections', cookie })).body) as { items: Any[] }).items.map((i) => [i.kind, i]));

describe('where the calendar sign-in returns to', () => {
  it('goes back to the receptionist page as before, or to Connections when asked', async () => {
    const { owner } = await workspace();
    const plain = await connect(owner.cookie);
    expect(plain.statusCode, plain.body).toBe(201);
    const back = await callback(owner.cookie, stateOf(JSON.parse(plain.body).url));
    expect(back.statusCode).toBe(302);
    expect(back.headers['location']).toBe('/settings/receptionist?calendar=denied');

    const fromConnections = await connect(owner.cookie, { returnTo: 'connections' });
    expect(fromConnections.statusCode, fromConnections.body).toBe(201);
    expect((await callback(owner.cookie, stateOf(JSON.parse(fromConnections.body).url))).headers['location']).toBe('/settings/connections?calendar=denied');

    const asReceptionist = await connect(owner.cookie, { returnTo: 'receptionist' });
    expect((await callback(owner.cookie, stateOf(JSON.parse(asReceptionist.body).url))).headers['location']).toBe('/settings/receptionist?calendar=denied');
  });

  it('puts nothing else into returnTo, and a state that is not ours goes to the old page', async () => {
    const { owner } = await workspace();
    for (const bad of ['https://evil.example.test', '/settings/billing', '', 'Connections', null, 5]) {
      expect((await connect(owner.cookie, { returnTo: bad })).statusCode, String(bad)).toBe(422);
    }
    expect((await connect(owner.cookie, { returnTo: 'connections', next: '/x' })).statusCode).toBe(422);
    expect((await callback(owner.cookie, 'not-a-sealed-state')).headers['location']).toBe('/settings/receptionist?calendar=denied');
  });
});

describe('who may connect', () => {
  it('connecting needs integrations.create (or organization.update, as before); people with neither get a plain refusal', async () => {
    // No role today holds integrations.create without organization.update (custom roles are not offered yet), so the rule is read from the route.
    const rule = (name: 'connect' | 'callback') => Reflect.getMetadata('authz:anyPermissions', ReceptionistController.prototype[name]) as string[];
    expect(rule('connect')).toEqual(['integrations.create', 'organization.update']);
    expect(rule('callback')).toEqual(['integrations.create', 'organization.update']);

    const { owner } = await workspace();
    expect((await connect(owner.cookie, { returnTo: 'connections' })).statusCode).toBe(201);
    const viewer = await addMember(api, { owner } as AgentWorld, 'viewer', 'cn-viewer');
    const refused = await connect(viewer.cookie, { returnTo: 'connections' });
    expect(refused.statusCode).toBe(403);
    expect(JSON.parse(refused.body).message).toMatch(/\w+ \w+ \w+/);
    expect((await callback(viewer.cookie, 'x')).statusCode).toBe(403);
  });
});

describe('the calendar item on Connections', () => {
  it('says who is signed in, which calendar, the booking hours, and whether this server can connect one', async () => {
    const { owner, orgId } = await workspace();
    const before = (await items(owner.cookie))['calendar'];
    expect(before).toMatchObject({ status: 'not_connected', calendar: { account: null, calendarName: null, connectAvailable: true, bookingHours: { openHour: 10, closeHour: 19, workDays: [1, 2, 3, 4, 5, 6] } } });
    // Other items carry no calendar details.
    expect((await items(owner.cookie))['records'].calendar).toBeUndefined();

    await superDatabase().db.execute(sql`
      insert into receptionists (organization_id, open_hour, close_hour, work_days, account_provider, account_email, account_token, calendar_id)
      values (${orgId}, 9, 17, '{1,2,3}', 'google', 'owner@city-foods.example.test', 'x', 'primary')`);
    expect((await items(owner.cookie))['calendar']).toMatchObject({
      status: 'connected',
      calendar: { account: 'owner@city-foods.example.test', calendarName: 'Primary calendar', connectAvailable: true, bookingHours: { openHour: 9, closeHour: 17, workDays: [1, 2, 3] } },
    });
  });

  it('PUT /connections/calendar/hours changes only the three, on the receptionist\'s own record, with integrations.update', async () => {
    const { owner, orgId } = await workspace();
    const sup = superDatabase();
    const put = (cookie: string, payload: object) => api.request({ method: 'PUT', url: '/connections/calendar/hours', cookie, payload });
    // Nothing connected yet: said plainly.
    const none = await put(owner.cookie, { openHour: 9, closeHour: 17, workDays: [1, 2] });
    expect(none.statusCode).toBe(409);
    expect(JSON.parse(none.body).message).toBe('Calendar is not connected yet.');

    await sup.db.execute(sql`
      insert into receptionists (organization_id, enabled, notes, slot_minutes, notify_email, account_provider, account_email, account_token)
      values (${orgId}, true, 'Bring your reports.', 20, 'front@city-foods.example.test', 'google', 'owner@city-foods.example.test', 'x')`);
    const ok = await put(owner.cookie, { openHour: 8, closeHour: 16, workDays: [2, 4, 2] });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(JSON.parse(ok.body).items.find((i: Any) => i.kind === 'calendar').calendar.bookingHours).toEqual({ openHour: 8, closeHour: 16, workDays: [2, 4] });
    const row = (await sup.db.execute<Any>(sql`select * from receptionists where organization_id = ${orgId}`))[0]!;
    expect(row).toMatchObject({ open_hour: 8, close_hour: 16, enabled: true, notes: 'Bring your reports.', slot_minutes: 20, notify_email: 'front@city-foods.example.test', account_email: 'owner@city-foods.example.test' });
    // The receptionist page reads the same record.
    expect(JSON.parse((await api.request({ method: 'GET', url: '/receptionist', cookie: owner.cookie })).body)).toMatchObject({ openHour: 8, closeHour: 16, workDays: [2, 4] });

    for (const bad of [{ openHour: 17, closeHour: 9, workDays: [1] }, { openHour: 9, closeHour: 17, workDays: [] }, { openHour: 9, closeHour: 17, workDays: [8] }, { openHour: 9, closeHour: 17 }, { openHour: 9, closeHour: 17, workDays: [1], notes: 'x' }]) {
      expect((await put(owner.cookie, bad)).statusCode, JSON.stringify(bad)).toBe(422);
    }
    // A viewer may read the item but not change the hours.
    const viewer = await addMember(api, { owner } as AgentWorld, 'viewer', 'cn-viewer');
    expect((await put(viewer.cookie, { openHour: 9, closeHour: 17, workDays: [1] })).statusCode).toBe(403);
    await sup.close();
  });
});
