/**
 * Campaigns, server side (BRD 03 H1 to H6, H15, H17, H18, H19, H21; build-r3 "Routes"): the preview agrees with the call gate person
 * by person, Start copies exactly those people in one locked step, and every move is checked against the revision.
 * Real API, real row-level security, real Postgres. Nothing is dialled: a campaign only adds call requests (the runner's job).
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenantContext } from '@platform/db';

import { createCallGate } from '../src/integrations/call-gate.js';
import { contactTarget } from '../src/contacts/call-targets.js';
import { configureChecks, runChecks } from '../src/campaigns/checks.js';
import { createCampaigns } from '../src/campaigns/campaigns.service.js';
import { loadCampaign } from '../src/campaigns/types.js';
import { publishedAgent } from './setup/agent-fixtures.js';
import { acceptInvitation, createOrganization, inviteAndCaptureToken, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const NIL = '00000000-0000-0000-0000-000000000000';
let api: ApiHarness;
let owner: TestActor;
let orgId: string;
let agentId: string;
const su = superDatabase();
const BLOCKED = '+919810000799';
let counter = 0;
const phone = () => `+9198100${String(10_000 + (counter += 1)).padStart(5, '0')}`;

async function call<T = Any>(actor: TestActor, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  const res = await api.request({ method, url, cookie: actor.cookie, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: (res.body ? JSON.parse(res.body) : null) as T };
}

async function person(name: string, opts: { consent?: 'given' | 'withdrawn' | 'none'; daysAgo?: number; plan?: string; phone?: string } = {}) {
  const [row] = await su.db.execute<{ id: string }>(sql`
    insert into contacts (organization_id, phone, name, fields, source)
    values (${orgId}, ${opts.phone ?? phone()}, ${name}, ${JSON.stringify(opts.plan ? { plan: opts.plan } : {})}::jsonb, 'csv') returning id`);
  const id = row!.id;
  const consent = opts.consent ?? 'given';
  if (consent !== 'none') {
    await su.db.execute(sql`
      insert into contact_consents (organization_id, contact_id, purpose, granted, source, created_at)
      values (${orgId}, ${id}, 'service', ${consent === 'given'}, 'import', now() - (${opts.daysAgo ?? 0} * interval '1 day'))`);
  }
  return id;
}

async function list(name: string, ids: string[]) {
  const made = await call(owner, 'POST', '/contact-lists', { name });
  expect(made.status).toBe(201);
  const listId = made.body.id as string;
  for (const id of ids) {
    await su.db.execute(sql`insert into contact_list_members (organization_id, list_id, contact_id) values (${orgId}, ${listId}, ${id})`);
  }
  return listId;
}

const campaign = async (body: object) => {
  const made = await call(owner, 'POST', '/campaigns', { name: 'Renewals', agentId, ...body });
  expect(made.status).toBe(201);
  return made.body;
};

beforeAll(async () => {
  api = await startApi();
  const world = await publishedAgent(api, 'camp', {
    conversation: { greeting: 'Hello {{first_name}}, this is City Foods about your {{plan}} plan.' },
    outcomes: [{ code: 'cancelled', label: 'Cancelled the visit', when: 'They cancel.', flag: null }],
  });
  owner = world.owner;
  orgId = world.organizationId;
  agentId = world.agentId;
  expect((await call(owner, 'POST', '/contact-fields', { key: 'plan', label: 'Plan', type: 'text' })).status).toBe(201);
  await su.db.execute(sql`insert into platform_blocked_numbers (phone, reason) values (${BLOCKED}, 'test') on conflict do nothing`);
}, 180_000);

afterAll(async () => {
  await su.db.execute(sql`delete from platform_blocked_numbers where phone = ${BLOCKED}`);
  await su.close();
  await api?.close();
});

describe('the preview (H3) and the call gate', () => {
  let campaignId: string;
  let ids: Record<string, string>;

  beforeAll(async () => {
    ids = {
      ok1: await person('Asha Rao', { plan: 'Gold' }),
      ok2: await person('Bela Nair', { plan: 'Basic', daysAgo: 6 }),
      dup: await person('Charu Iyer', { plan: 'Gold' }),
      noConsent: await person('Dev Shah', { consent: 'none', plan: 'Gold' }),
      withdrawn: await person('Esha Khan', { consent: 'withdrawn', plan: 'Gold' }),
      expired: await person('Farid Patel', { daysAgo: 9, plan: 'Gold' }),
      dnc: await person('Gita Rao', { plan: 'Gold' }),
      blocked: await person('Hari Nair', { plan: 'Gold', phone: BLOCKED }),
      foreign: await person('Indu Iyer', { plan: 'Gold', phone: '+14155550123' }),
      missing: await person('Jay Shah'),
      leftOut: await person('Kiran Khan', { plan: 'Gold' }),
      other: await person('Lata Patel', { plan: 'Gold' }),
    };
    const dncPhone = (await su.db.execute<{ phone: string }>(sql`select phone from contacts where id = ${ids['dnc']!}`))[0]!.phone;
    await su.db.execute(sql`insert into suppressions (organization_id, phone, source) values (${orgId}, ${dncPhone}, 'import')`);
    const all = Object.values(ids);
    const a = await list('Renewals A', all);
    const b = await list('Renewals B', [ids['dup']!]);
    const out = await list('Do not disturb', [ids['leftOut']!]);
    // Another campaign of the workspace that started earlier and still waits for this person.
    const [o] = await su.db.execute<{ id: string }>(sql`
      insert into campaigns (organization_id, name, agent_id, state, started_at) values (${orgId}, 'Older campaign', ${agentId}, 'running', now() - interval '1 hour') returning id`);
    await su.db.execute(sql`insert into campaign_people (organization_id, campaign_id, contact_id, position, state) values (${orgId}, ${o!.id}, ${ids['other']!}, 1, 'waiting')`);
    campaignId = (await campaign({ listIds: [a, b], leaveOutListIds: [out] })).id;
  }, 120_000);

  it('counts every person once under the first reason, and the counts add up (H3)', async () => {
    const preview = await call(owner, 'GET', `/campaigns/${campaignId}/preview`);
    expect(preview.status).toBe(200);
    const byCode = Object.fromEntries((preview.body.reasons as { code: string; count: number }[]).map((r) => [r.code, r.count]));
    expect(byCode).toEqual({
      in_more_than_one_list: 1,
      left_out: 1,
      invalid_number: 1,
      platform_blocked_number: 1,
      opted_out: 1,
      no_consent: 3,
      missing_detail: 1,
      in_other_campaign: 1,
    });
    // 13 memberships (the person in two lists counted twice): 3 will be called, 10 will not.
    expect(preview.body.people).toBe(13);
    expect(preview.body.willCall).toBe(3);
    expect(preview.body.reasons.reduce((s: number, r: { count: number }) => s + r.count, 0) + preview.body.willCall).toBe(preview.body.people);
    expect(preview.body.reasons.every((r: { label: string }) => r.label && !r.label.includes('_'))).toBe(true);
    // The detail is named, so the person at the screen knows what to fill in.
    expect((preview.body.reasons as { code: string; label: string }[]).find((r) => r.code === 'missing_detail')?.label).toBe('No plan saved');
  });

  it('agrees with the gate person by person (the preview and the dial never disagree)', async () => {
    const people = (await call(owner, 'GET', `/campaigns/${campaignId}/preview/people?limit=200`)).body.items as { contactId: string; reason: string | null }[];
    expect(people).toHaveLength(13);
    const app = appDatabase();
    const gate = createCallGate({ database: app, hoursEnforced: false });
    const campaignOnly = new Set(['in_more_than_one_list', 'left_out', 'missing_detail', 'in_other_campaign']);
    for (const p of people) {
      const target = await withTenantContext(app.db, { organizationId: orgId, userId: NIL }, (tx) => contactTarget(tx, orgId, p.contactId, 'service'));
      const answer = await gate.check({ organizationId: orgId, userId: NIL }, { phone: target!.phone, purpose: 'service', consentedAt: target!.consentedAt, at: new Date() });
      if (p.reason && campaignOnly.has(p.reason)) {
        expect(answer.ok, `${p.reason} person is one the gate lets through`).toBe(true);
      } else {
        const asGate = answer.ok ? null : answer.reason === 'country_not_allowed' ? 'invalid_number' : answer.reason === 'consent_expired' ? 'no_consent' : answer.reason;
        expect(p.reason, `person ${p.contactId}`).toBe(asGate);
      }
    }
  });

  it('lists the people of one reason, with the number hidden from a role without access', async () => {
    const page = await call(owner, 'GET', `/campaigns/${campaignId}/preview/people?reason=no_consent`);
    expect(page.body.total).toBe(3);
    expect(page.body.items.map((i: { name: string }) => i.name).sort()).toEqual(['Dev Shah', 'Esha Khan', 'Farid Patel']);
    expect(page.body.items[0].reasonLabel).toBe('Have not said yes to calls');
    const service = createCampaigns({ database: appDatabase(), now: () => new Date() });
    const masked = await service.previewPeopleOf({ organizationId: orgId, userId: NIL }, campaignId, { reason: 'no_consent', limit: 10 }, false);
    expect(masked.items.every((i) => /^••••\d{4}$/.test(i.phone))).toBe(true);
    const csv = await api.request({ method: 'GET', url: `/campaigns/${campaignId}/preview/people.csv?reason=opted_out`, cookie: owner.cookie });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('Gita Rao');
    expect(csv.body).toContain('On your do-not-call list');
  });

  it('copies exactly the previewed people at Start: the counts and the skipped rows are the preview (H3)', async () => {
    const view = (await call(owner, 'GET', `/campaigns/${campaignId}`)).body;
    const started = await call(owner, 'POST', `/campaigns/${campaignId}/start`, { revision: view.revision, willCall: 3 });
    expect(started.status).toBe(200);
    expect(started.body.already).toBe(false);
    const after = started.body.campaign;
    expect(after.state).toBe('running');
    expect(after.counts).toMatchObject({ people: 13, waiting: 3, skipped: 10 });
    const rows = await su.db.execute<{ reason: string | null; n: number }>(sql`
      select reason, count(*)::int as n from campaign_people where campaign_id = ${campaignId} and state = 'skipped' group by reason`);
    expect(Object.fromEntries(rows.map((r) => [r.reason, r.n]))).toMatchObject({ no_consent: 3, in_more_than_one_list: 1, left_out: 1, in_other_campaign: 1 });
    // The copy of a person in two lists carries no person, so nothing is shown twice and the numbers still add up.
    const dupRow = (await su.db.execute<{ contact_id: string | null }>(sql`select contact_id from campaign_people where campaign_id = ${campaignId} and reason = 'in_more_than_one_list'`))[0]!;
    expect(dupRow.contact_id).toBeNull();
    // Version saved at Start (H2).
    expect(after.assistant.versionNumber).toBe(1);
  });
});

describe('starting, pausing and the revision (H5, H6, H19)', () => {
  const settings = async () => {
    const a = await person('Mina Rao', { plan: 'Gold' });
    const b = await person('Nia Shah', { plan: 'Gold' });
    const listId = await list(`Set ${(counter += 1)}`, [a, b]);
    return campaign({ name: 'Weekend', listIds: [listId] });
  };

  it('refuses a start with no list, a name over 100 characters and hours outside the workspace (H1)', async () => {
    expect((await call(owner, 'POST', '/campaigns', { name: 'No list', agentId, listIds: [] })).body.errors[0].message).toBe('Choose at least one list.');
    expect((await call(owner, 'POST', '/campaigns', { name: 'x'.repeat(101), agentId, listIds: [] })).status).toBe(422);
    const listId = await list('Hours', [await person('Hours Person')]);
    const wide = await call(owner, 'POST', '/campaigns', { name: 'Wide', agentId, listIds: [listId], startHour: 6, endHour: 22 });
    expect(wide.status).toBe(422);
    expect(wide.body.message).toContain('inside your company’s');
  });

  it('keeps settings when reloaded and lists two campaigns with the same name (H1)', async () => {
    const a = await settings();
    const b = await campaign({ name: a.name, listIds: a.lists.map((l: { id: string }) => l.id), callsAtOnce: 1, extraTries: 3, budgetMinutes: 50, details: { offer: '10 percent' } });
    const again = (await call(owner, 'GET', `/campaigns/${b.id}`)).body;
    expect(again).toMatchObject({ state: 'draft', callsAtOnce: 1, extraTries: 3, budgetMinutes: 50, details: { offer: '10 percent' }, purpose: 'service' });
    const names = (await call(owner, 'GET', '/campaigns?state=draft')).body.items.filter((c: { name: string }) => c.name === a.name);
    expect(names.length).toBeGreaterThanOrEqual(2);
    expect(again.editable).toContain('agentId');
    expect(again.actions).toEqual(['preview', 'start', 'schedule', 'duplicate', 'delete']);
  });

  it('tells the person the count changed (H3) and starts only once for two presses at the same moment (H6)', async () => {
    const c = await settings();
    const wrong = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 5 });
    expect(wrong.status).toBe(409);
    expect(wrong.body.code).toBe('count_changed');
    expect(wrong.body.details.willCall).toBe(2);
    expect((await call(owner, 'GET', `/campaigns/${c.id}`)).body.state).toBe('draft');

    const both = await Promise.all([
      call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2 }),
      call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2 }),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both.filter((r) => r.body.already === false)).toHaveLength(1);
    expect(both.filter((r) => r.body.already === true)).toHaveLength(1);
    const rows = await su.db.execute<{ n: number }>(sql`select count(*)::int as n from campaign_people where campaign_id = ${c.id}`);
    expect(rows[0]!.n).toBe(2);
  });

  it('pauses twice with one pause, refuses a stale tab, and a cancelled campaign never changes (H6, H19)', async () => {
    const c = await settings();
    const started = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2 });
    let rev = started.body.campaign.revision as number;
    const paused = await call(owner, 'POST', `/campaigns/${c.id}/pause`, { revision: rev });
    expect(paused.body.campaign.state).toBe('paused');
    rev = paused.body.campaign.revision;
    const twice = await call(owner, 'POST', `/campaigns/${c.id}/pause`, { revision: rev });
    expect(twice.status).toBe(200);
    expect(twice.body.already).toBe(true);
    expect(twice.body.campaign.revision).toBe(rev);

    // Running settings: the daily number may change, the lists may not.
    const resumed = await call(owner, 'POST', `/campaigns/${c.id}/resume`, { revision: rev });
    rev = resumed.body.campaign.revision;
    expect(resumed.body.campaign.state).toBe('running');
    const edit = await call(owner, 'PATCH', `/campaigns/${c.id}`, { revision: rev, callsPerDay: 20 });
    expect(edit.status).toBe(200);
    expect(edit.body.callsPerDay).toBe(20);
    // A date is written to History as the plain time, with no quote marks.
    const ends = await call(owner, 'PATCH', `/campaigns/${c.id}`, { revision: edit.body.revision, endsAt: '2027-01-30T18:29:00.000Z' });
    expect(ends.status).toBe(200);
    const endLine = (await call(owner, 'GET', `/campaigns/${c.id}/history`)).body.items.find((h: { field: string }) => h.field === 'End date');
    expect(endLine.newValue).toBe('2027-01-30T18:29:00.000Z');
    edit.body.revision = ends.body.revision;
    const lists = await call(owner, 'PATCH', `/campaigns/${c.id}`, { revision: edit.body.revision, listIds: [agentId] });
    expect(lists.status).toBe(409);

    const staleRev = edit.body.revision as number;
    const cancelled = await call(owner, 'POST', `/campaigns/${c.id}/cancel`, { revision: staleRev });
    expect(cancelled.body.campaign.state).toBe('cancelled');
    // The second tab still has the old revision: refused, and the campaign stays cancelled.
    const late = await call(owner, 'POST', `/campaigns/${c.id}/resume`, { revision: staleRev });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('stale_revision');
    expect(late.body.message).toMatch(/^Changed by camp-owner/);
    expect((await call(owner, 'GET', `/campaigns/${c.id}`)).body.state).toBe('cancelled');
    // Even with the right revision a cancelled campaign cannot be resumed or edited.
    const current = (await call(owner, 'GET', `/campaigns/${c.id}`)).body.revision;
    expect((await call(owner, 'POST', `/campaigns/${c.id}/resume`, { revision: current })).status).toBe(409);
    expect((await call(owner, 'PATCH', `/campaigns/${c.id}`, { revision: current, name: 'Again' })).status).toBe(409);
    // Cancelled people are "Not called: campaign cancelled".
    const left = (await call(owner, 'GET', `/campaigns/${c.id}/people?state=skipped`)).body;
    expect(left.items.map((i: { reasonLabel: string }) => i.reasonLabel)).toEqual(['Not called: campaign cancelled', 'Not called: campaign cancelled']);

    const history = (await call(owner, 'GET', `/campaigns/${c.id}/history`)).body.items as { event: string; who: string; field: string }[];
    expect(history.map((h) => `${h.event}${h.field === 'Calls per day' ? ' (daily)' : ''}`)).toEqual([
      'Started', 'Paused', 'Resumed', 'Changed a setting (daily)', 'Changed a setting', 'Cancelled',
    ]);
    expect(history.every((h) => h.who === 'camp-owner')).toBe(true);
  });

  it('schedules ahead, refuses a start in the past, and unscheduling empties the people (H5)', async () => {
    const c = await settings();
    const past = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2, at: new Date(Date.now() - 3_600_000).toISOString() });
    expect(past.status).toBe(422);
    const far = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2, at: new Date(Date.now() + 61 * 86_400_000).toISOString() });
    expect(far.status).toBe(422);
    const at = new Date(Date.now() + 5 * 60_000).toISOString();
    const scheduled = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2, at });
    expect(scheduled.body.campaign).toMatchObject({ state: 'scheduled', startsAt: at, counts: { waiting: 2 } });
    expect(scheduled.body.campaign.actions).toEqual(['preview', 'start', 'unschedule', 'cancel', 'duplicate']);
    const back = await call(owner, 'POST', `/campaigns/${c.id}/unschedule`, { revision: scheduled.body.campaign.revision });
    expect(back.body.campaign).toMatchObject({ state: 'draft', counts: { people: 0 } });
  });

  it('names exactly the check that fails, and Start is refused until all pass (H18)', async () => {
    const draft = await call(owner, 'POST', '/agents', { name: 'Not published', purpose: 'x', description: 'x' });
    const listId = await list('Check list', [await person('Check Person', { plan: 'Gold' })]);
    const c = await campaign({ agentId: draft.body.id, listIds: [listId] });
    const checks = await call(owner, 'GET', `/campaigns/${c.id}/checks`);
    expect(checks.body.ok).toBe(false);
    const failing = checks.body.checks.filter((x: { ok: boolean }) => !x.ok);
    expect(failing.map((x: { code: string }) => x.code)).toEqual(['assistant']);
    expect(failing[0].fix.href).toContain('/assistants/');
    const started = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 1 });
    expect(started.status).toBe(422);
    expect(started.body.code).toBe('checks_failed');
    expect(started.body.details.checks.find((x: { ok: boolean }) => !x.ok).code).toBe('assistant');
    expect((await call(owner, 'GET', `/campaigns/${c.id}`)).body.state).toBe('draft');
  });

  it('copies a campaign without its lists, start or people (H15), and deletes only a draft', async () => {
    const c = await settings();
    await call(owner, 'PATCH', `/campaigns/${c.id}`, { revision: c.revision, callsAtOnce: 1, extraTries: 1, details: { offer: 'Free month' } });
    const copy = await call(owner, 'POST', `/campaigns/${c.id}/duplicate`);
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({ name: 'Copy of Weekend', state: 'draft', callsAtOnce: 1, extraTries: 1, details: { offer: 'Free month' }, lists: [], leaveOut: [], startsAt: null });
    // Starting a copy with no list is refused, naming the list.
    const checks = (await call(owner, 'GET', `/campaigns/${copy.body.id}/checks`)).body.checks as { code: string; ok: boolean; message: string }[];
    expect(checks.find((x) => x.code === 'people')).toMatchObject({ ok: false, message: 'Choose at least one list.' });
    expect((await call(owner, 'DELETE', `/campaigns/${copy.body.id}`)).status).toBe(204);
    expect((await call(owner, 'GET', `/campaigns/${copy.body.id}`)).status).toBe(404);
    const started = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: (await call(owner, 'GET', `/campaigns/${c.id}`)).body.revision, willCall: 2 });
    expect((await call(owner, 'DELETE', `/campaigns/${c.id}`)).status).toBe(409);
    expect(started.body.campaign.state).toBe('running');
  });

  it('refuses to delete a list a campaign still uses, and names the campaign (G6)', async () => {
    const listId = await list('In use', [await person('Used Person')]);
    await campaign({ name: 'Uses it', listIds: [listId] });
    const refused = await call(owner, 'DELETE', `/contact-lists/${listId}`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('Uses it');
  });

  it('lowers calls at once to the workspace limit, and refuses a number above it (H21)', async () => {
    const c = await settings();
    const over = await call(owner, 'PATCH', `/campaigns/${c.id}`, { revision: c.revision, callsAtOnce: 9 });
    expect(over.status).toBe(422);
    expect(over.body.message).toContain('company’s limit of 3');
  });

  it('estimates only the highest figure without history (H17)', async () => {
    const c = await settings();
    const e = (await call(owner, 'GET', `/campaigns/${c.id}/estimate`)).body;
    expect(e).toMatchObject({ people: 2, hasHistory: false, minMinutes: null, maxMinutes: 24, enoughMinutes: true });
  });

  it('charges the highest figure at the premium rate for an ElevenLabs voice, not for a Google one', async () => {
    const google = await makeAgent('Plain voice', (c) => ({ ...c, identity: { ...c.identity, voice: 'kore' } }));
    const c = await ready('Plain estimate', google.id);
    const e = (await call(owner, 'GET', `/campaigns/${c.id}/estimate`)).body;
    expect(e).toMatchObject({ people: 2, maxMinutes: 16 });
    // The language the person is called in is heard by Google (Malayalam): those calls are charged at the premium rate too.
    await su.db.execute(sql`update contacts set language = 'ml' where organization_id = ${orgId}`);
    try {
      expect((await call(owner, 'GET', `/campaigns/${c.id}/estimate`)).body).toMatchObject({ people: 2, maxMinutes: 24 });
    } finally {
      await su.db.execute(sql`update contacts set language = null where organization_id = ${orgId}`);
    }
  });
});

describe('ten thousand people (H3)', () => {
  it('works out the preview in one pass and every reason still adds up', async () => {
    await su.db.execute(sql`
      insert into contacts (organization_id, phone, name, fields, source)
      select ${orgId}, '+917' || lpad(i::text, 9, '0'), 'Person ' || i, '{"plan":"Gold"}'::jsonb, 'csv' from generate_series(1, 10000) i`);
    await su.db.execute(sql`
      insert into contact_consents (organization_id, contact_id, purpose, granted, source)
      select ${orgId}, id, 'service', true, 'import' from contacts where organization_id = ${orgId} and phone like '+917%' and right(phone, 2)::int % 10 <> 0`);
    const listId = await list('Ten thousand', []);
    await su.db.execute(sql`
      insert into contact_list_members (organization_id, list_id, contact_id)
      select ${orgId}, ${listId}, id from contacts where organization_id = ${orgId} and phone like '+917%'`);
    await su.db.execute(sql`analyze contacts`);
    await su.db.execute(sql`analyze contact_list_members`);
    const c = await campaign({ name: 'Big', listIds: [listId] });
    const started = performance.now();
    const preview = await call(owner, 'GET', `/campaigns/${c.id}/preview`);
    const took = performance.now() - started;
    expect(preview.body.people).toBe(10_000);
    expect(preview.body.willCall).toBe(9_000);
    expect(preview.body.reasons).toEqual([{ code: 'no_consent', label: 'Have not said yes to calls', count: 1000 }]);
    console.log(`preview of 10,000 people: ${Math.round(took)} ms`);
    expect(took).toBeLessThan(5000);
  }, 120_000);
});

/** A new assistant with a published first version. */
async function makeAgent(name: string, configuration?: (c: Any) => Any) {
  const created = await call(owner, 'POST', '/agents', { name, purpose: 'Campaign test', description: 'campaign test' });
  expect(created.status).toBe(201);
  if (configuration) {
    const v = await call(owner, 'GET', `/agents/${created.body.id}/versions/${created.body.versionId}`);
    const patched = await call(owner, 'PATCH', `/agents/${created.body.id}/versions/${created.body.versionId}`, { configuration: configuration(v.body.configuration) });
    expect(patched.status).toBe(200);
  }
  expect((await call(owner, 'POST', `/agents/${created.body.id}/versions/${created.body.versionId}/publish`, {})).status).toBe(201);
  return created.body as { id: string; versionId: string };
}

async function ready(label: string, agent = agentId) {
  const a = await person(`${label} A`, { plan: 'Gold' });
  const b = await person(`${label} B`, { plan: 'Gold' });
  const listId = await list(`${label} list`, [a, b]);
  return campaign({ name: label, agentId: agent, listIds: [listId] });
}

describe('the assistant of a campaign (H2, H18)', () => {
  it('keeps the version saved at Start until Resume says "use the latest published version"', async () => {
    const agent = await makeAgent('Versioned');
    const c = await ready('Versions', agent.id);
    const started = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2 });
    expect(started.body.campaign.assistant).toMatchObject({ versionNumber: 1, latestVersionNumber: 1 });

    const v1 = await call(owner, 'GET', `/agents/${agent.id}/versions/${agent.versionId}`);
    const draft = await call(owner, 'POST', `/agents/${agent.id}/versions`, { configuration: v1.body.configuration });
    expect((await call(owner, 'POST', `/agents/${agent.id}/versions/${draft.body.id}/publish`, {})).status).toBe(201);
    const same = (await call(owner, 'GET', `/campaigns/${c.id}`)).body;
    expect(same.assistant).toMatchObject({ versionNumber: 1, latestVersionNumber: 2 });

    const paused = await call(owner, 'POST', `/campaigns/${c.id}/pause`, { revision: same.revision });
    const plain = await call(owner, 'POST', `/campaigns/${c.id}/resume`, { revision: paused.body.campaign.revision });
    expect(plain.body.campaign.assistant.versionNumber).toBe(1);
    const again = await call(owner, 'POST', `/campaigns/${c.id}/pause`, { revision: plain.body.campaign.revision });
    const latest = await call(owner, 'POST', `/campaigns/${c.id}/resume`, { revision: again.body.campaign.revision, useLatestVersion: true });
    expect(latest.body.campaign.assistant.versionNumber).toBe(2);
  });

  it('cannot resume while the assistant is archived: the check names it', async () => {
    const agent = await makeAgent('To archive');
    const c = await ready('Archived', agent.id);
    const started = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2 });
    const paused = await call(owner, 'POST', `/campaigns/${c.id}/pause`, { revision: started.body.campaign.revision });
    expect((await call(owner, 'POST', `/agents/${agent.id}/archive`, {})).status).toBe(201);
    const resumed = await call(owner, 'POST', `/campaigns/${c.id}/resume`, { revision: paused.body.campaign.revision });
    expect(resumed.status).toBe(422);
    expect(resumed.body.message).toContain('archived');
    expect((await call(owner, 'GET', `/campaigns/${c.id}`)).body.state).toBe('paused');
  });

  it('builds a promotional campaign and keeps it blocked (D-1)', async () => {
    const agent = await makeAgent('Promo', (c) => ({ ...c, callPurpose: 'promotional' }));
    const people = [await person('Promo A', { plan: 'Gold' }), await person('Promo B', { plan: 'Gold' })];
    for (const id of people) {
      await su.db.execute(sql`insert into contact_consents (organization_id, contact_id, purpose, granted, source) values (${orgId}, ${id}, 'promotional', true, 'import')`);
    }
    const c = await campaign({ name: 'Promo campaign', agentId: agent.id, listIds: [await list('Promo list', people)] });
    expect(c.purpose).toBe('promotional');
    const preview = (await call(owner, 'GET', `/campaigns/${c.id}/preview`)).body;
    expect(preview).toMatchObject({ people: 2, willCall: 0, reasons: [{ code: 'promotional_not_allowed', count: 2 }] });
    const started = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 0 });
    expect(started.status).toBe(422);
    expect((started.body.details.checks as { code: string; ok: boolean }[]).filter((x) => !x.ok).map((x) => x.code)).toEqual(expect.arrayContaining(['promotional', 'people']));
  });

  it('asks for minutes before the first call when minutes are enforced (H18)', async () => {
    // Its own workspace, so the minutes it spends are nobody else's.
    const other = await registerUser(api, 'camp-broke');
    const broke = await createOrganization(api, other, 'Broke Foods');
    const [row] = await su.db.execute<{ id: string }>(sql`insert into campaigns (organization_id, name) values (${broke}, 'No minutes') returning id`);
    await su.db.execute(sql`insert into credit_ledger (organization_id, kind, milli_credits, note) values (${broke}, 'adjustment', -100000000, 'test: spent')`);
    configureChecks({ lineStatus: () => 'practice', creditsEnforced: true });
    try {
      const result = await withTenantContext(appDatabase().db, { organizationId: broke, userId: NIL }, async (tx) =>
        runChecks(tx, (await loadCampaign(tx, broke, row!.id))!, new Date()),
      );
      const minutes = result.checks.find((x) => x.code === 'minutes')!;
      expect(minutes).toMatchObject({ ok: false, fix: { href: '/settings/billing' } });
      expect(minutes.message).toBe('You have no minutes left. Add minutes, then start.');
      const paused = await withTenantContext(appDatabase().db, { organizationId: broke, userId: NIL }, async (tx) =>
        runChecks(tx, { ...(await loadCampaign(tx, broke, row!.id))!, state: 'paused' }, new Date()),
      );
      expect(paused.checks.find((x) => x.code === 'minutes')!.message).toBe('You have no minutes left. Add minutes, then choose Resume.');
    } finally {
      configureChecks({ lineStatus: () => 'practice', creditsEnforced: false });
    }
  });

  it('says "Calls can’t go out" in production with no line, and the practice line otherwise (H18)', async () => {
    const c = await ready('Line');
    const run = async (status: 'live' | 'practice' | 'none') => {
      configureChecks({ lineStatus: () => status, creditsEnforced: false });
      return withTenantContext(appDatabase().db, { organizationId: orgId, userId: NIL }, async (tx) =>
        (await runChecks(tx, (await loadCampaign(tx, orgId, c.id))!, new Date())).checks.find((x) => x.code === 'line')!,
      );
    };
    try {
      expect(await run('practice')).toMatchObject({ ok: true, message: 'Practice: no real phone rings.' });
      expect(await run('none')).toMatchObject({ ok: false, message: 'Real phone calls are not switched on for you yet. Practice calls work now.' });
      expect(await run('live')).toMatchObject({ ok: true });
    } finally {
      configureChecks({ lineStatus: () => 'practice', creditsEnforced: false });
    }
  });

  it('works the people out again when the lists of a scheduled campaign change (4.3)', async () => {
    const c = await ready('Scheduled edit');
    const at = new Date(Date.now() + 10 * 60_000).toISOString();
    const scheduled = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2, at });
    expect(scheduled.body.campaign.counts.waiting).toBe(2);
    const extra = await list('Scheduled extra', [await person('Extra One', { plan: 'Gold' })]);
    const listIds = [...(scheduled.body.campaign.lists as { id: string }[]).map((l) => l.id), extra];
    const wrong = await call(owner, 'PATCH', `/campaigns/${c.id}`, { revision: scheduled.body.campaign.revision, listIds, willCall: 2 });
    expect(wrong.status).toBe(409);
    expect(wrong.body.code).toBe('count_changed');
    const right = await call(owner, 'PATCH', `/campaigns/${c.id}`, { revision: scheduled.body.campaign.revision, listIds, willCall: 3 });
    expect(right.body.counts).toMatchObject({ people: 3, waiting: 3 });
  });
});

describe('after the calls (H12, H13, 4.5)', () => {
  it('tries chosen reasons again on a finished campaign, never an invalid number, and records it', async () => {
    const c = await ready('Retry me');
    const started = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2 });
    expect(started.status).toBe(200);
    // The runner is not running in this test: stand in for what it leaves behind when the campaign ends.
    await su.db.execute(sql`update campaign_people set state = 'no_connect', reason = 'no_answer', tries = 3 where campaign_id = ${c.id} and position = (select min(position) from campaign_people where campaign_id = ${c.id})`);
    await su.db.execute(sql`update campaign_people set state = 'no_connect', reason = 'invalid_number', tries = 1 where campaign_id = ${c.id} and state = 'waiting'`);
    await su.db.execute(sql`update campaigns set state = 'finished', finished_at = now(), revision = revision + 1 where id = ${c.id}`);
    const finished = (await call(owner, 'GET', `/campaigns/${c.id}`)).body;
    expect(finished.actions).toEqual(['retry', 'duplicate', 'download']);
    expect((await call(owner, 'POST', `/campaigns/${c.id}/retry`, { revision: finished.revision, reasons: ['invalid_number'] })).status).toBe(422);
    const none = await call(owner, 'POST', `/campaigns/${c.id}/retry`, { revision: finished.revision, reasons: ['busy'] });
    expect(none.status).toBe(409);
    expect((await call(owner, 'GET', `/campaigns/${c.id}`)).body.state).toBe('finished');
    const retried = await call(owner, 'POST', `/campaigns/${c.id}/retry`, { revision: finished.revision, reasons: ['no_answer'] });
    expect(retried.body).toMatchObject({ already: false, people: 1, campaign: { state: 'running', counts: { retry: 1, noConnect: 1 } } });
    const history = (await call(owner, 'GET', `/campaigns/${c.id}/history`)).body.items.map((h: { event: string }) => h.event);
    expect(history).toEqual(['Started', 'Tried the unanswered again']);
  });

  it('gives the campaign its own numbers from the shared counting (H13)', async () => {
    const c = await ready('Numbers');
    await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2 });
    const report = await call(owner, 'GET', `/campaigns/${c.id}/report`);
    expect(report.status).toBe(200);
    expect(report.body).toMatchObject({ campaignId: c.id, people: { people: 2, waiting: 2 }, calls: 0, dialled: 0 });
  });

  it('shows a person in the people tab with the number hidden, and the reason in words', async () => {
    const c = await ready('People tab');
    await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2 });
    await su.db.execute(sql`update campaign_people set state = 'no_connect', reason = 'no_answer', tries = 3 where campaign_id = ${c.id} and position = (select min(position) from campaign_people where campaign_id = ${c.id})`);
    const page = (await call(owner, 'GET', `/campaigns/${c.id}/people?state=no_connect`)).body;
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ state: 'no_connect', tries: 3, reasonLabel: 'No answer after 3 tries', name: 'People tab A' });
    // No call has been made, so there is nothing said to show under the result.
    expect(page.items[0]).toHaveProperty('lastSummary', null);
  });
});

describe('what the review found (percent, privacy, retry)', () => {
  it('does not count the people left out as done, and hides names and money from a role without access', async () => {
    const yes = await person('Zed Rao', { plan: 'Gold' });
    const no1 = await person('Yan Rao', { consent: 'none', plan: 'Gold' });
    const no2 = await person('Xia Rao', { consent: 'none', plan: 'Gold' });
    const c = await campaign({ name: 'Percent', listIds: [await list('Percent list', [yes, no1, no2])] });
    const started = await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 1 });
    expect(started.body.campaign).toMatchObject({ counts: { people: 3, waiting: 1, skipped: 2 }, percentDone: 0 });

    // The last call's result in the assistant's own words, not the words of a campaign reason with the same code.
    const session = (await su.db.execute<{ id: string }>(sql`
      with s as (insert into agent_sessions (organization_id, agent_id, agent_version_id, channel) select ${orgId}, id, current_version_id, 'phone' from agents where id = ${agentId} returning id)
      insert into voice_sessions (organization_id, session_id, provider, status, contact_id, campaign_id, outcome, duration_seconds, started_at)
      select ${orgId}, id, 'own_loop', 'ended', ${yes}, ${c.id}, 'cancelled', 30, now() from s returning id`))[0]!.id;
    await su.db.execute(sql`update campaign_people set state = 'done', last_voice_session_id = ${session} where campaign_id = ${c.id} and contact_id = ${yes}`);
    const mine = (await call(owner, 'GET', `/campaigns/${c.id}/people?state=done`)).body.items as { lastResult: string }[];
    expect(mine.map((i) => i.lastResult)).toEqual(['Cancelled the visit']);

    // Progress asks for every reason in one count, and a person left out for a missing detail says which one.
    expect((await call(owner, 'GET', `/campaigns/${c.id}/people/reasons`)).body).toEqual({ items: [{ state: 'skipped', reason: 'no_consent', count: 2 }] });
    const noPlan = await person('Wes Rao', {});
    const d = await campaign({ name: 'Which detail', listIds: [await list('Which detail list', [yes, noPlan])] });
    await call(owner, 'POST', `/campaigns/${d.id}/start`, { revision: d.revision, willCall: 1 });
    const out = (await call(owner, 'GET', `/campaigns/${d.id}/people?state=skipped`)).body.items as { reason: string; reasonLabel: string }[];
    expect(out).toMatchObject([{ reason: 'missing_detail', reasonLabel: 'No plan saved' }]);

    const viewer = await registerUser(api, 'camp-viewer');
    expect((await acceptInvitation(api, viewer, await inviteAndCaptureToken(api, owner, viewer.email, 'viewer'))).statusCode).toBe(201);
    const people = await call(viewer, 'GET', `/campaigns/${c.id}/people`);
    expect(people.status).toBe(200);
    expect(people.body.items.length).toBe(3);
    expect(people.body.items.every((i: { name: string | null; phone: string | null }) => i.name === null && i.phone === null)).toBe(true);
    const preview = await call(viewer, 'GET', `/campaigns/${c.id}/preview/people`);
    expect(preview.body.items.every((i: { name: string | null }) => i.name === null)).toBe(true);
    const report = await call(viewer, 'GET', `/campaigns/${c.id}/report`);
    expect(report.status).toBe(200);
    expect(report.body).toMatchObject({ minutesUsed: null, minutesCharged: null, rupees: null });
    const estimate = await call(viewer, 'GET', `/campaigns/${c.id}/estimate`);
    expect(estimate.body).toMatchObject({ maxMinutes: null, minutesLeft: null, maxRupees: null });
    expect((await call(viewer, 'GET', `/campaigns/${c.id}/people?cursor=abc`)).status).toBe(422);
  });

  it('refuses Retry once the end date has passed, and writes one activity line for one Retry', async () => {
    const c = await ready('Retry late');
    await call(owner, 'POST', `/campaigns/${c.id}/start`, { revision: c.revision, willCall: 2 });
    await su.db.execute(sql`update campaign_people set state = 'no_connect', reason = 'no_answer', tries = 3 where campaign_id = ${c.id}`);
    await su.db.execute(sql`update campaigns set state = 'finished', finished_at = now(), ends_at = now() + interval '1 hour', revision = revision + 1 where id = ${c.id}`);
    const view = (await call(owner, 'GET', `/campaigns/${c.id}`)).body;
    await su.db.execute(sql`update campaigns set ends_at = now() - interval '1 minute' where id = ${c.id}`);
    expect((await call(owner, 'POST', `/campaigns/${c.id}/retry`, { revision: view.revision, reasons: ['no_answer'] })).status).toBe(409);
    expect((await call(owner, 'GET', `/campaigns/${c.id}`)).body.state).toBe('finished');

    await su.db.execute(sql`update campaigns set ends_at = null where id = ${c.id}`);
    expect((await call(owner, 'POST', `/campaigns/${c.id}/retry`, { revision: view.revision, reasons: ['no_answer'] })).status).toBe(200);
    const lines = await su.db.execute(sql`select 1 from audit_events where resource_id = ${c.id} and event_type = 'campaigns.retry_requested'`);
    expect(lines.length).toBe(1);
  });
});
