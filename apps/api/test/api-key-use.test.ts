/**
 * 600 requests a minute per key, counted across every server we run (05 N9), and what each key did over 7 days (05 N10).
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenantContext } from '@platform/db';

import { bucketOf, createKeyUse, medianEdge, WAIT_EDGES } from '../src/integrations/api-keys.use.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { appDatabase } from './setup/fixtures.js';
import { KEY_USE_SERVICE } from '../src/tokens.more.js';

let a: ApiHarness;
let b: ApiHarness;
let owner: TestActor;
let other: TestActor;
let orgId: string;

async function newKey(actor: TestActor, scopes = ['jobs', 'contacts']): Promise<{ id: string; key: string }> {
  const res = await a.request({ method: 'POST', url: '/organization/api-keys', cookie: actor.cookie, payload: { name: 'Use', mode: 'live', scopes } });
  return JSON.parse(res.body) as { id: string; key: string };
}

beforeAll(async () => {
  // Two servers on one database: the limit must not be counted per server.
  a = await startApi();
  b = await startApi();
  owner = await registerUser(a, 'use-a');
  other = await registerUser(a, 'use-b');
  orgId = await createOrganization(a, owner, 'City Foods');
  await createOrganization(a, other, 'Other Foods');
}, 120_000);
afterAll(async () => {
  await a?.close();
  await b?.close();
});

/** The limit counts in whole minutes: never start a count that a minute boundary could split. */
async function insideAMinute() {
  const wait = 60 - new Date().getSeconds();
  if (wait < 25) await new Promise((r) => setTimeout(r, wait * 1000 + 300));
}

describe('N9: one limit for every server', () => {
  it('the 601st request in a minute, split across two servers, gets 429 with Retry-After', async () => {
    await insideAMinute();
    const { key } = await newKey(owner);
    const ping = (api: ApiHarness) => api.request({ method: 'GET', url: '/v1/ping', headers: { authorization: `Bearer ${key}` } });
    const answers: Awaited<ReturnType<typeof ping>>[] = [];
    for (let sent = 0; sent < 601; sent += 20) {
      const batch = await Promise.all(Array.from({ length: Math.min(20, 601 - sent) }, (_, i) => ping((sent + i) % 2 === 0 ? a : b)));
      answers.push(...batch);
    }
    expect(answers.filter((r) => r.statusCode === 200)).toHaveLength(600);
    const limited = answers.filter((r) => r.statusCode === 429);
    expect(limited).toHaveLength(1);
    const res = limited[0]!;
    expect(JSON.parse(res.body)).toMatchObject({ code: 'rate_limited' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
    expect(res.headers['x-ratelimit-limit']).toBe('600');
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    // An answer inside the limit says how many are left.
    expect(answers.find((r) => r.statusCode === 200)!.headers['x-ratelimit-limit']).toBe('600');
    expect(Number(answers[0]!.headers['x-ratelimit-remaining'])).toBeLessThan(600);
  }, 120_000);

  it('another key has its own 600', async () => {
    const { key } = await newKey(owner);
    expect((await a.request({ method: 'GET', url: '/v1/ping', headers: { authorization: `Bearer ${key}` } })).statusCode).toBe(200);
  });

  it('costs one statement a request: measured against a transaction that does nothing', async () => {
    const db = appDatabase();
    const use = createKeyUse(db);
    const { id } = await newKey(owner);
    const ctx = { organizationId: orgId, userId: owner.userId };
    const N = 300;
    const time = async (work: (tx: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<unknown>) => {
      const t0 = performance.now();
      for (let i = 0; i < N; i += 1) await withTenantContext(db.db, ctx, work);
      return (performance.now() - t0) / N;
    };
    const base = await time((tx) => tx.execute(sql`select 1`));
    const hit = await time((tx) => use.hit(tx, orgId, id));
    // Printed so the number is on record; the bound is generous so a slow machine does not fail it.
    console.log(`rate limit cost per request: ${(hit - base).toFixed(3)} ms (transaction alone ${base.toFixed(3)} ms, with the count ${hit.toFixed(3)} ms)`);
    expect(hit - base).toBeLessThan(5);
    await use.onModuleDestroy();
    await db.close();
  });
});

describe('N10: what each key did', () => {
  it('shows 13 requests and 3 errors for today after 10 good calls and 3 bad ones', async () => {
    const { id, key } = await newKey(owner);
    const get = (url: string) => a.request({ method: 'GET', url, headers: { authorization: `Bearer ${key}` } });
    for (let i = 0; i < 10; i += 1) expect((await get('/v1/ping')).statusCode).toBe(200);
    for (let i = 0; i < 3; i += 1) expect((await get('/v1/contacts/00000000-0000-4000-8000-0000000000aa')).statusCode).toBe(404);

    const usage = await a.request({ method: 'GET', url: `/organization/api-keys/${id}/usage`, cookie: owner.cookie });
    expect(usage.statusCode, usage.body).toBe(200);
    const u = JSON.parse(usage.body) as { days: { day: string; requests: number; errors: number }[]; requests: number; errors: number; medianWaitMs: number; lastRoute: string; lastRequestAt: string };
    expect(u.days).toHaveLength(7);
    expect(u.days.at(-1)).toMatchObject({ requests: 13, errors: 3 });
    expect(u).toMatchObject({ requests: 13, errors: 3, lastRoute: 'GET /v1/contacts/:id' });
    expect(WAIT_EDGES).toContain(u.medianWaitMs);
    expect(new Date(u.lastRequestAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    // Another company cannot read it.
    expect((await a.request({ method: 'GET', url: `/organization/api-keys/${id}/usage`, cookie: other.cookie })).statusCode).toBe(404);
  });

  it('adds up across two servers', async () => {
    const { id, key } = await newKey(owner);
    for (const api of [a, b, a, b]) await api.request({ method: 'GET', url: '/v1/ping', headers: { authorization: `Bearer ${key}` } });
    await b.built.app.get<ReturnType<typeof createKeyUse>>(KEY_USE_SERVICE).flush();
    const usage = await a.request({ method: 'GET', url: `/organization/api-keys/${id}/usage`, cookie: owner.cookie });
    expect(JSON.parse(usage.body).requests).toBe(4);
  });

  it('puts an answer time in the right bucket and finds the middle', () => {
    expect([bucketOf(3), bucketOf(10), bucketOf(11), bucketOf(5000), bucketOf(9000)]).toEqual([0, 0, 1, 8, 9]);
    expect(medianEdge([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(medianEdge([5, 0, 0, 5, 0, 0, 0, 0, 0, 0])).toBe(10);
    expect(medianEdge([1, 0, 0, 5, 0, 0, 0, 0, 0, 0])).toBe(100);
  });
});
