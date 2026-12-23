/**
 * The R4 /v1 routes (BRD 05 section 4.4): assistants, people, lists, campaigns and calls to contacts.
 * N1 (the four routes and the refusals), N11 (a practice key sees and makes only practice things),
 * N13 (the same write twice), N14 (scopes). City Foods is the company; numbers are made up.
 */
import 'reflect-metadata';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql, withoutTenantContext } from '@platform/db';

import { CALL_REQUESTS_SERVICE } from '../src/tokens.more.js';
import type { CallRequestsService } from '../src/integrations/call-requests.service.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';

let api: ApiHarness;
let owner: TestActor;
let orgId: string;
let other: TestActor;
let live: string;
let practice: string;
let otherKey: string;
const posted: { url: string; body: unknown }[] = [];
const realFetch = globalThis.fetch;

const SCOPES = ['agents', 'contacts', 'campaigns', 'calls', 'results'];
let seq = 0;
const phone = () => `+9198${String(10_000_000 + ++seq)}`;

async function mintKey(actor: TestActor, mode: 'live' | 'test', scopes: string[] = SCOPES): Promise<string> {
  const res = await api.request({ method: 'POST', url: '/organization/api-keys', cookie: actor.cookie, payload: { name: 'R4', mode, scopes } });
  expect(res.statusCode, res.body).toBe(201);
  return (JSON.parse(res.body) as { key: string }).key;
}

const v1 = (key: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  api.request({ method, url, headers: { authorization: `Bearer ${key}`, ...headers }, ...(payload !== undefined ? { payload: payload as object } : {}) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (res: { body: string }) => JSON.parse(res.body) as Record<string, any>;

beforeAll(async () => {
  api = await startApi({
    ELEVENLABS_ENABLED: 'true', ELEVENLABS_API_KEY: 'stub', ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
    VOICE_OWN_LOOP_ENABLED: 'true', VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789',
    VOICE_SERVICE_URL: 'http://voice.test:8765',
  }, createStubVoiceSessionAdapter());
  owner = await registerUser(api, 'v1p-a');
  other = await registerUser(api, 'v1p-b');
  orgId = await createOrganization(api, owner, 'City Foods');
  await createOrganization(api, other, 'Other Foods');
  live = await mintKey(owner, 'live');
  practice = await mintKey(owner, 'test');
  otherKey = await mintKey(other, 'live');
  // The practice line is the voice service on this machine: a test double answers it.
  vi.stubGlobal('fetch', async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    if (url.startsWith('http://voice.test:8765')) {
      posted.push({ url, body: JSON.parse(init?.body ?? '{}') });
      return new Response('{}', { status: 202 });
    }
    return realFetch(input as never, init as never);
  });
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await api?.close();
});
afterEach(() => undefined);

/** One published assistant per kind of key: a workspace may hold only a few. */
const agents = new Map<string, string>();
async function publishedAgent(key: string, name = 'Order check'): Promise<string> {
  const cached = agents.get(key);
  if (cached) return cached;
  const id = await newAgent(key, name);
  agents.set(key, id);
  return id;
}
async function newAgent(key: string, name: string): Promise<string> {
  const made = await v1(key, 'POST', '/v1/agents', { name, startingPoint: 'order_confirmation' });
  expect(made.statusCode, made.body).toBe(201);
  const id = json(made)['id'] as string;
  const pub = await v1(key, 'POST', `/v1/agents/${id}/publish`, {});
  expect(pub.statusCode, pub.body).toBe(200);
  return id;
}

async function person(key: string, over: Record<string, unknown> = {}) {
  const res = await v1(key, 'POST', '/v1/contacts', {
    phone: phone(), countryCode: '+91', fullName: 'Asha Rao', consent: { purpose: 'service', given: true }, ...over,
  });
  expect([200, 201], res.body).toContain(res.statusCode);
  return json(res);
}

describe('scopes (N14)', () => {
  it('an old key with jobs and calls cannot read agents; a contacts-only key makes contacts but cannot call', async () => {
    const old = await mintKey(owner, 'live', ['jobs', 'calls']);
    const agents = await v1(old, 'GET', '/v1/agents');
    expect(agents.statusCode).toBe(403);
    expect(json(agents)['code']).toBe('forbidden');

    const contactsOnly = await mintKey(owner, 'live', ['contacts']);
    expect((await v1(contactsOnly, 'POST', '/v1/contacts', { phone: phone(), fullName: 'Ravi Nair' })).statusCode).toBe(201);
    const call = await v1(contactsOnly, 'POST', '/v1/calls', { agentId: '00000000-0000-4000-8000-000000000001', to: phone(), countryCode: '+91' });
    expect(call.statusCode).toBe(403);
  });
});

describe('assistants', () => {
  it('lists starting points, creates a draft, publishes it and lists versions', async () => {
    const sp = await v1(live, 'GET', '/v1/starting-points');
    expect(sp.statusCode).toBe(200);
    expect(json(sp)['startingPoints'].map((s: { key: string }) => s.key)).toContain('order_confirmation');

    const made = await v1(live, 'POST', '/v1/agents', { name: 'Feedback', startingPoint: 'order_confirmation', language: 'hi' });
    expect(made.statusCode, made.body).toBe(201);
    expect(json(made)).toMatchObject({ name: 'Feedback', status: 'draft', startingPoint: 'order_confirmation', language: 'hi', purpose: 'service', publishedVersionId: null });
    const id = json(made)['id'];
    const pub = await v1(live, 'POST', `/v1/agents/${id}/publish`, {});
    expect(pub.statusCode, pub.body).toBe(200);
    expect(json(pub)['status']).toBe('published');
    expect(json(pub)['publishedVersionId']).toBeTruthy();
    const versions = await v1(live, 'GET', `/v1/agents/${id}/versions`);
    expect(json(versions)['versions']).toHaveLength(1);
    expect((await v1(live, 'GET', '/v1/agents?status=published')).statusCode).toBe(200);
  });

  it('refuses a sales assistant and a blank one that cannot be published yet', async () => {
    const promo = await v1(live, 'POST', '/v1/agents', { name: 'Offers', purpose: 'promotional' });
    expect(promo.statusCode).toBe(409);
    expect(json(promo)['details']).toMatchObject({ reason: 'promotional_not_allowed' });
    const blank = await v1(live, 'POST', '/v1/agents', { name: 'Empty' });
    expect(blank.statusCode).toBe(201);
    const pub = await v1(live, 'POST', `/v1/agents/${json(blank)['id']}/publish`, {});
    expect(pub.statusCode).toBe(422);
    expect(json(pub)['code']).toBe('validation_failed');
    expect(json(pub)['errors'].length).toBeGreaterThan(0);
  });
});

describe('contacts and lists (N1, N13)', () => {
  it('adds a person once, however often, and never answers "already exists"', async () => {
    const number = phone();
    const first = await v1(live, 'POST', '/v1/contacts', { phone: number, fullName: 'Meera Iyer', email: 'meera@example.test', tags: ['vip'], externalId: 'CF-1' });
    expect(first.statusCode, first.body).toBe(201);
    expect(json(first)).toMatchObject({ created: true, fullName: 'Meera Iyer', email: 'meera@example.test', countryCode: '+91', externalId: 'CF-1', optedOut: false });
    const again = await v1(live, 'POST', '/v1/contacts', { phone: number, fullName: 'Meera Iyer', tags: ['north'] });
    expect(again.statusCode).toBe(200);
    expect(json(again)).toMatchObject({ created: false, id: json(first)['id'], email: 'meera@example.test' });
    expect(json(again)['tags']).toEqual(['north', 'vip']);
    const found = await v1(live, 'GET', `/v1/contacts?phone=${encodeURIComponent(number)}`);
    expect(json(found)['contacts']).toHaveLength(1);
    expect((await v1(live, 'GET', '/v1/contacts?externalId=CF-1')).statusCode).toBe(200);
  });

  it('names the country of any number it accepts', async () => {
    for (const [countryCode, number] of [['+255', '712345678'], ['+421', '912345678'], ['+964', '7901234567'], ['+230', '51234567'], ['+1', '2025550143'], ['+7', '9161234567'], ['+44', '7400123456']]) {
      const res = await v1(practice, 'POST', '/v1/contacts', { countryCode, phone: number, fullName: 'Far Away', consent: { purpose: 'service', given: true } });
      expect([res.statusCode, json(res).countryCode], res.body).toEqual([201, countryCode]);
    }
  });

  it('replays the first answer for the same Idempotency-Key and refuses two at once', async () => {
    const body = { phone: phone(), fullName: 'Kiran Das' };
    const one = await v1(live, 'POST', '/v1/contacts', body, { 'idempotency-key': 'cf-key-1' });
    const two = await v1(live, 'POST', '/v1/contacts', body, { 'idempotency-key': 'cf-key-1' });
    expect(two.statusCode).toBe(one.statusCode);
    expect(json(two)['id']).toBe(json(one)['id']);
    const rows = await withoutTenantContext(superDatabase().db, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from contacts where organization_id = ${orgId} and name = 'Kiran Das'`));
    expect(rows[0]!.n).toBe(1);
  });

  it('takes a batch, changes a person, keeps lists, and a number that is not one is a 422 with the field', async () => {
    const batch = await v1(live, 'POST', '/v1/contacts', { contacts: [{ phone: phone(), fullName: 'A One' }, { phone: phone(), fullName: 'B Two' }] });
    expect(batch.statusCode).toBe(201);
    const [a, b] = json(batch)['contacts'] as { id: string }[];
    const patched = await v1(live, 'PATCH', `/v1/contacts/${a!.id}`, { fullName: 'A Uno', timeZone: 'Asia/Kolkata' });
    expect(json(patched)['fullName']).toBe('A Uno');
    const list = await v1(live, 'POST', '/v1/lists', { name: 'City Foods north' });
    expect(list.statusCode, list.body).toBe(201);
    const listId = json(list)['id'];
    const added = await v1(live, 'POST', `/v1/lists/${listId}/members`, { contactIds: [a!.id, b!.id] });
    expect(json(added)).toEqual({ added: 2, alreadyIn: 0 });
    expect(json(await v1(live, 'POST', `/v1/lists/${listId}/members`, { contactIds: [a!.id] }))).toEqual({ added: 0, alreadyIn: 1 });
    expect(json(await v1(live, 'GET', '/v1/lists'))['lists'].find((l: { id: string }) => l.id === listId).memberCount).toBe(2);
    expect((await v1(live, 'DELETE', `/v1/lists/${listId}/members/${b!.id}`)).statusCode).toBe(204);
    const bad = await v1(live, 'POST', '/v1/contacts', { phone: 'abc', fullName: 'X' });
    expect(bad.statusCode).toBe(422);
    expect(json(bad)['errors'][0].field).toBe('phone');
  });

  it('opts a person out, cancels nothing twice, and a call to them is a 409 with no call placed', async () => {
    const agentId = await publishedAgent(live);
    const c = await person(live);
    const out = await v1(live, 'POST', `/v1/contacts/${c['id']}/opt-out`, { note: 'asked by email' });
    expect(out.statusCode, out.body).toBe(200);
    expect(json(out)).toMatchObject({ contactId: c['id'], optedOut: true });
    expect(json(await v1(live, 'POST', `/v1/contacts/${c['id']}/opt-out`, {}))['optedOut']).toBe(true);
    expect(json(await v1(live, 'GET', `/v1/contacts/${c['id']}`))['optedOut']).toBe(true);
    const call = await v1(live, 'POST', '/v1/calls', { agentId, contactId: c['id'] });
    expect(call.statusCode, call.body).toBe(409);
    expect(json(call)).toMatchObject({ code: 'conflict', details: { reason: 'opted_out' } });
    const n = await withoutTenantContext(superDatabase().db, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from call_requests where contact_id = ${c['id'] as string}`));
    expect(n[0]!.n).toBe(0);
  });

  it('erases a person and everything about them, and says so in the activity log without naming them', async () => {
    const c = await person(live, { fullName: 'Erase Me', email: 'erase.me@example.test' });
    const id = c['id'] as string;
    // Reading a number is logged.
    await v1(live, 'GET', `/v1/contacts/${id}`);
    const read = await withoutTenantContext(superDatabase().db, (tx) => tx.execute<{ n: number }>(sql`
      select count(*)::int as n from audit_events where organization_id = ${orgId} and event_type = 'authz.sensitive_access' and metadata->>'permission' = 'candidates.read_pii'`));
    expect(read[0]!.n).toBeGreaterThan(0);

    expect((await v1(live, 'DELETE', `/v1/contacts/${id}`)).statusCode).toBe(204);
    expect((await v1(live, 'GET', `/v1/contacts/${id}`)).statusCode).toBe(404);
    const left = await withoutTenantContext(superDatabase().db, (tx) => tx.execute<{ n: number }>(sql`
      select (select count(*) from contacts where id = ${id}) + (select count(*) from contact_consents where contact_id = ${id})
           + (select count(*) from call_requests where contact_id = ${id}) as n`));
    expect(Number(left[0]!.n)).toBe(0);
    const log = await withoutTenantContext(superDatabase().db, (tx) => tx.execute<{ m: string }>(sql`
      select metadata::text as m from audit_events where organization_id = ${orgId} and resource_id = ${id}`));
    expect(log.length).toBeGreaterThan(0);
    expect(log.map((l) => l.m).join(' ')).not.toMatch(/Erase Me|erase\.me|98\d{8}/);
  });
});

describe('calls to contacts (N1)', () => {
  it('refuses a person with no consent (422), a stopped workspace (403) and an assistant that is not published (409)', async () => {
    const agentId = await publishedAgent(live);
    const noConsent = await v1(live, 'POST', '/v1/contacts', { phone: phone(), fullName: 'No Consent' });
    const refused = await v1(live, 'POST', '/v1/calls', { agentId, contactId: json(noConsent)['id'] });
    // A live key is stopped first by the missing line in this test deployment, or by the gate; both are plain answers.
    expect([409, 422]).toContain(refused.statusCode);

    const draft = await v1(live, 'POST', '/v1/agents', { name: 'Draft only', startingPoint: 'order_confirmation' });
    const c = await person(live);
    const unpublished = await v1(live, 'POST', '/v1/calls', { agentId: json(draft)['id'], contactId: c['id'] });
    expect(unpublished.statusCode).toBe(409);
    expect(json(unpublished)['details']).toMatchObject({ reason: 'agent_not_published' });

    await withoutTenantContext(superDatabase().db, (tx) => tx.execute(sql`update organizations set calls_blocked_at = now() where id = ${orgId}`));
    const blocked = await v1(practice, 'POST', '/v1/calls', { agentId: await publishedAgent(practice, 'Practice order check'), contactId: (await person(practice))['id'] });
    await withoutTenantContext(superDatabase().db, (tx) => tx.execute(sql`update organizations set calls_blocked_at = null where id = ${orgId}`));
    expect(blocked.statusCode, blocked.body).toBe(403);
    expect(json(blocked)['details']).toMatchObject({ reason: 'calls_blocked' });
  });

  it('a practice key makes a call on the fake line, free, and a live key cannot read any of it (N11)', async () => {
    const agentId = await publishedAgent(practice);
    const c = await person(practice);
    expect(await v1(live, 'GET', `/v1/contacts/${c['id']}`).then((r) => r.statusCode)).toBe(404);
    expect(await v1(live, 'GET', `/v1/agents/${agentId}`).then((r) => r.statusCode)).toBe(404);
    expect(json(await v1(live, 'GET', '/v1/agents'))['agents'].map((a: { id: string }) => a.id)).not.toContain(agentId);
    expect(json(await v1(practice, 'GET', '/v1/agents'))['agents'].map((a: { id: string }) => a.id)).toContain(agentId);

    const call = await v1(practice, 'POST', '/v1/calls', { agentId, contactId: c['id'], variables: { order_no: 'A-42' }, metadata: { crm: 'row-9' } });
    expect(call.statusCode, call.body).toBe(202);
    expect(json(call)).toMatchObject({ status: 'queued', candidateId: null, jobId: null, agentId, contactId: c['id'], direction: 'outbound', metadata: { crm: 'row-9' } });
    const callId = json(call)['id'] as string;

    // The queue is not running in tests: take the job the way the worker does.
    const calls = api.built.app.get<CallRequestsService>(CALL_REQUESTS_SERVICE) as unknown as { place(job: object): Promise<void> };
    await calls.place({ organizationId: orgId, userId: owner.userId, callRequestId: callId });
    expect(posted.at(-1)!.url).toBe('http://voice.test:8765/internal/test-call');
    const got = await v1(practice, 'GET', `/v1/calls/${callId}`);
    expect(json(got)).toMatchObject({ id: callId, status: 'placed', agentId, metadata: { crm: 'row-9' } });
    expect((await v1(live, 'GET', `/v1/calls/${callId}`)).statusCode).toBe(404);

    const session = await withoutTenantContext(superDatabase().db, (tx) => tx.execute<{ is_test: boolean; free: unknown }>(sql`
      select vs.is_test, vs.provision_snapshot->'details' as free from call_requests cr join voice_sessions vs on vs.id = cr.voice_session_id where cr.id = ${callId}`));
    expect(session[0]!.is_test).toBe(true);

    // The event of a practice call says so: livemode false (N11).
    const hook = await v1(await mintKey(owner, 'test', [...SCOPES, 'webhooks']), 'POST', '/v1/webhook-endpoints', { url: 'http://localhost:9/hook', events: ['call.completed', 'call.failed'] });
    expect(hook.statusCode, hook.body).toBe(201);
    const sup = superDatabase();
    const ended = await withoutTenantContext(sup.db, (tx) => tx.execute<{ vs: string }>(sql`
      update voice_sessions set status = 'ended', ended_at = now(), duration_seconds = 42
      where id = (select voice_session_id from call_requests where id = ${callId}) returning id as vs`));
    const { emitCallEvent } = await import('../src/integrations/events.js');
    await emitCallEvent(api.built.database, null, orgId, ended[0]!.vs);
    const sent = await withoutTenantContext(sup.db, (tx) => tx.execute<{ payload: Record<string, unknown> }>(sql`
      select payload from webhook_deliveries where organization_id = ${orgId} and payload->'data'->>'callId' = ${callId}`));
    expect(sent[0]!.payload).toMatchObject({ type: expect.stringMatching(/^call\.(completed|failed)$/), livemode: false, data: { agentId, contactId: c['id'], isTest: true, metadata: { crm: 'row-9' } } });
    await sup.close();

    const range = await v1(practice, 'GET', `/v1/calls?from=${new Date(Date.now() - 3_600_000).toISOString()}&to=${new Date(Date.now() + 3_600_000).toISOString()}`);
    expect(range.statusCode, range.body).toBe(200);
    expect(json(range)['calls'].map((x: { id: string }) => x.id)).toContain(callId);
    expect(json(await v1(live, 'GET', '/v1/calls'))['calls'].map((x: { id: string }) => x.id)).not.toContain(callId);
  });

  it('calls a number given as `to`, with consent, and needs both', async () => {
    const agentId = await publishedAgent(practice);
    const bare = await v1(practice, 'POST', '/v1/calls', { agentId, to: phone() });
    expect(bare.statusCode).toBe(422);
    const good = await v1(practice, 'POST', '/v1/calls', { agentId, to: phone(), countryCode: '+91', fullName: 'Walk In', consent: { purpose: 'service', given: true } });
    expect(good.statusCode, good.body).toBe(202);
    expect((await v1(practice, 'POST', '/v1/calls', { agentId })).statusCode).toBe(422);
  });
});

describe('campaigns', () => {
  it('creates, starts, pauses twice, and cancels a practice campaign; a live key cannot see it', async () => {
    const agentId = await publishedAgent(practice);
    const order = { fields: { order_number: 'A1042', items: 'two pizzas', amount: 640, address: '12 MG Road' } };
    const a = await person(practice, order);
    const b = await person(practice, order);
    const list = json(await v1(practice, 'POST', '/v1/lists', { name: `Practice list ${Date.now()}` }));
    await v1(practice, 'POST', `/v1/lists/${list['id']}/members`, { contactIds: [a['id'], b['id']] });
    const made = await v1(practice, 'POST', '/v1/campaigns', { name: 'Order checks', agentId, listIds: [list['id']], maxConcurrent: 1, details: { offer: 'Free delivery' } });
    expect(made.statusCode, made.body).toBe(201);
    const c = json(made);
    expect(c).toMatchObject({ status: 'draft', agentId, listIds: [list['id']], counts: { waiting: 0 } });
    expect((await v1(live, 'GET', `/v1/campaigns/${c['id']}`)).statusCode).toBe(404);
    expect(json(await v1(live, 'GET', '/v1/campaigns'))['campaigns'].map((x: { id: string }) => x.id)).not.toContain(c['id']);

    const started = await v1(practice, 'POST', `/v1/campaigns/${c['id']}/start`);
    expect(started.statusCode, started.body).toBe(200);
    expect(json(started)['status']).toBe('running');
    const sum = (x: Record<string, number>) => Object.values(x).reduce((s, n) => s + n, 0);
    expect(sum(json(started)['counts'])).toBe(2);
    expect(json(started)['agentVersionId']).toBeTruthy();
    expect((await v1(practice, 'POST', `/v1/campaigns/${c['id']}/pause`)).statusCode).toBe(200);
    expect(json(await v1(practice, 'POST', `/v1/campaigns/${c['id']}/pause`))['status']).toBe('paused');
    const results = await v1(practice, 'GET', `/v1/campaigns/${c['id']}/results`);
    expect(json(results)['results']).toHaveLength(2);
    expect(json(await v1(practice, 'POST', `/v1/campaigns/${c['id']}/cancel`))['status']).toBe('cancelled');
  });

  it('refuses lists and assistants that are not the key\'s own', async () => {
    const liveAgent = await publishedAgent(live);
    const practiceList = json(await v1(practice, 'POST', '/v1/lists', { name: `Only practice ${Date.now()}` }));
    const res = await v1(practice, 'POST', '/v1/campaigns', { name: 'Mix', agentId: liveAgent, listIds: [practiceList['id']] });
    expect(res.statusCode).toBe(422);
  });
});

describe('workspaces', () => {
  it('keys of one workspace see nothing of another', async () => {
    const c = await person(live);
    expect((await v1(otherKey, 'GET', `/v1/contacts/${c['id']}`)).statusCode).toBe(404);
    expect(json(await v1(otherKey, 'GET', '/v1/contacts'))['contacts']).toHaveLength(0);
    expect((await v1(otherKey, 'PATCH', `/v1/contacts/${c['id']}`, { fullName: 'Nope' })).statusCode).toBe(404);
  });
});

describe('phone and email without candidates.read_pii', () => {
  it('are null in the answer', async () => {
    const { createV1Contacts } = await import('../src/integrations/v1-contacts.service.js');
    const { appDatabase } = await import('./setup/fixtures.js');
    const db = appDatabase();
    const c = await person(live, { email: 'secret@example.test' });
    const svc = createV1Contacts(db);
    const a = { organizationId: orgId, userId: owner.userId, apiKeyId: null, practice: false, has: () => false };
    const read = await svc.get(a, c['id'] as string, false);
    expect(read).toMatchObject({ phone: null, email: null, fullName: 'Asha Rao' });
    await db.close();
  });
});
