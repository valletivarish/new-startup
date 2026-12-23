/**
 * R4 contract fixes (review round 2): a NUL byte is a 422 everywhere, action and campaign events of a practice call go
 * to practice endpoints, the dashboard can remove a practice endpoint, robots words are read exactly, a late
 * hand-over is not left as "needs a person", more countries keep their code, every scope can ping.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { emitEvent } from '../src/integrations/events.js';
import { parseHtml } from '../src/knowledge/html-text.js';
import { robotsAllows } from '../src/knowledge/robots.js';
import { createCallGate } from '../src/integrations/call-gate.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { createHandover } from '../src/telephony/handover.js';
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

describe('/v1', () => {
  it('a NUL byte in a list name, a webhook address or the Idempotency-Key is a 422', async () => {
    const t = await linesSetup(api);
    const k = await key(t, 'live', ['contacts', 'webhooks']);
    expect((await call(k, 'POST', '/v1/lists', { name: 'a\u0000b' })).statusCode).toBe(422);
    expect((await call(k, 'POST', '/v1/webhook-endpoints', { url: 'https://a.example.test/a\u0000b', events: ['call.completed'] })).statusCode).toBe(422);
    const res = await call(k, 'POST', '/v1/contacts', { phone: '+919810000703', fullName: 'City Foods', consent: { purpose: 'service', given: true } }, { 'idempotency-key': 'a\u0000b' });
    expect(res.statusCode, res.body).toBe(422);
  });

  it('a key with only usage, support or results can ping', async () => {
    const t = await linesSetup(api);
    for (const scope of ['usage', 'support', 'results']) expect((await call(await key(t, 'live', [scope]), 'GET', '/v1/ping')).statusCode, scope).toBe(200);
  });

  it('a person in France or Japan keeps their country code', async () => {
    const t = await linesSetup(api);
    const k = await key(t, 'test', ['contacts']);
    for (const [code, phone] of [['+33', '612345678'], ['+81', '9012345678']] as const) {
      const res = await call(k, 'POST', '/v1/contacts', { phone, countryCode: code, fullName: 'A', consent: { purpose: 'service', given: true } });
      expect(res.statusCode, res.body).toBe(201);
      expect(JSON.parse(res.body).countryCode).toBe(code);
    }
  });
});

describe('practice endpoints', () => {
  it('action and campaign events of a practice call go to practice endpoints only; the dashboard can remove one', async () => {
    const t = await linesSetup(api);
    const live = await key(t, 'live', ['webhooks']);
    const practice = await key(t, 'test', ['webhooks']);
    const body = { url: 'http://127.0.0.1:9/hook', events: ['action.completed', 'campaign.finished'] };
    const liveEp = JSON.parse((await call(live, 'POST', '/v1/webhook-endpoints', body)).body).id as string;
    const practiceEp = JSON.parse((await call(practice, 'POST', '/v1/webhook-endpoints', body)).body).id as string;
    const c = await incomingCall(api, t, new Date('2026-12-23T06:30:00Z'));
    await linesDb().sup.db.execute(sql`update voice_sessions set is_test = true where id = ${c.voiceSessionId}`);
    await emitEvent(api.built.database, queue, t.orgId, 'action.completed', { callId: c.voiceSessionId, actionId: 'a', action: 'check_order', status: 'done' });
    const rows = await linesDb().sup.db.execute<{ endpoint_id: string }>(sql`select endpoint_id from webhook_deliveries where organization_id = ${t.orgId}`);
    expect(rows.map((r) => r.endpoint_id)).toEqual([practiceEp]);

    const listed = JSON.parse((await api.request({ method: 'GET', url: '/organization/webhooks', cookie: t.owner.cookie })).body).endpoints as { id: string }[];
    expect(listed.map((e) => e.id).sort()).toEqual([liveEp, practiceEp].sort());
    // Marked as practice, and the dashboard's delivery log shows the practice delivery too.
    expect(Object.fromEntries((listed as { id: string; practice: boolean }[]).map((e) => [e.id, e.practice]))).toEqual({ [liveEp]: false, [practiceEp]: true });
    const log = JSON.parse((await api.request({ method: 'GET', url: '/organization/webhooks/deliveries', cookie: t.owner.cookie })).body).deliveries as { endpointId: string }[];
    expect(log.map((d) => d.endpointId)).toEqual([practiceEp]);
    expect((await api.request({ method: 'DELETE', url: `/organization/webhooks/${practiceEp}`, cookie: t.owner.cookie })).statusCode).toBe(204);
  });
});

describe('website robots', () => {
  it('"none" inside another directive or for another crawler does not forbid; a longer name is not ours', () => {
    expect(parseHtml('<html><head><meta name="robots" content="index, follow, max-image-preview:none"></head><body>Hello</body></html>').noindex).toBe(false);
    expect(parseHtml('<html><head><meta name="robots" content="noindex"></head><body>Hello</body></html>').noindex).toBe(true);
    expect(robotsAllows('User-agent: bot\nDisallow: /', '/x')).toBe(true);
    expect(robotsAllows('User-agent: HRVoiceBot\nDisallow: /', '/x')).toBe(false);
  });
});

describe('a late hand-over', () => {
  it('the line connected after the wait: the call is no longer marked "Needs a person"', async () => {
    const t = await linesSetup(api);
    const c = await incomingCall(api, t, new Date('2026-12-23T06:30:00Z'));
    const db = linesDb().app;
    const h = createHandover({
      database: db, gate: createCallGate({ database: db, hoursEnforced: true }), enabled: true, waitMs: 100,
      line: { connect: () => new Promise((r) => setTimeout(() => r('connected'), 250)) },
    });
    expect(await h.request({ organizationId: t.orgId, voiceSessionId: c.voiceSessionId }, '+919810000702', 'straight')).toMatchObject({ ok: false, reason: 'no_answer' });
    await new Promise((r) => setTimeout(r, 600));
    const r = await linesDb().sup.db.execute<{ s: string; n: string | null }>(sql`
      select (select status from call_handovers where voice_session_id = ${c.voiceSessionId}) as s, results->>'systemResult' as n from voice_sessions where id = ${c.voiceSessionId}`);
    expect(r[0]).toEqual({ s: 'connected', n: null });
  });
});
