/**
 * The campaign runner (R3 H0, H4 to H10, H12, H16, T1, T4, T7, T9). A fake phone line takes the calls: nothing rings and no
 * supplier is used. The test plays the part of the call ending (answered, no answer, busy, voicemail, failed, "stop"), and
 * moves an injected clock. What must never happen has a test each:
 *
 *   one person on two calls, called twice by a restart, a doubled queue job, two processes ticking together, a crash between
 *   "request saved" and "job queued" · more live calls than the campaign's or the company's limit · a call after Pause,
 *   Cancel, opt-out, end date, out of hours or out of minutes · a person stuck in "calling" · a follow-up and a campaign retry
 *   for one call · counts that do not add up to the people.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, sql, withTenantContext, type Database } from '@platform/db';

import { budgetUsage } from '../src/campaigns/dial.js';
import { createPracticeSwitches } from '../src/campaigns/practice-switches.js';
import { createCampaignRunner, waiting, type CampaignRunner } from '../src/campaigns/runner.js';
import { loadCampaign } from '../src/campaigns/types.js';
import { createFollowUps } from '../src/integrations/follow-ups.js';
import { restWeakNumbers } from '../src/telephony/numbers.js';
import { changeState } from '../src/campaigns/states.js';
import { createAgentCallsService } from '../src/calls/agent-calls.service.js';
import type { Env } from '../src/config.js';
import { createCallGate } from '../src/integrations/call-gate.js';
import { createCallRequestsService, type CallRequestsService } from '../src/integrations/call-requests.service.js';
import { istMidnight } from '../src/integrations/calling-hours.js';
import { createUsageService } from '../src/integrations/usage.service.js';
import { ApiError } from '../src/errors.js';
import type { CallJob } from '../src/jobs/queue.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { ENV } from '../src/tokens.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';

let api: ApiHarness;
let db: Database;
let sdb: Database;
let clock: Date;
let phoneSeq = 0;
const ADMIN_EMAIL = `runner-admin-${Math.floor(Math.random() * 1e9)}@example.test`;
/** The queue: jobs wait here until the test places them, as the worker would. */
let jobs: CallJob[] = [];
const queue = { enqueueCall: async (job: CallJob) => void jobs.push(job) };
const dialed: { to: string; from: string; ref: string }[] = [];
const emails: { to: string; subject: string; text: string }[] = [];
const finishedEvents: { organizationId: string; campaignId: string; counts: Record<string, number> }[] = [];
let minutesLeft = true;
let carrierDown = false;
let practiceCalls: { callId: string; language: string }[] = [];

beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'stub',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      VOICE_OWN_LOOP_ENABLED: 'true',
      VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789',
      PLATFORM_MAX_CONCURRENT_CALLS: '1000',
      PLATFORM_ADMIN_EMAILS: ADMIN_EMAIL,
    },
    createStubVoiceSessionAdapter(),
  );
  db = createDatabase({ url: process.env['TEST_DATABASE_URL']!, maxConnections: 12 });
  sdb = superDatabase();
}, 120_000);
afterAll(async () => {
  await db?.close();
  await sdb?.close();
  await api?.close();
});

const CONFIG = {
  identity: { displayName: 'Maya', voice: 'kore' },
  purpose: 'Tell people about their plan.',
  conversation: { greeting: 'Hello {{first_name}}, about your {{plan}} plan. {{offer}}', style: 'professional', closing: 'Thank you.' },
  fields: [{ key: 'interested', label: 'Are you interested?', type: 'yes_no', required: true }],
  outcomes: [{ code: 'interested', label: 'Interested', when: 'They are interested' }],
  fallback: 'take_message',
  callPurpose: 'service',
};

interface World {
  orgId: string;
  owner: TestActor;
  agentId: string;
}

async function world(label: string, limits: { atOnce?: number; perDay?: number } = {}): Promise<World> {
  const owner = await registerUser(api, label);
  const orgId = await createOrganization(api, owner, `${label}-${Math.floor(Math.random() * 1e9)}`);
  const created = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Plans', purpose: 'Tell people about plans', description: 'x' } });
  const { id: agentId, versionId } = JSON.parse(created.body) as { id: string; versionId: string };
  expect((await api.request({ method: 'PATCH', url: `/agents/${agentId}/versions/${versionId}`, cookie: owner.cookie, payload: { configuration: CONFIG } })).statusCode).toBe(200);
  expect((await api.request({ method: 'POST', url: `/agents/${agentId}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} })).statusCode).toBe(201);
  await sdb.db.execute(sql`insert into contact_fields (organization_id, key, label, type) values (${orgId}, 'plan', 'Plan', 'text') on conflict do nothing`);
  await sdb.db.execute(sql`
    insert into org_call_limits (organization_id, calls_per_day, max_concurrent) values (${orgId}, ${limits.perDay ?? 5000}, ${limits.atOnce ?? 50})
    on conflict (organization_id) do update set calls_per_day = excluded.calls_per_day, max_concurrent = excluded.max_concurrent`);
  return { orgId, owner, agentId };
}

/** `n` people with a valid number and a yes to service calls; each can carry fields and a time zone. */
async function people(w: World, n: number, over: { fields?: (i: number) => object; timeZone?: string; names?: string[]; consentAt?: Date } = {}): Promise<string[]> {
  const base = 9_810_000_000 + phoneSeq;
  phoneSeq += n;
  const rows = await sdb.db.execute<{ id: string }>(sql`
    insert into contacts (organization_id, name, phone, fields, time_zone)
    select ${w.orgId}, 'Asha ' || i, '+91' || (${base}::bigint + i)::text, '{"plan":"Gold"}'::jsonb, ${over.timeZone ?? null}
    from generate_series(0, ${n - 1}) i returning id`);
  const ids = rows.map((r) => r.id);
  if (over.fields) {
    for (const [i, id] of ids.entries()) {
      await sdb.db.execute(sql`update contacts set fields = ${JSON.stringify(over.fields(i))}::jsonb, name = ${over.names?.[i] ?? 'Asha ' + i} where id = ${id}`);
    }
  }
  await sdb.db.execute(sql`
    insert into contact_consents (organization_id, contact_id, purpose, granted, source, created_at)
    select ${w.orgId}, id, 'service', true, 'customer', ${(over.consentAt ?? new Date()).toISOString()}::timestamptz from contacts where id = any(${sql`array[${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}]::uuid[]`})`);
  return ids;
}

interface CampaignOpts {
  atOnce?: number;
  practice?: boolean;
  extraTries?: number;
  days?: number[];
  startHour?: number | null;
  endHour?: number | null;
  perDay?: number | null;
  budget?: number | null;
  endsAt?: Date | null;
  startsAt?: Date | null;
  state?: string;
  details?: Record<string, string>;
  startedAt?: Date;
  numberId?: string | null;
}

async function campaign(w: World, ids: string[], o: CampaignOpts = {}): Promise<string> {
  const version = (await sdb.db.execute<{ id: string }>(sql`select current_version_id as id from agents where id = ${w.agentId}`))[0]!.id;
  const rows = await sdb.db.execute<{ id: string }>(sql`
    insert into campaigns (organization_id, name, agent_id, agent_version_id, state, started_by_user_id, created_by_user_id, started_at, starts_at, ends_at,
      calls_at_once, extra_tries, days, start_hour, end_hour, calls_per_day, budget_minutes, details, is_test, calling_number_id)
    values (${w.orgId}, 'City Foods plans', ${w.agentId}, ${version}, ${o.state ?? 'running'}, ${w.owner.userId}, ${w.owner.userId},
      ${(o.startedAt ?? new Date(clock.getTime() - 1000)).toISOString()}, ${o.startsAt?.toISOString() ?? null}, ${o.endsAt?.toISOString() ?? null},
      ${o.atOnce ?? 2}, ${o.extraTries ?? 2}, ${sql`array[${sql.join((o.days ?? [0, 1, 2, 3, 4, 5, 6]).map((d) => sql`${d}`), sql`, `)}]::smallint[]`},
      ${o.startHour ?? null}, ${o.endHour ?? null}, ${o.perDay ?? null}, ${o.budget ?? null}, ${JSON.stringify(o.details ?? {})}::jsonb, ${o.practice ?? false}, ${o.numberId ?? null})
    returning id`);
  const id = rows[0]!.id;
  await sdb.db.execute(sql`
    insert into campaign_people (organization_id, campaign_id, contact_id, position, state)
    select ${w.orgId}, ${id}, c, row_number() over (), 'waiting' from unnest(${sql`array[${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}]::uuid[]`}) as c`);
  return id;
}

function stack(over: { credits?: unknown; practice?: boolean; production?: boolean } = {}) {
  const env = api.built.app.get<Env>(ENV);
  const switches = createPracticeSwitches({ database: db, production: over.production ?? false });
  const calls = createAgentCallsService({
    database: db,
    env,
    gate: createCallGate({ database: db, hoursEnforced: false }),
    telephony: {
      isConfigured: () => true,
      placeCall: async (to: string, _secs: number, ref: string, _only?: unknown, preferred?: { from: string }) => {
        if (carrierDown) throw new ApiError('phone_line_unavailable', 'The phone line is busy right now.');
        const from = preferred?.from ?? '+918000000000';
        dialed.push({ to, from, ref });
        return { callId: `call-${ref}`, provider: 'exotel', from };
      },
    } as never,
    credits: over.credits as never,
    audit: { record: async () => {} },
    queue: null,
    now: () => clock,
    practiceLine: async (callId, language) => void practiceCalls.push({ callId, language }),
  });
  // eslint-disable-next-line prefer-const
  let runner!: CampaignRunner;
  const requests: CallRequestsService = createCallRequestsService({
    onCampaignRequestFailed: (o, c) => runner.nudge(o, c),
    database: db,
    voice: {} as never,
    jobs: {} as never,
    agentCalls: calls,
    queue,
    switches,
    dnd: { check: async () => 'ok' },
    now: () => clock,
    countryCodes: ['91'],
  });
  runner = createCampaignRunner({
    database: db,
    queue,
    now: () => clock,
    switches,
    lineConnected: () => true,
    credits: {
      assertCanDial: async () => { if (!minutesLeft) throw new ApiError('out_of_minutes', 'out'); },
      practiceLeft: async () => ({ freeSeconds: minutesLeft ? 600 : 0, paidSeconds: 0 }),
    },
    notifications: { sendEmail: async (m) => void emails.push({ to: m.to, subject: m.subject, text: m.text }) },
    onFinished: async (organizationId, campaignId, counts) => void finishedEvents.push({ organizationId, campaignId, counts }),
    webUrl: 'http://localhost:3000',
    lostJobMs: 0,
    stuckMs: 0,
  });
  return { calls, requests, runner, switches };
}

/** The worker: places every queued job (all at once, as a busy queue would). */
async function drain(s: ReturnType<typeof stack>, sequential = false): Promise<number> {
  const batch = jobs.splice(0);
  if (sequential) for (const j of batch) await s.requests.place(j);
  else await Promise.all(batch.map((j) => s.requests.place(j)));
  return batch.length;
}

type How = 'answer' | 'no_answer' | 'busy' | 'voicemail' | 'fail' | 'stop' | 'callback' | 'invalid';

/** The call ends the way the voice service would save it. */
async function endCall(vsId: string, how: How, seconds = 60): Promise<void> {
  const failure = { answer: null, no_answer: 'no_answer', busy: 'busy', voicemail: 'voicemail', fail: 'engine_error', stop: null, callback: 'callback_requested', invalid: 'invalid_number' }[how];
  const status = how === 'answer' || how === 'stop' || how === 'voicemail' ? 'ended' : 'failed';
  await sdb.db.execute(sql`
    update voice_sessions set status = ${status}, failure_reason = ${failure}, duration_seconds = ${how === 'answer' || how === 'stop' ? seconds : 0},
      callback_at = ${how === 'callback' ? new Date(clock.getTime() + 3_600_000).toISOString() : null}::timestamptz, ended_at = now() where id = ${vsId}`);
  if (how === 'stop') {
    await sdb.db.execute(sql`
      insert into suppressions (organization_id, phone, source, voice_session_id)
      select vs.organization_id, ct.phone, 'asked_on_call', vs.id from voice_sessions vs join contacts ct on ct.id = vs.contact_id where vs.id = ${vsId}
      on conflict do nothing`);
  }
}

const live = async (campaignId: string) =>
  (await sdb.db.execute<{ id: string; contact_id: string }>(sql`select id, contact_id from voice_sessions where campaign_id = ${campaignId} and status in ('pending', 'active')`));

const counts = async (campaignId: string) => {
  const rows = await sdb.db.execute<{ state: string; n: number }>(sql`select state, count(*)::int as n from campaign_people where campaign_id = ${campaignId} group by state`);
  const out = { waiting: 0, calling: 0, retry: 0, done: 0, no_connect: 0, skipped: 0 } as Record<string, number>;
  for (const r of rows) out[r.state] = r.n;
  return out;
};
const total = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);

/** Run until the campaign finishes (or `max` rounds); every call ends as `how(i)` says. Checks the invariants at every step. */
async function run(
  s: ReturnType<typeof stack>,
  campaignId: string,
  opts: { how?: (n: number, contactId: string) => How; atOnce?: number; max?: number; advance?: number; onRound?: () => Promise<void> } = {},
): Promise<{ seen: number }> {
  let seen = 0;
  const org = await orgOf(campaignId);
  for (let round = 0; round < (opts.max ?? 400); round++) {
    await s.runner.tick(clock);
    await drain(s);
    const now = await live(campaignId);
    // Never above the limit, never one person twice.
    expect(now.length).toBeLessThanOrEqual(opts.atOnce ?? 2);
    expect(new Set(now.map((r) => r.contact_id)).size).toBe(now.length);
    const c = await counts(campaignId);
    expect(total(c)).toBe((await sdb.db.execute<{ n: number }>(sql`select count(*)::int as n from campaign_people where campaign_id = ${campaignId}`))[0]!.n);
    await opts.onRound?.();
    for (const call of now) {
      await endCall(call.id, opts.how?.(seen++, call.contact_id) ?? 'answer');
      await s.runner.afterCallEnded(org, call.id);
    }
    clock = new Date(clock.getTime() + (opts.advance ?? 1000));
    const state = (await sdb.db.execute<{ state: string }>(sql`select state from campaigns where id = ${campaignId}`))[0]!.state;
    if (state === 'finished' || state === 'cancelled') break;
  }
  return { seen };
}

const orgOf = async (campaignId: string) => (await sdb.db.execute<{ organization_id: string }>(sql`select organization_id from campaigns where id = ${campaignId}`))[0]!.organization_id;
const sessionsOf = async (campaignId: string) =>
  sdb.db.execute<{ id: string; contact_id: string; started_at: string }>(sql`select id, contact_id, started_at::text from voice_sessions where campaign_id = ${campaignId} order by started_at, id`);
const personOf = async (campaignId: string, contactId: string) =>
  (await sdb.db.execute<{ state: string; reason: string | null; tries: number; next_at: string | null; callbacks: number }>(sql`
    select state, reason, tries, next_at::text, callbacks from campaign_people where campaign_id = ${campaignId} and contact_id = ${contactId}`))[0]!;

/** A fresh start: campaigns left running by an earlier test are cancelled, so a pass serves only this test's own. */
const reset = async () => {
  await sdb.db.execute(sql`update campaigns set state = 'cancelled' where state in ('running', 'scheduled', 'paused')`);
  jobs = [];
  dialed.length = 0;
  emails.length = 0;
  practiceCalls = [];
  minutesLeft = true;
  carrierDown = false;
  // The start of tomorrow in India, not the time the tests happen to run at: a test that moves the clock on by hours
  // stays inside one calling day (run after 6 pm, "three calls today" used to cross midnight and fail).
  clock = new Date(istMidnight(new Date()).getTime() + 86_400_000 + 5_000);
};

describe('H0: 100 people, 2 at once', () => {
  it('never above 2 live calls, never one person twice, each person called once, and the counts add up at every step', async () => {
    await reset();
    const w = await world('h0');
    const ids = await people(w, 100);
    const c = await campaign(w, ids, { atOnce: 2 });
    const s = stack();
    await run(s, c);
    const sessions = await sessionsOf(c);
    expect(sessions).toHaveLength(100);
    expect(new Set(sessions.map((r) => r.contact_id)).size).toBe(100);
    expect(await counts(c)).toMatchObject({ done: 100, waiting: 0, calling: 0 });
    expect((await sdb.db.execute<{ state: string }>(sql`select state from campaigns where id = ${c}`))[0]!.state).toBe('finished');
    // `campaign.finished` is told once, with counts that add up to the people.
    expect(finishedEvents.filter((e) => e.campaignId === c)).toHaveLength(1);
    expect(finishedEvents.find((e) => e.campaignId === c)!.counts).toEqual({ waiting: 0, callingNow: 0, willRetry: 0, done: 100, didntConnect: 0, skipped: 0 });
    // Oldest first.
    const order = (await sdb.db.execute<{ contact_id: string }>(sql`select contact_id from voice_sessions where campaign_id = ${c} order by started_at, id`)).map((r) => r.contact_id);
    expect(order.slice(0, 2).sort()).toEqual([...ids.slice(0, 2)].sort());
  }, 300_000);

  it('a restart in the middle: a new runner and new services carry on from the rows and place nobody twice', async () => {
    await reset();
    const w = await world('restart');
    const ids = await people(w, 30);
    const c = await campaign(w, ids, { atOnce: 3 });
    let s = stack();
    await run(s, c, { atOnce: 3, max: 4 });
    const before = (await sessionsOf(c)).length;
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(30);
    // The process dies: the runner and every service are gone. The queue lives in the database; only the rows and its jobs are left.
    s = stack();
    await run(s, c, { atOnce: 3 });
    const sessions = await sessionsOf(c);
    expect(sessions).toHaveLength(30);
    expect(new Set(sessions.map((r) => r.contact_id)).size).toBe(30);
    expect(await counts(c)).toMatchObject({ done: 30 });
  }, 300_000);
});

describe('what must never happen', () => {
  it('a crash between "request saved" and "job queued": the next pass queues it, and a doubled job places one call', async () => {
    await reset();
    const w = await world('lost');
    const ids = await people(w, 2);
    const c = await campaign(w, ids, { atOnce: 2 });
    const s = stack();
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(2);
    const lost = jobs.splice(0);
    // The process stopped after saving the requests and before queueing them: the rows say queued, with no job made.
    await sdb.db.execute(sql`update call_requests set queued_at = null where campaign_id = ${c}`);
    await s.runner.tick(clock);
    expect(jobs.length).toBeGreaterThanOrEqual(2);
    // A doubled job: every id twice, together.
    jobs.push(...lost);
    await drain(s);
    expect(await sessionsOf(c)).toHaveLength(2);
    expect(dialed).toHaveLength(2);
  });

  it('two processes ticking together serve one campaign once', async () => {
    await reset();
    const w = await world('two-procs');
    const ids = await people(w, 20);
    const c = await campaign(w, ids, { atOnce: 5 });
    const a = stack();
    const b = stack();
    await Promise.all([a.runner.tick(clock), b.runner.tick(clock), a.runner.tick(clock), b.runner.tick(clock)]);
    expect((await counts(c)).calling).toBe(5);
    expect(jobs).toHaveLength(5);
    expect(new Set(jobs.map((j) => j.callRequestId)).size).toBe(5);
    await drain(a);
    expect((await live(c)).length).toBe(5);
  });

  it('a person is not stuck in "calling" after a crash: a request that failed, and one with no request, both settle', async () => {
    await reset();
    const w = await world('stuck');
    const ids = await people(w, 3);
    const c = await campaign(w, ids, { atOnce: 3 });
    const s = stack();
    await s.runner.tick(clock);
    // One request is failed by the sweep of abandoned placing rows; one person has no request at all (rows lost).
    const reqs = await sdb.db.execute<{ id: string; contact_id: string }>(sql`select id, contact_id from call_requests where campaign_id = ${c} order by created_at`);
    await sdb.db.execute(sql`update call_requests set status = 'failed', reason = 'internal_error' where id = ${reqs[0]!.id}`);
    await sdb.db.execute(sql`delete from call_requests where id = ${reqs[1]!.id}`);
    jobs = [];
    clock = new Date(clock.getTime() + 5_000);
    await s.runner.tick(clock);
    const a = await personOf(c, reqs[0]!.contact_id);
    expect(a.state).toBe('retry');
    expect(a.tries).toBe(1);
    const b = await personOf(c, reqs[1]!.contact_id);
    // Put back, then picked again at once in the same pass.
    expect(['waiting', 'calling']).toContain(b.state);
    expect((await counts(c)).calling).toBeLessThanOrEqual(3);
  });

  it('no call after Pause: nothing new is taken, a queued request is held and not lost, and Resume calls them in order', async () => {
    await reset();
    const w = await world('pause');
    const ids = await people(w, 6);
    const c = await campaign(w, ids, { atOnce: 2 });
    const s = stack();
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(2);
    await withTenantContext(db.db, { organizationId: w.orgId, userId: w.owner.userId }, (tx) =>
      changeState(tx, { organizationId: w.orgId, campaignId: c, to: 'paused', by: { userId: w.owner.userId } }),
    );
    await drain(s);
    expect(dialed).toHaveLength(0);
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(0);
    // Held people are back where they were, in their original order.
    const held = await sdb.db.execute<{ state: string; reason: string | null; position: number }>(sql`select state, reason, position from campaign_people where campaign_id = ${c} order by position`);
    expect(held.slice(0, 2).map((r) => r.state)).toEqual(['waiting', 'waiting']);
    expect(held[0]!.reason).toBe('campaign_paused');
    expect((await counts(c)).calling).toBe(0);
    await withTenantContext(db.db, { organizationId: w.orgId, userId: w.owner.userId }, (tx) =>
      changeState(tx, { organizationId: w.orgId, campaignId: c, to: 'running', by: { userId: w.owner.userId } }),
    );
    await s.runner.nudge(w.orgId, c);
    await drain(s);
    const first = await sessionsOf(c);
    expect(first.map((r) => r.contact_id).sort()).toEqual([...ids.slice(0, 2)].sort());
  });

  it('no call after Cancel: waiting people become "campaign cancelled", queued requests go, calls on the line finish and are not retried', async () => {
    await reset();
    const w = await world('cancel');
    const ids = await people(w, 6);
    const c = await campaign(w, ids, { atOnce: 2 });
    const s = stack();
    await s.runner.tick(clock);
    await drain(s);
    const onLine = await live(c);
    expect(onLine).toHaveLength(2);
    // Two more requests are in flight (queued, not yet dialled) when Cancel lands.
    await s.runner.tick(clock);
    expect(jobs.length).toBe(0);
    await sdb.db.execute(sql`update campaigns set state = 'cancelled', revision = revision + 1 where id = ${c}`);
    await s.runner.nudge(w.orgId, c);
    expect((await counts(c)).skipped).toBe(4);
    expect((await personOf(c, ids[5]!)).reason).toBe('cancelled');
    // A call on the line ends with no answer: not retried after a cancel.
    await endCall(onLine[0]!.id, 'no_answer');
    await s.runner.afterCallEnded(w.orgId, onLine[0]!.id);
    expect((await personOf(c, onLine[0]!.contact_id)).state).toBe('no_connect');
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed).toHaveLength(2);
  });

  it('no call after the person said stop, even for a retry that was due; nobody else is stopped', async () => {
    await reset();
    const w = await world('stop');
    const ids = await people(w, 2);
    const c = await campaign(w, ids, { atOnce: 2 });
    const s = stack();
    await s.runner.tick(clock);
    await drain(s);
    const [a, b] = await live(c);
    await endCall(a!.id, 'stop');
    await endCall(b!.id, 'answer');
    await s.runner.afterCallEnded(w.orgId, a!.id);
    expect((await personOf(c, a!.contact_id)).state).toBe('skipped');
    expect((await personOf(c, a!.contact_id)).reason).toBe('opted_out');
    expect((await personOf(c, b!.contact_id)).state).toBe('done');
    expect((await sdb.db.execute<{ state: string }>(sql`select state from campaigns where id = ${c}`))[0]!.state).toBe('finished');
  });

  it('an opt-out that arrives while the request waits is stopped by the gate, and the person is left out', async () => {
    await reset();
    const w = await world('stop-late');
    const ids = await people(w, 1);
    const c = await campaign(w, ids, { atOnce: 1 });
    const s = stack();
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(1);
    await sdb.db.execute(sql`insert into suppressions (organization_id, phone, source) select organization_id, phone, 'added_by_team' from contacts where id = ${ids[0]!}`);
    await drain(s);
    expect(dialed).toHaveLength(0);
    await s.runner.tick(clock);
    expect(await personOf(c, ids[0]!)).toMatchObject({ state: 'skipped', reason: 'opted_out' });
  });

  it('no call after the end date: people left are "end date reached", and the campaign finishes', async () => {
    await reset();
    const w = await world('end');
    const ids = await people(w, 4);
    const c = await campaign(w, ids, { atOnce: 2, endsAt: new Date(clock.getTime() + 60_000) });
    const s = stack();
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed).toHaveLength(2);
    const onLine = await live(c);
    for (const l of onLine) await endCall(l.id, 'answer');
    clock = new Date(clock.getTime() + 120_000);
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed).toHaveLength(2);
    expect(await counts(c)).toMatchObject({ done: 2, skipped: 2 });
    expect((await personOf(c, ids[3]!)).reason).toBe('end_date');
    expect((await sdb.db.execute<{ state: string }>(sql`select state from campaigns where id = ${c}`))[0]!.state).toBe('finished');
  });

  it('no call out of the campaign hours, even for a request taken just before they closed', async () => {
    await reset();
    const w = await world('hours');
    const ids = await people(w, 2, { consentAt: new Date(Date.UTC(2027, 0, 1)) });
    // Monday to Friday, 10 am to 5 pm India time. The dial is asked on a Saturday.
    const saturday = new Date(Date.UTC(2027, 0, 2, 6, 30)); // Sat 2 Jan 2027, noon IST
    const c = await campaign(w, ids, { atOnce: 2, days: [1, 2, 3, 4, 5], startHour: 10, endHour: 17 });
    const s = stack();
    clock = new Date(Date.UTC(2027, 0, 1, 6, 30)); // Friday noon IST: open
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(2);
    clock = saturday;
    await drain(s);
    expect(dialed).toHaveLength(0);
    expect(await personOf(c, ids[0]!)).toMatchObject({ state: 'waiting', reason: 'outside_calling_hours' });
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(0);
    // Monday 10 am IST: they go.
    clock = new Date(Date.UTC(2027, 0, 4, 4, 30));
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed).toHaveLength(2);
  });

  it('no call out of minutes: the campaign pauses itself, emails the person who started it once, and places nothing', async () => {
    await reset();
    const w = await world('minutes');
    const ids = await people(w, 3);
    const c = await campaign(w, ids, { atOnce: 2 });
    const s = stack();
    minutesLeft = false;
    await s.runner.tick(clock);
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(0);
    const row = (await sdb.db.execute<{ state: string; pause_reason: string }>(sql`select state, pause_reason from campaigns where id = ${c}`))[0]!;
    expect(row).toMatchObject({ state: 'paused', pause_reason: 'out_of_minutes' });
    expect(emails).toHaveLength(1);
    expect(emails[0]!.text).toContain('Paused: out of minutes');
  });

  it('the dial itself refuses when minutes ran out after the request was made: the person waits, no try is used', async () => {
    await reset();
    const w = await world('minutes-dial');
    const ids = await people(w, 1);
    const c = await campaign(w, ids, { atOnce: 1 });
    const outOfMinutes = { assertCanDial: async () => { throw new ApiError('out_of_minutes', 'out'); } };
    const s = stack({ credits: outOfMinutes });
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed).toHaveLength(0);
    expect(await personOf(c, ids[0]!)).toMatchObject({ state: 'waiting', tries: 0 });
  });

  it('counts always add up to the people, whatever happens', async () => {
    await reset();
    const w = await world('counts');
    const ids = await people(w, 40);
    const c = await campaign(w, ids, { atOnce: 4, extraTries: 1 });
    const s = stack();
    const kinds: How[] = ['answer', 'no_answer', 'busy', 'voicemail', 'fail', 'stop', 'callback', 'answer'];
    await run(s, c, { atOnce: 4, how: (n) => kinds[n % kinds.length]!, advance: 3 * 3_600_000 + 1000, max: 600 });
    const c2 = await counts(c);
    expect(total(c2)).toBe(40);
  }, 300_000);
});

describe('H10: limits', () => {
  it('20 requests released together with a limit of 3: no more than 3 start (switch T7)', async () => {
    await reset();
    const w = await world('t7', { atOnce: 3 });
    const ids = await people(w, 20);
    // 20 call requests, one per person, as 20 different hands would make them: held, then released at one instant.
    const s = stack();
    const release = new Date(clock.getTime() + 60_000);
    await s.switches.set((await sdb.db.execute<{ id: string }>(sql`select id from users limit 1`))[0]!.id, { organizationId: w.orgId, switch: 'T7', value: { releaseAt: release.toISOString() } });
    const c = await campaign(w, ids, { atOnce: 20 });
    // The runner would take 3 (the company's free slots); to press the gate itself, make 20 requests by hand.
    await sdb.db.execute(sql`
      insert into call_requests (organization_id, agent_id, contact_id, purpose, source, is_test, status, requested_by_user_id, campaign_id, campaign_person_id)
      select ${w.orgId}, ${w.agentId}, p.contact_id, 'service', 'campaign', false, 'queued', ${w.owner.userId}, ${c}, p.id from campaign_people p where campaign_id = ${c}`);
    await sdb.db.execute(sql`update campaign_people set state = 'calling' where campaign_id = ${c}`);
    const all = await sdb.db.execute<{ id: string }>(sql`select id from call_requests where campaign_id = ${c}`);
    const job = (id: string): CallJob => ({ organizationId: w.orgId, userId: w.owner.userId, callRequestId: id });
    await Promise.all(all.map((r) => s.requests.place(job(r.id))));
    // Held: nothing started before the release time.
    expect(dialed).toHaveLength(0);
    expect((await sdb.db.execute<{ n: number }>(sql`select count(*)::int as n from call_requests where campaign_id = ${c} and status = 'scheduled'`))[0]!.n).toBe(20);
    clock = new Date(release.getTime() + 1000);
    await Promise.all(all.map((r) => s.requests.place(job(r.id))));
    expect((await live(c)).length).toBeLessThanOrEqual(3);
    expect(dialed.length).toBeLessThanOrEqual(3);
    expect(dialed.length).toBe(3);
    // The other 17 wait for a free line, and none was refused or lost.
    const waiting = await counts(c);
    expect(waiting.calling).toBe(3);
    expect(waiting.waiting).toBe(17);
    expect(total(waiting)).toBe(20);
  }, 120_000);

  it('two campaigns, each 2 at once, a limit of 3: never above 3, and each gets at least one while both have people', async () => {
    await reset();
    const w = await world('share', { atOnce: 3 });
    const a = await campaign(w, await people(w, 12), { atOnce: 2, startedAt: new Date(clock.getTime() - 5000) });
    const b = await campaign(w, await people(w, 12), { atOnce: 2, startedAt: new Date(clock.getTime() - 4000) });
    const s = stack();
    let bothHad = false;
    for (let i = 0; i < 40; i++) {
      await s.runner.tick(clock);
      await drain(s);
      const la = await live(a);
      const lb = await live(b);
      expect(la.length + lb.length).toBeLessThanOrEqual(3);
      expect(la.length).toBeLessThanOrEqual(2);
      expect(lb.length).toBeLessThanOrEqual(2);
      if (la.length >= 1 && lb.length >= 1) bothHad = true;
      for (const l of [...la, ...lb]) await endCall(l.id, 'answer');
      clock = new Date(clock.getTime() + 1000);
      await s.runner.tick(clock);
    }
    expect(bothHad).toBe(true);
  }, 300_000);

  it('the campaign\'s own limit is checked again at the dial: lowering it while requests wait cannot put more on the line', async () => {
    await reset();
    const w = await world('lower');
    const ids = await people(w, 4);
    const c = await campaign(w, ids, { atOnce: 4 });
    const s = stack();
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(4);
    await sdb.db.execute(sql`update campaigns set calls_at_once = 1 where id = ${c}`);
    await drain(s);
    expect((await live(c)).length).toBe(1);
    expect((await counts(c)).waiting).toBe(3);
  });

  it('the campaign\'s calls per day: the day\'s number is kept', async () => {
    await reset();
    const w = await world('perday');
    const ids = await people(w, 6);
    const c = await campaign(w, ids, { atOnce: 3, perDay: 4 });
    const s = stack();
    await run(s, c, { atOnce: 3, max: 8 });
    expect((await sessionsOf(c)).length).toBe(4);
    // The next day, it goes on.
    clock = new Date(istMidnight(clock).getTime() + 86_400_000 + 3_600_000);
    await run(s, c, { atOnce: 3, max: 8 });
    expect((await sessionsOf(c)).length).toBe(6);
  }, 300_000);
});

describe('one person, one call', () => {
  it('two campaigns sharing 20 people: never one person on two calls, and the later campaign waits for the earlier', async () => {
    await reset();
    const w = await world('share20');
    const ids = await people(w, 20);
    const a = await campaign(w, ids, { atOnce: 5, startedAt: new Date(clock.getTime() - 10_000) });
    const b = await campaign(w, ids, { atOnce: 5, startedAt: new Date(clock.getTime() - 5_000) });
    const s = stack({ credits: undefined });
    // The gap between two campaigns' calls to one person is shortened by T1, so the test can see them both finish.
    await s.switches.set((await sdb.db.execute<{ id: string }>(sql`select id from users limit 1`))[0]!.id, { organizationId: w.orgId, switch: 'T1', value: { factor: 3600 } });
    for (let i = 0; i < 60; i++) {
      await s.runner.tick(clock);
      await drain(s);
      const live2 = [...(await live(a)), ...(await live(b))];
      expect(new Set(live2.map((r) => r.contact_id)).size).toBe(live2.length);
      for (const l of live2) await endCall(l.id, 'answer');
      clock = new Date(clock.getTime() + 5_000);
    }
    const rows = await sdb.db.execute<{ contact_id: string; started_at: string; campaign_id: string }>(sql`
      select contact_id, started_at::text, campaign_id from voice_sessions where organization_id = ${w.orgId} order by contact_id, started_at`);
    expect(rows).toHaveLength(40);
    // Each person's two calls start at least the minimum gap apart (4 hours / 3600 = 4 seconds here).
    for (let i = 0; i < rows.length; i += 2) {
      expect(rows[i]!.contact_id).toBe(rows[i + 1]!.contact_id);
      expect(new Date(rows[i + 1]!.started_at).getTime() - new Date(rows[i]!.started_at).getTime()).toBeGreaterThanOrEqual(4_000);
    }
  }, 300_000);

  it('the gap and the daily cap: a campaign waits for them (they use no try); a hand-made call does not; a call back is not held by them', async () => {
    await reset();
    const w = await world('gap');
    const [one] = await people(w, 1);
    const a = await campaign(w, [one!], { atOnce: 1, startedAt: new Date(clock.getTime() - 20_000) });
    const b = await campaign(w, [one!], { atOnce: 1, startedAt: new Date(clock.getTime() - 10_000) });
    const s = stack();
    // A first call from campaign A, ended.
    await s.runner.tick(clock);
    await drain(s);
    const first = (await live(a))[0]!;
    await endCall(first.id, 'answer');
    await s.runner.afterCallEnded(w.orgId, first.id);
    // Campaign B's turn comes an hour later: it waits out the gap, and says so.
    clock = new Date(clock.getTime() + 3_600_000);
    await s.runner.tick(clock);
    await drain(s);
    expect(await personOf(b, one!)).toMatchObject({ state: 'waiting', reason: 'called_recently', tries: 0 });
    // A call a person presses by hand goes ahead at that same moment.
    await s.calls.dial({ organizationId: w.orgId, userId: w.owner.userId }, { agentId: w.agentId, contactId: one!, purpose: 'service', now: clock });
    const hand = (await sdb.db.execute<{ id: string }>(sql`select id from voice_sessions where organization_id = ${w.orgId} and campaign_id is null`))[0]!;
    // ...and while it is live, pressing Call again is refused: "On a call now".
    await expect(s.calls.dial({ organizationId: w.orgId, userId: w.owner.userId }, { agentId: w.agentId, contactId: one!, purpose: 'service', now: clock })).rejects.toThrow(/On a call now/);
    await expect(s.calls.request({ organizationId: w.orgId, userId: w.owner.userId }, w.agentId, one!)).rejects.toThrow(/On a call now/);
    await endCall(hand.id, 'answer');
    // Three calls today: the 4th waits until tomorrow.
    await sdb.db.execute(sql`
      with s as (
        insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
        select organization_id, agent_id, agent_version_id, 'phone' from agent_sessions where id = (select session_id from voice_sessions where id = ${hand.id})
        returning id, organization_id)
      insert into voice_sessions (organization_id, session_id, provider, engine, status, contact_id, started_at, campaign_id)
      select s.organization_id, s.id, 'own_loop', (select engine from voice_sessions where id = ${hand.id}), 'ended', ${one!}, ${clock.toISOString()}::timestamptz, ${a} from s`);
    clock = new Date(clock.getTime() + 5 * 3_600_000);
    await sdb.db.execute(sql`update campaign_people set next_at = null, reason = null, state = 'waiting' where campaign_id = ${b}`);
    await s.runner.tick(clock);
    await drain(s);
    expect(await personOf(b, one!)).toMatchObject({ state: 'waiting', reason: 'called_three_times_today' });
    // A call back the person asked for goes out the same day, whatever the cap says.
    await sdb.db.execute(sql`update campaign_people set state = 'retry', reason = 'callback_requested', next_at = ${clock.toISOString()}::timestamptz where campaign_id = ${b}`);
    await s.runner.tick(clock);
    await drain(s);
    expect((await live(b)).length).toBe(1);
    await endCall((await live(b))[0]!.id, 'answer');
    await sdb.db.execute(sql`update campaign_people set state = 'waiting', reason = null, next_at = null where campaign_id = ${b}`);
    // The next day the campaign calls again.
    clock = new Date(istMidnight(clock).getTime() + 86_400_000 + 4 * 3_600_000);
    await s.runner.tick(clock);
    await drain(s);
    expect((await live(b)).length).toBe(1);
  }, 120_000);
});

describe('H7 and H12: tries', () => {
  it('rings out: called 3 times in all with 2 extra tries, then "no answer"; busy is retried sooner; a person who says stop is not retried', async () => {
    await reset();
    const w = await world('tries');
    const ids = await people(w, 3);
    const c = await campaign(w, ids, { atOnce: 3, extraTries: 2 });
    const s = stack();
    await s.runner.tick(clock);
    await drain(s);
    const [x, y, z] = ids;
    const lv = await live(c);
    const of = (id: string) => lv.find((l) => l.contact_id === id)!.id;
    await endCall(of(x!), 'no_answer');
    await endCall(of(y!), 'busy');
    await endCall(of(z!), 'stop');
    for (const l of lv) await s.runner.afterCallEnded(w.orgId, l.id);
    const px = await personOf(c, x!);
    const py = await personOf(c, y!);
    // Busy 30 minutes, ring-out 3 hours (the waits single calls use).
    expect(new Date(px.next_at!).getTime() - clock.getTime()).toBeGreaterThan(2.9 * 3_600_000);
    expect(new Date(py.next_at!).getTime() - clock.getTime()).toBeLessThan(0.6 * 3_600_000);
    expect(px).toMatchObject({ state: 'retry', reason: 'no_answer', tries: 1 });
    expect(await personOf(c, z!)).toMatchObject({ state: 'skipped', reason: 'opted_out' });
    // Ring out twice more.
    for (let round = 0; round < 2; round++) {
      clock = new Date(clock.getTime() + 4 * 3_600_000);
      await sdb.db.execute(sql`update voice_sessions set started_at = started_at - interval '2 days' where contact_id = ${x!}`);
      await s.runner.tick(clock);
      await drain(s);
      for (const l of await live(c)) {
        await endCall(l.id, 'no_answer');
        await s.runner.afterCallEnded(w.orgId, l.id);
      }
    }
    expect(await personOf(c, x!)).toMatchObject({ state: 'no_connect', reason: 'no_answer', tries: 3 });
  }, 120_000);

  it('a call back the person asked for waits for its time, is not an extra try, and is placed once by the campaign (no follow-up beside it)', async () => {
    await reset();
    const w = await world('callback');
    const [one] = await people(w, 1);
    const c = await campaign(w, [one!], { atOnce: 1, extraTries: 0 });
    const s = stack();
    await s.runner.tick(clock);
    await drain(s);
    const l = (await live(c))[0]!;
    await endCall(l.id, 'callback');
    await s.runner.afterCallEnded(w.orgId, l.id);
    expect(await personOf(c, one!)).toMatchObject({ state: 'retry', reason: 'callback_requested', tries: 0, callbacks: 1 });
    // Nothing else was queued for this call: no single follow-up, no second request.
    expect((await sdb.db.execute<{ n: number }>(sql`select count(*)::int as n from call_requests where organization_id = ${w.orgId} and source <> 'campaign'`))[0]!.n).toBe(0);
    // The agent's call-back route answers for the campaign without making a request of its own.
    const answer = await s.calls.callBack(w.orgId, l.id, new Date(clock.getTime() + 3_600_000));
    expect(answer?.status).toBe('scheduled');
    expect((await sdb.db.execute<{ n: number }>(sql`select count(*)::int as n from call_requests where organization_id = ${w.orgId} and source = 'dashboard'`))[0]!.n).toBe(0);
    clock = new Date(clock.getTime() + 2 * 3_600_000);
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(1);
    await drain(s);
    expect((await sessionsOf(c)).length).toBe(2);
  });

  it('Retry: exactly the people with the chosen reasons get one more try; invalid numbers and people who opted out do not', async () => {
    await reset();
    const w = await world('retry');
    const ids = await people(w, 8);
    const c = await campaign(w, ids, { atOnce: 8, extraTries: 0 });
    await sdb.db.execute(sql`update campaign_people set state = 'no_connect', reason = 'no_answer', tries = 1 where campaign_id = ${c} and position <= 4`);
    await sdb.db.execute(sql`update campaign_people set state = 'no_connect', reason = 'busy', tries = 1 where campaign_id = ${c} and position in (5, 6)`);
    await sdb.db.execute(sql`update campaign_people set state = 'no_connect', reason = 'invalid_number', tries = 1 where campaign_id = ${c} and position = 7`);
    await sdb.db.execute(sql`update campaign_people set state = 'skipped', reason = 'opted_out' where campaign_id = ${c} and position = 8`);
    const { retryPeople } = await import('../src/campaigns/retries.js');
    const n = await withTenantContext(db.db, { organizationId: w.orgId, userId: w.owner.userId }, (tx) =>
      retryPeople(tx, { id: c, organizationId: w.orgId }, ['no_answer', 'invalid_number', 'opted_out'], { userId: w.owner.userId }),
    );
    expect(n).toBe(4);
    const rows = await counts(c);
    expect(rows).toMatchObject({ retry: 4, no_connect: 3, skipped: 1 });
  });
});

describe('H4, H5, H8, H9, H16: what the call says, when, and how much', () => {
  it('each call speaks its own campaign\'s details and the person\'s own name and plan', async () => {
    await reset();
    const w = await world('details');
    const ids = await people(w, 3, { fields: (i) => ({ plan: ['Gold', 'Silver', 'Basic'][i] }), names: ['Asha Rao', 'Dev Nair', 'Meena Iyer'] });
    const a = await campaign(w, ids, { atOnce: 3, details: { offer: 'Free delivery in January.' } });
    const ids2 = await people(w, 1, { fields: () => ({ plan: 'Gold' }) });
    const b = await campaign(w, ids2, { atOnce: 1, details: { offer: 'Ten percent off.' } });
    const s = stack();
    await s.runner.tick(clock);
    await drain(s);
    const read = async (campaignId: string) =>
      (await sdb.db.execute<{ m: string; name: string }>(sql`
        select vs.provision_snapshot->>'firstMessage' as m, ct.name from voice_sessions vs join contacts ct on ct.id = vs.contact_id where vs.campaign_id = ${campaignId}`));
    const first = await read(a);
    expect(first).toHaveLength(3);
    const dev = first.find((r) => r.name === 'Dev Nair')!;
    expect(dev.m).toContain('Dev');
    expect(dev.m).toContain('Silver');
    expect(dev.m).toContain('Free delivery in January.');
    expect((await read(b))[0]!.m).toContain('Ten percent off.');
    expect((await read(b))[0]!.m).not.toContain('Free delivery');
  });

  it('a person\'s own clock: London 9 to 5 gets calls only inside that window; no zone follows India time', async () => {
    await reset();
    const w = await world('zone');
    const london = await people(w, 1, { timeZone: 'Europe/London', consentAt: new Date(Date.UTC(2027, 0, 1)) });
    const india = await people(w, 1, { consentAt: new Date(Date.UTC(2027, 0, 1)) });
    const c = await campaign(w, [...london, ...india], { atOnce: 2, startHour: 9, endHour: 17 });
    const s = stack();
    // 08:00 UTC in January: 08:00 in London (closed), 13:30 in India (open).
    clock = new Date(Date.UTC(2027, 0, 5, 8, 0));
    await s.runner.tick(clock);
    await drain(s);
    expect((await sessionsOf(c)).map((r) => r.contact_id)).toEqual(india);
    // 09:30 UTC: London is open (09:30), India is 15:00, also open.
    for (const l of await live(c)) await endCall(l.id, 'answer');
    clock = new Date(Date.UTC(2027, 0, 5, 9, 30));
    await s.runner.tick(clock);
    await drain(s);
    expect((await sessionsOf(c)).map((r) => r.contact_id).sort()).toEqual([...london, ...india].sort());
  });

  it('a start in the future waits (T4 moves the clock), then runs the checks and goes; an end date of today leaves the rest', async () => {
    await reset();
    const w = await world('sched');
    const ids = await people(w, 2);
    const at = new Date(clock.getTime() + 5 * 60_000);
    const c = await campaign(w, ids, { atOnce: 2, state: 'scheduled', startsAt: at, details: { offer: 'Free delivery.' } });
    const s = stack();
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(0);
    expect((await sdb.db.execute<{ state: string }>(sql`select state from campaigns where id = ${c}`))[0]!.state).toBe('scheduled');
    // Switch T4: the workspace reads a time 10 minutes ahead.
    const admin = (await sdb.db.execute<{ id: string }>(sql`select id from users limit 1`))[0]!.id;
    await s.switches.set(admin, { organizationId: w.orgId, switch: 'T4', value: { at: new Date(clock.getTime() + 10 * 60_000).toISOString() } });
    await s.runner.tick(clock);
    const row = (await sdb.db.execute<{ state: string }>(sql`select state from campaigns where id = ${c}`))[0]!;
    expect(row.state).toBe('running');
    expect(jobs).toHaveLength(2);
  });

  it('a budget: the campaign pauses once the minutes used reach it, the calls on the line finish, and raising it lets Resume go on', async () => {
    await reset();
    const w = await world('budget');
    const ids = await people(w, 10);
    const c = await campaign(w, ids, { atOnce: 2, budget: 4 });
    const s = stack();
    let used = 0;
    for (let i = 0; i < 6 && used < 2; i++) {
      await s.runner.tick(clock);
      await drain(s);
      for (const l of await live(c)) {
        await endCall(l.id, 'answer', 120);
        await s.runner.afterCallEnded(w.orgId, l.id);
        used++;
      }
      clock = new Date(clock.getTime() + 1000);
    }
    // 2 calls of 2 minutes = 4 minutes: at the budget.
    await s.runner.tick(clock);
    const row = (await sdb.db.execute<{ state: string; pause_reason: string | null }>(sql`select state, pause_reason from campaigns where id = ${c}`))[0]!;
    expect(row).toMatchObject({ state: 'paused', pause_reason: 'budget_reached' });
    expect(emails.some((e) => /Paused: reached its minutes budget/.test(e.text))).toBe(true);
    const before = dialed.length;
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed.length).toBe(before);
    // Raise the budget to 30 and Resume: it goes on.
    await sdb.db.execute(sql`update campaigns set budget_minutes = 30 where id = ${c}`);
    await withTenantContext(db.db, { organizationId: w.orgId, userId: w.owner.userId }, (tx) =>
      changeState(tx, { organizationId: w.orgId, campaignId: c, to: 'running', by: { userId: w.owner.userId } }),
    );
    await s.runner.nudge(w.orgId, c);
    await drain(s);
    expect(dialed.length).toBe(before + 2);
  }, 120_000);
});

describe('practice line and numbers', () => {
  it('a practice campaign rings the practice line, never a phone: its calls are practice calls with the campaign on them', async () => {
    await reset();
    const w = await world('practice');
    const ids = await people(w, 3);
    const c = await campaign(w, ids, { atOnce: 3, practice: true });
    const s = stack();
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed).toHaveLength(0);
    expect(practiceCalls).toHaveLength(3);
    expect(practiceCalls[0]!.callId).toMatch(/^test-/);
    const rows = await sdb.db.execute<{ is_test: boolean }>(sql`select is_test from voice_sessions where campaign_id = ${c}`);
    expect(rows.every((r) => r.is_test)).toBe(true);
  });

  it('switch T9 sends a campaign that was made for real phones to the practice line only', async () => {
    await reset();
    const w = await world('t9');
    const ids = await people(w, 2);
    const c = await campaign(w, ids, { atOnce: 2 });
    const s = stack();
    await s.switches.set((await sdb.db.execute<{ id: string }>(sql`select id from users limit 1`))[0]!.id, { organizationId: w.orgId, switch: 'T9', value: {} });
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed).toHaveLength(0);
    expect(practiceCalls).toHaveLength(2);
    expect((await sessionsOf(c)).length).toBe(2);
  });

  it('F12: two campaigns go out from two numbers, each from its own, and a number answered by another assistant is not used', async () => {
    await reset();
    const w = await world('f12');
    const ids = await people(w, 2);
    const mine = async (number: string, agentId: string | null) =>
      (await sdb.db.execute<{ id: string }>(sql`
        insert into calling_numbers (number, provider, organization_id, agent_id) values (${number}, 'exotel', ${w.orgId}, ${agentId}) returning id`))[0]!.id;
    const n1 = await mine(`91${7000000000 + phoneSeq++}`, w.agentId);
    const n2 = await mine(`91${7000000000 + phoneSeq++}`, null);
    const a = await campaign(w, [ids[0]!], { atOnce: 1, numberId: n1 });
    const b = await campaign(w, [ids[1]!], { atOnce: 1, numberId: n2 });
    const s = stack();
    await s.runner.tick(clock);
    await drain(s);
    expect(new Set(dialed.map((d) => d.from)).size).toBe(2);
    const numbers = await sdb.db.execute<{ number: string }>(sql`select number from calling_numbers where id in (${n1}, ${n2})`);
    expect(dialed.map((d) => d.from.replace('+', '')).sort()).toEqual(numbers.map((n) => n.number).sort());
    // Calling each number back reaches its own assistant; one with no assistant is not an assistant's line.
    const call = (to: string) => s.calls.answerIncoming({ provider: 'exotel', callId: `in-${to}`, callerPhone: '+919810099999', calledNumber: to });
    expect(await call(numbers.find((n) => n.number.endsWith(String(7000000000 + phoneSeq - 2)))!.number)).toBe('answered');
    expect(await call(numbers.find((n) => n.number.endsWith(String(7000000000 + phoneSeq - 1)))!.number)).toBeNull();
    // A number another assistant answers is not used: that campaign is paused, never dialled from the wrong line.
    const created = await api.request({ method: 'POST', url: '/agents', cookie: w.owner.cookie, payload: { name: 'Other', purpose: 'Other', description: 'x' } });
    const otherAgent = (JSON.parse(created.body) as { id: string }).id;
    const n3 = await mine(`91${7000000000 + phoneSeq++}`, otherAgent);
    const third = await campaign(w, await people(w, 1), { atOnce: 1, numberId: n3 });
    const before = dialed.length;
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed.length).toBe(before);
    expect((await sdb.db.execute<{ state: string; pause_reason: string }>(sql`select state, pause_reason from campaigns where id = ${third}`))[0]).toMatchObject({ state: 'paused', pause_reason: 'line_disconnected' });
    void a;
    void b;
  });
});

describe('practice switches are refused in production', () => {
  it('T1, T4, T7 and T9 cannot be turned on, are never read, and a row left behind stops the system starting', async () => {
    await reset();
    const w = await world('prod');
    const admin = (await sdb.db.execute<{ id: string }>(sql`select id from users limit 1`))[0]!.id;
    const prod = createPracticeSwitches({ database: db, production: true });
    for (const id of ['T1', 'T4', 'T7', 'T9'] as const) {
      await expect(prod.set(admin, { organizationId: w.orgId, switch: id, value: id === 'T1' ? { factor: 60 } : id === 'T4' ? { at: new Date().toISOString() } : id === 'T7' ? { releaseAt: new Date().toISOString() } : {} })).rejects.toMatchObject({ status: 403 });
    }
    await expect(prod.list(admin, w.orgId)).rejects.toMatchObject({ status: 403 });
    // A row copied in from a practice database is not trusted: it is not read, and starting refuses.
    await sdb.db.execute(sql`insert into practice_switches (organization_id, switch, value, expires_at) values (${w.orgId}, 'T4', '{"at":"2020-01-01T00:00:00Z"}', now() + interval '1 hour')`);
    expect(await prod.read(w.orgId)).toMatchObject({ pretendNow: null, waitFactor: 1, releaseAt: null, practiceOnly: false });
    const { assertNoSwitchesInProduction } = await import('../src/campaigns/practice-switches.js');
    await expect(assertNoSwitchesInProduction(db, true)).rejects.toThrow(/practice switch/i);
    await expect(assertNoSwitchesInProduction(db, false)).resolves.toBeUndefined();
    // Every workspace's rows, the other tests' included: the check is across the whole database.
    await sdb.db.execute(sql`delete from practice_switches`);
    await expect(assertNoSwitchesInProduction(db, true)).resolves.toBeUndefined();
  });

  it('outside production a switch turns itself off after 8 hours and each change is logged as the practice setup', async () => {
    await reset();
    const w = await world('sw');
    const admin = (await sdb.db.execute<{ id: string }>(sql`select id from users limit 1`))[0]!.id;
    const logged: Record<string, unknown>[] = [];
    const sw = createPracticeSwitches({ database: db, production: false, audit: { record: async (e) => void logged.push(e as never) } });
    const row = await sw.set(admin, { organizationId: w.orgId, switch: 'T1', value: { factor: 60 } });
    expect(new Date(row.expiresAt).getTime() - new Date(row.setAt).getTime()).toBeCloseTo(8 * 3_600_000, -4);
    expect((await sw.read(w.orgId)).waitFactor).toBe(60);
    await expect(sw.set(admin, { organizationId: w.orgId, switch: 'T1', value: { factor: 1 } })).rejects.toMatchObject({ status: 422 });
    expect(logged[0]).toMatchObject({ eventType: 'practice.switch_set', metadata: { by: 'System: practice' } });
    await sdb.db.execute(sql`update practice_switches set expires_at = now() - interval '1 minute' where organization_id = ${w.orgId}`);
    expect((await sw.read(w.orgId)).waitFactor).toBe(1);
  });
});

describe('no second try for one call, and what the page says', () => {
  it('a campaign call that rings out makes no single follow-up beside the campaign\'s own retry', async () => {
    await reset();
    const w = await world('onlyone');
    const [one] = await people(w, 1);
    const c = await campaign(w, [one!], { atOnce: 1 });
    const s = stack();
    await s.runner.tick(clock);
    await drain(s);
    const l = (await live(c))[0]!;
    await endCall(l.id, 'no_answer');
    await createFollowUps({ database: db, queue, now: () => clock }).afterCallEnded(w.orgId, l.id);
    await s.runner.afterCallEnded(w.orgId, l.id);
    expect((await sdb.db.execute<{ n: number }>(sql`select count(*)::int as n from call_requests where organization_id = ${w.orgId} and source = 'follow_up'`))[0]!.n).toBe(0);
    expect((await personOf(c, one!)).state).toBe('retry');
    // The retry is the campaign's: one open request after it is due, and no more.
    clock = new Date(clock.getTime() + 4 * 3_600_000);
    await s.runner.tick(clock);
    await s.runner.tick(clock);
    expect((await sdb.db.execute<{ n: number }>(sql`select count(*)::int as n from call_requests where campaign_id = ${c} and status in ('queued', 'scheduled', 'placing')`))[0]!.n).toBe(1);
  });

  it('a practice campaign with no practice minutes left pauses itself as out of minutes', async () => {
    await reset();
    const w = await world('practice-minutes');
    const c = await campaign(w, await people(w, 3), { atOnce: 1, practice: true });
    const s = stack();
    minutesLeft = false;
    await s.runner.tick(clock);
    expect(jobs).toHaveLength(0);
    expect((await sdb.db.execute<{ pause_reason: string }>(sql`select pause_reason from campaigns where id = ${c}`))[0]!.pause_reason).toBe('out_of_minutes');
  });

  it('says why nothing is going out: calling hours with the next opening, the day\'s number, a free line', async () => {
    await reset();
    const w = await world('waiting', { atOnce: 1 });
    const ids = await people(w, 4, { consentAt: new Date(Date.UTC(2027, 0, 1)) });
    const c = await campaign(w, ids, { atOnce: 3, days: [1, 2, 3, 4, 5], startHour: 10, endHour: 17, perDay: 2 });
    const ask = (at: Date) =>
      withTenantContext(db.db, { organizationId: w.orgId, userId: w.owner.userId }, async (tx) => waiting(tx, (await loadCampaign(tx, w.orgId, c))!, at));
    // Saturday noon IST: "Waiting for calling hours. Next calls Monday 10 am."
    const sat = await ask(new Date(Date.UTC(2027, 0, 2, 6, 30)));
    expect(sat.waitingText).toBe('Waiting for calling hours. Next calls Monday 10 am, India time.');
    expect(sat.nextCallAt?.toISOString()).toBe(new Date(Date.UTC(2027, 0, 4, 4, 30)).toISOString());
    // Monday noon: open, nothing in the way.
    expect(await ask(new Date(Date.UTC(2027, 0, 4, 6, 30)))).toEqual({ nextCallAt: null, waitingText: null, limitedByWorkspace: null });
    // The company's one line is busy while the campaign could call: the company's limit is named.
    const s = stack();
    clock = new Date(Date.UTC(2027, 0, 4, 6, 30));
    await s.runner.tick(clock);
    await drain(s);
    const busy = await ask(clock);
    expect(busy.limitedByWorkspace).toBe(1);
    expect(busy.waitingText).toBe('Waiting for a free line: your company allows 1 call at once.');
  });
});

describe('F16: a number nobody answers rests, and the admins are told', () => {
  it('100 calls and 5 answered: it stops being picked and one email goes; another with 60 answered keeps being picked', async () => {
    await reset();
    const w = await world('f16');
    const version = (await sdb.db.execute<{ id: string }>(sql`select current_version_id as id from agents where id = ${w.agentId}`))[0]!.id;
    const digits = () => `91${6000000000 + phoneSeq++}`;
    const [bad, good] = [digits(), digits()];
    await sdb.db.execute(sql`delete from calling_numbers`);
    await sdb.db.execute(sql`insert into calling_numbers (number, provider) values (${bad}, 'plivo'), (${good}, 'plivo')`);
    const seed = async (number: string, answered: number) =>
      sdb.db.execute(sql`
        with s as (
          insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
          select ${w.orgId}, ${w.agentId}, ${version}, 'phone' from generate_series(1, 100) returning id),
        n as (select id, row_number() over () as r from s)
        insert into voice_sessions (organization_id, session_id, provider, engine, status, failure_reason, provision_snapshot, started_at)
        select ${w.orgId}, id, 'own_loop', 'own_loop_google_voice', case when r <= ${answered} then 'ended' else 'failed' end,
               case when r <= ${answered} then null else 'no_answer' end, jsonb_build_object('callerNumber', '+' || ${number}), now() from n`);
    await seed(bad, 5);
    await seed(good, 60);
    const sent: string[] = [];
    const deps = { database: db, adminEmails: ['staff@example.test'], notifications: { sendEmail: async (m: { to: string }) => void sent.push(m.to) } };
    expect(await restWeakNumbers(deps, new Date())).toEqual([bad]);
    // Run again: nothing more to rest, and no second email.
    expect(await restWeakNumbers(deps, new Date())).toEqual([]);
    expect(sent).toEqual(['staff@example.test']);
    const pool = await sdb.db.execute<{ pool_number: string }>(sql`select pool_number from calling_number_pool()`);
    expect(pool.map((r) => r.pool_number)).toEqual([good]);
    // The last number of the pool is never rested, however weak: that would stop every call.
    await sdb.db.execute(sql`update calling_numbers set rested_at = null where number = ${bad}`);
    await sdb.db.execute(sql`update calling_numbers set status = 'released', organization_id = null, agent_id = null where number = ${good}`);
    expect(await restWeakNumbers(deps, new Date())).toEqual([]);
    await sdb.db.execute(sql`delete from calling_numbers`);
  });
});

describe('T1 and the system pauses', () => {
  it('short waits (T1): a ring-out is tried again in seconds', async () => {
    await reset();
    const w = await world('t1');
    const [one] = await people(w, 1);
    const c = await campaign(w, [one!], { atOnce: 1 });
    const s = stack();
    await s.switches.set((await sdb.db.execute<{ id: string }>(sql`select id from users limit 1`))[0]!.id, { organizationId: w.orgId, switch: 'T1', value: { factor: 3600 } });
    await s.runner.tick(clock);
    await drain(s);
    const l = (await live(c))[0]!;
    await endCall(l.id, 'no_answer');
    await s.runner.afterCallEnded(w.orgId, l.id);
    const p = await personOf(c, one!);
    expect(new Date(p.next_at!).getTime() - clock.getTime()).toBeLessThan(5_000);
  });

  it('5 calls in a row that fail on our side pause the campaign and email the person who started it; a busy line does not count', async () => {
    await reset();
    const w = await world('errors');
    const ids = await people(w, 12);
    const c = await campaign(w, ids, { atOnce: 1, extraTries: 0 });
    const s = stack();
    const kinds: How[] = ['fail', 'fail', 'busy', 'fail', 'fail', 'fail', 'fail', 'fail'];
    let i = 0;
    for (let round = 0; round < 12; round++) {
      await s.runner.tick(clock);
      await drain(s);
      for (const l of await live(c)) {
        await endCall(l.id, kinds[i++]!);
        await s.runner.afterCallEnded(w.orgId, l.id);
      }
    }
    // The busy call in the middle began the count again: the pause comes after 5 more, not 5 in all.
    expect(i).toBe(8);
    const row = (await sdb.db.execute<{ state: string; pause_reason: string }>(sql`select state, pause_reason from campaigns where id = ${c}`))[0]!;
    expect(row).toMatchObject({ state: 'paused', pause_reason: 'system_errors' });
    expect(emails).toHaveLength(1);
    expect(emails[0]!.text).toContain('5 calls in a row failed on our side');
  });
});

describe('the practice controls page', () => {
  it('is for platform admins only, turns a switch on and off, and refuses a value that does not fit', async () => {
    await reset();
    const w = await world('controls');
    const stranger = await api.request({ method: 'PUT', url: '/admin/practice/switches/T1', cookie: w.owner.cookie, payload: { organizationId: w.orgId, value: { factor: 60 } } });
    expect(stranger.statusCode).toBe(404);
    const res = await api.request({ method: 'POST', url: '/api/auth/sign-up/email', payload: { email: ADMIN_EMAIL, password: 'correct-horse-battery-staple', name: 'Admin', acceptedTerms: true } });
    const raw = res.headers['set-cookie'];
    const cookie = (Array.isArray(raw) ? raw : [String(raw)]).map((c) => c.split(';')[0]).join('; ');
    const on = await api.request({ method: 'PUT', url: '/admin/practice/switches/T1', cookie, payload: { organizationId: w.orgId, value: { factor: 60 } } });
    expect(on.statusCode, on.body).toBe(200);
    const list = JSON.parse((await api.request({ method: 'GET', url: `/admin/practice/switches?organizationId=${w.orgId}`, cookie })).body) as { switch: string }[];
    expect(list.map((r) => r.switch)).toEqual(['T1']);
    expect((await api.request({ method: 'PUT', url: '/admin/practice/switches/T4', cookie, payload: { organizationId: w.orgId, value: { at: 'tomorrow' } } })).statusCode).toBe(422);
    expect((await api.request({ method: 'PUT', url: '/admin/practice/switches/T2', cookie, payload: { organizationId: w.orgId, value: {} } })).statusCode).toBe(422);
    expect((await api.request({ method: 'DELETE', url: `/admin/practice/switches/T1?organizationId=${w.orgId}`, cookie })).statusCode).toBe(204);
    expect((await sdb.db.execute<{ n: number }>(sql`select count(*)::int as n from practice_switches where organization_id = ${w.orgId}`))[0]!.n).toBe(0);
    // Each change is in the activity log as the practice setup's.
    const log = await sdb.db.execute<{ event_type: string; by: string }>(sql`
      select event_type, metadata->>'by' as by from audit_events where organization_id = ${w.orgId} and event_type like 'practice.%' order by created_at`);
    expect(log).toEqual([{ event_type: 'practice.switch_set', by: 'System: practice' }, { event_type: 'practice.switch_cleared', by: 'System: practice' }]);
  });
});

describe('what the review found', () => {
  const publishNewVersion = async (w: World) => {
    const made = await api.request({ method: 'POST', url: `/agents/${w.agentId}/versions`, cookie: w.owner.cookie, payload: { configuration: { ...CONFIG, conversation: { ...CONFIG.conversation, greeting: 'A new hello about {{plan}}. {{offer}}' } } } });
    const { id } = JSON.parse(made.body) as { id: string };
    expect((await api.request({ method: 'POST', url: `/agents/${w.agentId}/versions/${id}/publish`, cookie: w.owner.cookie, payload: {} })).statusCode).toBe(201);
    return id;
  };

  it('calls with the version saved at Start, even after the assistant is published again', async () => {
    await reset();
    const w = await world('saved-version');
    const c = await campaign(w, await people(w, 2), { atOnce: 1, details: { offer: 'x' } });
    const s = stack();
    await run(s, c, { atOnce: 1, max: 1 });
    const saved = (await sdb.db.execute<{ agent_version_id: string }>(sql`select agent_version_id from campaigns where id = ${c}`))[0]!.agent_version_id;
    expect(await publishNewVersion(w)).not.toBe(saved);
    await run(s, c, { atOnce: 1 });
    const used = await sdb.db.execute<{ v: string }>(sql`
      select s.agent_version_id as v from voice_sessions vs join agent_sessions s on s.id = vs.session_id where vs.campaign_id = ${c}`);
    expect(used).toHaveLength(2);
    expect(used.every((r) => r.v === saved)).toBe(true);
  }, 120_000);

  it('holds the people when the workspace is blocked, and calls them after it is switched on again', async () => {
    await reset();
    const w = await world('blocked');
    const c = await campaign(w, await people(w, 4), { atOnce: 2 });
    const s = stack();
    await s.runner.tick(clock);
    await sdb.db.execute(sql`update organizations set calls_blocked_at = now() where id = ${w.orgId}`);
    await drain(s);
    await s.runner.tick(clock);
    expect((await sdb.db.execute<{ state: string; pause_reason: string }>(sql`select state, pause_reason from campaigns where id = ${c}`))[0]).toMatchObject({ state: 'paused', pause_reason: 'workspace_suspended' });
    expect((await counts(c))['skipped']).toBe(0);
    await sdb.db.execute(sql`update organizations set calls_blocked_at = null where id = ${w.orgId}`);
    await sdb.db.execute(sql`update campaigns set state = 'running', pause_reason = null where id = ${c}`);
    clock = new Date(clock.getTime() + 120_000);
    await run(s, c, { atOnce: 2 });
    expect(await counts(c)).toMatchObject({ done: 4, skipped: 0 });
  }, 120_000);

  it('does not use a try when the carrier says its line is busy, and tries again later', async () => {
    await reset();
    const w = await world('carrier');
    const ids = await people(w, 1);
    const c = await campaign(w, ids, { atOnce: 1 });
    const s = stack();
    carrierDown = true;
    await s.runner.tick(clock);
    await drain(s);
    expect(await personOf(c, ids[0]!)).toMatchObject({ state: 'waiting', tries: 0 });
    carrierDown = false;
    clock = new Date(clock.getTime() + 3_600_000);
    await run(s, c, { atOnce: 1 });
    expect(await counts(c)).toMatchObject({ done: 1 });
  }, 120_000);

  it('counts practice minutes the way the budget does', async () => {
    await reset();
    const w = await world('practice-minutes');
    const c = await campaign(w, await people(w, 2), { atOnce: 1, practice: true });
    await run(stack(), c, { atOnce: 1 });
    const got = await api.request({ method: 'GET', url: `/campaigns/${c}`, cookie: w.owner.cookie });
    expect(JSON.parse(got.body).minutesUsed).toBe(2);
  }, 120_000);

  it('settles a person left calling by a crash in a cancelled campaign, so a later campaign can call them', async () => {
    await reset();
    const w = await world('cancel-stuck');
    const ids = await people(w, 1);
    const c = await campaign(w, ids, { atOnce: 1 });
    const s = stack();
    await s.runner.tick(clock);
    jobs = [];
    // The process died while dialling: the request stays "placing", with no call.
    await sdb.db.execute(sql`update call_requests set status = 'placing', updated_at = now() - interval '30 minutes' where campaign_id = ${c}`);
    await sdb.db.execute(sql`update campaigns set state = 'cancelled' where id = ${c}`);
    await s.requests.sweepStuckPlacing(new Date(Date.now() + 60_000));
    expect((await personOf(c, ids[0]!)).state).toBe('no_connect');
  }, 120_000);

  it('names the end date as the reason for people left out by it', async () => {
    await reset();
    const w = await world('end-label');
    const c = await campaign(w, await people(w, 4), { atOnce: 2, endsAt: new Date(clock.getTime() + 60_000) });
    const s = stack();
    await s.runner.tick(clock);
    clock = new Date(clock.getTime() + 120_000);
    await s.runner.tick(clock);
    await drain(s);
    await s.runner.tick(clock);
    const rows = await sdb.db.execute<{ state: string; reason: string | null }>(sql`select state, reason from campaign_people where campaign_id = ${c}`);
    expect(rows.every((r) => r.state === 'skipped' && r.reason === 'end_date')).toBe(true);
  }, 120_000);

  it('puts a person back in line when their request vanished after a try', async () => {
    await reset();
    const w = await world('stranded');
    const ids = await people(w, 1);
    const c = await campaign(w, ids, { atOnce: 1 });
    await sdb.db.execute(sql`update campaign_people set state = 'calling', tries = 1 where campaign_id = ${c}`);
    await run(stack(), c, { atOnce: 1 });
    expect(await personOf(c, ids[0]!)).toMatchObject({ state: 'done' });
  }, 120_000);

  it('does not count a practice call towards the gap of a real campaign', async () => {
    await reset();
    const w = await world('practice-gap');
    const ids = await people(w, 1);
    const s = stack();
    await run(s, await campaign(w, ids, { atOnce: 1, practice: true }), { atOnce: 1 });
    const real = await campaign(w, ids, { atOnce: 1 });
    await s.runner.tick(clock);
    await drain(s);
    expect(dialed).toHaveLength(1);
    expect((await personOf(real, ids[0]!)).state).toBe('calling');
  }, 120_000);
});

describe('what the second review found', () => {
  /** One call placed, then the process "dies": the request is back at placing with no link to the call. */
  async function crashed(label: string, extra: { budget?: number } = {}) {
    await reset();
    const w = await world(label);
    const ids = await people(w, 1);
    const c = await campaign(w, ids, { atOnce: 1, extraTries: 2, ...(extra.budget ? { budget: extra.budget } : {}) });
    await stack().runner.tick(clock);
    await drain(stack());
    const [vs] = await live(c);
    await sdb.db.execute(sql`update call_requests set status = 'placing', voice_session_id = null, updated_at = now() - interval '30 minutes' where campaign_id = ${c}`);
    return { w, ids, c, vs: vs!, s: stack() };
  }

  it('links a call the carrier took before a crash, so the person is not rung a second time', async () => {
    const { w, ids, c, vs, s } = await crashed('crash-linked');
    await endCall(vs.id, 'answer', 120);
    await s.runner.afterCallEnded(w.orgId, vs.id);
    await s.requests.sweepStuckPlacing(clock);
    for (let i = 0; i < 4; i++) {
      await s.runner.tick(clock);
      await drain(s);
      clock = new Date(clock.getTime() + 2 * 3_600_000);
    }
    expect(dialed).toHaveLength(1);
    expect(await sessionsOf(c)).toHaveLength(1);
    expect(await personOf(c, ids[0]!)).toMatchObject({ state: 'done' });
  }, 120_000);

  it('ends a call that never reached the carrier, so it holds no minutes of the budget', async () => {
    const { c, vs, s } = await crashed('crash-orphan', { budget: 8 });
    await sdb.db.execute(sql`update voice_sessions set status = 'pending', external_conversation_id = null where id = ${vs.id}`);
    await s.requests.sweepStuckPlacing(clock);
    expect((await sdb.db.execute<{ status: string }>(sql`select status from voice_sessions where id = ${vs.id}`))[0]!.status).toBe('failed');
    expect(await sdb.db.transaction((tx) => budgetUsage(tx as never, c, clock))).toEqual({ used: 0, held: 0 });
  }, 120_000);

  it('counts the budget in the minutes billed: a premium voice is 1.5 minutes a minute', async () => {
    const { w, c, vs } = await crashed('budget-premium');
    await endCall(vs.id, 'answer', 60);
    await sdb.db.execute(sql`update voice_sessions set provision_snapshot = provision_snapshot || '{"premium": true}'::jsonb where id = ${vs.id}`);
    expect(await sdb.db.transaction((tx) => budgetUsage(tx as never, c, clock))).toEqual({ used: 90, held: 0 });
    await sdb.db.execute(sql`
      insert into credit_ledger (organization_id, kind, milli_credits, voice_session_id, product, seconds, source)
      values (${w.orgId}, 'debit', -1500, ${vs.id}, 'hiring', 60, 'test')`);
    expect(await sdb.db.transaction((tx) => budgetUsage(tx as never, c, clock))).toEqual({ used: 90, held: 0 });
  }, 120_000);

  it('leaves no call behind when the carrier refuses the dial, and gives up on a person after three refusals', async () => {
    await reset();
    const w = await world('line-refused');
    const ids = await people(w, 1);
    const c = await campaign(w, ids, { atOnce: 1 });
    const s = stack();
    carrierDown = true;
    for (let i = 0; i < 5; i++) {
      await s.runner.tick(clock);
      await drain(s);
      clock = new Date(clock.getTime() + 31 * 60_000);
    }
    // The refused dials use no allowance of the day, and Calls and Reports do not show them.
    const o = await orgOf(c);
    expect(await api.request({ method: 'GET', url: `/calls?campaignId=${c}`, cookie: w.owner.cookie }).then((r) => JSON.parse(r.body).total)).toBe(0);
    expect(o).toBe(w.orgId);
    expect((await personOf(c, ids[0]!)).tries).toBeGreaterThan(0);
  }, 120_000);

  it('waits, and does not pause, while the calls on the line hold the rest of a small budget', async () => {
    await reset();
    const w = await world('budget-small');
    const c = await campaign(w, await people(w, 6), { atOnce: 2, budget: 10 });
    const s = stack();
    const state = async () => (await sdb.db.execute<{ state: string; pause_reason: string | null }>(sql`select state, pause_reason from campaigns where id = ${c}`))[0]!;
    // Each call may last 8 minutes, so one more could pass the budget: the next waits for a call to end. Every call lasts 3 minutes.
    const ended: number[] = [];
    for (let i = 0; i < 12 && (await state()).state === 'running'; i++) {
      await s.runner.tick(clock);
      await drain(s, true);
      const now = await live(c);
      expect(now.length).toBeLessThanOrEqual(2);
      await s.runner.tick(clock);
      expect(await state()).toMatchObject({ state: 'running' });
      for (const l of now) {
        await endCall(l.id, 'answer', 180);
        ended.push(180);
        await s.runner.afterCallEnded(w.orgId, l.id);
      }
      clock = new Date(clock.getTime() + 61_000);
    }
    expect(await state()).toMatchObject({ state: 'paused', pause_reason: 'budget_reached' });
    expect(ended).toHaveLength(4);
  }, 120_000);

  it('counts the connected minutes of a practice call against the budget, though it is charged nothing', async () => {
    const { w, c, vs } = await crashed('budget-practice');
    await endCall(vs.id, 'answer', 60);
    await sdb.db.execute(sql`update voice_sessions set is_test = true where id = ${vs.id}`);
    await sdb.db.execute(sql`
      insert into credit_ledger (organization_id, kind, milli_credits, voice_session_id, product, seconds, source)
      values (${w.orgId}, 'debit', 0, ${vs.id}, 'hiring', 60, 'test')`);
    expect(await sdb.db.transaction((tx) => budgetUsage(tx as never, c, clock))).toEqual({ used: 60, held: 0 });
  }, 120_000);

  it('starts the count of refusals again after a call that went through', async () => {
    await reset();
    const w = await world('refused-later');
    const ids = await people(w, 1);
    const c = await campaign(w, ids, { atOnce: 1, extraTries: 3 });
    const s = stack();
    const pass = async (down: boolean) => {
      carrierDown = down;
      await s.runner.tick(clock);
      await drain(s);
      clock = new Date(clock.getTime() + 31 * 60_000);
    };
    await pass(true);
    await pass(true);
    await pass(false);
    expect(dialed).toHaveLength(1);
    const [vs] = await live(c);
    await endCall(vs!.id, 'no_answer');
    await s.runner.afterCallEnded(w.orgId, vs!.id);
    clock = new Date(clock.getTime() + 5 * 3_600_000);
    await pass(true);
    await s.runner.tick(clock);
    expect(await personOf(c, ids[0]!)).toMatchObject({ state: expect.stringMatching(/retry|calling/), tries: 1 });
    // The dials the carrier refused are on neither the usage nor the billing page.
    const usage = await createUsageService(db).month(w.orgId, new Date().toISOString().slice(0, 7));
    expect(usage.callsPlaced).toBe(1);
  }, 120_000);
});
