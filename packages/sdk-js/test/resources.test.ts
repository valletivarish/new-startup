import { describe, expect, it } from 'vitest';

import { HRVoice } from '../src/index.ts';
import type { Agent, Call, Contact } from '../src/generated.ts';

/** A fetch that answers from a queue and records what it was sent. */
function fakeFetch(...responses: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    return next;
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const client = (fn: typeof fetch) => new HRVoice({ apiKey: 'nx_test_x', baseUrl: 'http://api.test', fetch: fn });
const sent = (c: { init: RequestInit }) => JSON.parse(String(c.init.body)) as unknown;

describe('assistants, people, lists, campaigns and calls (R4)', () => {
  it('client.agents makes, publishes and lists assistants', async () => {
    const draft: Agent = {
      id: 'a1', name: 'City Foods order check', status: 'draft', startingPoint: 'order_confirmation', language: 'en',
      purpose: 'service', direction: 'outbound', publishedVersionId: null, createdAt: 't', updatedAt: 't',
    };
    const f = fakeFetch(json(201, draft), json(200, { ...draft, status: 'published', publishedVersionId: 'v1' }), json(200, { agents: [draft], nextCursor: null }));
    const hv = client(f.fn);
    expect((await hv.agents.create({ name: draft.name, startingPoint: 'order_confirmation' })).status).toBe('draft');
    expect((await hv.agents.publish('a1')).publishedVersionId).toBe('v1');
    expect((await hv.agents.list({ status: 'published', limit: 5 })).agents).toHaveLength(1);
    expect(f.calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'POST http://api.test/v1/agents', 'POST http://api.test/v1/agents/a1/publish', 'GET http://api.test/v1/agents?status=published&limit=5',
    ]);
    expect(sent(f.calls[0]!)).toEqual({ name: 'City Foods order check', startingPoint: 'order_confirmation' });
  });

  it('client.contacts adds one or many people, changes, opts out and removes', async () => {
    const asha = { id: 'c1', fullName: 'Asha Rao', created: true } as unknown as Contact & { created: boolean };
    const f = fakeFetch(json(201, asha), json(201, { contacts: [asha] }), json(200, asha), json(200, { contactId: 'c1', optedOut: true, at: 't' }), new Response(null, { status: 204 }));
    const hv = client(f.fn);
    const consent = { purpose: 'service', given: true } as const;
    await hv.contacts.create({ phone: '+91 98100 00701', fullName: 'Asha Rao', consent });
    expect(await hv.contacts.createMany([{ phone: '+91 98100 00702', fullName: 'Ravi Nair', consent }])).toHaveLength(1);
    await hv.contacts.update('c1', { tags: ['vip'] });
    expect((await hv.contacts.optOut('c1', { note: 'asked' })).optedOut).toBe(true);
    await expect(hv.contacts.delete('c1')).resolves.toBeUndefined();
    expect(f.calls.map((c) => c.init.method)).toEqual(['POST', 'POST', 'PATCH', 'POST', 'DELETE']);
    expect(sent(f.calls[1]!)).toEqual({ contacts: [{ phone: '+91 98100 00702', fullName: 'Ravi Nair', consent }] });
  });

  it('client.lists and client.campaigns follow the routes', async () => {
    const f = fakeFetch(
      json(201, { id: 'l1', name: 'x', memberCount: 0, createdAt: 't' }), json(200, { added: 2, alreadyIn: 0 }), new Response(null, { status: 204 }),
      json(201, { id: 'k1' }), json(200, { id: 'k1' }), json(200, { id: 'k1' }), json(200, { id: 'k1' }), json(200, { id: 'k1' }), json(200, { id: 'k1' }),
      json(200, { results: [], nextCursor: null }),
    );
    const hv = client(f.fn);
    await hv.lists.create({ name: 'City Foods evening orders' });
    expect((await hv.lists.addMembers('l1', ['c1', 'c2'])).added).toBe(2);
    await hv.lists.removeMember('l1', 'c2');
    await hv.campaigns.create({ name: 'Evening', agentId: 'a1', listIds: ['l1'] });
    for (const move of ['start', 'pause', 'resume', 'cancel'] as const) await hv.campaigns[move]('k1');
    await hv.campaigns.retry('k1', { reasons: ['no_answer'] });
    await hv.campaigns.results('k1', { outcome: 'confirmed' });
    expect(f.calls.map((c) => c.url.replace('http://api.test', ''))).toEqual([
      '/v1/lists', '/v1/lists/l1/members', '/v1/lists/l1/members/c2', '/v1/campaigns', '/v1/campaigns/k1/start', '/v1/campaigns/k1/pause',
      '/v1/campaigns/k1/resume', '/v1/campaigns/k1/cancel', '/v1/campaigns/k1/retry', '/v1/campaigns/k1/results?outcome=confirmed',
    ]);
  });

  it('client.calls places, reads and lists calls to people', async () => {
    const call: Call = { id: 'x1', status: 'queued', reason: null, notBefore: null, candidateId: null, jobId: null, result: null, agentId: 'a1', contactId: 'c1' };
    const f = fakeFetch(json(202, call), json(200, call), json(200, { calls: [call], nextCursor: null }));
    const hv = client(f.fn);
    expect((await hv.calls.create({ agentId: 'a1', contactId: 'c1', variables: { order_number: 'A1042' } }, { idempotencyKey: 'once' })).status).toBe('queued');
    expect((await hv.calls.get('x1')).contactId).toBe('c1');
    expect((await hv.calls.list({ from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z' })).calls).toHaveLength(1);
    expect((f.calls[0]!.init.headers as Record<string, string>)['idempotency-key']).toBe('once');
    expect(f.calls[2]!.url).toBe('http://api.test/v1/calls?from=2026-12-01T00%3A00%3A00Z&to=2026-12-31T00%3A00%3A00Z');
  });
});

describe('webhook endpoints: change and attempts (R4)', () => {
  it('updateWebhookEndpoint patches events or resumes, and listWebhookAttempts reads every try', async () => {
    const ep = { id: 'e1', url: 'https://hooks.example.test/x', events: ['call.analyzed'], createdAt: 't', pausedAt: null };
    const f = fakeFetch(json(200, ep), json(200, { attempts: [{ attempt: 1, at: 't', statusCode: 500, reply: 'oops', error: null }] }));
    const hv = client(f.fn);
    expect((await hv.updateWebhookEndpoint('e1', { resume: true })).id).toBe('e1');
    expect(await hv.listWebhookAttempts('d1')).toHaveLength(1);
    expect(f.calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'PATCH http://api.test/v1/webhook-endpoints/e1', 'GET http://api.test/v1/webhook-deliveries/d1/attempts',
    ]);
    expect(sent(f.calls[0]!)).toEqual({ resume: true });
  });
});
