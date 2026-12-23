/**
 * Connections (BRD 05 J12, J6): each connection shows Connected or Needs attention, checked daily, and the owner is told once.
 * Email shows "Email is not connected yet" and its templates can be written but nothing is sent.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createConnectionsService } from '../src/connections/connections.service.js';
import type { CalendarProvider } from '../src/receptionist/ports.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';
import { addMember } from './setup/tool-fixtures.js';
import type { AgentWorld } from './setup/agent-fixtures.js';

let api: ApiHarness;
beforeAll(async () => {
  api = await startApi();
}, 120_000);
afterAll(async () => {
  await api?.close();
});

async function workspace() {
  const owner = await registerUser(api, 'conn');
  const orgId = await createOrganization(api, owner, `conn-org-${Math.floor(Math.random() * 1e9)}`);
  return { owner, orgId };
}

const connections = async (cookie: string) => {
  const res = await api.request({ method: 'GET', url: '/connections', cookie });
  expect(res.statusCode, res.body).toBe(200);
  return Object.fromEntries((JSON.parse(res.body) as { items: { kind: string; status: string; message: string | null; checkedAt: string | null }[] }).items.map((i) => [i.kind, i]));
};

const linkCalendar = (orgId: string) =>
  superDatabase().db.execute(sql`
    insert into receptionists (organization_id, work_days, account_provider, account_email, account_token)
    values (${orgId}, '{1,2,3,4,5,6}', 'google', 'owner@city-foods.example.test', 'x')`);

describe('connections', () => {
  it('lists the calendar, the records system and email, and says what is missing in plain words', async () => {
    const { owner } = await workspace();
    expect(await connections(owner.cookie)).toMatchObject({
      calendar: { status: 'not_connected', message: 'Calendar is not connected yet.' },
      records: { status: 'not_connected', message: 'Zoho Recruit is not connected yet.' },
      email: { status: 'not_connected', message: 'Email is not connected yet.', checkedAt: null },
    });
  });

  it('the daily check marks a calendar that stopped working as Needs attention, tells the owners once, and clears when it works again', async () => {
    const { owner, orgId } = await workspace();
    await linkCalendar(orgId);
    let working = true;
    const busy: CalendarProvider['busy'] = async () => {
      if (!working) throw new Error('invalid_grant');
      return [];
    };
    const sent: { to: string; subject: string; text: string }[] = [];
    const service = createConnectionsService({
      database: appDatabase(),
      receptionist: { openCalendar: async () => ({ calendar: { busy } as CalendarProvider, calendarId: 'primary', hours: { openHour: 10, closeHour: 19, workDays: [1] } }) },
      notifications: { sendEmail: async (m) => void sent.push(m) },
      webUrl: 'http://localhost:3000',
    });
    const mine = () => sent.filter((m) => m.to === owner.email);

    await service.sweep();
    expect((await connections(owner.cookie))['calendar']).toMatchObject({ status: 'connected', message: null });
    expect((await connections(owner.cookie))['calendar']!.checkedAt).not.toBeNull();
    expect(mine()).toHaveLength(0);

    // The sign-in is revoked: within the next daily check it shows Needs attention, and the owner is told.
    working = false;
    await service.sweep();
    expect((await connections(owner.cookie))['calendar']).toMatchObject({ status: 'needs_attention', message: 'Calendar needs attention. Reconnect it.' });
    expect(mine()).toHaveLength(1);
    expect(mine()[0]!.subject).toBe('Calendar needs attention');
    expect(mine()[0]!.text).toContain('/settings/connections');
    expect(mine()[0]!.text).not.toMatch(/invalid_grant/);

    // Still broken the next day: shown again, not told again.
    await service.sweep();
    await service.check({ organizationId: orgId, userId: owner.userId }, 'calendar');
    expect(mine()).toHaveLength(1);

    // Back to working, then broken once more: that is a new problem, so one more email.
    working = true;
    await service.sweep();
    expect((await connections(owner.cookie))['calendar']).toMatchObject({ status: 'connected' });
    working = false;
    await service.sweep();
    expect(mine()).toHaveLength(2);
  });

  it('an email that could not be sent is tried again at the next check, not counted as told', async () => {
    const { owner, orgId } = await workspace();
    await linkCalendar(orgId);
    let down = true;
    let calls = 0;
    const service = createConnectionsService({
      database: appDatabase(),
      receptionist: { openCalendar: async () => ({ calendar: { busy: async () => { throw new Error('x'); } } as unknown as CalendarProvider, calendarId: 'primary', hours: { openHour: 10, closeHour: 19, workDays: [1] } }) },
      notifications: {
        sendEmail: async (m) => {
          if (m.to !== owner.email) return;
          calls++;
          if (down) throw new Error('mail is down');
        },
      },
      webUrl: 'http://localhost:3000',
    });
    const actor = { organizationId: orgId, userId: owner.userId };
    await service.check(actor, 'calendar');
    expect(calls).toBe(1);
    down = false;
    await service.check(actor, 'calendar');
    expect(calls).toBe(2);
    await service.check(actor, 'calendar');
    expect(calls).toBe(2);
  });

  it('connecting or removing the calendar starts a new history: the old verdict is not carried over', async () => {
    const { owner, orgId } = await workspace();
    await linkCalendar(orgId);
    const sup = superDatabase();
    await sup.db.execute(sql`insert into connection_health (organization_id, kind, status, reason) values (${orgId}, 'calendar', 'needs_attention', 'old')`);
    expect((await connections(owner.cookie))['calendar']).toMatchObject({ status: 'needs_attention' });
    const gone = await api.request({ method: 'DELETE', url: '/receptionist/account', cookie: owner.cookie });
    expect(gone.statusCode).toBe(204);
    expect((await connections(owner.cookie))['calendar']).toMatchObject({ status: 'not_connected' });
    expect(await sup.db.execute(sql`select 1 from connection_health where organization_id = ${orgId}`)).toHaveLength(0);
  });

  it('the Zoho link shows the status its own sync keeps', async () => {
    const { owner, orgId } = await workspace();
    await superDatabase().db.execute(sql`
      insert into zoho_connections (organization_id, created_by_user_id, status, accounts_server, recruit_base, secrets_sealed, consent_confirmed_at)
      values (${orgId}, ${owner.userId}, 'needs_attention', 'https://accounts.zoho.in', 'https://recruit.zoho.in', 'x', now())`);
    expect((await connections(owner.cookie))['records']).toMatchObject({ status: 'needs_attention', message: 'Zoho Recruit needs attention. Reconnect it.' });
  });

  it('keeps one workspace\'s connections and templates from another', async () => {
    const a = await workspace();
    const b = await workspace();
    await linkCalendar(a.orgId);
    expect((await connections(b.owner.cookie))['calendar']!.status).toBe('not_connected');
    const made = await api.request({
      method: 'POST',
      url: '/email-templates',
      cookie: a.owner.cookie,
      payload: { name: 'Order thanks', subject: 'Thanks', body: 'Thank you.', sendTo: 'caller_address' },
    });
    expect(made.statusCode, made.body).toBe(201);
    const id = (JSON.parse(made.body) as { id: string }).id;
    const other = await api.request({ method: 'GET', url: '/email-templates', cookie: b.owner.cookie });
    expect((JSON.parse(other.body) as { items: unknown[] }).items).toEqual([]);
    expect((await api.request({ method: 'PATCH', url: `/email-templates/${id}`, cookie: b.owner.cookie, payload: { name: 'Mine now' } })).statusCode).toBe(404);
    expect((await api.request({ method: 'DELETE', url: `/email-templates/${id}`, cookie: b.owner.cookie })).statusCode).toBe(404);
  });
});

describe('email templates', () => {
  const body = { name: 'Booking thanks', subject: 'Your visit to {{company}}', body: 'Hello {{first_name}}, thank you for booking.', sendTo: 'caller_address' };

  it('can be written while email is not connected, and the screen says so', async () => {
    const { owner } = await workspace();
    const made = await api.request({ method: 'POST', url: '/email-templates', cookie: owner.cookie, payload: body });
    expect(made.statusCode, made.body).toBe(201);
    const team = await api.request({
      method: 'POST',
      url: '/email-templates',
      cookie: owner.cookie,
      payload: { name: 'To the team', subject: 'New booking', body: 'A caller booked.', sendTo: 'team_address', teamAddress: 'orders@city-foods.example.test' },
    });
    expect(team.statusCode, team.body).toBe(201);
    const list = JSON.parse((await api.request({ method: 'GET', url: '/email-templates', cookie: owner.cookie })).body) as {
      items: { name: string; teamAddress: string | null }[];
      emailConnected: boolean;
      message: string;
    };
    expect(list).toMatchObject({ emailConnected: false, message: 'Email is not connected yet.' });
    expect(list.items.map((t) => t.name)).toEqual(['Booking thanks', 'To the team']);
    // Nothing was sent: the workspace's own mail goes nowhere until D-8.
    expect(api.outbox.filter((m) => m.subject === 'Your visit to {{company}}')).toHaveLength(0);
  });

  it('refuses what cannot be sent as written, in plain words', async () => {
    const { owner } = await workspace();
    const post = async (payload: Record<string, unknown>) => {
      const res = await api.request({ method: 'POST', url: '/email-templates', cookie: owner.cookie, payload: { ...body, ...payload } });
      return { status: res.statusCode, text: res.body };
    };
    expect(await post({ body: 'Hello {{order_number}}.' })).toMatchObject({ status: 422, text: expect.stringContaining('{{order_number}} is not a name we can fill in') });
    expect(await post({ body: 'Please reply with the OTP you received.' })).toMatchObject({ status: 422, text: expect.stringContaining('Callers cannot be asked for this over the phone') });
    expect(await post({ sendTo: 'team_address' })).toMatchObject({ status: 422, text: expect.stringContaining('Enter the address the email goes to.') });
    expect(await post({ teamAddress: 'orders@city-foods.example.test' })).toMatchObject({ status: 422 });
    expect(await post({ subject: 'Two\nlines' })).toMatchObject({ status: 422 });
    expect(await post({ name: '' })).toMatchObject({ status: 422 });
    expect((await post({})).status).toBe(201);
    expect(await post({ name: 'booking THANKS' })).toMatchObject({ status: 422, text: expect.stringContaining('already have an email template with this name') });
  });

  it('is changed and removed by people who may, and recorded in the activity log by name only', async () => {
    const { owner, orgId } = await workspace();
    const made = JSON.parse((await api.request({ method: 'POST', url: '/email-templates', cookie: owner.cookie, payload: body })).body) as { id: string };
    const patched = await api.request({ method: 'PATCH', url: `/email-templates/${made.id}`, cookie: owner.cookie, payload: { subject: 'See you soon' } });
    expect(patched.statusCode, patched.body).toBe(200);
    expect(JSON.parse(patched.body)).toMatchObject({ subject: 'See you soon', body: body.body });
    // A change that breaks a rule is refused whole.
    expect((await api.request({ method: 'PATCH', url: `/email-templates/${made.id}`, cookie: owner.cookie, payload: { sendTo: 'team_address' } })).statusCode).toBe(422);
    expect((await api.request({ method: 'DELETE', url: `/email-templates/${made.id}`, cookie: owner.cookie })).statusCode).toBe(204);
    const events = await superDatabase().db.execute<{ event_type: string; metadata: Record<string, unknown> }>(sql`
      select event_type, metadata from audit_events where organization_id = ${orgId} and event_type like 'integrations.email_template_%' order by created_at`);
    expect(events.map((e) => e.event_type)).toEqual(['integrations.email_template_created', 'integrations.email_template_updated', 'integrations.email_template_deleted']);
    expect(JSON.stringify(events.map((e) => e.metadata))).not.toMatch(/Hello|thank you/);
  });

  it('is read by people with integrations.read and changed only by people who may create, update or delete', async () => {
    const { owner } = await workspace();
    const recruiter = await addMember(api, { owner } as unknown as AgentWorld, 'recruiter', 'recruiter');
    expect((await api.request({ method: 'GET', url: '/email-templates', cookie: recruiter.cookie })).statusCode).toBe(200);
    expect((await api.request({ method: 'POST', url: '/email-templates', cookie: recruiter.cookie, payload: body })).statusCode).toBe(403);
    expect((await api.request({ method: 'POST', url: '/connections/calendar/check', cookie: recruiter.cookie })).statusCode).toBe(403);
    expect((await api.request({ method: 'POST', url: '/connections/calendar/check', cookie: owner.cookie })).statusCode).toBe(200);
  });
});
