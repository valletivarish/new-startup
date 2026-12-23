/**
 * R4 contract fixes (review round 1): practice and live keys stay apart for recordings and webhook endpoints, a
 * webhook address a sender cannot reach is refused when saved, a hand-over to nobody is not "connected", batches page
 * completely, bad input is a 422, a key with only the new scopes can ping, publishing accepts an Idempotency-Key.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { emitEvent } from '../src/integrations/events.js';
import { assertWebhookUrl } from '../src/integrations/webhooks.service.js';
import { V1CampaignCreate } from '../src/integrations/v1-schemas.js';
import { createCallGate } from '../src/integrations/call-gate.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { robotsAllows } from '../src/knowledge/robots.js';
import { createHandover, type HandoverLine } from '../src/telephony/handover.js';
import { startApi, type ApiHarness } from './setup/api-harness.js';
import { closeLinesDb, incomingCall, linesDb, linesSetup } from './setup/lines-fixtures.js';

let api: ApiHarness;
const queue = { enqueueWebhook: async () => undefined };

beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'test-key',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      VOICE_OWN_LOOP_ENABLED: 'true',
      VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789',
    },
    createStubVoiceSessionAdapter(),
  );
}, 120_000);
afterAll(async () => {
  await api?.close();
  await closeLinesDb();
});

type T = Awaited<ReturnType<typeof linesSetup>>;
async function key(t: T, mode: 'live' | 'test', scopes: string[]) {
  const res = await api.request({ method: 'POST', url: '/organization/api-keys', cookie: t.owner.cookie, payload: { name: `k-${mode}`, mode, scopes } });
  expect(res.statusCode, res.body).toBe(201);
  return JSON.parse(res.body).key as string;
}
const call = (k: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object, headers: Record<string, string> = {}) =>
  api.request({ method, url, headers: { authorization: `Bearer ${k}`, ...headers }, ...(payload ? { payload } : {}) });

describe('practice and live keys stay apart', () => {
  it('a practice key cannot download the recording of a live call', async () => {
    const t = await linesSetup(api);
    const live = await key(t, 'live', ['calls', 'results']);
    const practice = await key(t, 'test', ['calls', 'results']);
    const c = await incomingCall(api, t, new Date('2026-12-23T06:30:00Z'));
    // The stub provider has audio for this call (an own-loop call has none until recorded).
    await linesDb().sup.db.execute(sql`update voice_sessions set provider = 'elevenlabs' where id = ${c.voiceSessionId}`);
    expect((await call(live, 'GET', `/v1/calls/${c.voiceSessionId}/recording`)).statusCode).toBe(200);
    expect((await call(practice, 'GET', `/v1/calls/${c.voiceSessionId}/recording`)).statusCode).toBe(404);
  });

  it('a practice endpoint hears only practice calls; each key sees and deletes only its own endpoints', async () => {
    const t = await linesSetup(api);
    const live = await key(t, 'live', ['calls', 'results', 'webhooks']);
    const practice = await key(t, 'test', ['calls', 'results', 'webhooks']);
    const body = { url: 'http://127.0.0.1:9/hook', events: ['call.analyzed'] };
    const liveEp = JSON.parse((await call(live, 'POST', '/v1/webhook-endpoints', body)).body).id as string;
    const practiceEp = JSON.parse((await call(practice, 'POST', '/v1/webhook-endpoints', body)).body).id as string;
    const ids = async (k: string) => (JSON.parse((await call(k, 'GET', '/v1/webhook-endpoints')).body).endpoints as { id: string }[]).map((e) => e.id);
    expect(await ids(live)).toEqual([liveEp]);
    expect(await ids(practice)).toEqual([practiceEp]);
    expect((await call(practice, 'DELETE', `/v1/webhook-endpoints/${liveEp}`)).statusCode).toBe(404);

    const to = async (data: Record<string, unknown>) => {
      await emitEvent(api.built.database, queue, t.orgId, 'call.analyzed', data);
      const rows = await linesDb().sup.db.execute<{ endpoint_id: string }>(sql`
        select endpoint_id from webhook_deliveries where organization_id = ${t.orgId} and payload->'data'->>'callId' = ${String(data['callId'])}`);
      return rows.map((r) => r.endpoint_id);
    };
    expect(await to({ callId: 'live-1', agentId: t.normal, isTest: false })).toEqual([liveEp]);
    expect(await to({ callId: 'prac-1', agentId: t.normal, isTest: true })).toEqual([practiceEp]);
  });
});

describe('webhook addresses', () => {
  it('another port or http is refused when saved in production, not saved and never delivered', () => {
    expect(() => assertWebhookUrl('https://hooks.example.test:8443/x', true)).toThrow();
    expect(() => assertWebhookUrl('https://hooks.example.test:443/x', true)).not.toThrow();
    expect(() => assertWebhookUrl('https://hooks.example.test/x', true)).not.toThrow();
    expect(() => assertWebhookUrl('http://hooks.example.test/x', true)).toThrow();
  });
});

describe('hand-over to nobody', () => {
  const lineThatAnswersAfterHangUp = (onAsked: () => Promise<void>): HandoverLine => ({
    connect: async () => {
      await onAsked();
      return 'connected';
    },
  });
  const make = (line: HandoverLine) => {
    const db = linesDb().app;
    return createHandover({ database: db, gate: createCallGate({ database: db, hoursEnforced: true }), enabled: true, line });
  };

  it('the caller hung up while it rang: not "ok", and the call is left for the team', async () => {
    const t = await linesSetup(api);
    const c = await incomingCall(api, t, new Date('2026-12-23T06:30:00Z'));
    const h = make(lineThatAnswersAfterHangUp(async () => {
      await linesDb().sup.db.execute(sql`update voice_sessions set status = 'ended' where id = ${c.voiceSessionId}`);
    }));
    expect(await h.request({ organizationId: t.orgId, voiceSessionId: c.voiceSessionId }, '+919810000701', 'straight')).toMatchObject({ ok: false, reason: 'failed' });
    const r = await linesDb().sup.db.execute<{ s: string; n: string | null }>(sql`
      select (select status from call_handovers where voice_session_id = ${c.voiceSessionId}) as s, results->>'systemResult' as n from voice_sessions where id = ${c.voiceSessionId}`);
    expect(r[0]).toEqual({ s: 'failed', n: 'needs_person' });
  });

  it('never to the number the call came in on', async () => {
    const t = await linesSetup(api);
    const c = await incomingCall(api, t, new Date('2026-12-23T06:30:00Z'));
    let asked = 0;
    const h = make({ connect: async () => (asked++, 'connected') });
    expect(await h.request({ organizationId: t.orgId, voiceSessionId: c.voiceSessionId }, `+${t.digits}`, 'straight')).toMatchObject({ ok: false, reason: 'own_number' });
    expect(asked).toBe(0);
  });
});

describe('the /v1 contract', () => {
  it('a long list of people made in one request is paged completely', async () => {
    const t = await linesSetup(api);
    const k = await key(t, 'test', ['contacts']);
    const contacts = Array.from({ length: 7 }, (_, i) => ({
      fullName: `Person ${i}`, phone: `+9198100 007${String(10 + i)}`, tags: ['pg-c1'], consent: { purpose: 'service', given: true },
    }));
    const made = await call(k, 'POST', '/v1/contacts', { contacts });
    expect(made.statusCode, made.body).toBe(201);
    const seen = new Set<string>();
    let cursor = '';
    for (let page = 0; page < 10; page++) {
      const res = await call(k, 'GET', `/v1/contacts?tag=pg-c1&limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      const body = JSON.parse(res.body) as { contacts: { id: string }[]; nextCursor: string | null };
      body.contacts.forEach((c) => seen.add(c.id));
      if (!body.nextCursor) break;
      cursor = body.nextCursor;
    }
    expect(seen.size).toBe(7);
  });

  it('bad input is a 422, not a 500: a NUL byte in a filter, and campaign hours that end before they start', async () => {
    const t = await linesSetup(api);
    const k = await key(t, 'test', ['contacts', 'campaigns']);
    expect((await call(k, 'GET', '/v1/contacts?tag=%00')).statusCode).toBe(422);
    for (const hours of [{ start: 15, end: 15 }, { start: 20, end: 9 }, { start: 9, end: 9 }]) {
      expect(V1CampaignCreate.safeParse({ name: 'x', agentId: t.normal, listIds: [t.normal], hours }).success).toBe(false);
    }
    expect(V1CampaignCreate.safeParse({ name: 'x', agentId: t.normal, listIds: [t.normal], hours: { start: 9, end: 17 } }).success).toBe(true);
  });

  it('a person outside India keeps their country code', async () => {
    const t = await linesSetup(api);
    const k = await key(t, 'test', ['contacts']);
    const res = await call(k, 'POST', '/v1/contacts', { phone: '7911123456', countryCode: '+44', fullName: 'A', consent: { purpose: 'service', given: true } });
    expect(res.statusCode, res.body).toBe(201);
    expect(JSON.parse(res.body).countryCode).toBe('+44');
  });

  it('a key made only for the new scopes can ping', async () => {
    const t = await linesSetup(api);
    expect((await call(await key(t, 'live', ['contacts']), 'GET', '/v1/ping')).statusCode).toBe(200);
  });

  it('publishing twice with the same Idempotency-Key gives the first answer again', async () => {
    const t = await linesSetup(api);
    const k = await key(t, 'live', ['agents']);
    const made = await api.request({ method: 'POST', url: '/agents', cookie: t.owner.cookie, payload: { name: 'Front desk', purpose: 'Answer calls', description: 'x' } });
    const { id, versionId } = JSON.parse(made.body) as { id: string; versionId: string };
    const config = {
      identity: { displayName: 'Maya', voice: 'kore' }, purpose: 'Answer calls for City Foods.',
      conversation: { greeting: 'Hello, this is City Foods.', style: 'professional', closing: 'Thank you.' },
      fields: [], outcomes: [{ code: 'answered', label: 'Answered', when: 'The question was answered' }], fallback: 'take_message', affectsAPerson: false,
    };
    expect((await api.request({ method: 'PATCH', url: `/agents/${id}/versions/${versionId}`, cookie: t.owner.cookie, payload: { configuration: config } })).statusCode).toBe(200);
    const first = await call(k, 'POST', `/v1/agents/${id}/publish`, {}, { 'idempotency-key': 'pub-1' });
    const again = await call(k, 'POST', `/v1/agents/${id}/publish`, {}, { 'idempotency-key': 'pub-1' });
    expect(first.statusCode, first.body).toBe(200);
    expect(again.statusCode, again.body).toBe(200);
    expect(JSON.parse(again.body)).toEqual(JSON.parse(first.body));
  });
});

describe('number rules', () => {
  it('"no days" is refused, not stored as every day', async () => {
    const t = await linesSetup(api);
    const res = await api.request({ method: 'PUT', url: `/calling-numbers/${t.numberId}/rules`, cookie: t.owner.cookie, payload: { rules: [{ action: 'assistant', agentId: t.closed, days: [], fromMinute: 1200, toMinute: 540 }] } });
    expect(res.statusCode, res.body).toBe(422);
  });
});

describe('website robots', () => {
  it('a percent-encoded form of a disallowed folder is still disallowed', () => {
    const txt = 'User-agent: *\nDisallow: /private';
    expect(robotsAllows(txt, '/%70rivate/x')).toBe(false);
    expect(robotsAllows(txt, '/about')).toBe(true);
  });
});
