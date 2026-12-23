/**
 * The newer events (05 J2, N5, N7, N8): each goes only to endpoints that chose it and only once per thing; an
 * assistant's call carries the assistant and the person, not a job; every try of a delivery is kept; an endpoint that
 * keeps failing is paused and its owner told once; and sending goes through the outgoing-request guard.
 */
import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { handleWebhookJob } from '../src/integrations/deliver.js';
import { emitCallEvent, emitCallStarted, emitEvent, type WebhookEvent } from '../src/integrations/events.js';
import type { WebhookJob } from '../src/jobs/queue.js';
import { createSafeFetch } from '../src/net/safe-fetch.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { startApi, type ApiHarness } from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';
import { closeLinesDb, incomingCall, linesSetup } from './setup/lines-fixtures.js';

let api: ApiHarness;
let server: Server;
let base: string;
let replyStatus = 200;
const hits: { path: string; body: string }[] = [];
const jobs: WebhookJob[] = [];
const queue = { enqueueWebhook: async (job: WebhookJob) => void jobs.push(job) };
const send = createSafeFetch({ allowPrivate: true });
const emails: { to: string; subject: string; text: string }[] = [];
const notifications = { sendEmail: async (m: { to: string; subject: string; text: string }) => void emails.push(m) };

type Org = Awaited<ReturnType<typeof linesSetup>> & { key: string };

async function org(): Promise<Org> {
  const t = await linesSetup(api);
  const minted = await api.request({
    method: 'POST',
    url: '/organization/api-keys',
    cookie: t.owner.cookie,
    payload: { name: 'Hooks', mode: 'live', scopes: ['calls', 'results', 'webhooks'] },
  });
  expect(minted.statusCode, minted.body).toBe(201);
  return { ...t, key: JSON.parse(minted.body).key as string };
}

const v1 = (o: Org, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  api.request({ method, url, headers: { authorization: `Bearer ${o.key}` }, ...(payload ? { payload } : {}) });

async function endpoint(o: Org, events: string[], path = '/hook') {
  const res = await v1(o, 'POST', '/v1/webhook-endpoints', { url: `${base}${path}`, events });
  expect(res.statusCode, res.body).toBe(201);
  return JSON.parse(res.body) as { id: string; secret: string };
}

async function sup<T extends Record<string, unknown>>(query: ReturnType<typeof sql>) {
  const db = superDatabase();
  try {
    return await db.db.execute<T>(query);
  } finally {
    await db.close();
  }
}

/** The jobs made by `fn`. */
async function queued(fn: () => Promise<unknown>): Promise<WebhookJob[]> {
  const before = jobs.length;
  await fn();
  return jobs.slice(before);
}

const deliveredTo = async (job: WebhookJob) =>
  (await sup<{ endpoint_id: string }>(sql`select endpoint_id from webhook_deliveries where id = ${job.deliveryId}`))[0]!.endpoint_id;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      hits.push({ path: req.url ?? '', body });
      if (req.url === '/redirect') {
        res.statusCode = 302;
        res.setHeader('location', `${base}/landed`);
        res.end();
        return;
      }
      res.statusCode = replyStatus;
      res.end(replyStatus === 200 ? 'ok' : 'oops: the order system is down');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
  await new Promise((r) => server?.close(r));
});

describe('emitEvent', () => {
  it('goes only to endpoints that chose it; an endpoint subscribed to the three old events never gets a new one', async () => {
    const o = await org();
    const old = await endpoint(o, ['call.completed', 'call.failed', 'ticket.updated']);
    const wide = await endpoint(o, ['minutes.low', 'campaign.finished']);
    const made = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 12, threshold: 20 }));
    expect(made).toHaveLength(1);
    expect(await deliveredTo(made[0]!)).toBe(wide.id);
    expect(await queued(() => emitEvent(api.built.database, queue, o.orgId, 'action.failed', { callId: 'x' }))).toHaveLength(0);
    // The old endpoint is untouched by every new type.
    const n = await sup<{ n: number }>(sql`select count(*)::int as n from webhook_deliveries where endpoint_id = ${old.id}`);
    expect(n[0]!.n).toBe(0);
  });

  it('at most once per thing: the same onceKey makes no second delivery, another key does', async () => {
    const o = await org();
    await endpoint(o, ['campaign.finished']);
    const emit = (key: string) => queued(() => emitEvent(api.built.database, queue, o.orgId, 'campaign.finished', { campaignId: 'c1', counts: {} }, { onceKey: key }));
    expect(await emit('campaign.finished:c1')).toHaveLength(1);
    expect(await emit('campaign.finished:c1')).toHaveLength(0);
    expect(await emit('campaign.finished:c2')).toHaveLength(1);
    // Two emits racing each other still give one.
    const both = await queued(() => Promise.all([emit('k'), emit('k')]));
    expect(both).toHaveLength(1);
  });

  it('skips a paused or deleted endpoint, and another workspace\'s endpoints', async () => {
    const o = await org();
    const other = await org();
    const paused = await endpoint(o, ['minutes.low']);
    const gone = await endpoint(o, ['minutes.low']);
    const live = await endpoint(o, ['minutes.low']);
    await endpoint(other, ['minutes.low']);
    await sup(sql`update webhook_endpoints set paused_at = now() where id = ${paused.id}`);
    expect((await v1(o, 'DELETE', `/v1/webhook-endpoints/${gone.id}`)).statusCode).toBe(200);
    const made = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 1, threshold: 5 }));
    expect(made).toHaveLength(1);
    expect(await deliveredTo(made[0]!)).toBe(live.id);
  });

  it('never throws, even when the database is not there', async () => {
    await expect(
      emitEvent({ db: { transaction: async () => { throw new Error('down'); } } } as never, queue, 'o', 'minutes.low', {}, { logger: { error: () => undefined } }),
    ).resolves.toBeUndefined();
  });
});

describe('an assistant\'s call', () => {
  it('sends call.started, then call.completed and call.analyzed once each, with the assistant and the person and no job', async () => {
    const o = await org();
    const hook = await endpoint(o, ['call.started', 'call.completed', 'call.analyzed']);
    const startedJobs: WebhookJob[] = [];
    const { voiceSessionId, agentId } = await incomingCall(api, o, new Date(), '919811855557', {
      onStarted: async (org_, vs) => {
        startedJobs.push(...(await queued(() => emitCallStarted(api.built.database, queue, org_, vs))));
      },
    });
    expect(startedJobs).toHaveLength(1);
    const started = (await sup<{ payload: Record<string, unknown> }>(sql`select payload from webhook_deliveries where id = ${startedJobs[0]!.deliveryId}`))[0]!.payload;
    expect(started).toMatchObject({ type: 'call.started', data: { agentId, contactId: null, campaignId: null, direction: 'inbound', isTest: false, metadata: null } });
    expect(Object.keys(started['data'] as object).sort()).toEqual(['agentId', 'callId', 'campaignId', 'contactId', 'direction', 'isTest', 'metadata']);
    // Not before it ends.
    expect(await queued(() => emitCallEvent(api.built.database, queue, o.orgId, voiceSessionId))).toHaveLength(0);

    await sup(sql`
      update voice_sessions set status = 'ended', duration_seconds = 75, ended_at = now(),
        transcript = ${JSON.stringify([{ role: 'user', message: 'Do you have the price list?' }])}::jsonb,
        summary = 'Asked for the price list.', outcome = 'answered',
        results = ${JSON.stringify({ fields: { reason: 'price list' }, toolRuns: [{ name: 'secret-thing' }] })}::jsonb
      where id = ${voiceSessionId}`);
    const ended = await queued(() => emitCallEvent(api.built.database, queue, o.orgId, voiceSessionId));
    expect(ended).toHaveLength(2);
    // The reconcile path can run again: nothing more is sent.
    expect(await queued(() => emitCallEvent(api.built.database, queue, o.orgId, voiceSessionId))).toHaveLength(0);

    const payloads = await sup<{ payload: { type: string; data: Record<string, unknown> } }>(sql`
      select payload from webhook_deliveries where endpoint_id = ${hook.id} order by created_at`);
    const types = payloads.map((p) => p.payload.type);
    expect(types).toEqual(['call.started', 'call.completed', 'call.analyzed']);
    const completed = payloads[1]!.payload.data;
    expect(completed).toMatchObject({
      agentId, contactId: null, campaignId: null, direction: 'inbound', outcome: 'answered', results: { reason: 'price list' }, metadata: null, isTest: false,
    });
    expect(completed).not.toHaveProperty('jobId');
    expect(completed).not.toHaveProperty('candidateId');
    // What the assistant ran during the call is not part of the event.
    expect(JSON.stringify(completed)).not.toContain('secret-thing');
    expect(payloads[2]!.payload.data).toEqual(completed);
  });

  it('a call that did not connect is call.failed and is not "analyzed"', async () => {
    const o = await org();
    const hook = await endpoint(o, ['call.completed', 'call.failed', 'call.analyzed']);
    const { voiceSessionId } = await incomingCall(api, o, new Date());
    await sup(sql`update voice_sessions set status = 'failed', failure_reason = 'no_answer', ended_at = now() where id = ${voiceSessionId}`);
    await emitCallEvent(api.built.database, queue, o.orgId, voiceSessionId);
    const rows = await sup<{ event: string }>(sql`select event from webhook_deliveries where endpoint_id = ${hook.id}`);
    expect(rows.map((r) => r.event)).toEqual(['call.failed']);
  });
});

describe('practice endpoints and the signed-in owner', () => {
  it('the owner opens the tries, changes the events and resumes a practice endpoint; a live key cannot see it', async () => {
    const o = await org();
    const minted = await api.request({
      method: 'POST', url: '/organization/api-keys', cookie: o.owner.cookie,
      payload: { name: 'Practice hooks', mode: 'test', scopes: ['calls', 'results', 'webhooks'] },
    });
    const practiceKey = JSON.parse(minted.body).key as string;
    const hook = await endpoint({ ...o, key: practiceKey }, ['minutes.low']);
    const delivery = (await sup<{ id: string }>(sql`
      insert into webhook_deliveries (organization_id, endpoint_id, event, payload, status, attempts)
      values (${o.orgId}, ${hook.id}, 'minutes.low', '{}'::jsonb, 'failed', 1) returning id`))[0]!.id;
    await sup(sql`insert into webhook_delivery_attempts (organization_id, delivery_id, attempt, status_code, error) values (${o.orgId}, ${delivery}, 1, 500, 'HTTP 500')`);
    await sup(sql`update webhook_endpoints set paused_at = now() where id = ${hook.id}`);

    const owner = (method: 'GET' | 'PATCH', url: string, payload?: object) => api.request({ method, url, cookie: o.owner.cookie, ...(payload ? { payload } : {}) });
    const tries = await owner('GET', `/v1/webhook-deliveries/${delivery}/attempts`);
    expect(tries.statusCode, tries.body).toBe(200);
    expect(JSON.parse(tries.body).attempts).toMatchObject([{ attempt: 1, statusCode: 500, error: 'HTTP 500' }]);
    const changed = await owner('PATCH', `/v1/webhook-endpoints/${hook.id}`, { events: ['campaign.finished'], resume: true });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(JSON.parse(changed.body)).toMatchObject({ events: ['campaign.finished'], pausedAt: null, practice: true });

    expect((await v1(o, 'GET', `/v1/webhook-deliveries/${delivery}/attempts`)).statusCode).toBe(404);
    expect((await v1(o, 'PATCH', `/v1/webhook-endpoints/${hook.id}`, { resume: true })).statusCode).toBe(404);
  });
});

describe('every try is kept', () => {
  const tick = (i: number) => new Date(Date.now() + i * 60_000);

  /** Drive one delivery to the end: the attempts it takes, thrown away as the queue would retry them. */
  async function run(job: WebhookJob, opts: { notifications?: typeof notifications } = {}) {
    let tries = 0;
    for (let i = 1; i <= 13; i++) {
      tries++;
      try {
        await handleWebhookJob(api.built.database, job, { send, now: tick(i), webUrl: 'https://app.example.test', ...opts });
        break;
      } catch {
        /* the queue would try again */
      }
    }
    return tries;
  }

  it('500 on every try: 13 tries each with code, time, a short part of the reply and the error, then Failed', async () => {
    replyStatus = 500;
    const o = await org();
    const hook = await endpoint(o, ['minutes.low']);
    const [job] = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 1, threshold: 5 }));
    expect(await run(job!)).toBe(13);
    const row = (await sup<{ status: string; attempts: number }>(sql`select status, attempts from webhook_deliveries where id = ${job!.deliveryId}`))[0]!;
    expect(row).toEqual({ status: 'failed', attempts: 13 });

    const res = await v1(o, 'GET', `/v1/webhook-deliveries/${job!.deliveryId}/attempts`);
    const attempts = JSON.parse(res.body).attempts as { attempt: number; at: string; statusCode: number; reply: string; error: string }[];
    expect(attempts).toHaveLength(13);
    expect(attempts.map((a) => a.attempt)).toEqual([...Array(13).keys()].map((i) => i + 1));
    expect(attempts.every((a) => a.statusCode === 500 && a.error === 'HTTP 500' && a.reply === 'oops: the order system is down')).toBe(true);
    expect(attempts.map((a) => Date.parse(a.at))).toEqual([...attempts.map((a) => Date.parse(a.at))].sort((x, y) => x - y));
    // The list filters by status and endpoint.
    const failed = JSON.parse((await v1(o, 'GET', `/v1/webhook-deliveries?status=failed&endpointId=${hook.id}`)).body).deliveries as { id: string }[];
    expect(failed.map((d) => d.id)).toEqual([job!.deliveryId]);
    expect(JSON.parse((await v1(o, 'GET', `/v1/webhook-deliveries?status=delivered&endpointId=${hook.id}`)).body).deliveries).toEqual([]);
    // Erasing a person deletes their deliveries (privacy/erase.ts); the tries, with the customer's reply, go with them.
    await sup(sql`delete from webhook_deliveries where id = ${job!.deliveryId}`);
    expect((await sup<{ n: number }>(sql`select count(*)::int as n from webhook_delivery_attempts where delivery_id = ${job!.deliveryId}`))[0]!.n).toBe(0);
  });

  it('a delivery of another workspace has no attempts to read', async () => {
    replyStatus = 200;
    const o = await org();
    const other = await org();
    await endpoint(o, ['minutes.low']);
    const [job] = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 1, threshold: 5 }));
    await run(job!);
    expect((await v1(other, 'GET', `/v1/webhook-deliveries/${job!.deliveryId}/attempts`)).statusCode).toBe(404);
    expect(JSON.parse((await v1(o, 'GET', `/v1/webhook-deliveries/${job!.deliveryId}/attempts`)).body).attempts).toMatchObject([{ attempt: 1, statusCode: 200, reply: 'ok', error: null }]);
  });

  it('the fifth failed delivery in a row pauses the endpoint and emails the owner once; resuming turns it back on', async () => {
    replyStatus = 500;
    const o = await org();
    const hook = await endpoint(o, ['minutes.low']);
    emails.length = 0;
    const failOne = async (n: number) => {
      const [job] = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: n, threshold: 5 }));
      expect(job, `delivery ${n} made`).toBeTruthy();
      await run(job!, { notifications });
    };
    for (let n = 1; n <= 4; n++) await failOne(n);
    expect(emails).toHaveLength(0);
    expect(JSON.parse((await v1(o, 'GET', '/v1/webhook-endpoints')).body).endpoints[0].pausedAt).toBeNull();
    await failOne(5);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ to: o.owner.email });
    expect(emails[0]!.text).toContain('127.0.0.1');
    expect(emails[0]!.text).not.toContain(hook.secret);
    expect(JSON.parse((await v1(o, 'GET', '/v1/webhook-endpoints')).body).endpoints[0].pausedAt).not.toBeNull();

    // Nothing more is queued for it, so no sixth failure and no second email.
    expect(await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 6, threshold: 5 }))).toHaveLength(0);
    expect(emails).toHaveLength(1);

    replyStatus = 200;
    const resumed = await v1(o, 'PATCH', `/v1/webhook-endpoints/${hook.id}`, { resume: true });
    expect(resumed.statusCode, resumed.body).toBe(200);
    expect(JSON.parse(resumed.body)).toMatchObject({ id: hook.id, pausedAt: null });
    const [job] = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 7, threshold: 5 }));
    await run(job!, { notifications });
    expect((await sup<{ status: string }>(sql`select status from webhook_deliveries where id = ${job!.deliveryId}`))[0]!.status).toBe('delivered');
    expect((await sup<{ n: number }>(sql`select failed_in_a_row as n from webhook_endpoints where id = ${hook.id}`))[0]!.n).toBe(0);
  });

  it('an answer in between ends the run: four failures, one success, four failures do not pause', async () => {
    const o = await org();
    const hook = await endpoint(o, ['minutes.low']);
    const one = async (n: number) => {
      const [job] = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: n, threshold: 5 }));
      await run(job!, { notifications });
    };
    replyStatus = 500;
    for (let n = 1; n <= 4; n++) await one(n);
    replyStatus = 200;
    await one(5);
    replyStatus = 500;
    for (let n = 6; n <= 9; n++) await one(n);
    expect((await sup<{ paused: boolean }>(sql`select paused_at is not null as paused from webhook_endpoints where id = ${hook.id}`))[0]!.paused).toBe(false);
  });

  it('a delivery already queued when the endpoint was paused is not sent and not counted again', async () => {
    replyStatus = 200;
    const o = await org();
    const hook = await endpoint(o, ['minutes.low']);
    const [job] = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 1, threshold: 5 }));
    await sup(sql`update webhook_endpoints set paused_at = now(), failed_in_a_row = 5 where id = ${hook.id}`);
    const before = hits.length;
    await handleWebhookJob(api.built.database, job!, { send, notifications });
    expect(hits.length).toBe(before);
    expect((await sup<{ status: string; last_error: string }>(sql`select status, last_error from webhook_deliveries where id = ${job!.deliveryId}`))[0]).toEqual({ status: 'failed', last_error: 'endpoint_paused' });
    expect((await sup<{ n: number }>(sql`select failed_in_a_row as n from webhook_endpoints where id = ${hook.id}`))[0]!.n).toBe(5);
    // A paused endpoint's failed delivery cannot be sent again until it is resumed.
    expect((await v1(o, 'POST', `/v1/webhook-deliveries/${job!.deliveryId}/resend`)).statusCode).toBe(409);
  });
});

describe('sending goes through the outgoing-request guard', () => {
  it('a private address is refused at the send, with nothing sent', async () => {
    const o = await org();
    await endpoint(o, ['minutes.low']);
    const [job] = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 1, threshold: 5 }));
    const before = hits.length;
    await expect(handleWebhookJob(api.built.database, job!, { send: createSafeFetch({ allowPrivate: false }) })).rejects.toThrow();
    expect(hits.length).toBe(before);
    const a = (await sup<{ error: string; status_code: number | null }>(sql`select error, status_code from webhook_delivery_attempts where delivery_id = ${job!.deliveryId}`))[0]!;
    expect(a.status_code).toBeNull();
    expect(a.error).toMatch(/cannot be used|not public/);
  });

  it('a redirect is not followed', async () => {
    const o = await org();
    await endpoint(o, ['minutes.low'], '/redirect');
    const [job] = await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 1, threshold: 5 }));
    const before = hits.length;
    await expect(handleWebhookJob(api.built.database, job!, { send })).rejects.toThrow(/HTTP 302/);
    expect(hits.slice(before).map((h) => h.path)).toEqual(['/redirect']);
  });
});

describe('PATCH /v1/webhook-endpoints/:id', () => {
  it('changes the events and keeps the id and the secret', async () => {
    const o = await org();
    const hook = await endpoint(o, ['call.completed']);
    const before = (await sup<{ secret: string }>(sql`select secret from webhook_endpoints where id = ${hook.id}`))[0]!.secret;
    const res = await v1(o, 'PATCH', `/v1/webhook-endpoints/${hook.id}`, { events: ['call.failed', 'minutes.low', 'minutes.low'] });
    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ id: hook.id, events: ['call.failed', 'minutes.low'] });
    expect(res.body).not.toContain(before);
    expect((await sup<{ secret: string }>(sql`select secret from webhook_endpoints where id = ${hook.id}`))[0]!.secret).toBe(before);
    expect((await queued(() => emitEvent(api.built.database, queue, o.orgId, 'minutes.low', { minutesLeft: 1, threshold: 5 })))).toHaveLength(1);
  });

  it('refuses an unknown event, an empty change, and another workspace\'s endpoint', async () => {
    const o = await org();
    const other = await org();
    const hook = await endpoint(o, ['call.completed']);
    expect((await v1(o, 'PATCH', `/v1/webhook-endpoints/${hook.id}`, { events: ['call.exploded'] })).statusCode).toBe(422);
    expect((await v1(o, 'PATCH', `/v1/webhook-endpoints/${hook.id}`, {})).statusCode).toBe(422);
    expect((await v1(o, 'PATCH', `/v1/webhook-endpoints/${hook.id}`, { events: [] })).statusCode).toBe(422);
    expect((await v1(other, 'PATCH', `/v1/webhook-endpoints/${hook.id}`, { events: ['call.failed'] })).statusCode).toBe(404);
  });

  it('a new endpoint can choose the new events, and the old three still work as before', async () => {
    const o = await org();
    const all: WebhookEvent[] = ['call.started', 'call.analyzed', 'campaign.finished', 'minutes.low', 'action.completed', 'action.failed', 'contact.created', 'contact.updated', 'contact.opted_out', 'contact.deleted'];
    const res = await v1(o, 'POST', '/v1/webhook-endpoints', { url: `${base}/hook`, events: [...all, 'call.completed', 'ticket.updated'] });
    expect(res.statusCode, res.body).toBe(201);
    expect((await v1(o, 'POST', '/v1/webhook-endpoints', { url: `${base}/hook`, events: ['call.completed'] })).statusCode).toBe(201);
    expect((await v1(o, 'POST', '/v1/webhook-endpoints', { url: `${base}/hook`, events: ['nope'] })).statusCode).toBe(422);
  });
});
