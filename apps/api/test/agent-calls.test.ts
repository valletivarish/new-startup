/**
 * Calls for any agent about any subject (R1): a browser test call and a real dial both freeze the compiled
 * plan on the call; the gate, the minutes and the one-call-per-person rule run inside the dial; the call's
 * tools come from its plan; "stop calling me" lands from the tool route and from the result.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from '@platform/db';

import { createAgentCallsService } from '../src/calls/agent-calls.service.js';
import type { Env } from '../src/config.js';
import type { CallActor } from '../src/contacts/types.js';
import type { CreditsService } from '../src/credits/credits.service.js';
import { createSuppressions } from '../src/contacts/suppressions.service.js';
import { createCallGate } from '../src/integrations/call-gate.js';
import { createOwnLoopService, type OwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { ENV } from '../src/tokens.js';
import { CREDITS_SERVICE, OWN_LOOP_SERVICE } from '../src/tokens.more.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

let api: ApiHarness;
beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'stub',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      VOICE_OWN_LOOP_ENABLED: 'true',
      VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789',
    },
    createStubVoiceSessionAdapter(),
  );
}, 120_000);
afterAll(async () => {
  await api?.close();
});

const CONFIG = {
  identity: { displayName: 'Maya', voice: 'kore' },
  purpose: 'Confirm cash-on-delivery orders before they ship.',
  conversation: { greeting: 'Hello {{first_name}}, about order {{order_no}}.', style: 'professional', closing: 'Thank you.' },
  fields: [
    { key: 'address_ok', label: 'Is the address right?', type: 'yes_no', required: true },
    { key: 'slot', label: 'Which slot suits you?', type: 'choice', options: ['morning', 'evening'] },
  ],
  outcomes: [
    { code: 'confirmed', label: 'Confirmed', when: 'They agree to the order' },
    { code: 'cancelled', label: 'Cancelled', when: 'They cancel' },
  ],
  fallback: 'take_message',
};

async function setup(config: Record<string, unknown> = CONFIG) {
  const owner = await registerUser(api, 'ac');
  const orgId = await createOrganization(api, owner, `ac-org-${Math.floor(Math.random() * 1e9)}`);
  const created = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Orders', purpose: 'Confirm orders', description: 'x' } });
  const { id: agentId, versionId } = JSON.parse(created.body) as { id: string; versionId: string };
  const patch = await api.request({ method: 'PATCH', url: `/agents/${agentId}/versions/${versionId}`, cookie: owner.cookie, payload: { configuration: config } });
  expect(patch.statusCode).toBe(200);
  const pub = await api.request({ method: 'POST', url: `/agents/${agentId}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} });
  expect(pub.statusCode).toBe(201);
  return { owner, orgId, agentId, versionId, actor: { organizationId: orgId, userId: owner.userId } satisfies CallActor };
}

async function addContact(orgId: string, over: { phone?: string; consent?: boolean; fields?: object } = {}) {
  const sup = superDatabase();
  const phone = over.phone ?? `+9198${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
  const rows = await sup.db.execute<{ id: string }>(sql`
    insert into contacts (organization_id, name, phone, fields)
    values (${orgId}, 'Asha Rao', ${phone}, ${JSON.stringify(over.fields ?? { order_no: 'A-42' })}::jsonb) returning id`);
  if (over.consent !== false) {
    await sup.db.execute(sql`insert into contact_consents (organization_id, contact_id, purpose, granted, source)
                             values (${orgId}, ${rows[0]!.id}, 'service', true, 'customer')`);
  }
  await sup.close();
  return { id: rows[0]!.id, phone };
}

function service(over: { placed?: string[] } = {}) {
  const db = appDatabase();
  const env = api.built.app.get<Env>(ENV);
  const placed = over.placed ?? [];
  return createAgentCallsService({
    database: db,
    env,
    gate: createCallGate({ database: db, hoursEnforced: false }),
    telephony: {
      isConfigured: () => true,
      placeCall: async (to: string, _secs: number, ref: string) => {
        placed.push(to);
        return { callId: `call-${ref}`, provider: 'exotel', from: '+918000000000' };
      },
    } as never,
    credits: api.built.app.get<CreditsService>(CREDITS_SERVICE),
    audit: { record: async () => {} },
    queue: null,
  });
}

const snapshotOf = async (id: string) =>
  (await superDatabase().db.execute<{ s: Record<string, unknown>; is_test: boolean; contact_id: string | null; external: string | null }>(sql`
    select provision_snapshot as s, is_test, contact_id, external_conversation_id as external from voice_sessions where id = ${id}`))[0]!;

describe('agent test calls', () => {
  it('opens a browser call with the plan frozen, and the call serves it with tools from the plan', async () => {
    const t = await setup();
    const { voiceSessionId, callId, streamUrl } = await service().startBrowser(t.actor, t.agentId);
    expect(callId).toMatch(/^test-/);
    expect(streamUrl).toMatch(/^ws.*\/voice\/exotel$/);
    const row = await snapshotOf(voiceSessionId);
    expect(row.is_test).toBe(true);
    expect(row.contact_id).toBeNull();
    expect(row.s['kind']).toBe('assistant');
    expect(row.s['tools']).toEqual(['take_message']);

    const loop = api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE);
    const plan = await loop.getCallPlan(callId);
    expect(plan.kind).toBe('assistant');
    expect(plan.tools.map((x) => x.name)).toEqual(['take_message']);
    expect(plan.outcomes.map((o) => o.code)).toEqual(['confirmed', 'cancelled']);
    expect(plan.questions).toEqual([{ id: 'address_ok', label: 'Is the address right?' }]);
    expect(plan.prompt).toContain('stop_calling');
    expect(plan.firstMessage).not.toMatch(/\{\{|\}\}/);
    expect(plan.voiceStyle).toBe('professional');
  });

  it('works on the draft when asked, and the published one otherwise', async () => {
    const t = await setup();
    const draft = await api.request({ method: 'POST', url: `/agents/${t.agentId}/versions`, cookie: t.owner.cookie, payload: { configuration: { ...CONFIG, identity: { displayName: 'Draft Dee' } } } });
    expect(draft.statusCode).toBe(201);
    const res = await api.request({ method: 'POST', url: `/agents/${t.agentId}/test-calls`, cookie: t.owner.cookie, payload: { version: 'draft' } });
    expect(res.statusCode).toBe(201);
    const { voiceSessionId, callId } = JSON.parse(res.body) as { voiceSessionId: string; callId: string };
    const plan = await api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE).getCallPlan(callId);
    expect(plan.firstMessage).toContain('Draft Dee');
    expect((await snapshotOf(voiceSessionId)).s['agentVersionId']).not.toBe(t.versionId);
    const published = await api.request({ method: 'POST', url: `/agents/${t.agentId}/test-calls`, cookie: t.owner.cookie, payload: {} });
    expect(published.statusCode).toBe(201);
  });
});

describe('dialling a contact', () => {
  it('freezes the plan with the contact, places the call and refuses a second live one', async () => {
    const t = await setup();
    const c = await addContact(t.orgId);
    const placed: string[] = [];
    const calls = service({ placed });
    const { voiceSessionId } = await calls.dial(t.actor, { agentId: t.agentId, contactId: c.id, purpose: 'service' });
    expect(placed).toEqual([c.phone]);
    const row = await snapshotOf(voiceSessionId);
    expect(row.contact_id).toBe(c.id);
    expect(row.is_test).toBe(false);
    expect(row.external).toBe(`call-${voiceSessionId}`);
    expect(row.s['firstMessage']).toBe('Hello Asha, about order A-42. This is Maya from ' + (row.s['firstMessage'] as string).split(' from ')[1]);
    expect(row.s['phoneProvider']).toBe('exotel');
    expect(Number(row.s['maxCallSeconds'])).toBeGreaterThan(0);
    // The same person again while the call is live: refused, nothing dialled.
    await expect(calls.dial(t.actor, { agentId: t.agentId, contactId: c.id, purpose: 'service' })).rejects.toThrow(/already on a call/);
    expect(placed).toHaveLength(1);
  });

  it('is stopped by the gate: no consent, an opt-out, and a promotional agent', async () => {
    const t = await setup();
    const placed: string[] = [];
    const calls = service({ placed });
    const noConsent = await addContact(t.orgId, { consent: false });
    await expect(calls.dial(t.actor, { agentId: t.agentId, contactId: noConsent.id, purpose: 'service' })).rejects.toMatchObject({ code: 'consent_required' });

    const opted = await addContact(t.orgId);
    const sup = superDatabase();
    await sup.db.execute(sql`insert into suppressions (organization_id, phone, source) values (${t.orgId}, ${opted.phone}, 'added_by_team')`);
    await expect(calls.dial(t.actor, { agentId: t.agentId, contactId: opted.id, purpose: 'service' })).rejects.toMatchObject({ details: { reason: 'opted_out' } });

    const promo = await setup({ ...CONFIG, callPurpose: 'promotional' });
    const p = await addContact(promo.orgId);
    await sup.db.execute(sql`insert into contact_consents (organization_id, contact_id, purpose, granted, source)
                             values (${promo.orgId}, ${p.id}, 'promotional', true, 'customer')`);
    await expect(service({ placed }).dial(promo.actor, { agentId: promo.agentId, contactId: p.id, purpose: 'service' })).rejects.toMatchObject({ details: { reason: 'promotional_not_allowed' } });
    expect(placed).toEqual([]);
    // A refused call leaves no live session behind.
    const live = await sup.db.execute(sql`select 1 from voice_sessions where organization_id in (${t.orgId}, ${promo.orgId}) and status in ('pending','active')`);
    await sup.close();
    expect(live).toHaveLength(0);
  });

  it('marks the call failed when the carrier refuses it', async () => {
    const t = await setup();
    const c = await addContact(t.orgId);
    const db = appDatabase();
    const calls = createAgentCallsService({
      database: db, env: api.built.app.get<Env>(ENV), gate: createCallGate({ database: db, hoursEnforced: false }),
      telephony: { isConfigured: () => true, placeCall: async () => { throw new Error('carrier down'); } } as never,
      audit: { record: async () => {} }, queue: null,
    });
    await expect(calls.dial(t.actor, { agentId: t.agentId, contactId: c.id, purpose: 'service' })).rejects.toThrow('carrier down');
    const rows = await superDatabase().db.execute<{ status: string }>(sql`select status from voice_sessions where contact_id = ${c.id}`);
    expect(rows.map((r) => r.status)).toEqual(['failed']);
  });
});

describe('company limits under parallel dials', () => {
  it('lets only max_concurrent of ten parallel dials through', async () => {
    const t = await setup();
    const sup = superDatabase();
    await sup.db.execute(sql`insert into org_call_limits (organization_id, calls_per_day, max_concurrent) values (${t.orgId}, 50, 3)
                             on conflict (organization_id) do update set max_concurrent = 3`);
    await sup.close();
    const contacts = await Promise.all(Array.from({ length: 10 }, () => addContact(t.orgId)));
    const placed: string[] = [];
    const calls = service({ placed });
    const out = await Promise.allSettled(contacts.map((c) => calls.dial(t.actor, { agentId: t.agentId, contactId: c.id, purpose: 'service' })));
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(3);
    expect(placed).toHaveLength(3);
  });
});

describe('the dashboard request', () => {
  it('queues a call_requests row for the agent and contact', async () => {
    const t = await setup();
    const c = await addContact(t.orgId);
    const enqueued: unknown[] = [];
    const db = appDatabase();
    const calls = createAgentCallsService({
      database: db, env: api.built.app.get<Env>(ENV), gate: createCallGate({ database: db, hoursEnforced: false }),
      telephony: null, audit: { record: async () => {} }, queue: { enqueueCall: async (job: unknown) => void enqueued.push(job) },
    });
    const res = await calls.request(t.actor, t.agentId, c.id);
    expect(res.status).toBe('queued');
    const row = (await superDatabase().db.execute<{ agent_id: string; contact_id: string; purpose: string; source: string; job_id: string | null }>(sql`
      select agent_id, contact_id, purpose, source, job_id from call_requests where id = ${res.id}`))[0]!;
    expect(row).toEqual({ agent_id: t.agentId, contact_id: c.id, purpose: 'service', source: 'dashboard', job_id: null });
    expect(enqueued).toHaveLength(1);
    // Asked again before the first has gone out: the same request, no second call.
    expect((await calls.request(t.actor, t.agentId, c.id)).id).toBe(res.id);
    expect(enqueued).toHaveLength(1);
  });

  it('never queues or dials the sample job\'s person', async () => {
    const t = await setup();
    const c = await addContact(t.orgId);
    const sup = superDatabase();
    const job = (await sup.db.execute<{ id: string }>(sql`insert into jobs (organization_id, title, is_sample) values (${t.orgId}, 'Sample: Software engineer', true) returning id`))[0]!;
    await sup.db.execute(sql`insert into candidates (organization_id, job_id, contact_id, full_name, phone) values (${t.orgId}, ${job.id}, ${c.id}, 'Asha Rao (sample)', ${c.phone})`);
    await sup.close();
    await expect(service().request(t.actor, t.agentId, c.id)).rejects.toMatchObject({ status: 409 });
    expect((await api.request({ method: 'POST', url: `/agents/${t.agentId}/calls`, cookie: t.owner.cookie, payload: { contactId: c.id } })).statusCode).toBe(409);
  });

  it('needs the right permission and refuses a stranger\'s agent', async () => {
    const t = await setup();
    const other = await setup();
    const c = await addContact(t.orgId);
    const res = await api.request({ method: 'POST', url: `/agents/${other.agentId}/calls`, cookie: t.owner.cookie, payload: { contactId: c.id } });
    expect(res.statusCode).toBe(404);
  });
});

describe('a number assigned to an assistant', () => {
  it('is answered by that assistant as an incoming call; a number that is not its own is left to the older paths', async () => {
    const t = await setup();
    const sup = superDatabase();
    const digits = `91800${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
    await sup.db.execute(sql`insert into calling_numbers (number, provider, organization_id, agent_id) values (${digits}, 'plivo', ${t.orgId}, ${t.agentId})`);
    await sup.close();
    const calls = service();
    const call = { provider: 'plivo', callId: `in-${digits}`, callerPhone: '919811855555', calledNumber: digits };
    expect(await calls.answerIncoming(call)).toBe('answered');
    const row = (await superDatabase().db.execute<{ status: string; direction: string; kind: string; agent_id: string }>(sql`
      select vs.status, vs.provision_snapshot->>'direction' as direction, vs.provision_snapshot->>'kind' as kind, s.agent_id
      from voice_sessions vs join agent_sessions s on s.id = vs.session_id where vs.external_conversation_id = ${call.callId}`))[0]!;
    expect(row).toEqual({ status: 'pending', direction: 'inbound', kind: 'assistant', agent_id: t.agentId });
    expect(await calls.answerIncoming({ ...call, calledNumber: '919800000000' })).toBeNull();
  });
});

describe('tools and "stop calling me"', () => {
  async function liveCall() {
    const t = await setup();
    const c = await addContact(t.orgId);
    const { voiceSessionId } = await service().dial(t.actor, { agentId: t.agentId, contactId: c.id, purpose: 'service' });
    const callId = `call-${voiceSessionId}`;
    const sup = superDatabase();
    return { t, c, voiceSessionId, callId, sup };
  }

  it('runs a tool only when the plan lists it, and keeps a record of each run', async () => {
    const { voiceSessionId, callId, sup } = await liveCall();
    const loop = api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE);
    await expect(loop.runCallTool(callId, 'book_appointment', { start: '2026-12-23T11:00', patient_name: 'X' })).rejects.toMatchObject({ code: 'not_found' });
    const res = await loop.runCallTool(callId, 'take_message', { message: 'Please call after six.' });
    expect(res['ok']).toBe(true);
    const runs = (await sup.db.execute<{ runs: { name: string; status: string; arguments: object; at: string }[] }>(sql`
      select results->'toolRuns' as runs from voice_sessions where id = ${voiceSessionId}`))[0]!.runs;
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ name: 'take_message', status: 'ok', arguments: { message: 'Please call after six.' } });
    expect(Date.parse(runs[0]!.at)).not.toBeNaN();
  });

  it('a tool that answers too late is told it timed out and writes nothing', async () => {
    const t = await setup();
    const c = await addContact(t.orgId);
    const { voiceSessionId } = await service().dial(t.actor, { agentId: t.agentId, contactId: c.id, purpose: 'service' });
    const callId = `call-${voiceSessionId}`;
    // A receptionist-style call whose tool is slow: pin one and give it a runner that waits.
    const sup = superDatabase();
    await sup.db.execute(sql`update voice_sessions set provision_snapshot = provision_snapshot || '{"tools":["find_my_appointment"]}'::jsonb where id = ${voiceSessionId}`);
    const wrote = vi.fn();
    const slow = createOwnLoopService(appDatabase(), api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, async () => {}, null, null, {
      afterCall: async () => {},
      answer: async () => false,
      runTool: async (_o: string, _v: string, _n: string, _a: object, signal?: AbortSignal) => {
        await new Promise((r) => setTimeout(r, 150));
        if (!signal?.aborted) wrote();
        return { ok: true };
      },
    } as never, null, { toolDeadlineMs: 50 });
    // This call is an assistant call, so the tool is the receptionist one only by pin: force the kind.
    await sup.db.execute(sql`update voice_sessions set provision_snapshot = provision_snapshot || '{"kind":"receptionist"}'::jsonb where id = ${voiceSessionId}`);
    const res = await slow.runCallTool(callId, 'find_my_appointment', {});
    expect(res['ok']).toBe(false);
    await new Promise((r) => setTimeout(r, 200));
    expect(wrote).not.toHaveBeenCalled();
    const runs = (await sup.db.execute<{ runs: { status: string }[] }>(sql`select results->'toolRuns' as runs from voice_sessions where id = ${voiceSessionId}`))[0]!.runs;
    expect(runs.map((r) => r.status)).toEqual(['timed_out']);
    await sup.close();
  });

  it('stop_calling from the tool route saves the number and cancels what is queued', async () => {
    const { t, c, callId, sup } = await liveCall();
    await sup.db.execute(sql`insert into call_requests (organization_id, agent_id, contact_id, source, status)
                             values (${t.orgId}, ${t.agentId}, ${c.id}, 'dashboard', 'queued')`);
    const loop = api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE);
    const res = await loop.runCallTool(callId, 'stop_calling', {});
    expect(res['ok']).toBe(true);
    const saved = await sup.db.execute<{ phone: string; source: string }>(sql`select phone, source from suppressions where organization_id = ${t.orgId}`);
    expect(saved).toEqual([{ phone: c.phone, source: 'asked_on_call' }]);
    const queued = await sup.db.execute<{ status: string }>(sql`select status from call_requests where contact_id = ${c.id}`);
    expect(queued.every((r) => r.status === 'cancelled')).toBe(true);
    await sup.close();
  });

  it('a test call never opts the real person out', async () => {
    const { t, c, voiceSessionId, sup } = await liveCall();
    await sup.db.execute(sql`update voice_sessions set is_test = true where id = ${voiceSessionId}`);
    const loop = api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE);
    await loop.runCallTool(`call-${voiceSessionId}`, 'stop_calling', {});
    const saved = await sup.db.execute(sql`select 1 from suppressions where organization_id = ${t.orgId} and phone = ${c.phone}`);
    expect(saved).toHaveLength(0);
    await sup.close();
  });

  it('the result carries it too: saved even when the tool route never ran, and twice is the same', async () => {
    const { t, c, voiceSessionId, callId, sup } = await liveCall();
    const loop = api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE);
    const result = {
      transcript: [{ role: 'agent' as const, message: 'Hello' }, { role: 'user' as const, message: 'Please stop calling me.' }],
      durationSeconds: 20,
      endedReason: 'completed' as const,
      stopCalling: true,
      outcome: 'cancelled',
      usage: { llmInputTokens: 100, llmCachedInputTokens: 60 },
    };
    await loop.saveCallResult(callId, result);
    await loop.saveCallResult(callId, result);
    await loop.drain();
    const saved = await sup.db.execute<{ phone: string }>(sql`select phone from suppressions where organization_id = ${t.orgId}`);
    expect(saved).toEqual([{ phone: c.phone }]);
    const row = (await sup.db.execute<{ outcome: string | null; cached: string | null }>(sql`
      select vs.outcome, l.llm_cached_input_tokens::text as cached from voice_sessions vs
      left join call_cost_ledger l on l.voice_session_id = vs.id where vs.id = ${voiceSessionId}`))[0]!;
    // The model's own outcome is kept when extraction has no model to ask; the meter's cached tokens reach the ledger.
    expect(row.outcome).toBe('cancelled');
    expect(row.cached).toBe('60');
    await sup.close();
  });

  it('a request the call missed is found after it, from the person\'s words; an outage is tried again', async () => {
    const { t, c, voiceSessionId, callId, sup } = await liveCall();
    const env = { ...api.built.app.get<Env>(ENV), GEMINI_API_KEY: 'k', GEMINI_BASE_URL: 'http://model.test' };
    let up = false;
    const asked = vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
      const stopCheck = String(init?.body).includes('ask not to be phoned again');
      if (stopCheck && !up) return new Response('no', { status: 400 });
      const text = stopCheck ? { asked: true, quote: 'मुझे दोबारा फ़ोन मत कीजिए' } : { summary: 's', outcome: '', fields: [] };
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(text) }] } }] }), { status: 200 });
    });
    vi.stubGlobal('fetch', asked);
    try {
      const jobs: { organizationId: string; voiceSessionId: string; callId: string }[] = [];
      const loop = createOwnLoopService(appDatabase(), env, { recordCallCost: async () => {} }, null, async () => {}, null, null, null, null, {
        queue: { enqueueCallResult: async (job) => void jobs.push(job) },
        suppressions: createSuppressions(appDatabase()),
      });
      await loop.saveCallResult(callId, {
        transcript: [{ role: 'user', message: 'मुझे दोबारा फ़ोन मत कीजिए।' }, { role: 'agent', message: 'ठीक है, हम आपको दोबारा फ़ोन नहीं करेंगे।' }],
        durationSeconds: 20,
        endedReason: 'completed',
        usage: {},
      });
      const saved = () => sup.db.execute<{ phone: string }>(sql`select phone from suppressions where organization_id = ${t.orgId}`);
      await expect(loop.processCallResult(jobs[0]!)).rejects.toThrow();
      expect(await saved()).toHaveLength(0);
      up = true;
      await loop.processCallResult(jobs[0]!);
      expect(await saved()).toEqual([{ phone: c.phone }]);
      // Saved already, or a test call: the model is not asked again.
      const before = asked.mock.calls.length;
      await loop.processCallResult(jobs[0]!);
      await sup.db.execute(sql`delete from suppressions where organization_id = ${t.orgId}`);
      await sup.db.execute(sql`update voice_sessions set is_test = true where id = ${voiceSessionId}`);
      await loop.processCallResult(jobs[0]!);
      expect(asked.mock.calls.slice(before).some((x) => String(x[1]?.body).includes('ask not to be phoned again'))).toBe(false);
      expect(await saved()).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
      await sup.close();
    }
  });
});
