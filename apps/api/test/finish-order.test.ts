/**
 * The order of an assistant's documents (05 I7: the document higher in the assistant's list wins). One call sets the whole
 * list; the prompt, the document search, "Ask your documents" and a duplicate all follow it. City Foods.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createAgentCallsService } from '../src/calls/agent-calls.service.js';
import type { Env } from '../src/config.js';
import type { CreditsService } from '../src/credits/credits.service.js';
import { createCallGate } from '../src/integrations/call-gate.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import type { OwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { ENV } from '../src/tokens.js';
import { CREDITS_SERVICE, OWN_LOOP_SERVICE } from '../src/tokens.more.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';
import { addMember } from './setup/tool-fixtures.js';
import type { AgentWorld } from './setup/agent-fixtures.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let api: ApiHarness;
beforeAll(async () => {
  api = await startApi(
    { ELEVENLABS_ENABLED: 'true', ELEVENLABS_API_KEY: 'stub', ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx', VOICE_OWN_LOOP_ENABLED: 'true', VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789' },
    createStubVoiceSessionAdapter(),
  );
}, 120_000);
afterAll(async () => {
  await api?.close();
});

const CONFIG = {
  identity: { displayName: 'Maya', voice: 'kore' },
  purpose: 'Answer questions about City Foods.',
  conversation: { greeting: 'Hello {{first_name}}.', closing: 'Thanks for calling City Foods.' },
  fallback: 'take_message',
};

async function assistant(owner: TestActor, name: string) {
  const created = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name, purpose: 'Answer', description: 'x' } });
  const { id, versionId } = JSON.parse(created.body) as { id: string; versionId: string };
  expect((await api.request({ method: 'PATCH', url: `/agents/${id}/versions/${versionId}`, cookie: owner.cookie, payload: { configuration: CONFIG } })).statusCode).toBe(200);
  expect((await api.request({ method: 'POST', url: `/agents/${id}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} })).statusCode).toBe(201);
  return id;
}

async function source(owner: TestActor, name: string, docs: Record<string, string>) {
  const made = await api.request({ method: 'POST', url: '/knowledge/sources', cookie: owner.cookie, payload: { name, type: 'text' } });
  expect(made.statusCode, made.body).toBe(201);
  const id = (JSON.parse(made.body) as { id: string }).id;
  for (const [docName, content] of Object.entries(docs)) {
    const res = await api.request({ method: 'POST', url: '/knowledge/documents', cookie: owner.cookie, payload: { sourceId: id, name: docName, contentType: 'text/plain', content } });
    expect(res.statusCode, res.body).toBe(201);
  }
  return id;
}

async function workspace() {
  const owner = await registerUser(api, 'ord');
  const orgId = await createOrganization(api, owner, `ord-org-${Math.floor(Math.random() * 1e9)}`);
  const agentId = await assistant(owner, 'Front desk');
  // The documents are named so that by name they come in the other order: the list decides, not the name.
  const first = await source(owner, 'Shop details', { 'Zed shop.txt': 'The shop phone number is 111-1111.' });
  const second = await source(owner, 'Old details', { 'Abe shop.txt': 'The shop phone number is 222-2222.' });
  return { owner, orgId, agentId, first, second, actor: { organizationId: orgId, userId: owner.userId } };
}

const put = (t: { owner: TestActor; agentId: string }, sourceIds: string[]) =>
  api.request({ method: 'PUT', url: `/agents/${t.agentId}/knowledge`, cookie: t.owner.cookie, payload: { sourceIds } });
const attach = (t: { owner: TestActor; agentId: string }, sourceId: string) =>
  api.request({ method: 'POST', url: `/agents/${t.agentId}/knowledge`, cookie: t.owner.cookie, payload: { sourceId } });
const listed = async (t: { owner: TestActor; agentId: string }) =>
  (JSON.parse((await api.request({ method: 'GET', url: `/agents/${t.agentId}/knowledge`, cookie: t.owner.cookie })).body) as { sources: Any[] }).sources;

const promptOf = async (t: { agentId: string; actor: { organizationId: string; userId: string } }) => {
  const db = appDatabase();
  const calls = createAgentCallsService({
    database: db,
    env: api.built.app.get<Env>(ENV),
    gate: createCallGate({ database: db, hoursEnforced: false }),
    telephony: null,
    credits: api.built.app.get<CreditsService>(CREDITS_SERVICE),
    audit: { record: async () => {} },
    queue: null,
  });
  const call = await calls.startBrowser(t.actor, t.agentId);
  return (await api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE).getCallPlan(call.callId)).prompt;
};

describe('the order of an assistant\'s documents', () => {
  it('attach adds at the end; GET returns them in order with type, document count and total size', async () => {
    const t = await workspace();
    expect((await attach(t, t.first)).statusCode).toBe(201);
    expect((await attach(t, t.second)).statusCode).toBe(201);
    // Attaching what is already there changes nothing.
    expect((await attach(t, t.first)).statusCode).toBe(201);
    const got = await listed(t);
    expect(got.map((s) => s.id)).toEqual([t.first, t.second]);
    expect(got[0]).toMatchObject({ name: 'Shop details', type: 'text', documentCount: 1, totalBytes: 'The shop phone number is 111-1111.'.length });
  });

  it('PUT sets the whole list in order at once, and the prompt follows it', async () => {
    const t = await workspace();
    expect((await put(t, [t.first, t.second])).statusCode).toBe(200);
    let prompt = await promptOf(t);
    expect(prompt.indexOf('111-1111')).toBeGreaterThan(-1);
    expect(prompt.indexOf('111-1111')).toBeLessThan(prompt.indexOf('222-2222'));

    const reversed = await put(t, [t.second, t.first]);
    expect(reversed.statusCode, reversed.body).toBe(200);
    expect(JSON.parse(reversed.body).sources.map((s: Any) => s.id)).toEqual([t.second, t.first]);
    prompt = await promptOf(t);
    expect(prompt.indexOf('222-2222')).toBeLessThan(prompt.indexOf('111-1111'));

    // A shorter list removes the rest; an empty one clears it.
    expect((await put(t, [t.first])).statusCode).toBe(200);
    expect((await listed(t)).map((s) => s.id)).toEqual([t.first]);
    expect((await put(t, [])).statusCode).toBe(200);
    expect(await listed(t)).toEqual([]);
  });

  it('"Ask your documents" with an assistant and the document search both rank by the list', async () => {
    const t = await workspace();
    const ask = async () =>
      (JSON.parse((await api.request({ method: 'POST', url: '/knowledge/ask', cookie: t.owner.cookie, payload: { question: 'What is the shop phone number?', agentId: t.agentId } })).body) as { passages: { text: string }[] }).passages.map((p) => p.text);
    await put(t, [t.first, t.second]);
    expect((await ask())[0]).toContain('111-1111');
    await put(t, [t.second, t.first]);
    expect((await ask())[0]).toContain('222-2222');
  });

  it('a duplicate keeps the order', async () => {
    const t = await workspace();
    await put(t, [t.second, t.first]);
    const copy = await api.request({ method: 'POST', url: `/agents/${t.agentId}/duplicate`, cookie: t.owner.cookie });
    expect(copy.statusCode, copy.body).toBe(201);
    const copyId = (JSON.parse(copy.body) as { id: string }).id;
    expect((await listed({ owner: t.owner, agentId: copyId })).map((s) => s.id)).toEqual([t.second, t.first]);
  });

  it('refuses an unknown or another workspace\'s document with a 404 and changes nothing; refuses duplicates and more than 20', async () => {
    const t = await workspace();
    const stranger = await registerUser(api, 'ord-x');
    await createOrganization(api, stranger, `ord-other-${Math.floor(Math.random() * 1e9)}`);
    const foreign = await source(stranger, 'Not yours', { 'Secret.txt': 'Nothing.' });
    await put(t, [t.first, t.second]);
    expect((await put(t, [t.second, foreign])).statusCode).toBe(404);
    expect((await put(t, [t.second, '00000000-0000-4000-8000-000000000001'])).statusCode).toBe(404);
    expect((await listed(t)).map((s) => s.id)).toEqual([t.first, t.second]);
    expect((await put(t, [t.first, t.first])).statusCode).toBe(422);
    expect((await put(t, Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`))).statusCode).toBe(422);
    expect((await listed(t)).map((s) => s.id)).toEqual([t.first, t.second]);
    // Someone else's assistant is not found either.
    expect((await api.request({ method: 'PUT', url: `/agents/${t.agentId}/knowledge`, cookie: stranger.cookie, payload: { sourceIds: [] } })).statusCode).toBe(404);
  });

  it('needs agents.update, and writes the same activity entries as attach and detach for what changed', async () => {
    const t = await workspace();
    const viewer = await addMember(api, { owner: t.owner } as AgentWorld, 'viewer', 'ord-viewer');
    expect((await api.request({ method: 'PUT', url: `/agents/${t.agentId}/knowledge`, cookie: viewer.cookie, payload: { sourceIds: [] } })).statusCode).toBe(403);
    await put(t, [t.first]);
    await put(t, [t.second, t.first]);
    await put(t, [t.second]);
    const sup = superDatabase();
    const rows = await sup.db.execute<{ event_type: string; source_id: string }>(sql`
      select event_type, metadata->>'sourceId' as source_id from audit_events
      where organization_id = ${t.orgId} and resource_id = ${t.agentId} and event_type like 'agent.knowledge.%' order by created_at, id`);
    await sup.close();
    expect(rows.map((r) => `${r.event_type}:${r.source_id}`)).toEqual([
      `agent.knowledge.attached:${t.first}`,
      `agent.knowledge.attached:${t.second}`,
      `agent.knowledge.detached:${t.first}`,
    ]);
  });
});
