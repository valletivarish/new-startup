/**
 * R3, the reports builder: one set of counting rules for the Calls list, Reports and the campaign report
 * (04 L1 to L7, L11, L12, K3, K11), reviews, the choices the Calls filter offers, the assistant's goal result
 * (01 C22), the two new starting points (01 M2, M3) and cost per assistant (04 L10).
 * Calls are seeded straight into the tables; the app is the real one with a real Postgres.
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenantContext } from '@platform/db';

import { publishProblems } from '../src/agents/publish-check.js';
import { listStartingPoints, STARTING_POINTS, startingPointConfiguration } from '../src/agents/starting-points.js';
import { parseWhen } from '../src/calls/calls-list.js';
import { createCallGate } from '../src/integrations/call-gate.js';
import { callCounts } from '../src/reports/counts.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { acceptInvitation, createOrganization, inviteAndCaptureToken, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

const ADMIN_EMAIL = `reports-admin-${Math.floor(Math.random() * 1e9)}@example.test`;
let api: ApiHarness;
const db = appDatabase();
const sup = superDatabase();
const run = <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) => sup.db.execute<T>(q);

beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'stub',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      PLATFORM_ADMIN_EMAILS: ADMIN_EMAIL,
    },
    createStubVoiceSessionAdapter(),
  );
}, 120_000);
afterAll(async () => {
  await db.close();
  await sup.close();
  await api?.close();
});

interface Org {
  owner: TestActor;
  orgId: string;
  agentId: string;
  versionId: string;
}

const CONFIG = {
  identity: { displayName: 'Maya', voice: null },
  purpose: 'Confirm cash-on-delivery orders before they ship.',
  conversation: { greeting: 'Hello, this is Maya about your order.', style: 'professional', closing: 'Thank you.' },
  fields: [],
  outcomes: [
    { code: 'confirmed', label: 'Confirmed', when: 'They agree to the order' },
    { code: 'wants_call', label: 'Wants a call', when: 'They want to be called', flag: 'callback_wanted' },
  ],
  fallback: 'take_message',
};

async function addVersion(orgId: string, agentId: string, version: number, config: object = CONFIG, status = 'published'): Promise<string> {
  return (await run<{ id: string }>(sql`
    insert into agent_versions (organization_id, agent_id, version, configuration, status, published_at)
    values (${orgId}, ${agentId}, ${version}, ${JSON.stringify(config)}::jsonb, ${status}, now()) returning id`))[0]!.id;
}

/** A workspace with one published assistant (City Foods). */
async function setupOrg(label: string, config: object = CONFIG): Promise<Org> {
  const owner = await registerUser(api, label);
  const orgId = await createOrganization(api, owner, `City Foods ${label}`);
  const agent = (await run<{ id: string }>(sql`
    insert into agents (organization_id, name, status, created_by_user_id) values (${orgId}, 'Orders', 'published', ${owner.userId}) returning id`))[0]!;
  const versionId = await addVersion(orgId, agent.id, 1, config);
  await run(sql`update agents set current_version_id = ${versionId} where id = ${agent.id}`);
  return { owner, orgId, agentId: agent.id, versionId };
}

const TURNS = [{ role: 'agent', message: 'Hello' }, { role: 'user', message: 'Yes, go ahead' }];
const DAY = Date.parse('2026-12-10T06:30:00Z');
let tick = 0;

interface Seed {
  at?: Date;
  out?: boolean;
  seconds?: number | null;
  reason?: 'no_answer' | 'busy' | 'voicemail' | null;
  system?: 'timed_out' | 'needs_person' | null;
  outcome?: string | null;
  practice?: boolean;
  transcript?: { role: string; message: string }[] | null;
  summary?: string | null;
  campaignId?: string | null;
  versionId?: string;
}
/** One call of the workspace; returns its voice session id. */
async function seedCall(org: Org, o: Seed = {}): Promise<string> {
  const session = (await run<{ id: string }>(sql`
    insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
    values (${org.orgId}, ${org.agentId}, ${o.versionId ?? org.versionId}, ${o.practice ? 'browser' : 'phone'}) returning id`))[0]!;
  const notConnected = !!o.reason;
  const at = (o.at ?? new Date(DAY + ++tick * 60_000)).toISOString();
  const row = (await run<{ id: string }>(sql`
    insert into voice_sessions (organization_id, session_id, provider, engine, status, duration_seconds, failure_reason, is_test,
                                transcript, summary, results, outcome, campaign_id, provision_snapshot, started_at, ended_at)
    values (${org.orgId}, ${session.id}, 'own_loop', 'own_loop_google_voice', ${notConnected ? 'failed' : 'ended'},
            ${notConnected ? null : (o.seconds === undefined ? 60 : o.seconds)}, ${o.reason ?? null}, ${o.practice ?? false},
            ${o.transcript === null ? null : JSON.stringify(o.transcript ?? TURNS)}::jsonb, ${o.summary ?? null},
            ${o.system ? JSON.stringify({ systemResult: o.system }) : null}::jsonb, ${o.outcome ?? null}, ${o.campaignId ?? null},
            ${JSON.stringify({ kind: 'assistant', ...(o.out === false ? { direction: 'inbound' } : {}) })}::jsonb, ${at}::timestamptz, ${at}::timestamptz)
    returning id`))[0]!;
  return row.id;
}

/** The 14-call workspace of 04 section 4.5: 10 outgoing (6 answered), 4 incoming answered, 2 safety-net endings, 1 needs a person. */
async function seedMixed(org: Org) {
  for (let i = 0; i < 3; i++) await seedCall(org, { seconds: 60, ...(i < 2 ? { outcome: 'confirmed' } : {}) }); // 3 completed, 2 with the assistant's result
  await seedCall(org, { seconds: 5 }); // short
  await seedCall(org, { seconds: 100, system: 'timed_out' });
  await seedCall(org, { seconds: 40, system: 'needs_person' });
  await seedCall(org, { reason: 'no_answer' });
  await seedCall(org, { reason: 'no_answer' });
  await seedCall(org, { reason: 'busy' });
  await seedCall(org, { reason: 'voicemail' });
  await seedCall(org, { out: false, seconds: 90 });
  await seedCall(org, { out: false, seconds: 30 });
  await seedCall(org, { out: false, seconds: 200, system: 'timed_out' });
  await seedCall(org, { out: false, seconds: 8 });
}

const counts = (org: Org, f: object = {}) =>
  withTenantContext(db.db, { organizationId: org.orgId, userId: org.owner.userId }, (tx) => callCounts(tx, { organizationId: org.orgId, ...f }));
const get = async <T = Record<string, unknown>>(org: Org, url: string, cookie = org.owner.cookie) => {
  const res = await api.request({ method: 'GET', url, cookie });
  return { status: res.statusCode, body: (res.body.startsWith('{') || res.body.startsWith('[') ? JSON.parse(res.body) : res.body) as T };
};
type Counts = Awaited<ReturnType<typeof counts>>;

describe('Reports count every call in the database (L1 to L5, 4.5)', () => {
  it('the mixed workspace: answer rate from outgoing only, the rest from both directions, bars add up to the total', async () => {
    const org = await setupOrg('mixed');
    await seedMixed(org);
    await seedCall(org, { practice: true }); // left out unless asked for
    const c = await counts(org);

    expect(c).toMatchObject({ calls: 14, incoming: 4, dialled: 10, answered: 6, answerRate: 60, noAnswer: 2, busy: 1, voicemail: 1, failed: 0 });
    // Completed and the lengths use the 10 answered calls of both directions.
    expect(c).toMatchObject({ answeredCalls: 10, completed: 5, completionRate: 50, averageSeconds: 65, medianSeconds: 60, shortestSeconds: 5, longestSeconds: 200 });
    expect(c.lengthSpread.map((s) => s.count)).toEqual([2, 0, 5, 2, 1, 0]);
    expect(c.results.reduce((s, r) => s + r.count, 0)).toBe(c.calls);
    expect(Object.fromEntries(c.results.map((r) => [r.code, r.count]))).toEqual({ confirmed: 2, completed: 3, short: 2, timed_out: 2, needs_person: 1, no_answer: 2, busy: 1, voicemail: 1 });
    expect(c.results.find((r) => r.code === 'confirmed')?.label).toBe('Confirmed');
    expect(c.results.find((r) => r.code === 'needs_person')?.label).toBe('Needs you');
    expect(c.goal).toBeNull();
    expect(c.results.every((r) => r.minutesCharged === 0)).toBe(true); // nothing was charged in this seed
    for (const rate of [c.answerRate, c.completionRate]) expect(rate).toBeLessThanOrEqual(100);

    // The same numbers as a database query of the raw rows.
    const raw = (await run<{ n: number; avg: string; med: string }>(sql`
      select count(*)::int n, avg(duration_seconds)::text avg, percentile_cont(0.5) within group (order by duration_seconds)::text med
      from voice_sessions where organization_id = ${org.orgId} and not is_test and failure_reason is null`))[0]!;
    expect(raw.n).toBe(10);
    expect(c.averageSeconds).toBe(Math.round(Number(raw.avg)));
    expect(c.medianSeconds).toBe(Math.round(Number(raw.med)));

    expect((await counts(org, { practice: true })).calls).toBe(15);
  });

  it('equals the Calls page count for the same filter, over HTTP and in the list itself (L1)', async () => {
    const org = await setupOrg('same-number');
    await seedMixed(org);
    const reports = await get<Counts>(org, '/reports/calls?from=2026-12-10&to=2026-12-10');
    const calls = await get<{ total: number }>(org, '/calls?from=2026-12-10&to=2026-12-10&limit=5');
    expect(reports.status).toBe(200);
    expect(reports.body.calls).toBe(14);
    expect(calls.body.total).toBe(14);
    // The filters Reports shares with the Calls list move both numbers the same way.
    const vs = (await run<{ id: string }>(sql`select id from voice_sessions where organization_id = ${org.orgId} limit 1`))[0]!.id;
    await run(sql`update voice_sessions set job_id = null where id = ${vs}`);
    for (const q of [`assistantId=${org.agentId}`, 'from=2026-12-11', 'to=2026-12-09', 'from=2026-12-10&to=2026-12-10&tz=UTC']) {
      const r = await get<Counts>(org, `/reports/calls?${q}`);
      const c = await get<{ total: number }>(org, `/calls?${q}`);
      expect(r.body.calls, q).toBe(c.body.total);
    }
    expect((await get<{ total: number }>(org, '/calls?direction=out')).body.total).toBe(10);
    expect((await get<{ total: number }>(org, '/calls?result=no_answer,busy')).body.total).toBe(3);
  });

  it('hiring calls count like any other call, and the sample job and practice calls do not', async () => {
    const org = await setupOrg('hiring');
    const job = (await run<{ id: string }>(sql`
      insert into jobs (organization_id, title, status, created_by_user_id) values (${org.orgId}, 'Cashier', 'open', ${org.owner.userId}) returning id`))[0]!.id;
    const sample = (await run<{ id: string }>(sql`
      insert into jobs (organization_id, title, status, is_sample, created_by_user_id) values (${org.orgId}, 'Sample', 'open', true, ${org.owner.userId}) returning id`))[0]!.id;
    const hiring = await seedCall(org, {});
    await run(sql`update voice_sessions set job_id = ${job} where id = ${hiring}`);
    await run(sql`update voice_sessions set job_id = ${sample} where id = ${await seedCall(org, {})}`);
    await seedCall(org, {});
    expect((await counts(org)).calls).toBe(2);
    expect((await counts(org, { jobId: job })).calls).toBe(1);
  });

  it('cuts days in the chosen time zone', async () => {
    const org = await setupOrg('tz');
    // 19:00 UTC on 10 December is 00:30 on the 11th in India.
    await seedCall(org, { at: new Date('2026-12-10T19:00:00Z') });
    await seedCall(org, { at: new Date('2026-12-10T05:00:00Z') });
    const india = await counts(org, { from: '2026-12-10', to: '2026-12-10' });
    const utc = await counts(org, { from: '2026-12-10', to: '2026-12-10', tz: 'UTC' });
    const newYork = await counts(org, { from: '2026-12-10', to: '2026-12-10', tz: 'America/New_York' });
    expect([india.calls, utc.calls, newYork.calls]).toEqual([1, 2, 2]);
    expect(india.byDay).toEqual([{ day: '2026-12-10', dialled: 1, answered: 1, incoming: 0 }]);
    // Days with no calls are zeros inside a period.
    const week = await counts(org, { from: '2026-12-09', to: '2026-12-11' });
    expect(week.byDay.map((d) => [d.day, d.dialled])).toEqual([['2026-12-09', 0], ['2026-12-10', 1], ['2026-12-11', 1]]);
    // A daylight-saving day: New York midnight on 8 March 2026 is 05:00 UTC, on the 9th it is 04:00 UTC.
    expect(parseWhen('2026-03-08', false, 'America/New_York')?.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(parseWhen('2026-03-09', false, 'America/New_York')?.toISOString()).toBe('2026-03-09T04:00:00.000Z');
    const bad = await get(org, '/reports/calls?tz=Nowhere/Land');
    expect(bad.status).toBe(422);
  });

  it('an assistant with no calls shows a rate that cannot be worked out, never 0 percent', async () => {
    const org = await setupOrg('empty');
    const c = await counts(org);
    expect(c).toMatchObject({ calls: 0, answerRate: null, completionRate: null, averageSeconds: null, results: [], byDay: [] });
    expect(c.lengthSpread.every((s) => s.count === 0)).toBe(true);
  });

  it('the download has the same totals as the screen', async () => {
    const org = await setupOrg('csv');
    await seedMixed(org);
    const screen = (await get<Counts>(org, '/reports/calls?from=2026-12-01&to=2026-12-15')).body;
    const res = await api.request({ method: 'GET', url: '/reports/calls.csv?from=2026-12-01&to=2026-12-15', cookie: org.owner.cookie });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    const lines = res.body.replace(/^\uFEFF/, '').split('\r\n');
    const cell = (name: string) => Number(lines.find((l) => l.startsWith(`${name},`))!.split(',')[1]);
    expect(cell('Calls')).toBe(screen.calls);
    expect(cell('Incoming calls')).toBe(14 - 10);
    expect(cell('Answered (of calls dialled)')).toBe(screen.answered);
    expect(cell('Completed (incoming calls too)')).toBe(screen.completed);
    // A report limited to one assistant says so.
    const agentId = (await get<{ items: { assistant: { id: string; name: string } }[] }>(org, '/reports/assistants')).body.items[0]!.assistant;
    const one = await api.request({ method: 'GET', url: `/reports/calls.csv?assistantId=${agentId.id}`, cookie: org.owner.cookie });
    expect(one.body).toContain(`Assistant,${agentId.name}`);
    // Day rows: 15 days, and the dialled column adds up to the dialled total.
    const days = lines.slice(lines.indexOf('Day,Dialled,Answered,Incoming') + 1).filter(Boolean);
    expect(days).toHaveLength(15);
    expect(days.reduce((s, l) => s + Number(l.split(',')[1]), 0)).toBe(screen.dialled);
    // Another workspace sees none of it.
    const other = await setupOrg('csv-other');
    expect((await get<Counts>(other, '/reports/calls')).body.calls).toBe(0);
  });
});

describe('the goal result (L11) and assistants (L7)', () => {
  it('conversion is calls with the goal result divided by answered calls', async () => {
    const org = await setupOrg('goal', { ...CONFIG, goalOutcome: 'confirmed' });
    for (let i = 0; i < 12; i++) await seedCall(org, { ...(i < 3 ? { outcome: 'confirmed' } : {}) });
    await seedCall(org, { reason: 'no_answer' });
    const c = await counts(org, { agentId: org.agentId });
    expect(c.goal).toEqual({ code: 'confirmed', label: 'Confirmed', count: 3, rate: 25 });
    // Calls on an older version with no goal could not reach it: they do not pull the share down.
    const older = await addVersion(org.orgId, org.agentId, 2, CONFIG, 'superseded');
    for (let i = 0; i < 4; i++) await seedCall(org, { versionId: older, outcome: 'confirmed' });
    expect((await counts(org, { agentId: org.agentId })).goal).toMatchObject({ count: 3, rate: 25 });
    // Without an assistant in the filter there is no one goal to show.
    expect((await counts(org)).goal).toBeNull();
  });

  it('two versions side by side add up to the assistant total', async () => {
    const org = await setupOrg('versions');
    const v2 = await addVersion(org.orgId, org.agentId, 2, { ...CONFIG, goalOutcome: 'wants_call' }, 'superseded');
    for (let i = 0; i < 10; i++) await seedCall(org);
    for (let i = 0; i < 10; i++) await seedCall(org, { versionId: v2, ...(i < 4 ? { outcome: 'wants_call' } : {}) });
    const res = await get<{ a: Counts; b: Counts; total: Counts }>(org, `/reports/assistants/${org.agentId}/versions?a=1&b=2`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect([res.body.a.calls, res.body.b.calls, res.body.total.calls]).toEqual([10, 10, 20]);
    expect(res.body.b.goal).toMatchObject({ code: 'wants_call', count: 4, rate: 40 });
    expect(res.body.a.goal).toBeNull();
    expect((await get(org, `/reports/assistants/${org.agentId}/versions?a=1&b=9`)).status).toBe(404);
    expect((await get(org, `/reports/assistants/${randomUUID()}/versions?a=1&b=2`)).status).toBe(404);
    const list = await get<{ items: { assistant: { id: string }; calls: number }[] }>(org, '/reports/assistants');
    expect(list.body.items).toMatchObject([{ assistant: { id: org.agentId }, calls: 20 }]);
  });

  it('a campaign filter counts only its own calls, with the goal of the campaign assistant', async () => {
    const org = await setupOrg('campaign', { ...CONFIG, goalOutcome: 'confirmed' });
    const campaign = (await run<{ id: string }>(sql`
      insert into campaigns (organization_id, name, agent_id, agent_version_id, state, created_by_user_id)
      values (${org.orgId}, 'December', ${org.agentId}, ${org.versionId}, 'running', ${org.owner.userId}) returning id`))[0]!.id;
    for (let i = 0; i < 4; i++) await seedCall(org, { campaignId: campaign, ...(i < 1 ? { outcome: 'confirmed' } : {}) });
    await seedCall(org, {});
    const c = await counts(org, { campaignId: campaign });
    expect(c).toMatchObject({ calls: 4, dialled: 4, answered: 4, goal: { count: 1, rate: 25 } });
    expect((await get<{ total: number }>(org, `/calls?campaignId=${campaign}`)).body.total).toBe(4);
  });
});

describe('search in what was said (K3)', () => {
  it('finds a rare word in the transcript or summary, and gives anyone without calls.read_transcript an empty list', async () => {
    const org = await setupOrg('search');
    const hit = await seedCall(org, { transcript: [{ role: 'agent', message: 'Hello' }, { role: 'user', message: 'I live near the Zephyrine road' }] });
    const viaSummary = await seedCall(org, { summary: 'Asked about zephyrine tea' });
    await seedCall(org, { transcript: [{ role: 'user', message: 'role message' }] });
    await seedCall(org, { transcript: [{ role: 'user', message: 'It was 50% off' }] });

    const found = await get<{ items: { id: string }[]; total: number }>(org, '/calls?q=zephyrine');
    expect(found.body.total).toBe(2);
    expect(found.body.items.map((c) => c.id).sort()).toEqual([hit, viaSummary].sort());
    // The words of the page's own structure are not in what was said; % and _ mean themselves.
    expect((await get<{ total: number }>(org, '/calls?q=role')).body.total).toBe(1);
    expect((await get<{ total: number }>(org, '/calls?q=%25')).body.total).toBe(1);
    expect((await get<{ total: number }>(org, '/calls?q=_')).body.total).toBe(0);

    const analyst = await registerUser(api, 'analyst');
    expect((await acceptInvitation(api, analyst, await inviteAndCaptureToken(api, org.owner, analyst.email, 'analyst'))).statusCode).toBeLessThan(300);
    const same = await get<{ items: unknown[]; total: number; nextCursor: null }>(org, '/calls?q=zephyrine', analyst.cookie);
    expect(same).toMatchObject({ status: 200, body: { items: [], total: 0, nextCursor: null } });
    // Without a search the analyst still has the list.
    expect((await get<{ total: number }>(org, '/calls', analyst.cookie)).body.total).toBe(4);
  });
});

describe('reviews (K11)', () => {
  it('flag, note, assign to a member, mark reviewed: each step logged, the call leaves Needs a person, its result never changes', async () => {
    const org = await setupOrg('review');
    const call = await seedCall(org, { system: 'needs_person', seconds: 40 });
    await seedCall(org, { outcome: 'wants_call' }); // an assistant result marked "callback wanted" is listed too
    await seedCall(org, {}); // not for a person

    const needs = async () => (await get<{ items: { id: string }[]; total: number }>(org, '/calls?needsPerson=1')).body;
    expect((await needs()).total).toBe(2);

    const mate = await registerUser(api, 'mate');
    expect((await acceptInvitation(api, mate, await inviteAndCaptureToken(api, org.owner, mate.email, 'analyst'))).statusCode).toBeLessThan(300);
    const put = (payload: object, cookie = org.owner.cookie, id = call) => api.request({ method: 'PUT', url: `/calls/${id}/review`, cookie, payload });

    const before = (await get<{ result: unknown; systemResult: unknown }>(org, `/calls/${call}`)).body;
    expect((await put({ flagged: true })).statusCode).toBe(200);
    expect((await put({ flagged: true })).statusCode).toBe(200); // the same again changes nothing and logs nothing
    expect((await put({ assigneeUserId: mate.userId, note: 'Call them before noon' }, mate.cookie)).statusCode).toBe(200); // a Viewer-like role with calls.read can
    expect((await get<{ total: number }>(org, '/calls?flagged=1')).body.total).toBe(1);
    expect((await get<{ total: number }>(org, `/calls?assigneeId=${mate.userId}`)).body.total).toBe(1);
    expect((await needs()).total).toBe(2); // still waiting

    const done = await put({ reviewed: true });
    expect(done.statusCode).toBe(200);
    expect(JSON.parse(done.body)).toMatchObject({ flagged: true, note: 'Call them before noon', assignee: { id: mate.userId }, reviewedBy: { id: org.owner.userId } });
    expect((await needs()).total).toBe(1);
    expect((await get<{ items: { id: string; needsPerson: boolean }[] }>(org, '/calls?limit=10')).body.items.find((c) => c.id === call)?.needsPerson).toBe(false);
    // The call's own result did not move.
    expect((await get(org, `/calls/${call}`)).body).toMatchObject({ result: before.result, systemResult: before.systemResult, review: { flagged: true, reviewedAt: expect.any(String) } });

    const log = await run<{ event_type: string; actor_user_id: string; metadata: Record<string, unknown> }>(sql`
      select event_type, actor_user_id, metadata from audit_events where organization_id = ${org.orgId} and resource_id = ${call} and event_type like 'call.%' order by created_at, id`);
    expect(log.map((l) => l.event_type)).toEqual(['call.flagged', 'call.assigned', 'call.noted', 'call.reviewed']);
    expect(log[0]!.actor_user_id).toBe(org.owner.userId);
    expect(log[1]!.actor_user_id).toBe(mate.userId);
    // The words of the note are not in the log.
    expect(JSON.stringify(log)).not.toContain('noon');

    // Taking the review back puts it on the list again.
    expect((await put({ reviewed: false })).statusCode).toBe(200);
    expect((await needs()).total).toBe(2);
  });

  it('assigns only to a member of this workspace, and only calls of this workspace; an empty change is refused', async () => {
    const org = await setupOrg('review-limits');
    const other = await setupOrg('review-other');
    const call = await seedCall(org, {});
    const put = (payload: object, id = call) => api.request({ method: 'PUT', url: `/calls/${id}/review`, cookie: org.owner.cookie, payload });

    expect((await put({ assigneeUserId: other.owner.userId })).statusCode).toBe(422);
    expect((await put({ assigneeUserId: randomUUID() })).statusCode).toBe(422);
    expect((await put({})).statusCode).toBe(422);
    expect((await put({ note: 'x'.repeat(2001) })).statusCode).toBe(422);
    expect((await put({ flagged: true }, randomUUID())).statusCode).toBe(404);
    expect((await put({ flagged: true }, await seedCall(other, {}))).statusCode).toBe(404);
    expect((await put({ assigneeUserId: org.owner.userId, note: '   ' })).statusCode).toBe(200);
    expect((await get(org, `/calls/${call}`)).body).toMatchObject({ review: { note: null, assignee: { id: org.owner.userId } } });
    expect((await run(sql`select 1 from audit_events where resource_id = ${call} and event_type = 'call.noted'`)).length).toBe(0);
  });
});

describe('what the Calls filter offers', () => {
  it('lists the system results and the assistants own results with their labels', async () => {
    const org = await setupOrg('choices');
    const res = await get<{ results: { code: string; label: string; kind: string }[]; reasons: { code: string; label: string }[] }>(org, '/calls/choices');
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.results.map((r) => [r.code, r]));
    expect(by['needs_person']).toMatchObject({ label: 'Needs you', kind: 'system' });
    expect(by['didnt_connect']).toMatchObject({ label: "Didn't connect", kind: 'system' });
    expect(by['confirmed']).toMatchObject({ label: 'Confirmed', kind: 'assistant', assistants: ['Orders'] });
    expect(by['wants_call']).toMatchObject({ label: 'Wants a call', kind: 'assistant' });
    expect(by['unclear']).toBeUndefined(); // the step endings wait for steps
    expect(res.body.reasons.some((r) => r.code === 'busy')).toBe(true);
    expect(res.body.reasons.some((r) => r.label.startsWith("Didn't connect") || r.code === 'callback_requested')).toBe(false);
    // Not another workspace's results.
    const other = await setupOrg('choices-other', { ...CONFIG, outcomes: [{ code: 'only_here', label: 'Only here', when: '' }] });
    expect((await get<{ results: { code: string }[] }>(org, '/calls/choices')).body.results.some((r) => r.code === 'only_here')).toBe(false);
    expect((await get<{ results: { code: string }[] }>(other, '/calls/choices')).body.results.some((r) => r.code === 'only_here')).toBe(true);
  });
});

describe('the goal in the configuration (C22) and the two new starting points (M2, M3)', () => {
  const OPEN = { workspaceFieldKeys: [], hasIncomingNumber: true };

  it('publishing is blocked when the goal is not one of the results, and passes with none or a known one', () => {
    const base = startingPointConfiguration(STARTING_POINTS.find((s) => s.key === 'appointment_reminder')!, 'Reminders');
    const codes = (goalOutcome: string | null) => publishProblems({ ...base, goalOutcome }, OPEN).map((p) => p.code);
    expect(codes(null)).toEqual([]);
    expect(codes('confirmed')).toEqual([]);
    expect(codes('booked')).toEqual(['goal_result_unknown']);
    expect(publishProblems({ ...base, goalOutcome: 'booked' }, OPEN)[0]).toMatchObject({ field: 'goalOutcome' });
  });

  it('qualification and sales leads are data only: promotional, heard in the browser, with their own results and a goal', () => {
    const list = Object.fromEntries(listStartingPoints().map((s) => [s.key, s]));
    expect(listStartingPoints().map((s) => s.key)).toEqual(['reception', 'appointment_reminder', 'order_confirmation', 'survey', 'feedback', 'customer_qualification', 'sales_leads', 'support', 'appointment_booking', 'blank']);
    const q = list['customer_qualification']!;
    expect(q.callable).toBe(false);
    expect(q.notCallableReason).toMatch(/not available yet/);
    expect(q.configuration.fields.map((f) => f.key)).toEqual(['need', 'budget', 'timing']);
    expect(q.configuration.outcomes.map((o) => o.label)).toEqual(['Qualified', 'Not a fit', 'Call back']);
    expect(q.configuration).toMatchObject({ callPurpose: 'promotional', goalOutcome: 'qualified' });
    const s = list['sales_leads']!;
    expect(s.callable).toBe(false);
    expect(s.configuration).toMatchObject({ callPurpose: 'promotional', goalOutcome: 'interested' });
    for (const key of ['customer_qualification', 'sales_leads']) {
      expect(publishProblems(list[key]!.configuration, OPEN), key).toEqual([]);
      expect(JSON.stringify(list[key]).toLowerCase(), key).not.toMatch(/candidate|recruit|\bhir(e|ing)\b|\bjob\b|\bagent\b/);
    }
  });

  it('a call to a list for selling is refused by the gate, naming the reason, while the decision is open', async () => {
    const org = await setupOrg('d1');
    const gate = createCallGate({ database: api.built.database, hoursEnforced: false });
    const answer = await gate.check({ organizationId: org.orgId, userId: org.owner.userId }, { phone: '9810000799', purpose: 'promotional', consentedAt: new Date(), at: new Date() });
    expect(answer).toMatchObject({ ok: false, reason: 'promotional_not_allowed', message: expect.stringMatching(/not available yet/) });
  });
});

describe('cost per assistant (L10)', () => {
  it('adds up to the sum of the call lines, and flags a bill more than 5 percent away', async () => {
    const a = await setupOrg('cost-a');
    const b = await setupOrg('cost-b');
    const second = (await run<{ id: string }>(sql`insert into agents (organization_id, name, status) values (${a.orgId}, 'Reminders', 'published') returning id`))[0]!.id;
    const secondVersion = await addVersion(a.orgId, second, 1);
    const month = '2026-11-15T10:00:00Z';
    const line = async (org: Org, cost: number, agentId = org.agentId, versionId = org.versionId, at = month) => {
      const session = (await run<{ id: string }>(sql`
        insert into agent_sessions (organization_id, agent_id, agent_version_id, channel) values (${org.orgId}, ${agentId}, ${versionId}, 'phone') returning id`))[0]!.id;
      const vs = (await run<{ id: string }>(sql`
        insert into voice_sessions (organization_id, session_id, provider, engine, status, duration_seconds, started_at)
        values (${org.orgId}, ${session}, 'own_loop', 'own_loop_google_voice', 'ended', 60, ${at}::timestamptz) returning id`))[0]!.id;
      await run(sql`
        insert into call_cost_ledger (organization_id, voice_session_id, channel, outcome, total_cost, created_at)
        values (${org.orgId}, ${vs}, 'phone', 'completed', ${cost}, ${at}::timestamptz)`);
    };
    await line(a, 2.5);
    await line(a, 3.25);
    await line(a, 4, second, secondVersion);
    await line(b, 10);
    // 1:30 am on 1 December in India: December's, as on the Reports page.
    await line(b, 7.5, b.agentId, b.versionId, '2026-11-30T20:00:00Z');

    const admin = await api.request({ method: 'POST', url: '/api/auth/sign-up/email', payload: { email: ADMIN_EMAIL, password: 'correct-horse-battery-staple', name: 'Admin', acceptedTerms: true } });
    const raw = admin.headers['set-cookie'];
    const cookie = (Array.isArray(raw) ? raw : [String(raw)]).map((c) => c.split(';')[0]).join('; ');
    const res = await api.request({ method: 'GET', url: '/admin/costs/assistants?month=2026-11&billedInr=20', cookie });
    expect(res.statusCode, res.body).toBe(200);
    const { costs } = JSON.parse(res.body) as { costs: { workspaces: { organizationId: string; totalInr: number; assistants: { name: string; totalInr: number; calls: number }[] }[]; totalInr: number; bill: Record<string, unknown> } };
    expect(res.body).toContain(a.orgId);
    const mine = costs.workspaces.find((w) => w.organizationId === a.orgId)!;
    expect(mine.assistants).toEqual([{ assistantId: expect.any(String), name: 'Orders', calls: 2, totalInr: 5.75 }, { assistantId: second, name: 'Reminders', calls: 1, totalInr: 4 }]);
    expect(mine.totalInr).toBe(9.75);
    // Per workspace and per assistant both add up to the ledger's own lines for the month.
    const ledger = (await run<{ t: string }>(sql`select sum(total_cost)::text t from call_cost_ledger where (created_at at time zone 'Asia/Kolkata') >= '2026-11-01' and (created_at at time zone 'Asia/Kolkata') < '2026-12-01'`))[0]!.t;
    expect(costs.totalInr).toBe(Number(ledger));
    expect(costs.workspaces.reduce((s, w) => s + w.totalInr, 0)).toBeCloseTo(costs.totalInr, 2);
    expect(costs.workspaces.every((w) => Math.abs(w.assistants.reduce((s, x) => s + x.totalInr, 0) - w.totalInr) < 0.01)).toBe(true);
    // 19.75 against a bill of 20 is 1.3 percent away: fine. Against 15 it is far more.
    expect(costs.bill).toMatchObject({ billedInr: 20, flagged: false });
    const far = JSON.parse((await api.request({ method: 'GET', url: '/admin/costs/assistants?month=2026-11&billedInr=15', cookie })).body).costs.bill;
    expect(far.flagged).toBe(true);
    const december = JSON.parse((await api.request({ method: 'GET', url: '/admin/costs/assistants?month=2026-12', cookie })).body).costs;
    expect(december.workspaces.find((w: { organizationId: string }) => w.organizationId === b.orgId)).toMatchObject({ totalInr: 7.5, calls: 1 });
    // Only our staff.
    expect((await api.request({ method: 'GET', url: '/admin/costs/assistants?month=2026-11', cookie: a.owner.cookie })).statusCode).toBe(404);
  });
});
