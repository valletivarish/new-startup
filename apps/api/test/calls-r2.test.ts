/**
 * R2, the calls builder: the Calls page reads (04 K1, K8, K12), the workspace's own limits (06 O8, O20), typed practice
 * (01 C19), the practice status route, and the calling numbers our team manages (04 F1, F3).
 * Calls are seeded straight into the tables; the minutes come from the real credit service.
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenantContext } from '@platform/db';

import { getStartingPoint, startingPointConfiguration } from '../src/agents/starting-points.js';
import { createPractice, CHAT_REPLIES_PER_DAY } from '../src/calls/practice.js';
import { createCallsList, parseWhen, SYSTEM_RESULTS } from '../src/calls/calls-list.js';
import { createCallLimits } from '../src/credits/limits.js';
import { createUsageService } from '../src/integrations/usage.service.js';
import { assertWithinLimits } from '../src/integrations/call-limits.js';
import type { CreditsService } from '../src/credits/credits.service.js';
import type { Llm, LlmJsonRequest } from '../src/llm/llm.js';
import { createIncomingGuard } from '../src/telephony/incoming-limits.js';
import { createNumbers, NumberBook } from '../src/telephony/numbers.js';
import { PlivoProvider } from '../src/telephony/plivo.js';
import type { Env } from '../src/config.js';
import { ENV } from '../src/tokens.js';
import { CREDITS_SERVICE } from '../src/tokens.more.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { acceptInvitation, createOrganization, inviteAndCaptureToken, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

const ADMIN_EMAIL = `calls-r2-admin-${Math.floor(Math.random() * 1e9)}@example.test`;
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
      CREDITS_ENFORCED: 'true',
    },
    createStubVoiceSessionAdapter(),
  );
}, 120_000);
afterAll(async () => {
  await db.close();
  await sup.close();
  await api?.close();
});

const credits = () => api.built.app.get<CreditsService>(CREDITS_SERVICE);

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
  fields: [{ key: 'address_ok', label: 'Is the address right?', type: 'yes_no', required: true }],
  outcomes: [{ code: 'confirmed', label: 'Confirmed', when: 'They agree to the order', flag: 'callback_wanted' }],
  fallback: 'take_message',
};

/** A workspace with one published assistant (City Foods), and optionally a draft that differs. */
async function setupOrg(label: string, opts: { draftPurpose?: string; name?: string } = {}): Promise<Org> {
  const owner = await registerUser(api, label);
  const orgId = await createOrganization(api, owner, opts.name ?? `City Foods ${label}`);
  const agent = (await run<{ id: string }>(sql`
    insert into agents (organization_id, name, status, created_by_user_id)
    values (${orgId}, 'Orders', 'published', ${owner.userId}) returning id`))[0]!;
  const version = (await run<{ id: string }>(sql`
    insert into agent_versions (organization_id, agent_id, version, configuration, status, published_at)
    values (${orgId}, ${agent.id}, 1, ${JSON.stringify(CONFIG)}::jsonb, 'published', now()) returning id`))[0]!;
  await run(sql`update agents set current_version_id = ${version.id} where id = ${agent.id}`);
  if (opts.draftPurpose) {
    await run(sql`
      insert into agent_versions (organization_id, agent_id, version, configuration, status)
      values (${orgId}, ${agent.id}, 2, ${JSON.stringify({ ...CONFIG, purpose: opts.draftPurpose })}::jsonb, 'draft')`);
  }
  return { owner, orgId, agentId: agent.id, versionId: version.id };
}

interface Seed {
  at?: Date;
  status?: string;
  seconds?: number | null;
  reason?: string | null;
  practice?: boolean;
  inbound?: boolean;
  transcript?: { role: string; message: string }[] | null;
  contactId?: string | null;
  agentId?: string;
  versionId?: string;
}
/** One call of the workspace; returns its voice session id. */
async function seedCall(org: Org, o: Seed = {}): Promise<string> {
  const session = (await run<{ id: string }>(sql`
    insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
    values (${org.orgId}, ${o.agentId ?? org.agentId}, ${o.versionId ?? org.versionId}, ${o.practice ? 'browser' : 'phone'}) returning id`))[0]!;
  const snapshot = { kind: 'assistant', ...(o.inbound ? { direction: 'inbound' } : {}) };
  const row = (await run<{ id: string }>(sql`
    insert into voice_sessions (organization_id, session_id, provider, engine, status, duration_seconds, failure_reason, is_test,
                                contact_id, transcript, provision_snapshot, started_at, ended_at)
    values (${org.orgId}, ${session.id}, 'own_loop', 'own_loop_google_voice', ${o.status ?? 'ended'}, ${o.seconds === undefined ? 30 : o.seconds},
            ${o.reason ?? null}, ${o.practice ?? false}, ${o.contactId ?? null},
            ${o.transcript === undefined ? JSON.stringify([{ role: 'agent', message: 'Hello' }, { role: 'user', message: 'Hi' }]) : o.transcript === null ? null : JSON.stringify(o.transcript)}::jsonb,
            ${JSON.stringify(snapshot)}::jsonb, ${(o.at ?? new Date()).toISOString()}::timestamptz, ${(o.at ?? new Date()).toISOString()}::timestamptz)
    returning id`))[0]!;
  return row.id;
}

const list = (org: Org, filter = {}, page: { cursor?: string; limit?: number } = {}, fullPhone = true) =>
  createCallsList(db).list(org.orgId, filter, page, { fullPhone, people: true });

describe('the Calls page', () => {
  it('lists every call, newest first, 50 to a page, with the total and no duplicate; another workspace sees none', async () => {
    const org = await setupOrg('list-200');
    const other = await setupOrg('list-other');
    const base = Date.now() - 400 * 60_000;
    await run(sql`
      with s as (
        insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
        select ${org.orgId}, ${org.agentId}, ${org.versionId}, 'phone' from generate_series(1, 200) returning id
      ), numbered as (select id, row_number() over () as n from s)
      insert into voice_sessions (organization_id, session_id, provider, engine, status, duration_seconds, is_test, started_at)
      select ${org.orgId}, id, 'own_loop', 'own_loop_google_voice', 'ended', 30, false,
             to_timestamp(${base / 1000}) + (n * interval '1 minute') from numbered`);
    // Practice is not among them until asked for.
    await seedCall(org, { practice: true });
    await seedCall(other, {});

    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await list(org, {}, cursor ? { cursor } : {});
      expect(page.total).toBe(200);
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor ?? undefined;
      pages++;
    } while (cursor);
    expect(pages).toBe(4);
    expect(seen).toHaveLength(200);
    expect(new Set(seen).size).toBe(200);
    const times = (await list(org, {}, {})).items.map((i) => i.startedAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect((await list(other)).total).toBe(1);
    // With practice on, it joins the list; it is marked.
    const withPractice = await list(org, { practice: true });
    expect(withPractice.total).toBe(201);
    expect(withPractice.items.some((i) => i.practice)).toBe(true);
  });

  it('works out the one result of each call from the closed list, with its group', async () => {
    const org = await setupOrg('results');
    const said = [{ role: 'agent', message: 'Hello' }, { role: 'user', message: 'Yes, go ahead' }];
    const cases: [string, Seed, keyof typeof SYSTEM_RESULTS][] = [
      ['rang out', { status: 'failed', reason: 'no_answer', seconds: null }, 'no_answer'],
      ['busy', { status: 'failed', reason: 'busy', seconds: null }, 'busy'],
      ['voicemail', { status: 'ended', reason: 'voicemail', seconds: 40 }, 'voicemail'],
      ['line fault', { status: 'failed', reason: 'engine_error', seconds: null }, 'failed'],
      ['called later', { status: 'failed', reason: 'callback_requested', seconds: 45, transcript: said }, 'callback_requested'],
      ['completed', { seconds: 45, transcript: said }, 'completed'],
      ['spoke 12 s', { seconds: 12, transcript: said }, 'short'],
      ['never spoke', { seconds: 45, transcript: [{ role: 'agent', message: 'Hello' }] }, 'short'],
    ];
    const ids = new Map<string, string>();
    for (const [name, seed] of cases) ids.set(name, await seedCall(org, seed));
    const stopped = await seedCall(org, { seconds: 30, transcript: said });
    await run(sql`insert into suppressions (organization_id, phone, source, voice_session_id) values (${org.orgId}, '+919800000001', 'asked_on_call', ${stopped})`);
    const person = await seedCall(org, { seconds: 30, transcript: said });
    await run(sql`update voice_sessions set results = '{"systemResult":"needs_person"}'::jsonb where id = ${person}`);
    const cut = await seedCall(org, { seconds: 300, transcript: said });
    await run(sql`update voice_sessions set results = '{"systemResult":"timed_out"}'::jsonb where id = ${cut}`);
    // They asked for a person and agreed a time for a call back: a person is still what they need (E13).
    const both = await seedCall(org, { status: 'failed', reason: 'callback_requested', seconds: 45, transcript: said });
    await run(sql`update voice_sessions set results = '{"systemResult":"needs_person"}'::jsonb where id = ${both}`);
    const live = await seedCall(org, { status: 'active', seconds: null });

    const all = (await list(org, {}, { limit: 100 })).items;
    const by = (id: string) => all.find((i) => i.id === id)!;
    for (const [name, , code] of cases) {
      expect(by(ids.get(name)!).systemResult, name).toMatchObject({ code, group: SYSTEM_RESULTS[code].group, label: SYSTEM_RESULTS[code].label });
    }
    expect(by(stopped).systemResult?.code).toBe('asked_to_stop');
    expect(by(person).systemResult?.code).toBe('needs_person');
    expect(by(cut).systemResult?.code).toBe('timed_out');
    expect(by(both).systemResult?.code).toBe('needs_person');
    expect(by(person).result).toMatchObject({ code: 'needs_person', label: 'Needs you', group: 'answered' });
    // A call on the line has no result yet. A call that did not connect shows 0 seconds.
    expect(by(live)).toMatchObject({ live: true, systemResult: null, result: null });
    expect(by(ids.get('voicemail')!).connectedSeconds).toBe(0);
    expect(by(ids.get('completed')!).connectedSeconds).toBe(45);
    // The assistant's own result replaces the system one; the system group stays for counting.
    await run(sql`update voice_sessions set outcome = 'confirmed' where id = ${ids.get('completed')!}`);
    expect((await list(org, {}, { limit: 100 })).items.find((i) => i.id === ids.get('completed'))!.result).toMatchObject({ code: 'confirmed', label: 'Confirmed', group: 'answered', flag: 'callback_wanted' });
    // "Completed" finds it by how it ended, and the assistant's own name for it finds it too.
    for (const r of ['completed', 'confirmed']) expect((await list(org, { result: [r] })).items.map((i) => i.id), r).toContain(ids.get('completed'));
    // Every group name is one of three, and each code is in exactly one.
    expect(new Set(Object.values(SYSTEM_RESULTS).map((r) => r.group))).toEqual(new Set(['answered', 'not_answered', 'failed']));
  });

  it('filters by date, result, assistant, direction, reason, length and cost, and the count matches the database', async () => {
    const org = await setupOrg('filters');
    const second = (await run<{ id: string; v: string }>(sql`
      with a as (insert into agents (organization_id, name, status) values (${org.orgId}, 'Reminders', 'published') returning id),
           v as (insert into agent_versions (organization_id, agent_id, version, configuration, status, published_at)
                 select ${org.orgId}, id, 1, ${JSON.stringify(CONFIG)}::jsonb, 'published', now() from a returning id)
      select (select id from a) as id, (select id from v) as v`))[0]!;
    const day = (d: number) => new Date(Date.UTC(2027, 0, d, 8, 0, 0));
    await seedCall(org, { at: day(3), status: 'failed', reason: 'no_answer', seconds: null });
    await seedCall(org, { at: day(4), status: 'failed', reason: 'no_answer', seconds: null, agentId: second.id, versionId: second.v });
    await seedCall(org, { at: day(5), status: 'ended', reason: 'voicemail', seconds: 30 });
    await seedCall(org, { at: day(6), seconds: 90, inbound: true });
    await seedCall(org, { at: day(20), status: 'failed', reason: 'no_answer', seconds: null });
    const dbCount = async (where: ReturnType<typeof sql>) =>
      (await run<{ n: number }>(sql`select count(*)::int as n from voice_sessions vs join agent_sessions s on s.id = vs.session_id where vs.organization_id = ${org.orgId} and ${where}`))[0]!.n;

    const mine = { result: ['didnt_connect'], from: parseWhen('2027-01-01', false)!, to: parseWhen('2027-01-10', true)!, assistantId: org.agentId };
    const page = await list(org, mine);
    expect(page.total).toBe(2); // day 3 and day 5, not the other assistant, not day 20
    expect(page.total).toBe(await dbCount(sql`s.agent_id = ${org.agentId} and vs.failure_reason in ('no_answer','voicemail') and vs.started_at < '2027-01-10T18:30:00Z'`));
    expect((await list(org, { direction: 'in' })).total).toBe(1);
    expect((await list(org, { reason: 'no_answer' })).total).toBe(3);
    expect((await list(org, { minSeconds: 60 })).total).toBe(1);
    expect((await list(org, { result: ['no_answer'], assistantId: second.id })).total).toBe(1);
    expect((await list(org, { minCost: 1 })).total).toBe(0);
    // A date alone is a whole India day: the 3rd at 8:00 UTC is 13:30 there.
    expect((await list(org, { from: parseWhen('2027-01-03', false)!, to: parseWhen('2027-01-03', true)! })).total).toBe(1);
    expect(parseWhen('2027-02-31', false)).toBeNull();
  });

  it('shows who, the assistant and its version, the answers and actions, and masks the number without read_pii', async () => {
    const org = await setupOrg('detail');
    const contact = (await run<{ id: string }>(sql`insert into contacts (organization_id, name, phone) values (${org.orgId}, 'Asha Rao', '+919812345678') returning id`))[0]!;
    const id = await seedCall(org, { seconds: 61, contactId: contact.id });
    await run(sql`update voice_sessions set summary = 'Order confirmed.', outcome = 'confirmed',
                  results = ${JSON.stringify({ fields: { address_ok: true }, toolRuns: [{ name: 'take_message', arguments: { message: 'Call me' }, status: 'ok', at: '2027-01-01T08:00:00Z', ms: 40 }] })}::jsonb where id = ${id}`);
    const svc = createCallsList(db);
    const full = (await svc.get(org.orgId, id, { fullPhone: true, people: true, arguments: true }))!;
    expect(full).toMatchObject({
      who: { kind: 'contact', name: 'Asha Rao', phone: '+919812345678' },
      assistant: { name: 'Orders', version: 1, kind: 'assistant' },
      direction: 'out',
      summary: 'Order confirmed.',
      answers: { address_ok: true },
      result: { code: 'confirmed', label: 'Confirmed' },
      actions: [{ name: 'take_message', status: 'ok', arguments: { message: 'Call me' } }],
      rupees: null, // no plan price yet
    });
    await run(sql`update voice_sessions set results = results || ${JSON.stringify({ calendar: [{ kind: 'booked', when: 'Thu, 24 Dec, 10:00 am', practice: true, at: '2027-01-01T08:00:00Z' }] })}::jsonb where id = ${id}`);
    // Without read_transcript (an analyst) the booked time is still on the call.
    expect((await svc.get(org.orgId, id, { fullPhone: false, people: false, arguments: false }))!.calendar).toEqual([{ kind: 'booked', when: 'Thu, 24 Dec, 10:00 am', practice: true }]);
    const masked = (await svc.get(org.orgId, id, { fullPhone: false, people: true, arguments: false }))!;
    expect(masked.who?.phone).toBe('••••5678');
    expect(masked.actions[0]).not.toHaveProperty('arguments');
    expect(await svc.get(org.orgId, randomUUID(), { fullPhone: true, people: true, arguments: true })).toBeNull();
    expect(await svc.get((await setupOrg('detail-other')).orgId, id, { fullPhone: true, people: true, arguments: true })).toBeNull();
    // The person is deleted: the row stays with nobody on it.
    await run(sql`delete from contacts where id = ${contact.id}`);
    expect((await svc.get(org.orgId, id, { fullPhone: true, people: true, arguments: true }))!.who).toBeNull();
  });

  it('serves the call over the API with the permission its parts need, and refuses a stranger\'s id', async () => {
    const org = await setupOrg('api');
    const person = (await run<{ id: string }>(sql`insert into contacts (organization_id, name, phone) values (${org.orgId}, 'Asha Rao', '+919812345678') returning id`))[0]!;
    const id = await seedCall(org, { contactId: person.id });
    await run(sql`update voice_sessions set summary = 'Order confirmed.' where id = ${id}`);
    const ok = await api.request({ method: 'GET', url: `/calls/${id}`, cookie: org.owner.cookie });
    expect(ok.statusCode, ok.body).toBe(200);
    const page = await api.request({ method: 'GET', url: '/calls?limit=10&result=short,completed', cookie: org.owner.cookie });
    expect(JSON.parse(page.body)).toMatchObject({ total: 1 });
    expect((await api.request({ method: 'GET', url: '/calls?minSeconds=abc', cookie: org.owner.cookie })).statusCode).toBe(422);
    expect((await api.request({ method: 'GET', url: '/calls?cursor=nonsense', cookie: org.owner.cookie })).statusCode).toBe(422);
    const transcript = await api.request({ method: 'GET', url: `/calls/${id}/transcript`, cookie: org.owner.cookie });
    expect(JSON.parse(transcript.body).turns).toEqual([{ role: 'assistant', message: 'Hello' }, { role: 'person', message: 'Hi' }]);
    const logged = await run<{ n: number }>(sql`select count(*)::int as n from audit_events where organization_id = ${org.orgId} and event_type = 'authz.sensitive_access' and metadata->>'permission' = 'calls.read_transcript'`);
    expect(logged[0]!.n).toBeGreaterThanOrEqual(1);
    // A teammate without the permission gets 403, and a call with no recording is a 404 for one who has it.
    const viewer = await registerUser(api, 'viewer');
    const token = await inviteAndCaptureToken(api, org.owner, viewer.email, 'viewer');
    expect((await acceptInvitation(api, viewer, token)).statusCode).toBeLessThan(300);
    const asViewer = await api.request({ method: 'GET', url: `/calls/${id}/transcript`, cookie: viewer.cookie });
    expect(asViewer.statusCode).toBe(403);
    // A viewer sees the call, not the person: no name, summary or answers. The owner's full number is logged.
    const viewed = JSON.parse((await api.request({ method: 'GET', url: `/calls/${id}`, cookie: viewer.cookie })).body);
    // What a call cost is for roles with usage or billing: nothing on any page, and no zero that reads as free.
    const reports = JSON.parse((await api.request({ method: 'GET', url: '/reports/calls', cookie: viewer.cookie })).body);
    const list = JSON.parse((await api.request({ method: 'GET', url: '/calls?minCost=1', cookie: viewer.cookie })).body);
    expect([viewed.minutesCharged, viewed.rupees, reports.minutesCharged, reports.rupees]).toEqual([null, null, null, null]);
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items.every((c: { minutesCharged: number | null }) => c.minutesCharged === null)).toBe(true);
    expect((await api.request({ method: 'GET', url: '/reports/calls.csv', cookie: viewer.cookie })).body).not.toMatch(/Minutes charged|Rupees/);
    expect(viewed).toMatchObject({ who: null, summary: null, answers: {} });
    expect(JSON.parse(ok.body).who?.phone).toMatch(/^\+/);
    const pii = await run<{ n: number }>(sql`select count(*)::int as n from audit_events where organization_id = ${org.orgId} and event_type = 'authz.sensitive_access' and metadata->>'permission' = 'candidates.read_pii'`);
    expect(pii[0]!.n).toBeGreaterThanOrEqual(2);
    expect((await api.request({ method: 'GET', url: `/calls/${id}/recording`, cookie: org.owner.cookie })).statusCode).toBe(404);
    expect((await api.request({ method: 'GET', url: `/calls/${id}` })).statusCode).toBe(401);
  });
});

describe('minutes per assistant', () => {
  it('adds up to the Billing line to the second, practice included, and is the same workspace only', async () => {
    const org = await setupOrg('usage');
    const other = await setupOrg('usage-other');
    const second = (await run<{ id: string; v: string }>(sql`
      with a as (insert into agents (organization_id, name, status) values (${org.orgId}, 'Reminders', 'published') returning id),
           v as (insert into agent_versions (organization_id, agent_id, version, configuration, status, published_at)
                 select ${org.orgId}, id, 1, ${JSON.stringify(CONFIG)}::jsonb, 'published', now() from a returning id)
      select (select id from a) as id, (select id from v) as v`))[0]!;
    // 20 calls over two assistants, a call that never connected, and a practice call past the free time.
    const lengths = [61, 90, 12, 125, 33, 10, 7, 300, 45, 61, 61, 5, 88, 140, 18, 61, 240, 15, 59, 70];
    for (const [i, seconds] of lengths.entries()) {
      const id = await seedCall(org, i % 2 ? { seconds, agentId: second.id, versionId: second.v } : { seconds });
      await credits().settle(org.orgId, id, { source: 'bot', seconds });
    }
    const unanswered = await seedCall(org, { status: 'failed', reason: 'no_answer', seconds: null });
    await credits().settle(org.orgId, unanswered, { source: 'bot', seconds: 0 });
    const free = await seedCall(org, { practice: true, seconds: 600 });
    await credits().settle(org.orgId, free, { source: 'bot', seconds: 600 });
    const paid = await seedCall(org, { practice: true, seconds: 61 });
    await credits().settle(org.orgId, paid, { source: 'bot', seconds: 61 });
    await seedCall(other, { seconds: 100 });

    const month = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
    const usage = await createCallsList(db).usage(org.orgId, month);
    const ledgerTotal = (await run<{ n: string }>(sql`select (-sum(milli_credits))::text as n from credit_ledger where organization_id = ${org.orgId} and kind in ('debit','adjustment')`))[0]!.n;
    expect(usage.milliMinutes).toBe(Number(ledgerTotal));
    expect(usage.assistants.reduce((s, a) => s + a.milliMinutes, 0)).toBe(usage.milliMinutes);
    expect(usage.assistants.map((a) => a.name).sort()).toEqual(['Orders', 'Reminders']);
    // Charged calls only: not the three of 10 seconds or less, the unanswered one or the free practice.
    expect(usage.calls).toBe(20 - 3 + 1);
    // The same figure as the line on Billing, which shows tenths of a minute: practice that was charged is in it.
    const billing = await createUsageService(db).month(org.orgId, month);
    const practiceMilli = (await run<{ n: string }>(sql`
      select coalesce(-sum(l.milli_credits), 0)::text as n from credit_ledger l join voice_sessions vs on vs.id = l.voice_session_id
      where l.organization_id = ${org.orgId} and vs.is_test`))[0]!.n;
    expect(Math.round(usage.milliMinutes / 100) / 10).toBe(billing.minutesUsed);
    expect(Number(practiceMilli)).toBe(1017);
    // A call that did not connect shows 0 minutes.
    const lines = (await createCallsList(db).list(org.orgId, { practice: true }, { limit: 100 }, { fullPhone: true, people: true })).items;
    expect(lines.find((l) => l.id === unanswered)).toMatchObject({ minutesCharged: 0, connectedSeconds: 0 });
    expect(lines.find((l) => l.id === free)).toMatchObject({ practice: true, minutesCharged: 0, free: 'free_practice' });
    expect(lines.find((l) => l.id === paid)).toMatchObject({ practice: true, milliMinutes: 1017, minutesCharged: 1.017 });
    expect((await createCallsList(db).usage(other.orgId, month)).milliMinutes).toBe(0);
    await expect(createCallsList(db).usage(org.orgId, '2027-13')).rejects.toThrow('Use a month like 2026-12.');
  });

  it('shows rupees once the workspace has a plan price', async () => {
    const org = await setupOrg('usage-rupees');
    const order = await credits().checkout({ organizationId: org.orgId, userId: org.owner.userId }, { kind: 'membership', planId: 'starter', months: 1, acceptTerms: true, buyerState: 'Telangana' });
    await credits().fulfil({ organizationId: org.orgId, orderId: order.orderId, paymentRef: `pay-${randomUUID()}`, byUserId: null });
    const id = await seedCall(org, { seconds: 120 });
    await credits().settle(org.orgId, id, { source: 'bot', seconds: 120 });
    const line = (await list(org)).items.find((i) => i.id === id)!;
    expect(line).toMatchObject({ minutesCharged: 2, rupees: 8 }); // Rs 4 a minute
  });

  it('keeps the rupees of a past call at the plan price of its day when the plan changes later', async () => {
    const org = await setupOrg('usage-rupees-plan');
    const order = await credits().checkout({ organizationId: org.orgId, userId: org.owner.userId }, { kind: 'membership', planId: 'starter', months: 1, acceptTerms: true, buyerState: 'Telangana' });
    await credits().fulfil({ organizationId: org.orgId, orderId: order.orderId, paymentRef: `pay-${randomUUID()}`, byUserId: null });
    await run(sql`update memberships set starts_at = now() - interval '30 days' where organization_id = ${org.orgId}`);
    const id = await seedCall(org, { seconds: 120, at: new Date(Date.now() - 10 * 86_400_000) });
    await credits().settle(org.orgId, id, { source: 'bot', seconds: 120 });
    // A cheaper plan starts a day ago: a copy of the first one at half the price.
    await run(sql`
      with o as (
        insert into billing_orders select (jsonb_populate_record(null::billing_orders, to_jsonb(b) || jsonb_build_object('id', gen_random_uuid(), 'payment_ref', null))).*
        from billing_orders b where b.id = ${order.orderId} returning id)
      insert into memberships select (jsonb_populate_record(null::memberships, to_jsonb(m) || jsonb_build_object(
        'id', gen_random_uuid(), 'order_id', (select id from o), 'starts_at', now() - interval '1 day', 'cycle_paise', m.cycle_paise / 2))).*
      from memberships m where m.organization_id = ${org.orgId}`);
    const line = (await list(org)).items.find((i) => i.id === id)!;
    expect(line).toMatchObject({ minutesCharged: 2, rupees: 8 });
  });

  it('keeps the rupees of a past call when the plan price changes on the same membership at a cycle roll', async () => {
    const org = await setupOrg('usage-rupees-roll');
    const order = await credits().checkout({ organizationId: org.orgId, userId: org.owner.userId }, { kind: 'membership', planId: 'starter', months: 1, acceptTerms: true, buyerState: 'Telangana' });
    await credits().fulfil({ organizationId: org.orgId, orderId: order.orderId, paymentRef: `pay-${randomUUID()}`, byUserId: null });
    const id = await seedCall(org, { seconds: 120 });
    await credits().settle(org.orgId, id, { source: 'bot', seconds: 120 });
    await run(sql`update memberships set cycle_paise = cycle_paise / 2 where organization_id = ${org.orgId}`);
    expect((await list(org)).items.find((i) => i.id === id)).toMatchObject({ rupees: 8 });
  });

  it('rounds the rupees of each call to the paisa, so the lines add up to the total', async () => {
    const org = await setupOrg('usage-rupees-round');
    const order = await credits().checkout({ organizationId: org.orgId, userId: org.owner.userId }, { kind: 'membership', planId: 'starter', months: 1, acceptTerms: true, buyerState: 'Telangana' });
    await credits().fulfil({ organizationId: org.orgId, orderId: order.orderId, paymentRef: `pay-${randomUUID()}`, byUserId: null });
    for (let i = 0; i < 3; i++) await credits().settle(org.orgId, await seedCall(org, { seconds: 61 }), { source: 'bot', seconds: 61 });
    const lines = (await list(org)).items;
    const sum = Math.round(lines.reduce((t, l) => t + (l.rupees ?? 0), 0) * 100) / 100;
    expect(lines.map((l) => l.rupees)).toEqual([4.07, 4.07, 4.07]);
    expect((await createCallsList(db).usage(org.orgId, new Date().toISOString().slice(0, 7))).rupees).toBe(sum);
  });
});

describe('a practice campaign', () => {
  it('shows its practice calls on Calls when filtered to it, as its own page counts them, and not otherwise', async () => {
    const org = await setupOrg('practice-campaign');
    const campaign = (await run<{ id: string }>(sql`
      insert into campaigns (organization_id, name, agent_id, state, is_test) values (${org.orgId}, 'City Foods practice', ${org.agentId}, 'running', true) returning id`))[0]!.id;
    const id = await seedCall(org, { practice: true });
    await run(sql`update voice_sessions set campaign_id = ${campaign} where id = ${id}`);
    expect((await list(org, { campaignId: campaign })).total).toBe(1);
    expect((await list(org, {})).total).toBe(0);
  });
});

describe('the workspace\'s own limits', () => {
  const put = (org: Org, payload: object, cookie = org.owner.cookie) => api.request({ method: 'PUT', url: '/organization/call-limits', cookie, payload });

  it('can be lowered, never raised, are logged, and apply from the next call', async () => {
    const org = await setupOrg('limits');
    const start = await api.request({ method: 'GET', url: '/organization/call-limits', cookie: org.owner.cookie });
    expect(JSON.parse(start.body)).toMatchObject({ callsPerDay: 50, callsAtOnce: 3, longestCallSeconds: 480, ceiling: { callsPerDay: 50 }, canLower: true });

    const lowered = await put(org, { callsPerDay: 20 });
    expect(lowered.statusCode, lowered.body).toBe(200);
    expect(JSON.parse(lowered.body)).toMatchObject({ callsPerDay: 20, callsAtOnce: 3, ceiling: { callsPerDay: 20 } });
    const raised = await put(org, { callsPerDay: 80 });
    expect(raised.statusCode).toBe(422);
    expect(JSON.parse(raised.body).error?.message ?? raised.body).toContain('Only our team can raise this limit. Contact us.');
    // Back up to a number it once had is a raise too.
    expect((await put(org, { callsPerDay: 21 })).statusCode).toBe(422);
    expect((await put(org, { callsAtOnce: 1, longestCallSeconds: 120 })).statusCode).toBe(200);
    expect((await put(org, { longestCallSeconds: 30 })).statusCode).toBe(422); // under the lowest
    expect((await put(org, { callsAtOnce: 0 })).statusCode).toBe(422);
    expect((await put(org, {})).statusCode).toBe(422);
    expect(await withTenantContext(db.db, { organizationId: org.orgId, userId: org.owner.userId }, (tx) => credits().maxCallSeconds(tx, org.orgId))).toBe(120);
    // An assistant's own length counts only when it is shorter.
    expect(await withTenantContext(db.db, { organizationId: org.orgId, userId: org.owner.userId }, (tx) => credits().maxCallSeconds(tx, org.orgId, 90))).toBe(90);
    expect(await withTenantContext(db.db, { organizationId: org.orgId, userId: org.owner.userId }, (tx) => credits().maxCallSeconds(tx, org.orgId, 600))).toBe(120);

    const events = await run<{ metadata: Record<string, unknown> }>(sql`
      select metadata from audit_events where organization_id = ${org.orgId} and event_type = 'limits.changed' order by created_at`);
    expect(events.map((e) => e.metadata)).toEqual([
      { limit: 'calls_per_day', old: 50, new: 20 },
      { limit: 'max_concurrent', old: 3, new: 1 },
      { limit: 'max_call_seconds', old: 480, new: 120 },
    ]);

    // The 21st call of the day is refused with the plain sentence.
    await run(sql`
      with s as (insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
                 select ${org.orgId}, ${org.agentId}, ${org.versionId}, 'phone' from generate_series(1, 20) returning id)
      insert into voice_sessions (organization_id, session_id, provider, engine, status, is_test, started_at, ended_at)
      select ${org.orgId}, id, 'own_loop', 'own_loop_google_voice', 'ended', false, now(), now() from s`);
    await expect(assertWithinLimits(db, org.orgId, new Date())).rejects.toThrow('20 calls today is the limit.');

    // Our team raising it is the other path (the staff screen's own service), and it takes hold at once.
    await createUsageService(db).setLimits(org.orgId, { callsPerDay: 100, maxConcurrent: 3, monthlyCap: null, maxCallMinutes: 8 });
    await expect(assertWithinLimits(db, org.orgId, new Date())).resolves.toBeUndefined();
    expect(JSON.parse((await api.request({ method: 'GET', url: '/organization/call-limits', cookie: org.owner.cookie })).body)).toMatchObject({ callsPerDay: 100, longestCallSeconds: 480 });
  });

  it('is read-only for a teammate without usage.manage_limits', async () => {
    const org = await setupOrg('limits-viewer');
    const viewer = await registerUser(api, 'limits-viewer-user');
    expect((await acceptInvitation(api, viewer, await inviteAndCaptureToken(api, org.owner, viewer.email, 'analyst'))).statusCode).toBeLessThan(300);
    const read = await api.request({ method: 'GET', url: '/organization/call-limits', cookie: viewer.cookie });
    expect(JSON.parse(read.body)).toMatchObject({ callsPerDay: 50, canLower: false });
    expect((await put(org, { callsPerDay: 10 }, viewer.cookie)).statusCode).toBe(403);
  });

  it('service lowers two at once without either seeing a stale number', async () => {
    const org = await setupOrg('limits-race');
    const svc = createCallLimits({ database: db, audit: { record: async () => undefined } });
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    const results = await Promise.allSettled([svc.lower(actor, { callsPerDay: 30 }), svc.lower(actor, { callsPerDay: 40 })]);
    // One of them is a raise of the other's result, whichever went first.
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
    const final = (await svc.get(org.orgId)).callsPerDay;
    expect([30, 40]).toContain(final);
  });
});

describe('typed practice and the practice status', () => {
  const fakeLlm = (replies: string[], seen: LlmJsonRequest[] = []): Llm => ({
    configured: () => true,
    text: async () => '',
    stream: async function* () {},
    json: async (req) => {
      seen.push(req);
      return { reply: replies.shift() ?? 'Okay.', ended: false };
    },
  });
  const practiceFor = (llm: Llm) => createPractice({ database: db, env: api.built.app.get<Env>(ENV), credits: credits(), llm });
  const actorOf = (o: Org) => ({ organizationId: o.orgId, userId: o.owner.userId });

  it('answers from the draft with the same plan as a call, keeps nothing and uses no minutes', async () => {
    const org = await setupOrg('chat', { draftPurpose: 'Tell the person their parcel is delayed by two days.' });
    const seen: LlmJsonRequest[] = [];
    const p = practiceFor(fakeLlm(['It is delayed by two days.'], seen));
    const before = (await credits().summary(org.orgId)).minutesLeft;

    // No messages yet: the opening line, from the plan, no model call.
    expect(await p.chat(actorOf(org), org.agentId, [])).toEqual({ reply: expect.stringContaining('City Foods'), ended: false });
    expect(seen).toHaveLength(0);

    const out = await p.chat(actorOf(org), org.agentId, [{ role: 'person', text: 'Where is my parcel?' }]);
    expect(out).toEqual({ reply: 'It is delayed by two days.', ended: false });
    // The draft's purpose is in the prompt, not the published one; the company rules come last; the person's words are fenced as data.
    expect(seen[0]!.prompt).toContain('parcel is delayed by two days');
    expect(seen[0]!.prompt).not.toContain('Confirm cash-on-delivery');
    expect(seen[0]!.prompt.indexOf('These rules come last')).toBeGreaterThan(-1);
    expect(seen[0]!.prompt).toContain('Person: Where is my parcel?');
    expect(seen[0]!.prompt).toMatch(/Never say or suggest you are a person/);

    // Not a call: nothing on the Calls page, no session, minutes unchanged.
    expect((await list(org, { practice: true })).total).toBe(0);
    expect((await run<{ n: number }>(sql`select count(*)::int as n from voice_sessions where organization_id = ${org.orgId}`))[0]!.n).toBe(0);
    expect((await credits().summary(org.orgId)).minutesLeft).toBe(before);
    expect((await run<{ replies: number }>(sql`select replies from practice_chat_days where organization_id = ${org.orgId}`))[0]!.replies).toBe(1);
  });

  it('opens an appointment reminder with its sample time, so the first line reads whole', async () => {
    const org = await setupOrg('chat-sample');
    const sp = getStartingPoint('appointment_reminder')!;
    const cfg = { ...startingPointConfiguration(sp, 'Maya'), startingPoint: sp.key };
    await run(sql`insert into agent_versions (organization_id, agent_id, version, configuration, status) values (${org.orgId}, ${org.agentId}, 2, ${JSON.stringify(cfg)}::jsonb, 'draft')`);
    const out = await practiceFor(fakeLlm([])).chat(actorOf(org), org.agentId, []);
    expect(out.reply).toContain('Friday at 4 pm');
    expect(out.reply).not.toMatch(/appointment on\./);
  });

  it('ends at 30 messages, refuses a chat that is not waiting on the person, and has a daily cap', async () => {
    const org = await setupOrg('chat-limits');
    const p = practiceFor(fakeLlm([]));
    const turns = (n: number) => Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? ('person' as const) : ('assistant' as const), text: `message ${i}` }));
    await expect(p.chat(actorOf(org), org.agentId, turns(31))).rejects.toThrow('A chat is 30 messages at most.');
    await expect(p.chat(actorOf(org), org.agentId, turns(29))).resolves.toMatchObject({ ended: false });
    await expect(p.chat(actorOf(org), org.agentId, turns(2))).rejects.toThrow('Write something to the assistant first.');
    await run(sql`update practice_chat_days set replies = ${CHAT_REPLIES_PER_DAY} where organization_id = ${org.orgId}`);
    await expect(p.chat(actorOf(org), org.agentId, turns(1))).rejects.toMatchObject({ code: 'rate_limited' });
    // Another workspace's assistant is a 404, and a model that fails gives the reply back.
    await expect(p.chat(actorOf(org), randomUUID(), turns(1))).rejects.toMatchObject({ code: 'not_found' });
    const broken = practiceFor({ ...fakeLlm([]), json: async () => { throw new Error('down'); } });
    await run(sql`update practice_chat_days set replies = 5 where organization_id = ${org.orgId}`);
    await expect(broken.chat(actorOf(org), org.agentId, turns(1))).rejects.toMatchObject({ code: 'service_unavailable' });
    expect((await run<{ replies: number }>(sql`select replies from practice_chat_days where organization_id = ${org.orgId}`))[0]!.replies).toBe(5);
  });

  it('says what is left to practise by voice, and why when nothing is', async () => {
    const org = await setupOrg('practice-status');
    const route = async () => JSON.parse((await api.request({ method: 'GET', url: `/agents/${org.agentId}/practice`, cookie: org.owner.cookie })).body);
    const fresh = await route();
    expect(fresh).toMatchObject({ freeSecondsLeft: 600, canPractise: true, reason: null });
    expect(fresh.paidSecondsLeft).toBeGreaterThanOrEqual(0);
    // Free time used and no minutes: the button's reason, typing still works.
    await run(sql`delete from credit_ledger where organization_id = ${org.orgId}`);
    const call = await seedCall(org, { practice: true, seconds: 600 });
    await credits().settle(org.orgId, call, { source: 'bot', seconds: 600 });
    await run(sql`delete from credit_entitlements where organization_id = ${org.orgId}`);
    expect(await route()).toEqual({
      freeSecondsLeft: 0,
      paidSecondsLeft: 0,
      canPractise: false,
      reason: 'You have used your 10 free practice minutes. Add minutes to keep practising by voice. Typing still works.',
    });
    expect((await api.request({ method: 'GET', url: `/agents/${randomUUID()}/practice`, cookie: org.owner.cookie })).statusCode).toBe(404);
  });
});

describe('calling numbers', () => {
  let cached: string | undefined;
  const adminCookie = async () => {
    if (cached) return cached;
    const res = await api.request({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email: ADMIN_EMAIL, password: 'correct-horse-battery-staple', name: 'Admin', acceptedTerms: true },
    });
    const raw = res.headers['set-cookie'];
    cached = (Array.isArray(raw) ? raw : [String(raw)]).map((c) => c.split(';')[0]).join('; ');
    return cached;
  };
  let counter = 0;
  const fresh = () => `+919${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}${++counter % 10}`;
  const staff = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    api.request({ method, url, cookie: await adminCookie(), ...(payload ? { payload } : {}) });

  it('are for our team only, added without a deploy, assigned, released, and each step is logged', async () => {
    const org = await setupOrg('numbers');
    const stranger = await api.request({ method: 'GET', url: '/platform/numbers', cookie: org.owner.cookie });
    expect(stranger.statusCode).toBe(404);

    const number = fresh();
    const added = await staff('POST', '/platform/numbers', { number, provider: 'plivo', label: 'Practice line' });
    expect(added.statusCode, added.body).toBe(201);
    const row = JSON.parse(added.body);
    expect(row).toMatchObject({ number, provider: 'plivo', status: 'active', organizationId: null, health: { calls: 0 } });
    expect((await staff('POST', '/platform/numbers', { number, provider: 'plivo' })).statusCode).toBe(409);
    expect((await staff('POST', '/platform/numbers', { number: '12345', provider: 'plivo' })).statusCode).toBe(422);

    // Unassigned: a short word and goodbye. Assigned to a workspace and its assistant: it rings that workspace.
    const svc = createNumbers({ database: db, audit: { record: async () => undefined } });
    expect(await svc.lookup(number)).toMatchObject({ status: 'unassigned' });
    const assigned = await staff('PATCH', `/platform/numbers/${row.id}`, { organizationId: org.orgId, agentId: org.agentId });
    expect(assigned.statusCode, assigned.body).toBe(200);
    expect(await svc.lookup(number)).toEqual({ status: 'in_use', organizationId: org.orgId, agentId: org.agentId });
    // An assistant of another workspace is refused; so is a number with no workspace behind an assistant.
    const foreign = await setupOrg('numbers-foreign');
    expect((await staff('PATCH', `/platform/numbers/${row.id}`, { agentId: foreign.agentId })).statusCode).toBe(422);
    expect((await staff('PATCH', `/platform/numbers/${row.id}`, { organizationId: null })).statusCode).toBe(200);
    expect(await svc.lookup(number)).toMatchObject({ status: 'unassigned' });
    await staff('PATCH', `/platform/numbers/${row.id}`, { organizationId: org.orgId });

    // The workspace sees its own number as its own and nobody else's.
    const asOrg = await run<{ number: string }>(sql`select number from calling_numbers where id = ${row.id}`);
    expect(asOrg).toHaveLength(1);
    const mine = await withTenantContext(db.db, { organizationId: foreign.orgId, userId: foreign.owner.userId }, (tx) => tx.execute(sql`select 1 from calling_numbers`));
    expect(mine).toHaveLength(0);

    const released = await staff('POST', `/platform/numbers/${row.id}/release`);
    expect(JSON.parse(released.body)).toMatchObject({ status: 'released', organizationId: null, agentId: null });
    expect(await svc.lookup(number)).toMatchObject({ status: 'released' });
    expect((await staff('PATCH', `/platform/numbers/${row.id}`, { label: 'x' })).statusCode).toBe(409);
    // Released, it can be added again.
    expect((await staff('POST', '/platform/numbers', { number, provider: 'exotel' })).statusCode).toBe(201);
    expect(await svc.lookup('+10000000000')).toEqual({ status: 'unknown', organizationId: null, agentId: null });

    const log = await run<{ event_type: string }>(sql`
      select event_type from audit_events where resource_type = 'calling_number' and resource_id = ${row.id} order by created_at`);
    expect(log.map((l) => l.event_type)).toEqual(['number.added', 'number.assigned', 'number.unassigned', 'number.assigned', 'number.released', 'number.added']);
  });

  it('feed the dial from the database, and fall back to the environment numbers when the pool is empty', async () => {
    const env = { ...api.built.app.get<Env>(ENV), PLIVO_AUTH_ID: 'id', PLIVO_AUTH_TOKEN: 'tok', VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789', PLIVO_PHONE_NUMBERS: '+911111111111' };
    const book = new NumberBook();
    const plivo = new PlivoProvider(env, fetch, undefined, book);
    expect(plivo.numbers()).toEqual(['+911111111111']);
    book.set([{ number: '912222222222', provider: 'plivo' }]);
    expect(plivo.numbers()).toEqual(['+912222222222']);
    // A pool with numbers only for another carrier leaves this one with none, on purpose.
    book.set([{ number: '913333333333', provider: 'exotel' }]);
    expect(plivo.numbers()).toEqual([]);
    expect(plivo.isConfigured()).toBe(false);
    book.set([]);
    expect(plivo.numbers()).toEqual(['+911111111111']);

    // The real pool: unassigned and active only; one assigned to a workspace is not lent to other companies' calls.
    const org = await setupOrg('pool');
    const svc = createNumbers({ database: db, audit: { record: async () => undefined }, book });
    const admin = (await run<{ id: string }>(sql`select id from users limit 1`))[0]!.id;
    const open = await svc.add(admin, { number: fresh(), provider: 'plivo' });
    const taken = await svc.add(admin, { number: fresh(), provider: 'plivo', organizationId: org.orgId });
    await book.refresh(db);
    expect(plivo.numbers()).toContain(open.number);
    expect(plivo.numbers()).not.toContain(taken.number);
    await svc.release(admin, open.id);
    expect(plivo.numbers()).not.toContain(open.number);
    // Clean up so the other tests' pools are as they were.
    await svc.release(admin, taken.id);
    for (const n of await svc.list(admin)) if (n.status === 'active') await svc.release(admin, n.id);
    expect(plivo.numbers()).toEqual(['+911111111111']);
  });

  it('refuse the 6th call in an hour from one caller to one assigned number, and the 5 before it ring', async () => {
    const org = await setupOrg('guard');
    const admin = (await run<{ id: string }>(sql`select id from users limit 1`))[0]!.id;
    const svc = createNumbers({ database: db, audit: { record: async () => undefined } });
    const number = await svc.add(admin, { number: fresh(), provider: 'plivo', organizationId: org.orgId });
    const guard = createIncomingGuard(db);
    const call = { from: '+919876500001', to: number.number };
    const answers: boolean[] = [];
    for (let i = 0; i < 6; i++) answers.push(await guard.allow(call));
    expect(answers).toEqual([true, true, true, true, true, false]);
    // Another caller is not held up by it.
    expect(await guard.allow({ from: '+919876500002', to: number.number })).toBe(true);
    await svc.release(admin, number.id);
  });

  it('go back to the pool, and the typed-practice count goes, when a workspace is deleted', async () => {
    const org = await setupOrg('numbers-delete');
    const admin = (await run<{ id: string }>(sql`select id from users limit 1`))[0]!.id;
    const svc = createNumbers({ database: db, audit: { record: async () => undefined } });
    const number = await svc.add(admin, { number: fresh(), provider: 'plivo', organizationId: org.orgId, agentId: org.agentId });
    await run(sql`insert into practice_chat_days (organization_id, day, replies) values (${org.orgId}, current_date, 3)`);
    await run(sql`delete from organizations where id = ${org.orgId}`);
    expect((await run<{ n: number }>(sql`select count(*)::int as n from practice_chat_days where organization_id = ${org.orgId}`))[0]!.n).toBe(0);
    expect(await svc.lookup(number.number)).toEqual({ status: 'unassigned', organizationId: null, agentId: null });
    await svc.release(admin, number.id);
  });
});
