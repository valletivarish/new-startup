/**
 * Events for calls we place and for people (04 F7): call.started when a call an assistant places becomes active, and
 * contact.created, contact.updated, contact.opted_out and contact.deleted, one person at a time. Nothing in a contact event
 * carries a name, a number, an email or a field value. City Foods; made-up numbers and @example.test emails.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createContactEvents } from '../src/contacts/contact-events.js';
import { emitCallStarted } from '../src/integrations/events.js';
import { createOwnLoopService, type OwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import type { Env } from '../src/config.js';
import { ENV } from '../src/tokens.js';
import { OWN_LOOP_SERVICE } from '../src/tokens.more.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let api: ApiHarness;
beforeAll(async () => {
  api = await startApi({ VOICE_OWN_LOOP_ENABLED: 'true', VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789' });
}, 120_000);
afterAll(async () => {
  await api?.close();
});

let seq = 0;
const number = () => `+9198100${String(8000 + ++seq).padStart(5, '0')}`.slice(0, 13);

async function workspace() {
  const owner = await registerUser(api, 'fe');
  const orgId = await createOrganization(api, owner, `fe-org-${Math.floor(Math.random() * 1e9)}`);
  const key = async (mode: 'live' | 'test') => {
    const res = await api.request({ method: 'POST', url: '/organization/api-keys', cookie: owner.cookie, payload: { name: 'Events', mode, scopes: ['contacts', 'webhooks', 'results', 'calls', 'agents'] } });
    expect(res.statusCode, res.body).toBe(201);
    return (JSON.parse(res.body) as { key: string }).key;
  };
  const live = await key('live');
  const practice = await key('test');
  const hook = async (k: string, events: string[]) => {
    const res = await api.request({ method: 'POST', url: '/v1/webhook-endpoints', headers: { authorization: `Bearer ${k}` }, payload: { url: 'http://127.0.0.1:9/hook', events } });
    expect(res.statusCode, res.body).toBe(201);
    return (JSON.parse(res.body) as { id: string }).id;
  };
  return { owner, orgId, live, practice, hook };
}

const v1 = (key: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  api.request({ method, url, headers: { authorization: `Bearer ${key}` }, ...(payload ? { payload } : {}) });
const app = (owner: TestActor, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  api.request({ method, url, cookie: owner.cookie, ...(payload ? { payload } : {}) });

/** What the endpoint was sent, oldest first. */
async function sent(endpointId: string) {
  const sup = superDatabase();
  try {
    return (await sup.db.execute<{ event: string; payload: Any }>(sql`
      select event, payload from webhook_deliveries where endpoint_id = ${endpointId} order by created_at, id`)) as { event: string; payload: Any }[];
  } finally {
    await sup.close();
  }
}

const CONTACT_EVENTS = ['contact.created', 'contact.updated', 'contact.opted_out', 'contact.deleted'];

describe('contact events', () => {
  it('a person added, changed, opted out and erased through /v1 each send one event, with ids and names of fields only', async () => {
    const w = await workspace();
    const chosen = await w.hook(w.live, CONTACT_EVENTS);
    const old = await w.hook(w.live, ['call.completed', 'call.failed', 'ticket.updated']);
    const practiceHook = await w.hook(w.practice, CONTACT_EVENTS);
    const phone = number();

    const made = await v1(w.live, 'POST', '/v1/contacts', { fullName: 'Asha Rao', phone, countryCode: '+91', email: 'asha@example.test', externalId: 'crm-1' });
    expect(made.statusCode, made.body).toBe(201);
    const id = (JSON.parse(made.body) as { id: string }).id;
    // The same person again with the same values changes nothing: no event.
    expect((await v1(w.live, 'POST', '/v1/contacts', { fullName: 'Asha Rao', phone, countryCode: '+91' })).statusCode).toBe(200);
    expect((await v1(w.live, 'PATCH', `/v1/contacts/${id}`, { fullName: 'Asha Rao' })).statusCode).toBe(200);
    // A real change names what changed.
    expect((await v1(w.live, 'PATCH', `/v1/contacts/${id}`, { fullName: 'Asha R. Rao', tags: ['vip'] })).statusCode).toBe(200);
    expect((await v1(w.live, 'POST', '/v1/contacts', { fullName: 'Asha Rao', phone, countryCode: '+91', language: 'en' })).statusCode).toBe(200);
    // Reading sends nothing.
    expect((await v1(w.live, 'GET', `/v1/contacts/${id}`)).statusCode).toBe(200);
    expect((await v1(w.live, 'GET', '/v1/contacts')).statusCode).toBe(200);
    expect((await v1(w.live, 'POST', `/v1/contacts/${id}/opt-out`, {})).statusCode).toBe(200);
    // Repeating an opt-out changes nothing: no second event.
    expect((await v1(w.live, 'POST', `/v1/contacts/${id}/opt-out`, {})).statusCode).toBe(200);
    expect((await v1(w.live, 'DELETE', `/v1/contacts/${id}`)).statusCode).toBe(204);

    const got = await sent(chosen);
    expect(got.map((g) => g.event)).toEqual(['contact.created', 'contact.updated', 'contact.updated', 'contact.opted_out', 'contact.deleted']);
    expect(got[0]!.payload.data).toEqual({ contactId: id, externalId: 'crm-1', isTest: false, source: 'api' });
    expect(got[0]!.payload).toMatchObject({ type: 'contact.created', livemode: true });
    expect(got[1]!.payload.data.changed.sort()).toEqual(['fullName', 'tags']);
    // The name was changed back as well: both are named.
    expect(got[2]!.payload.data.changed.sort()).toEqual(['fullName', 'language']);
    expect(got[3]!.payload.data).toEqual({ contactId: id, externalId: 'crm-1', isTest: false, source: 'api' });
    expect(got[4]!.payload.data.contactId).toBe(id);
    // Never a value.
    const all = JSON.stringify(got.map((g) => g.payload));
    for (const secret of ['Asha', 'asha@example.test', phone.slice(3), 'vip']) expect(all).not.toContain(secret);
    // An endpoint that did not choose them, and a practice endpoint, hear nothing about a live person.
    expect(await sent(old)).toHaveLength(0);
    expect(await sent(practiceHook)).toHaveLength(0);
  });

  it('the same new number sent at once, or the same person erased at once, sends one event', async () => {
    const w = await workspace();
    const chosen = await w.hook(w.live, CONTACT_EVENTS);
    const phone = number();
    const body = { fullName: 'Ravi Nair', phone, countryCode: '+91' };
    const made = await Promise.all([1, 2, 3, 4].map(() => v1(w.live, 'POST', '/v1/contacts', body)));
    expect(made.filter((r) => r.statusCode === 201)).toHaveLength(1);
    const id = (JSON.parse(made.find((r) => r.statusCode === 201)!.body) as { id: string }).id;
    const gone = await Promise.all([1, 2, 3].map(() => v1(w.live, 'DELETE', `/v1/contacts/${id}`)));
    expect(gone.filter((r) => r.statusCode === 204)).toHaveLength(1);
    expect((await sent(chosen)).map((g) => g.event)).toEqual(['contact.created', 'contact.deleted']);
  });

  it('a person who applied for a job, erased three times at once, sends one event too', async () => {
    const w = await workspace();
    const chosen = await w.hook(w.live, CONTACT_EVENTS);
    const job = JSON.parse((await app(w.owner, 'POST', '/jobs', { title: 'Cashier' })).body) as { id: string };
    const added = await app(w.owner, 'POST', '/candidates', { jobId: job.id, fullName: 'Divya Iyer', phone: number() });
    expect(added.statusCode, added.body).toBe(201);
    const candidateId = (JSON.parse(added.body) as { id: string }).id;
    const id = (await superDatabase().db.execute<{ contact_id: string }>(sql`select contact_id from candidates where id = ${candidateId}`))[0]!.contact_id;
    const gone = await Promise.all([1, 2, 3].map(() => app(w.owner, 'DELETE', `/contacts/${id}`)));
    expect(gone.map((r) => r.statusCode).sort()).toEqual([200, 404, 404]);
    expect((await sent(chosen)).filter((g) => g.event === 'contact.deleted')).toHaveLength(1);
  });

  it('a practice person goes only to practice endpoints', async () => {
    const w = await workspace();
    const liveHook = await w.hook(w.live, CONTACT_EVENTS);
    const practiceHook = await w.hook(w.practice, CONTACT_EVENTS);
    const made = await v1(w.practice, 'POST', '/v1/contacts', { fullName: 'Test Person', phone: number(), countryCode: '+91' });
    expect(made.statusCode, made.body).toBe(201);
    const id = (JSON.parse(made.body) as { id: string }).id;
    expect((await v1(w.practice, 'DELETE', `/v1/contacts/${id}`)).statusCode).toBe(204);
    expect(await sent(liveHook)).toHaveLength(0);
    const got = await sent(practiceHook);
    expect(got.map((g) => g.event)).toEqual(['contact.created', 'contact.deleted']);
    expect(got[0]!.payload).toMatchObject({ livemode: false, data: { isTest: true, source: 'api' } });
    expect(got[1]!.payload.data.isTest).toBe(true);
  });

  it('the app sends the same events; a bulk change, a bulk delete and a file import send none', async () => {
    const w = await workspace();
    const chosen = await w.hook(w.live, CONTACT_EVENTS);
    const made = await app(w.owner, 'POST', '/contacts', { name: 'Ravi Kumar', phone: number() });
    expect(made.statusCode, made.body).toBe(201);
    const id = (JSON.parse(made.body) as { id: string }).id;
    expect((await app(w.owner, 'PATCH', `/contacts/${id}`, { tags: ['regular'] })).statusCode).toBe(200);
    // Saving what is already there is not a change.
    expect((await app(w.owner, 'PATCH', `/contacts/${id}`, { tags: ['regular'] })).statusCode).toBe(200);
    expect((await app(w.owner, 'GET', `/contacts/${id}`)).statusCode).toBe(200);
    const before = (await sent(chosen)).length;
    expect(before).toBe(2);

    // A bulk tag change, then a file import: people change, no event per person.
    expect((await app(w.owner, 'POST', '/contacts/bulk', { select: { ids: [id] }, action: 'add_tag', value: 'bulk' })).statusCode).toBeLessThan(300);
    const up = await app(w.owner, 'POST', '/contact-imports', { fileName: 'p.csv', content: `Name,Phone\nMeera Das,${number()}\n` });
    expect(up.statusCode, up.body).toBe(201);
    const importId = (JSON.parse(up.body) as { id: string }).id;
    expect((await app(w.owner, 'POST', `/contact-imports/${importId}/preview`, { mapping: { Name: 'name', Phone: 'phone' } })).statusCode).toBeLessThan(300);
    expect((await app(w.owner, 'POST', `/contact-imports/${importId}/confirm`, { agreed: false, listId: null })).statusCode).toBeLessThan(300);
    await wait(300);
    expect(JSON.parse((await app(w.owner, 'GET', '/contacts?q=Meera')).body).items).toHaveLength(1);
    expect((await app(w.owner, 'POST', '/contacts/bulk', { select: { ids: [id] }, action: 'delete' })).statusCode).toBeLessThan(300);
    expect((await sent(chosen)).length).toBe(before);

    // One at a time: erased person by person.
    const one = await app(w.owner, 'POST', '/contacts', { name: 'Zoya Khan', phone: number() });
    const oneId = (JSON.parse(one.body) as { id: string }).id;
    expect((await app(w.owner, 'DELETE', `/contacts/${oneId}`)).statusCode).toBe(200);
    const got = await sent(chosen);
    expect(got.map((g) => g.event).slice(before)).toEqual(['contact.created', 'contact.deleted']);
    expect(got[0]!.payload.data).toMatchObject({ source: 'manual', isTest: false, externalId: null });
    expect(got[1]!.payload.data.changed).toEqual(['tags']);
  });

  it('opting a number out in the app, and on a call ("do not call me again"), tells the endpoint once per person', async () => {
    const w = await workspace();
    const chosen = await w.hook(w.live, CONTACT_EVENTS);
    const a = number();
    const b = number();
    const madeA = JSON.parse((await app(w.owner, 'POST', '/contacts', { name: 'Imran Ali', phone: a })).body).id as string;
    const madeB = JSON.parse((await app(w.owner, 'POST', '/contacts', { name: 'Neha Jain', phone: b })).body).id as string;
    // A number nobody saved is on the list but names nobody: no event.
    expect((await app(w.owner, 'POST', '/suppressions', { phone: number() })).statusCode).toBe(201);
    expect((await app(w.owner, 'POST', '/suppressions', { phone: a })).statusCode).toBe(201);
    expect((await app(w.owner, 'POST', '/suppressions', { phone: a })).statusCode).toBe(201);

    // On a call: the assistant's own call tool, which the app's own call service runs.
    const sup = superDatabase();
    const agent = JSON.parse((await app(w.owner, 'POST', '/agents', { name: 'Asker', purpose: 'Ask', description: 'x' })).body) as { id: string; versionId: string };
    const session = (await sup.db.execute<{ id: string }>(sql`
      insert into agent_sessions (organization_id, agent_id, agent_version_id, channel) values (${w.orgId}, ${agent.id}, ${agent.versionId}, 'phone') returning id`))[0]!;
    const callId = `call-${Math.random().toString(36).slice(2)}`;
    await sup.db.execute(sql`
      insert into voice_sessions (organization_id, session_id, provider, engine, status, contact_id, is_test, external_conversation_id, provision_snapshot)
      values (${w.orgId}, ${session.id}, 'own_loop', 'own_loop_google_voice', 'active', ${madeB}, false, ${callId}, '{"kind":"assistant"}'::jsonb)`);
    const loop = api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE);
    expect((await loop.runCallTool(callId, 'stop_calling', {}))['ok']).toBe(true);
    await sup.close();

    const got = await sent(chosen);
    const events = got.filter((g) => g.event === 'contact.opted_out').map((g) => g.payload.data.contactId).sort();
    expect(events).toEqual([madeA, madeB].sort());
    expect(got.filter((g) => g.event === 'contact.opted_out' && g.payload.data.contactId === madeA)).toHaveLength(1);
  });

  it('a failure to send an event never fails the request', async () => {
    const w = await workspace();
    const sup = superDatabase();
    // The queue is down: events cannot be recorded at all.
    await sup.db.execute(sql`alter table webhook_deliveries rename to webhook_deliveries_off`);
    try {
      const made = await v1(w.live, 'POST', '/v1/contacts', { fullName: 'Kabir Shah', phone: number(), countryCode: '+91' });
      expect(made.statusCode, made.body).toBe(201);
      expect((await app(w.owner, 'POST', '/contacts', { name: 'Tara Roy', phone: number() })).statusCode).toBe(201);
    } finally {
      await sup.db.execute(sql`alter table webhook_deliveries_off rename to webhook_deliveries`);
      await sup.close();
    }
  });

  it('an endpoint may choose the new names, and the stored API description lists them', async () => {
    const w = await workspace();
    const res = await v1(w.live, 'POST', '/v1/webhook-endpoints', { url: 'http://127.0.0.1:9/h', events: CONTACT_EVENTS });
    expect(res.statusCode, res.body).toBe(201);
    const doc = JSON.parse((await api.request({ method: 'GET', url: '/v1/openapi.json' })).body) as Any;
    expect(doc.components.schemas.ContactEvent.properties.type.enum).toEqual(CONTACT_EVENTS);
    expect(doc.components.schemas.ContactEvent.description).toMatch(/file import and a bulk change in the app send no contact events/);
  });
});

describe('call.started for a call we placed', () => {
  async function pendingCall(orgId: string, owner: TestActor, kind: 'assistant' | 'screening') {
    const sup = superDatabase();
    const agent = JSON.parse((await app(owner, 'POST', '/agents', { name: `Caller ${Math.random()}`, purpose: 'Call', description: 'x' })).body) as { id: string; versionId: string };
    const session = (await sup.db.execute<{ id: string }>(sql`
      insert into agent_sessions (organization_id, agent_id, agent_version_id, channel) values (${orgId}, ${agent.id}, ${agent.versionId}, 'phone') returning id`))[0]!;
    const callId = `call-${Math.random().toString(36).slice(2)}`;
    const vs = (await sup.db.execute<{ id: string }>(sql`
      insert into voice_sessions (organization_id, session_id, provider, engine, status, is_test, external_conversation_id, provision_snapshot)
      values (${orgId}, ${session.id}, 'own_loop', 'own_loop_google_voice', 'pending', false, ${callId}, ${JSON.stringify({ kind })}::jsonb) returning id`))[0]!;
    await sup.close();
    return { callId, voiceSessionId: vs.id };
  }

  it('is emitted once, when the call really becomes active, and the call does not wait for it', async () => {
    const w = await workspace();
    const chosen = await w.hook(w.live, ['call.started']);
    const call = await pendingCall(w.orgId, w.owner, 'assistant');
    const started: string[] = [];
    const slow = createOwnLoopService(appDatabase(), api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, undefined, null, null, null, null, {
      onStarted: async (org, vs) => {
        started.push(vs);
        await wait(300);
        await emitCallStarted(api.built.database, null, org, vs);
      },
    });
    const t0 = Date.now();
    await slow.getCallPlan(call.callId);
    expect(Date.now() - t0).toBeLessThan(250);
    // The voice service may ask for the plan again: the call is already active, so nothing more is said.
    await slow.getCallPlan(call.callId);
    await wait(500);
    expect(started).toEqual([call.voiceSessionId]);
    const got = await sent(chosen);
    expect(got.map((g) => g.event)).toEqual(['call.started']);
    expect(got[0]!.payload.data).toMatchObject({ callId: call.voiceSessionId, direction: 'outbound', isTest: false });
  });

  it('a failing event never breaks the call, and a hiring call sends nothing new', async () => {
    const w = await workspace();
    const chosen = await w.hook(w.live, ['call.started']);
    const failing = createOwnLoopService(appDatabase(), api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, undefined, null, null, null, null, {
      onStarted: async () => {
        throw new Error('the queue is down');
      },
    });
    const call = await pendingCall(w.orgId, w.owner, 'assistant');
    expect((await failing.getCallPlan(call.callId)).voiceSessionId).toBe(call.voiceSessionId);

    let calls = 0;
    const counting = createOwnLoopService(appDatabase(), api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, undefined, null, null, null, null, {
      onStarted: async (org, vs) => {
        calls++;
        await emitCallStarted(api.built.database, null, org, vs);
      },
    });
    const hiring = await pendingCall(w.orgId, w.owner, 'screening');
    await counting.getCallPlan(hiring.callId);
    await wait(200);
    expect(calls).toBe(0);
    expect(await sent(chosen)).toHaveLength(0);
  });

  it('is wired in the app: the real call service says it, once', async () => {
    const w = await workspace();
    const chosen = await w.hook(w.live, ['call.started']);
    const call = await pendingCall(w.orgId, w.owner, 'assistant');
    const loop = api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE);
    await loop.getCallPlan(call.callId);
    await loop.getCallPlan(call.callId);
    await wait(500);
    expect((await sent(chosen)).map((g) => g.event)).toEqual(['call.started']);
  });
});

describe('contact events, direct', () => {
  it('createContactEvents never throws', async () => {
    const events = createContactEvents(api.built.database, null);
    await expect(events.emit('00000000-0000-0000-0000-000000000001', 'contact.created', { contactId: 'x', externalId: null, isTest: false, source: 'api', values: {} })).resolves.toBeUndefined();
  });
});
