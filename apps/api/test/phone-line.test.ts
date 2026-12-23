/**
 * The phone line: the phone check by a call, limits on incoming calls, calls whose carrier callback never came,
 * and a carrier that did not take a dial. Real app, real Postgres, real RLS; the carrier is a fake.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql, withoutTenantContext } from '@platform/db';

import type { Env } from '../src/config.js';
import type { CallGate } from '../src/contacts/types.js';
import { ApiError } from '../src/errors.js';
import { createCallRequestsService } from '../src/integrations/call-requests.service.js';
import { createPhoneVerificationService } from '../src/organizations/phone-verification.service.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { createIncomingGuard } from '../src/telephony/incoming-limits.js';
import { sweepStuckCalls } from '../src/telephony/stuck-calls.js';
import type { CallJob } from '../src/jobs/queue.js';
import { AUDIT_SERVICE } from '../src/tokens.js';
import { JOBS_SERVICE } from '../src/tokens.more.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { publishedAgent, type AgentWorld } from './setup/agent-fixtures.js';
import { callableCandidate } from './setup/call-fixtures.js';
import { superDatabase } from './setup/fixtures.js';

let api: ApiHarness;
const superDb = superDatabase();
const sup = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => withoutTenantContext(superDb.db, (tx) => tx.execute<T>(query));

beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'test-key',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
    },
    createStubVoiceSessionAdapter(),
  );
}, 180_000);

afterAll(async () => {
  await superDb.close();
  await api?.close();
});

interface Org {
  owner: TestActor;
  orgId: string;
}
async function newOrg(label: string): Promise<Org> {
  const owner = await registerUser(api, label);
  return { owner, orgId: await createOrganization(api, owner, `${label} Co`) };
}
const mobile = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
const actorOf = (o: Org) => ({ organizationId: o.orgId, userId: o.owner.userId });

describe('the phone check by a call', () => {
  /** A phone line that reads out codes, remembered so the test can type them back. */
  function line(opts: { speaks?: boolean; configured?: boolean; fail?: Error; gate?: CallGate } = {}) {
    const calls: { to: string; code: string; id: string }[] = [];
    const telephony = {
      isConfigured: () => opts.configured ?? true,
      canSpeakCode: () => opts.speaks ?? true,
      placeCodeCall: async (to: string, code: string, id: string) => {
        if (opts.fail) throw opts.fail;
        calls.push({ to, code, id });
        return { callId: 'c', provider: 'plivo' as const, from: '+918000000001' };
      },
    };
    const grants: string[] = [];
    const service = createPhoneVerificationService({
      database: api.built.database,
      env: { BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret', VOICE_INTERNAL_TOKEN: 'voice-secret' },
      gate: opts.gate ?? { check: async () => ({ ok: true as const }) },
      telephony,
      credits: { grantSignup: async (id: string) => void grants.push(id) },
      audit: api.built.app.get(AUDIT_SERVICE),
    });
    return { service, calls, grants };
  }
  const state = async (orgId: string) => (await sup<{ company_phone: string | null; v: boolean }>(sql`select company_phone, company_phone_verified_at is not null as v from organizations where id = ${orgId}`))[0]!;
  const strictOrg = async (to: string, forwarded = '') =>
    (await sup<{ organization_id: string }>(sql`select organization_id from incoming_call_org(${to}, ${forwarded})`))[0]?.organization_id;

  it('rings the number, takes the code back once, grants the sign-up minutes once, and starts answering for the number', async () => {
    const o = await newOrg('pc-happy');
    const t = line();
    const phone = mobile();
    const started = await t.service.start(actorOf(o), `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`);
    expect(started.number).toBe(`+91${phone}`);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ to: `+91${phone}` });
    expect(t.calls[0]!.code).toMatch(/^\d{6}$/);
    // Only a keyed hash is kept.
    const [row] = await sup<{ code_hash: string }>(sql`select code_hash from phone_verifications where organization_id = ${o.orgId}`);
    expect(row!.code_hash).not.toContain(t.calls[0]!.code);

    expect(await t.service.state(o.orgId)).toMatchObject({ verified: false, pending: { number: `+91${phone}`, triesLeft: 5 }, canCall: true });
    // Until proven, a production line ignores the number.
    await sup(sql`update organizations set company_phone = ${`91${phone}`} where id = ${o.orgId}`);
    expect(await strictOrg(`91${phone}`)).toBeUndefined();

    const wrong = t.calls[0]!.code === '000000' ? '111111' : '000000';
    await expect(t.service.confirm(actorOf(o), wrong)).rejects.toMatchObject({ fields: [{ field: 'code', message: expect.stringContaining('4 tries left') }] });
    expect(t.grants).toEqual([]);
    expect(await t.service.confirm(actorOf(o), t.calls[0]!.code)).toEqual({ number: `+91${phone}`, verified: true });
    expect(t.grants).toEqual([o.orgId]);
    expect(await state(o.orgId)).toMatchObject({ company_phone: `91${phone}`, v: true });
    expect(await strictOrg(`91${phone}`)).toBe(o.orgId);
    expect(await strictOrg('918000000001', `91${phone}`)).toBe(o.orgId);
    // The code works once.
    await expect(t.service.confirm(actorOf(o), t.calls[0]!.code)).rejects.toMatchObject({ status: 422 });
    expect(t.grants).toHaveLength(1);
    expect(await t.service.state(o.orgId)).toMatchObject({ number: `+91${phone}`, verified: true, pending: null });
  });

  it('ends after 5 wrong codes and after 10 minutes', async () => {
    const o = await newOrg('pc-tries');
    const t = line();
    await t.service.start(actorOf(o), mobile());
    const wrong = t.calls[0]!.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await expect(t.service.confirm(actorOf(o), wrong)).rejects.toMatchObject({ status: 422 });
    await expect(t.service.confirm(actorOf(o), t.calls[0]!.code)).rejects.toMatchObject({ fields: [{ message: expect.stringContaining('no code waiting') }] });
    expect((await t.service.state(o.orgId)).pending).toBeNull();

    await t.service.start(actorOf(o), mobile());
    await sup(sql`update phone_verifications set expires_at = now() - interval '1 second' where organization_id = ${o.orgId} and closed_at is null`);
    await expect(t.service.confirm(actorOf(o), t.calls[1]!.code)).rejects.toMatchObject({ status: 422 });
    expect(await state(o.orgId)).toMatchObject({ v: false });
  });

  it('never gives a number one company proved to another, and clears an unproven claim when its owner proves it', async () => {
    const a = await newOrg('pc-owner-a');
    const b = await newOrg('pc-owner-b');
    const c = await newOrg('pc-owner-c');
    const t = line();
    const phone = mobile();
    // C set the number earlier, never proved it.
    await sup(sql`update organizations set company_phone = ${`91${phone}`} where id = ${c.orgId}`);
    await t.service.start(actorOf(a), phone);
    await t.service.confirm(actorOf(a), t.calls[0]!.code);
    expect(await state(c.orgId)).toMatchObject({ company_phone: null, v: false });
    expect(await state(a.orgId)).toMatchObject({ company_phone: `91${phone}`, v: true });
    // B cannot ring or claim it now.
    await expect(t.service.start(actorOf(b), phone)).rejects.toMatchObject({ code: 'conflict' });
    expect(t.calls).toHaveLength(1);
    // Nor by saving it in settings.
    const put = await api.request({ method: 'PUT', url: '/organization/settings', cookie: b.owner.cookie, payload: { companyNumber: `+91${phone}` } });
    expect(put.statusCode).toBe(409);
  });

  it('a changed number needs a new proof', async () => {
    const o = await newOrg('pc-change');
    const t = line();
    const phone = mobile();
    await t.service.start(actorOf(o), phone);
    await t.service.confirm(actorOf(o), t.calls[0]!.code);
    await sup(sql`update organizations set company_phone = ${`91${mobile()}`} where id = ${o.orgId}`);
    expect((await state(o.orgId)).v).toBe(false);
    await sup(sql`update organizations set company_phone = null where id = ${o.orgId}`);
    expect((await state(o.orgId)).v).toBe(false);
  });

  it('limits calls to 3 a day per number and 5 a day per workspace, and refuses what it must not call', async () => {
    const t = line();
    const phone = mobile();
    const orgs = [await newOrg('pc-lim-1'), await newOrg('pc-lim-2'), await newOrg('pc-lim-3'), await newOrg('pc-lim-4')];
    for (const o of orgs.slice(0, 3)) await t.service.start(actorOf(o), phone);
    await expect(t.service.start(actorOf(orgs[3]!), phone)).rejects.toMatchObject({ code: 'rate_limited' });
    expect(t.calls).toHaveLength(3);

    const w = await newOrg('pc-lim-ws');
    for (let i = 0; i < 5; i++) await t.service.start(actorOf(w), mobile());
    await expect(t.service.start(actorOf(w), mobile())).rejects.toMatchObject({ code: 'rate_limited' });

    const x = await newOrg('pc-lim-refuse');
    const before = t.calls.length;
    await expect(t.service.start(actorOf(x), '+14155550123')).rejects.toMatchObject({ status: 422 });
    await expect(t.service.start(actorOf(x), '12345')).rejects.toMatchObject({ status: 422 });
    const blocked = mobile();
    await sup(sql`insert into platform_blocked_numbers (phone, reason) values (${`+91${blocked}`}, 'test')`);
    await expect(t.service.start(actorOf(x), blocked)).rejects.toMatchObject({ status: 422 });
    // Another workspace's opt-out holds too: this workspace's gate cannot see it.
    const other = await newOrg('pc-lim-optout');
    const stopped = mobile();
    await sup(sql`insert into suppressions (organization_id, phone, source) values (${other.orgId}, ${`+91${stopped}`}, 'added_by_team')`);
    // Each such refusal uses up a check, so nobody can look up who asked not to be called.
    for (let i = 0; i < 5; i++) await expect(t.service.start(actorOf(x), i % 2 ? blocked : stopped)).rejects.toMatchObject({ status: i < 4 ? 422 : 429 });
    await sup(sql`update organizations set calls_blocked_at = now() where id = ${x.orgId}`);
    await expect(t.service.start(actorOf(x), mobile())).rejects.toMatchObject({ status: 403 });
    expect(t.calls).toHaveLength(before);
  });

  it('does not ring a number the call gate refuses (calling hours, opt-out)', async () => {
    const o = await newOrg('pc-gate');
    const gate: CallGate = { check: async () => ({ ok: false, reason: 'outside_calling_hours', message: 'Calls go out 9 am to 8 pm.', until: new Date(Date.now() + 3_600_000) }) };
    const t = line({ gate });
    await expect(t.service.start(actorOf(o), mobile())).rejects.toMatchObject({ status: 409 });
    expect(t.calls).toHaveLength(0);
    const [n] = await sup<{ n: number }>(sql`select count(*)::int as n from phone_verifications where organization_id = ${o.orgId}`);
    expect(n!.n).toBe(0);
  });

  it('holds the 5 tries under parallel guesses, and takes a right code once', async () => {
    const o = await newOrg('pc-parallel');
    const t = line();
    await t.service.start(actorOf(o), mobile());
    const right = t.calls[0]!.code;
    const wrong = (i: number) => String((Number(right) + 1 + i) % 1_000_000).padStart(6, '0');
    const results = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => t.service.confirm(actorOf(o), wrong(i))));
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    const [row] = await sup<{ attempts: number }>(sql`select attempts from phone_verifications where organization_id = ${o.orgId}`);
    expect(row!.attempts).toBe(5);

    await t.service.start(actorOf(o), mobile());
    const again = t.calls[1]!.code;
    const both = await Promise.allSettled([t.service.confirm(actorOf(o), again), t.service.confirm(actorOf(o), again)]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(t.grants).toHaveLength(1);
  });

  it('keeps the workspace daily limit under parallel starts to different numbers', async () => {
    const o = await newOrg('pc-par-start');
    const t = line();
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => t.service.start(actorOf(o), mobile())));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    expect(t.calls).toHaveLength(5);
  });

  it('says plainly when no line is connected or the line cannot read a code, and a failed dial uses up nothing', async () => {
    const o = await newOrg('pc-noline');
    await expect(line({ configured: false }).service.start(actorOf(o), mobile())).rejects.toMatchObject({ code: 'service_unavailable', message: expect.stringContaining('No phone line is connected') });
    await expect(line({ speaks: false }).service.start(actorOf(o), mobile())).rejects.toMatchObject({ code: 'service_unavailable', message: expect.stringContaining('can’t read out a code') });
    const t = line({ fail: new Error('carrier down') });
    await expect(t.service.start(actorOf(o), mobile())).rejects.toMatchObject({ code: 'service_unavailable' });
    const [n] = await sup<{ n: number }>(sql`select count(*)::int as n from phone_verifications where organization_id = ${o.orgId}`);
    expect(n!.n).toBe(0);
  });

  it('answers through the routes: the line is not connected here, and a code needs a call first', async () => {
    const o = await newOrg('pc-routes');
    const start = await api.request({ method: 'POST', url: '/organization/phone-verification', cookie: o.owner.cookie, payload: { phone: mobile() } });
    expect(start.statusCode).toBe(503);
    expect(JSON.parse(start.body).message).toContain('No phone line is connected');
    const get = await api.request({ method: 'GET', url: '/organization/phone-verification', cookie: o.owner.cookie });
    expect(get.statusCode).toBe(200);
    expect(JSON.parse(get.body)).toEqual({ number: null, verified: false, pending: null, canCall: false });
    const confirm = await api.request({ method: 'POST', url: '/organization/phone-verification/confirm', cookie: o.owner.cookie, payload: { code: '123456' } });
    expect(confirm.statusCode).toBe(422);
    const bad = await api.request({ method: 'POST', url: '/organization/phone-verification/confirm', cookie: o.owner.cookie, payload: { code: '12' } });
    expect(bad.statusCode).toBe(422);
    const anon = await api.request({ method: 'GET', url: '/organization/phone-verification' });
    expect(anon.statusCode).toBe(401);
  });
});

describe('limits on incoming calls', () => {
  it('lets a caller ring a company a few times an hour and the company a few hundred a day, per company', async () => {
    const a = await newOrg('in-lim-a');
    const b = await newOrg('in-lim-b');
    const numA = `91${mobile()}`;
    const numB = `91${mobile()}`;
    await sup(sql`update organizations set company_phone = ${numA} where id = ${a.orgId}`);
    await sup(sql`update organizations set company_phone = ${numB} where id = ${b.orgId}`);
    const guard = createIncomingGuard(api.built.database, { perCallerHour: 2, perCompanyDay: 4 });
    const ring = (to: string, from: string) => guard.allow({ from, to: `+${to}` });
    const caller = `+91${mobile()}`;
    expect(await ring(numA, caller)).toBe(true);
    expect(await ring(numA, caller)).toBe(true);
    expect(await ring(numA, caller)).toBe(false);
    // Another company is not affected by that caller.
    expect(await ring(numB, caller)).toBe(true);
    // A caller who was held back is let in again an hour later.
    await sup(sql`update incoming_call_attempts set created_at = now() - interval '61 minutes' where organization_id = ${a.orgId}`);
    expect(await ring(numA, caller)).toBe(true);
    // The company's day: 4 calls in all.
    expect(await ring(numA, `+91${mobile()}`)).toBe(true);
    expect(await ring(numA, `+91${mobile()}`)).toBe(false);
    // A caller we cannot tie to a company opens no call, and is not counted.
    expect(await ring('918000000099', `+91${mobile()}`)).toBe(true);
    const [n] = await sup<{ n: number }>(sql`select count(*)::int as n from incoming_call_attempts where organization_id = ${a.orgId}`);
    expect(n!.n).toBe(4);
  });

  it('counts a candidate who rings back on a shared number against their own company', async () => {
    const w = await publishedAgent(api, 'in-lim-cand');
    const { candidateId, phone } = await callableCandidate(api, w.owner);
    // A call we made to them that was not answered: the shared number then knows who they are.
    const [s] = await sup<{ id: string }>(sql`
      insert into agent_sessions (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
      values (${w.organizationId}, ${w.agentId}, ${w.versionId}, 'phone', ${w.owner.userId}) returning id`);
    await sup(sql`insert into voice_sessions (organization_id, session_id, provider, status, failure_reason, candidate_id)
      values (${w.organizationId}, ${s!.id}, 'own_loop', 'failed', 'no_answer', ${candidateId})`);
    const guard = createIncomingGuard(api.built.database, { perCallerHour: 1, perCompanyDay: 10 });
    expect(await guard.allow({ from: `+91${phone}`, to: '+918000000001' })).toBe(true);
    expect(await guard.allow({ from: `+91${phone}`, to: '+918000000001' })).toBe(false);
  });
});

describe('calls whose carrier callback never came', () => {
  /** A phone call that started `minutes` ago and is still marked live. */
  async function liveCall(w: AgentWorld, callId: string, minutes: number) {
    const [s] = await sup<{ id: string }>(sql`
      insert into agent_sessions (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
      values (${w.organizationId}, ${w.agentId}, ${w.versionId}, 'phone', ${w.owner.userId}) returning id`);
    const [vs] = await sup<{ id: string }>(sql`
      insert into voice_sessions (organization_id, session_id, provider, engine, status, external_conversation_id, started_at, provision_snapshot)
      values (${w.organizationId}, ${s!.id}, 'own_loop', 'own_loop_google_voice', 'active', ${callId}, now() - make_interval(mins => ${minutes}), '{"phoneProvider":"plivo"}'::jsonb)
      returning id`);
    return vs!.id;
  }
  const row = async (id: string) => (await sup<{ status: string; failure_reason: string | null; duration_seconds: number | null }>(sql`select status, failure_reason, duration_seconds from voice_sessions where id = ${id}`))[0]!;

  function rig(outcomes: Record<string, { final: boolean; failureReason: 'no_answer' | 'busy' | 'network' | null; durationSeconds: number | null }>) {
    const asked: string[] = [];
    const settled: { id: string; figure?: unknown }[] = [];
    const ended: string[] = [];
    const carrier = {
      getCallOutcome: async (callId: string) => {
        asked.push(callId);
        const o = outcomes[callId];
        if (!o) throw new Error('unknown call');
        return { ...o, priceInr: null };
      },
    };
    const onCallEnded = async (_org: string, id: string) => void ended.push(id);
    const ownLoop = createOwnLoopService(
      api.built.database,
      {} as Env,
      { recordCallCost: async () => {} },
      carrier,
      onCallEnded,
      null,
      null,
      null,
      { settle: async (_org: string, id: string, figure?: unknown) => void settled.push({ id, figure }) },
    );
    const sweep = () => sweepStuckCalls({ database: api.built.database, carrier, ownLoop, onCallEnded });
    return { sweep, asked, settled, ended };
  }

  it('asks the carrier, records why the call ended, settles the minutes and fires the end event once', async () => {
    const o = await publishedAgent(api, 'stuck');
    const tag = Math.floor(Math.random() * 1e9);
    const unanswered = await liveCall(o, `stuck-a-${tag}`, 20);
    const connected = await liveCall(o, `stuck-b-${tag}`, 20);
    const live = await liveCall(o, `stuck-c-${tag}`, 20);
    const fresh = await liveCall(o, `stuck-d-${tag}`, 3);
    const t = rig({
      [`stuck-a-${tag}`]: { final: true, failureReason: 'no_answer', durationSeconds: 0 },
      [`stuck-b-${tag}`]: { final: true, failureReason: null, durationSeconds: 95 },
      [`stuck-c-${tag}`]: { final: false, failureReason: null, durationSeconds: null },
    });
    expect(await t.sweep()).toBe(2);
    expect(await row(unanswered)).toMatchObject({ status: 'failed', failure_reason: 'no_answer' });
    // Connected, but the voice service never sent its result: ended, with the reason, minutes from the carrier.
    expect(await row(connected)).toMatchObject({ status: 'ended', failure_reason: 'engine_error', duration_seconds: 95 });
    expect((await row(live)).status).toBe('active');
    expect((await row(fresh)).status).toBe('active');
    expect(t.asked).not.toContain(`stuck-d-${tag}`);
    expect(t.ended.sort()).toEqual([unanswered, connected].sort());
    expect(t.settled.map((s) => s.id).sort()).toEqual([unanswered, connected].sort());
    expect(t.settled.find((s) => s.id === connected)!.figure).toEqual({ source: 'carrier', seconds: 95 });

    // A campaign's practice call whose result was lost ends too, with no carrier asked: it would hold its place for ever.
    const campaign = (await sup<{ id: string }>(sql`
      insert into campaigns (organization_id, name, agent_id, state, is_test, created_by_user_id)
      select organization_id, 'Lost practice call', id, 'paused', true, ${o.owner.userId} from agents where id = ${o.agentId} returning id`))[0]!.id;
    const practice = await liveCall(o, `test-lost-${tag}`, 20);
    await sup(sql`update voice_sessions set is_test = true, campaign_id = ${campaign} where id = ${practice}`);
    expect(await t.sweep()).toBe(1);
    expect(await row(practice)).toMatchObject({ status: 'ended', failure_reason: 'engine_error' });
    expect(t.asked).not.toContain(`test-lost-${tag}`);
    expect(t.ended.pop()).toBe(practice);

    // Again: nothing more to do for the two that ended, and the live one is still left alone.
    expect(await t.sweep()).toBe(0);
    expect(t.ended).toHaveLength(2);
  });
});

describe('a carrier that did not take the dial', () => {
  const enqueued: { job: CallJob; startAfter?: Date }[] = [];
  const queue = { enqueueCall: async (job: CallJob, startAfter?: Date) => void enqueued.push({ job, ...(startAfter ? { startAfter } : {}) }) };

  async function requested(throwWith: Error) {
    const w = await publishedAgent(api, 'retry');
    const o = { orgId: w.organizationId, owner: w.owner };
    const { jobId, candidateId } = await callableCandidate(api, w.owner);
    await sup(sql`update jobs set agent_id = ${w.agentId} where id = ${jobId}`);
    const voice = { startOutboundPhoneCall: vi.fn(async () => { throw throwWith; }) };
    const service = createCallRequestsService({
      database: api.built.database,
      voice: voice as never,
      jobs: api.built.app.get(JOBS_SERVICE),
      queue,
      now: () => new Date(),
    });
    const id = (await sup<{ id: string }>(sql`
      insert into call_requests (organization_id, job_id, candidate_id, source, status, requested_by_user_id)
      values (${o.orgId}, ${jobId}, ${candidateId}, 'dashboard', 'queued', ${o.owner.userId}) returning id`))[0]!.id;
    const place = () => service.place({ organizationId: o.orgId, userId: o.owner.userId, callRequestId: id });
    const read = async () => (await sup<{ status: string; reason: string | null; dial_tries: number }>(sql`select status, reason, dial_tries from call_requests where id = ${id}`))[0]!;
    return { place, read, voice, id };
  }

  it('waits with growing gaps and gives up after 3 tries with phone_line_unavailable', async () => {
    const t = await requested(new ApiError('phone_line_unavailable', 'busy'));
    const mine = () => enqueued.filter((e) => e.job.callRequestId === t.id);
    await t.place();
    expect(await t.read()).toMatchObject({ status: 'scheduled', dial_tries: 1 });
    const first = mine()[0]!.startAfter!.getTime() - Date.now();
    expect(first).toBeGreaterThan(60_000);
    await t.place();
    expect(await t.read()).toMatchObject({ status: 'scheduled', dial_tries: 2 });
    expect(mine()[1]!.startAfter!.getTime() - Date.now()).toBeGreaterThan(first);
    await t.place();
    expect(await t.read()).toMatchObject({ status: 'failed', reason: 'phone_line_unavailable', dial_tries: 3 });
    expect(mine()).toHaveLength(2);
    expect(t.voice.startOutboundPhoneCall).toHaveBeenCalledTimes(3);
  });

  it('does not retry an unclear carrier error, which may have rung', async () => {
    const t = await requested(new Error('Plivo could not place the call: HTTP 502'));
    await t.place();
    expect(await t.read()).toMatchObject({ status: 'failed', reason: 'internal', dial_tries: 0 });
    expect(enqueued.filter((e) => e.job.callRequestId === t.id)).toHaveLength(0);
  });
});

describe('"End" on a live call', () => {
  it('hangs up at the carrier through the real app, then closes the record', async () => {
    const hits: { url: string; method: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      hits.push({ url: String(url), method: init?.method ?? 'GET' });
      return new Response(null, { status: 204 });
    });
    const line = await startApi(
      {
        ELEVENLABS_ENABLED: 'true',
        ELEVENLABS_API_KEY: 'test-key',
        ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
        TELEPHONY_PROVIDERS: 'plivo',
        PLIVO_AUTH_ID: 'MA1',
        PLIVO_AUTH_TOKEN: 'tok',
        PLIVO_PHONE_NUMBERS: '+918000000001',
        VOICE_INTERNAL_TOKEN: 'secret',
      },
      createStubVoiceSessionAdapter(),
    );
    try {
      const w = await publishedAgent(line, 'end-call');
      const [s] = await sup<{ id: string }>(sql`
        insert into agent_sessions (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
        values (${w.organizationId}, ${w.agentId}, ${w.versionId}, 'phone', ${w.owner.userId}) returning id`);
      const [vs] = await sup<{ id: string }>(sql`
        insert into voice_sessions (organization_id, session_id, provider, engine, status, external_conversation_id, started_at, provision_snapshot)
        values (${w.organizationId}, ${s!.id}, 'own_loop', 'own_loop_google_voice', 'active', 'live-call-1', now(), '{"phoneProvider":"plivo"}'::jsonb)
        returning id`);
      const end = await line.request({ method: 'POST', url: `/agents/${w.agentId}/voice-sessions/${vs!.id}/end`, cookie: w.owner.cookie });
      expect(end.statusCode, end.body).toBe(200);
      expect(hits).toContainEqual({ url: 'https://api.plivo.com/v1/Account/MA1/Call/live-call-1/', method: 'DELETE' });
      const [row] = await sup<{ status: string }>(sql`select status from voice_sessions where id = ${vs!.id}`);
      expect(row!.status).toBe('ended');
    } finally {
      vi.unstubAllGlobals();
      await line.close();
    }
  });
});
