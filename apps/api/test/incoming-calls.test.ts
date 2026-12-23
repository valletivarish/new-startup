/**
 * Incoming calls (platform plan 1b / 1c).
 *
 *   - matching: a candidate with a missed call who rings a shared number gets that job's screening;
 *     an unknown caller, or one already screened, does not; a number assigned to a company keeps
 *     every call on it inside that company
 *   - an incoming call is answered at any hour (calling hours only stop calls we dial)
 *   - the Plivo answer webhook and the Exotel Voicebot URL, on a fake line
 */

import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, type Database } from '@platform/db';

import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { createOwnLoopService, type IncomingCall } from '../src/providers/own-loop/own-loop.service.js';
import { PlivoWebhookController, UNKNOWN_CALLER } from '../src/telephony/plivo-webhook.controller.js';
import { createIncomingGuard, TOO_MANY_CALLS_LINE, type IncomingGuard } from '../src/telephony/incoming-limits.js';
import { ExotelWebhookController } from '../src/telephony/exotel-webhook.controller.js';
import type { Env } from '../src/config.js';
import { ENV } from '../src/tokens.js';
import { VOICE_SESSION_SERVICE } from '../src/tokens.more.js';
import { startApi, type ApiHarness } from './setup/api-harness.js';
import { publishedAgent, type AgentWorld } from './setup/agent-fixtures.js';
import { callableCandidate } from './setup/call-fixtures.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

let api: ApiHarness;
let superDb: Database;
let appDb: Database;

beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'stub',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      CALLING_HOURS_ENFORCED: 'true',
    },
    createStubVoiceSessionAdapter(),
  );
  superDb = superDatabase();
  appDb = appDatabase();
}, 180_000);

afterAll(async () => {
  await superDb?.close();
  await appDb?.close();
  await api?.close();
});

const mobile = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
const SHARED = '+918000000001';

/** A job on the world's agent with one candidate at `phone`; optionally a past call of `status`. */
async function candidate(world: AgentWorld, phone: string, past?: { status: string; reason?: string }) {
  const job = await superDb.db.execute<{ id: string }>(sql`
    insert into jobs (organization_id, title, agent_id, created_by_user_id)
    values (${world.organizationId}, 'Telecaller', ${world.agentId}, ${world.owner.userId}) returning id`);
  const jobId = job[0]!.id;
  const cand = await superDb.db.execute<{ id: string }>(sql`
    insert into candidates (organization_id, job_id, full_name, phone)
    values (${world.organizationId}, ${jobId}, 'Ravi', ${phone}) returning id`);
  const candidateId = cand[0]!.id;
  if (past) {
    const session = await superDb.db.execute<{ id: string }>(sql`
      insert into agent_sessions (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
      values (${world.organizationId}, ${world.agentId}, ${world.versionId}, 'phone', ${world.owner.userId}) returning id`);
    await superDb.db.execute(sql`
      insert into voice_sessions (organization_id, session_id, provider, status, failure_reason, job_id, candidate_id)
      values (${world.organizationId}, ${session[0]!.id}, 'own_loop', ${past.status}, ${past.reason ?? null},
              ${jobId}, ${candidateId})`);
  }
  return { jobId, candidateId };
}

/** The own-loop service with a recording stand-in for the voice session service. */
function service() {
  const started: { organizationId: string; jobId: string; candidateId: string; inbound: unknown }[] = [];
  const voice = {
    startOutboundPhoneCall: async (
      actor: { organizationId: string },
      _agentId: string,
      o: { jobId: string; candidateId: string; inbound?: unknown },
    ) => {
      started.push({ organizationId: actor.organizationId, jobId: o.jobId, candidateId: o.candidateId, inbound: o.inbound });
      return { voiceSessionId: randomUUID() } as never;
    },
  };
  const env = api.built.app.get<Env>(ENV);
  const loop = createOwnLoopService(appDb, env, { recordCallCost: async () => {} }, null, undefined, { voice });
  return { loop, started };
}

const call = (from: string, to = SHARED): IncomingCall => ({
  provider: 'plivo',
  callId: `call-${randomUUID()}`,
  from: `+91${from}`,
  to,
});

describe('who is calling', () => {
  it('a candidate with a missed call who rings a shared number gets that job’s screening', async () => {
    const world = await publishedAgent(api, 'in-known');
    const phone = mobile();
    const c = await candidate(world, phone, { status: 'failed', reason: 'no_answer' });
    const { loop, started } = service();
    const incoming = call(phone);
    expect(await loop.answerIncomingCall(incoming)).toBe('screen');
    expect(started).toEqual([
      {
        organizationId: world.organizationId,
        jobId: c.jobId,
        candidateId: c.candidateId,
        inbound: { callId: incoming.callId, provider: 'plivo', calledNumber: SHARED, answeredNumber: SHARED },
      },
    ]);
  });

  it('an unknown caller, or one already screened, hears the short message', async () => {
    const world = await publishedAgent(api, 'in-unknown');
    const done = mobile();
    await candidate(world, done, { status: 'ended' });
    const { loop, started } = service();
    expect(await loop.answerIncomingCall(call(mobile()))).toBe('unknown');
    expect(await loop.answerIncomingCall(call(done))).toBe('unknown');
    expect(await loop.answerIncomingCall({ ...call(done), from: 'anonymous' })).toBe('unknown');
    expect(started).toEqual([]);
  });

  it('on a shared number, someone we never called is unknown even if they applied', async () => {
    const world = await publishedAgent(api, 'in-never');
    const phone = mobile();
    await candidate(world, phone);
    const { loop } = service();
    expect(await loop.answerIncomingCall(call(phone))).toBe('unknown');
  });

  it('a number assigned to a company keeps every call on it in that company', async () => {
    const a = await publishedAgent(api, 'in-fwd-a');
    const b = await publishedAgent(api, 'in-fwd-b');
    const phone = mobile();
    // Company A called this person most recently; B has them as a new applicant.
    await candidate(a, phone, { status: 'failed', reason: 'busy' });
    const inB = await candidate(b, phone);
    const assigned = `9180${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    await superDb.db.execute(sql`insert into inbound_numbers (number, organization_id) values (${assigned}, ${b.organizationId})`);

    const { loop, started } = service();
    expect(await loop.answerIncomingCall(call(phone, `+${assigned}`))).toBe('screen');
    expect(started[0]).toMatchObject({ organizationId: b.organizationId, candidateId: inB.candidateId });

    // Someone only company A knows, ringing B's number, stays unknown.
    const onlyA = mobile();
    await candidate(a, onlyA, { status: 'failed', reason: 'no_answer' });
    expect(await loop.answerIncomingCall(call(onlyA, `+${assigned}`))).toBe('unknown');
  });

  it('the assigned number shows in the company’s settings', async () => {
    const world = await publishedAgent(api, 'in-settings');
    const before = await api.request({ method: 'GET', url: '/organization/settings', cookie: world.owner.cookie });
    expect(JSON.parse(before.body)).toMatchObject({ incomingNumber: null, companyNumber: null });
    const assigned = `9181${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    await superDb.db.execute(sql`insert into inbound_numbers (number, organization_id) values (${assigned}, ${world.organizationId})`);
    const after = await api.request({ method: 'GET', url: '/organization/settings', cookie: world.owner.cookie });
    expect(JSON.parse(after.body)).toMatchObject({ incomingNumber: `+${assigned}` });
  });
});

describe('the company’s own number', () => {
  const companyPhone = () => `9180${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

  it('is saved in any Indian form, cleared, and never shared by two companies', async () => {
    const a = await publishedAgent(api, 'in-own-a');
    const b = await publishedAgent(api, 'in-own-b');
    const put = (cookie: string, companyNumber: unknown) =>
      api.request({ method: 'PUT', url: '/organization/settings', cookie, payload: { companyNumber } });
    const digits = companyPhone();
    const local = `0${digits.slice(2, 4)} ${digits.slice(4, 8)} ${digits.slice(8)}`; // 080 4123 4567
    const saved = await put(a.owner.cookie, local);
    expect(saved.statusCode).toBe(200);
    expect(JSON.parse(saved.body)).toMatchObject({ companyNumber: `+${digits}` });
    expect((await put(b.owner.cookie, `+${digits}`)).statusCode).toBe(409);
    expect((await put(a.owner.cookie, '12')).statusCode).toBe(422);
    expect(JSON.parse((await put(a.owner.cookie, null)).body)).toMatchObject({ companyNumber: null });
  });

  it('a call forwarded from it, or dialled to it, belongs to that company and is recorded with it', async () => {
    const a = await publishedAgent(api, 'in-own-call-a');
    const b = await publishedAgent(api, 'in-own-call-b');
    const phone = mobile();
    await candidate(a, phone, { status: 'failed', reason: 'no_answer' });
    const inB = await candidate(b, phone);
    const own = companyPhone();
    await superDb.db.execute(sql`update organizations set company_phone = ${own} where id = ${b.organizationId}`);

    const { loop, started } = service();
    // Forwarded to a shared number, the carrier passing on the number they dialled.
    expect(await loop.answerIncomingCall({ ...call(phone), forwardedFrom: `0${own.slice(2)}` })).toBe('screen');
    // Handed to us with the company's own number as the dialled number.
    expect(await loop.answerIncomingCall(call(phone, `+${own}`))).toBe('screen');
    for (const s of started) {
      expect(s).toMatchObject({ organizationId: b.organizationId, candidateId: inB.candidateId });
      expect(s.inbound).toMatchObject({ answeredNumber: `+${own}` });
    }
  });
});

describe('calling hours', () => {
  it('stop calls we dial at night, never an incoming call', async () => {
    const world = await publishedAgent(api, 'in-night');
    const night = new Date('2026-10-22T17:30:00Z'); // 11 pm India time
    const actor = { organizationId: world.organizationId, userId: world.owner.userId };
    const person = await callableCandidate(api, world.owner);
    const place = (extra: object) =>
      api.built.app
        .get(VOICE_SESSION_SERVICE)
        .startOutboundPhoneCall(actor, world.agentId, { jobId: person.jobId, candidateId: person.candidateId, now: night, ...extra })
        .catch((e: Error) => e);
    expect(((await place({})) as Error).message).toMatch(/Calls go out/);
    const inbound = (await place({ inbound: { callId: 'call-x123456', provider: 'plivo', calledNumber: SHARED } })) as Error;
    expect(inbound.message).not.toMatch(/Calls go out/);
  });
});

describe('answer webhooks on a fake line', () => {
  const env = { API_URL: 'https://api.test', VOICE_INTERNAL_TOKEN: 'secret' } as Env;

  function plivo(live: { direction: string; from: string; to: string } | null, answer: 'screen' | 'unknown', guard?: IncomingGuard) {
    const asked: IncomingCall[] = [];
    const ownLoop = { answerIncomingCall: async (c: IncomingCall) => (asked.push(c), answer) };
    const line = { isConfigured: () => true, numbers: () => [SHARED], getLiveCall: async () => live };
    const c = new PlivoWebhookController(ownLoop as never, line as never, env, guard);
    let out = '';
    const reply = { type: () => reply, send: (x: string) => ((out = x), reply) };
    return { answer: (body: object) => c.answer(undefined, body, reply as never).then(() => out), asked };
  }
  const inbound = { Direction: 'inbound', CallUUID: 'call-in-123456', From: '+919999999999', To: SHARED };
  const live = { direction: 'inbound', from: '919812345678', to: '918000000001' };

  it('Plivo: streams a matched caller to the voice loop, using the live call’s numbers', async () => {
    const t = plivo(live, 'screen');
    const out = await t.answer(inbound);
    expect(out).toContain('<Stream');
    expect(out).toContain('wss://api.test/voice/plivo');
    expect(t.asked).toEqual([{ provider: 'plivo', callId: 'call-in-123456', from: live.from, to: live.to }]);
  });

  it('Plivo: an unknown caller hears the short message, which never claims to be a person', async () => {
    const out = await plivo(live, 'unknown').answer(inbound);
    expect(out).toContain(UNKNOWN_CALLER);
    expect(out).toContain('<Hangup/>');
    expect(UNKNOWN_CALLER).toMatch(/automated screening assistant/);
  });

  it('Plivo: hangs up when the live call is gone or not inbound', async () => {
    for (const l of [null, { ...live, direction: 'outbound' }]) {
      expect(await plivo(l, 'screen').answer(inbound)).toBe(
        '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>',
      );
    }
  });

  function exotel(call: { direction: string; from: string; to: string } | null, answer: 'screen' | 'unknown', guard?: IncomingGuard) {
    const asked: unknown[] = [];
    const ownLoop = { answerIncomingCall: async (c: unknown) => (asked.push(c), answer), refreshCarrier: async () => true, asked };
    const line = {
      isConfigured: () => true,
      getCall: async () => {
        if (!call) throw new Error('not found');
        return { sid: 'exo-123456', status: 'in-progress', ...call };
      },
    };
    return Object.assign(new ExotelWebhookController(ownLoop as never, line as never, env, guard), { asked });
  }
  const exoCall = { direction: 'inbound', from: '09812345678', to: '08000000001' };

  it('Exotel: the Voicebot URL points a matched caller at the voice loop', async () => {
    expect(await exotel(exoCall, 'screen').incoming('exo-123456')).toEqual({ url: 'wss://api.test/voice/exotel' });
  });

  it('Exotel: 404 for an unknown caller, an outbound call or a bad id, so the flow moves on', async () => {
    await expect(exotel(exoCall, 'unknown').incoming('exo-123456')).rejects.toThrow();
    await expect(exotel({ ...exoCall, direction: 'outbound-api' }, 'screen').incoming('exo-123456')).rejects.toThrow();
    await expect(exotel(null, 'screen').incoming('exo-123456')).rejects.toThrow();
    await expect(exotel(exoCall, 'screen').incoming('bad id!')).rejects.toThrow();
  });

  describe('abuse limits, asked through the answer routes', () => {
    const limited = () => createIncomingGuard(appDb, { perCallerHour: 2, perCompanyDay: 300 });

    it('Plivo: a repeat caller of a company hears the short message, and no call opens', async () => {
      const world = await publishedAgent(api, 'in-abuse-plivo');
      const phone = mobile();
      await candidate(world, phone, { status: 'failed', reason: 'no_answer' });
      const t = plivo({ direction: 'inbound', from: `91${phone}`, to: '918000000001' }, 'screen', limited());
      expect(await t.answer(inbound)).toContain('<Stream');
      expect(await t.answer(inbound)).toContain('<Stream');
      const third = await t.answer(inbound);
      expect(third).toContain(TOO_MANY_CALLS_LINE);
      expect(third).toContain('<Hangup/>');
      expect(t.asked).toHaveLength(2);
    });

    it('Plivo: a caller no company owns is limited too', async () => {
      const stranger = { direction: 'inbound', from: `91${mobile()}`, to: '918000000001' };
      const t = plivo(stranger, 'unknown', limited());
      expect(await t.answer(inbound)).toContain(UNKNOWN_CALLER);
      expect(await t.answer(inbound)).toContain(UNKNOWN_CALLER);
      expect(await t.answer(inbound)).toContain(TOO_MANY_CALLS_LINE);
      expect(t.asked).toHaveLength(2);
    });

    it('Exotel: the repeat caller gets 404 on the third ring and no call opens', async () => {
      const world = await publishedAgent(api, 'in-abuse-exotel');
      const phone = mobile();
      await candidate(world, phone, { status: 'failed', reason: 'no_answer' });
      const t = exotel({ direction: 'inbound', from: `0${phone}`, to: '08000000001' }, 'screen', limited());
      await expect(t.incoming('exo-123456')).resolves.toEqual({ url: 'wss://api.test/voice/exotel' });
      await expect(t.incoming('exo-123456')).resolves.toEqual({ url: 'wss://api.test/voice/exotel' });
      await expect(t.incoming('exo-123456')).rejects.toThrow();
      expect(t.asked).toHaveLength(2);
    });

    it('a full table of strangers never pushes out a repeat caller who is over the limit', async () => {
      const guard = createIncomingGuard(appDb, { perCallerHour: 1, perCompanyDay: 300, untiedMax: 3 });
      const ring = (n: string) => guard.allow({ from: `91${n}`, to: '918000000001' });
      const [rep, ...others] = [mobile(), mobile(), mobile(), mobile(), mobile()];
      expect(await ring(rep)).toBe(true);
      expect(await ring(rep)).toBe(false);
      // Two others fill the table; the rest only push out each other, never the repeat caller.
      for (const o of others) await ring(o);
      expect(await ring(rep)).toBe(false);
    });

    it('a company has a daily ceiling across callers', async () => {
      const world = await publishedAgent(api, 'in-abuse-day');
      const [a, b] = [mobile(), mobile()];
      await candidate(world, a, { status: 'failed', reason: 'no_answer' });
      await candidate(world, b, { status: 'failed', reason: 'no_answer' });
      const guard = createIncomingGuard(appDb, { perCallerHour: 5, perCompanyDay: 1 });
      const ring = (n: string) => guard.allow({ from: `91${n}`, to: '918000000001' });
      expect(await ring(a)).toBe(true);
      expect(await ring(b)).toBe(false);
    });
  });
});
