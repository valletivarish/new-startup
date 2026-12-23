/**
 * What reaches the call: the job description, the job's documents and the company documents each
 * appear once, and anything cut or skipped is reported on GET /jobs/:id (knowledgeWarnings).
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sql, withoutTenantContext } from '@platform/db';

import { superDatabase } from './setup/fixtures.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { createVoiceSessionService } from '../src/providers/elevenlabs/voice-session.service.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createCallRequestsService } from '../src/integrations/call-requests.service.js';
import { AUDIT_SERVICE } from '../src/tokens.js';
import { COST_SERVICE, JOBS_SERVICE } from '../src/tokens.more.js';
import type { Telephony } from '../src/telephony/index.js';
import { loadPromptKnowledge } from '../src/knowledge/prompt-knowledge.js';

const ENV: Record<string, string> = {
  ELEVENLABS_ENABLED: 'true',
  ELEVENLABS_API_KEY: 'test-key',
  ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
  VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789',
  VOICE_SERVICE_URL: 'http://voice.test:8765',
};

let api: ApiHarness;
let owner: TestActor;
let orgId: string;
let key: string;
let jobId: string;
let candidateId: string;

async function superSql<T extends Record<string, unknown>>(query: ReturnType<typeof sql>) {
  const db = superDatabase();
  try {
    return await withoutTenantContext(db.db, (tx) => tx.execute<T>(query));
  } finally {
    await db.close();
  }
}

const post = (url: string, payload: object) => api.request({ method: 'POST', url, cookie: owner.cookie, payload });

async function addDocument(sourceId: string, name: string, content: string): Promise<string> {
  const res = await post('/knowledge/documents', { sourceId, name, contentType: 'text/plain', content });
  expect(res.statusCode, res.body).toBe(201);
  return (JSON.parse(res.body) as { id: string }).id;
}

async function addSource(name: string): Promise<string> {
  const res = await post('/knowledge/sources', { name, type: 'text' });
  expect(res.statusCode, res.body).toBe(201);
  return (JSON.parse(res.body) as { id: string }).id;
}

async function warnings() {
  const res = await api.request({ method: 'GET', url: `/jobs/${jobId}`, cookie: owner.cookie });
  expect(res.statusCode, res.body).toBe(200);
  return (JSON.parse(res.body) as { knowledgeWarnings: { document: string; reason: string; scope: string }[] })
    .knowledgeWarnings;
}

function placeTestCall() {
  const app = api.built.app;
  const env = { ...api.built.env, ELEVENLABS_ENABLED: false, VOICE_OWN_LOOP_ENABLED: true };
  const phone: Pick<Telephony, 'isConfigured' | 'placeCall'> = {
    isConfigured: () => true,
    placeCall: async () => {
      throw new Error('must not dial');
    },
  };
  const costs = app.get(COST_SERVICE);
  const voice = createVoiceSessionService(api.built.database, env, app.get(AUDIT_SERVICE), createStubVoiceSessionAdapter(), costs, phone);
  const ownLoop = createOwnLoopService(api.built.database, env, costs, null, async () => {}, {
    voice,
    fetch: (async () => new Response(null, { status: 202 })) as typeof fetch,
  });
  return createCallRequestsService({
    database: api.built.database,
    voice,
    jobs: app.get(JOBS_SERVICE),
    queue: null,
    placeTest: ownLoop.placeTestCall,
    now: () => new Date('2026-10-16T10:00:00+05:30'),
  });
}

async function promptOfNextCall(): Promise<string> {
  const req = await api.request({
    method: 'POST',
    url: `/v1/jobs/${jobId}/candidates/${candidateId}/calls`,
    headers: { authorization: `Bearer ${key}` },
  });
  expect(req.statusCode, req.body).toBe(202);
  const callRequestId = (JSON.parse(req.body) as { id: string }).id;
  await placeTestCall().place({ organizationId: orgId, userId: owner.userId, callRequestId });
  const [cr] = await superSql<{ status: string; voice_session_id: string; reason: string | null }>(sql`
    select status, voice_session_id, reason from call_requests where id = ${callRequestId}
  `);
  expect(cr!.status, JSON.stringify(cr)).toBe('placed');
  const [vs] = await superSql<{ prompt: string }>(sql`
    select provision_snapshot->>'agentPrompt' as prompt from voice_sessions where id = ${cr!.voice_session_id}
  `);
  return vs!.prompt;
}

const count = (text: string, needle: string) => text.split(needle).length - 1;

beforeAll(async () => {
  api = await startApi(ENV, createStubVoiceSessionAdapter());
  owner = await registerUser(api, 'kprompt');
  orgId = await createOrganization(api, owner, 'Kprompt Co');
  const agent = await post('/agents', { name: 'Screener', purpose: 'Screen', description: 'calls', agentType: 'hiring' });
  const a = JSON.parse(agent.body) as { id: string; versionId: string };
  await post(`/agents/${a.id}/versions/${a.versionId}/publish`, {});
  const minted = await post('/organization/api-keys', { name: 'ATS test', mode: 'test', scopes: ['jobs', 'candidates', 'calls', 'results'] });
  key = (JSON.parse(minted.body) as { key: string }).key;
  const job = await api.request({
    method: 'POST',
    url: '/v1/jobs',
    headers: { authorization: `Bearer ${key}` },
    payload: { title: 'Planner', description: 'JDMARK the role plans warehouse shifts for the Pune site.' },
  });
  expect(job.statusCode, job.body).toBe(201);
  jobId = (JSON.parse(job.body) as { id: string }).id;
  const cand = await api.request({
    method: 'POST',
    url: `/v1/jobs/${jobId}/candidates`,
    headers: { authorization: `Bearer ${key}` },
    payload: { fullName: 'Cand One', phone: '9000000801', consent: true },
  });
  candidateId = (JSON.parse(cand.body) as { id: string }).id;
}, 120_000);

afterAll(async () => {
  await api?.close();
});

describe('documents in the call prompt', () => {
  it('puts each company and job document in the prompt once', async () => {
    const company = await addSource('Company handbook');
    await addDocument(company, 'Handbook.txt', 'COMPMARK company canteen is open all week.');
    const jobSource = await addSource('Role pack');
    await addDocument(jobSource, 'Role pack.txt', 'JOBMARK night shift pays 150 rupees.');
    const attach = await post(`/jobs/${jobId}/knowledge`, { sourceId: jobSource });
    expect(attach.statusCode, attach.body).toBe(201);

    const prompt = await promptOfNextCall();
    expect(count(prompt, 'COMPMARK')).toBe(1);
    expect(count(prompt, 'JOBMARK')).toBe(1);
    expect(count(prompt, 'JDMARK')).toBe(1);
    // The job description comes before the job's documents.
    expect(prompt.indexOf('JDMARK')).toBeLessThan(prompt.indexOf('JOBMARK'));
    expect(await warnings()).toEqual([]);
  });

  it('a job description saved from the dashboard appears once, not as the description and again as an attached file', async () => {
    const saved = await post(`/jobs/${jobId}/jd/text`, { text: 'SAVEDJD the role plans night shifts for the Pune site.' });
    expect(saved.statusCode, saved.body).toBe(201);
    // One test call may run at a time: end the earlier one.
    await superSql(sql`update voice_sessions set status = 'ended', ended_at = now() where job_id = ${jobId} and status in ('pending', 'active')`);
    const prompt = await promptOfNextCall();
    expect(count(prompt, 'SAVEDJD')).toBe(1);
    // Files HR uploaded themselves still ride along.
    expect(count(prompt, 'JOBMARK')).toBe(1);
    expect(await warnings()).toEqual([]);
  });

  it('reports a company document still being read or failed; a long one is searched during the call, so it is not reported', async () => {
    const company = await addSource('Long handbook');
    const long = Array.from({ length: 400 }, (_, i) => `Policy ${i}: ${'staff follow the written procedure '.repeat(3)}`).join('\n\n');
    await addDocument(company, 'Big policy.txt', long);
    const slow = await addDocument(company, 'Slow file.txt', 'still being read by the system');
    const bad = await addDocument(company, 'Broken file.txt', 'this one fails to read');
    await superSql(sql`update knowledge_documents set status = 'processing' where id = ${slow}`);
    await superSql(sql`update knowledge_documents set status = 'failed' where id = ${bad}`);

    const found = await warnings();
    expect(found).toEqual(
      expect.arrayContaining([
        { document: 'Slow file.txt', reason: 'processing', scope: 'company' },
        { document: 'Broken file.txt', reason: 'failed', scope: 'company' },
      ]),
    );
    // I6: past about 350 words a document is looked up during the call, never cut off.
    expect(found.some((w) => w.document === 'Big policy.txt')).toBe(false);
  });

  it('past about 350 words the documents are looked up during the call, never pasted; the job description stays whole', async () => {
    const company = await addSource('Staff handbook');
    const long = Array.from({ length: 60 }, (_, i) => `Rule ${i}: BIGMARK${i} staff follow the written procedure and sign the register.`).join('\n\n');
    await addDocument(company, 'Staff handbook.txt', long);
    await superSql(sql`update voice_sessions set status = 'ended', ended_at = now() where job_id = ${jobId} and status in ('pending', 'active')`);
    const prompt = await promptOfNextCall();
    expect(prompt).not.toContain('BIGMARK');
    expect(count(prompt, 'SAVEDJD')).toBe(1); // the role description is carried whole, once
    expect(prompt).toContain('call look_up');
    const [vs] = await superSql<{ tools: string[] | null; ids: string[] }>(sql`
      select provision_snapshot->'tools' as tools, provision_snapshot->'knowledgeSourceIds' as ids
      from voice_sessions where job_id = ${jobId} order by created_at desc limit 1`);
    expect(vs!.tools).toEqual(['look_up']);
    expect(vs!.ids.length).toBeGreaterThan(0); // the sources the call searches
  });

  it('accepts a pasted job description up to 20,000 characters, as /v1 does', async () => {
    const ok = await post('/jobs', { title: 'Long JD', description: 'x'.repeat(20_000) });
    expect(ok.statusCode, ok.body).toBe(201);
    const tooLong = await post('/jobs', { title: 'Longer JD', description: 'x'.repeat(20_001) });
    expect(tooLong.statusCode).toBe(422);
    const patch = await api.request({
      method: 'PATCH',
      url: `/jobs/${jobId}`,
      cookie: owner.cookie,
      payload: { description: 'y'.repeat(6000) },
    });
    expect(patch.statusCode, patch.body).toBe(200);
    const text = await post(`/jobs/${jobId}/jd/text`, { text: 'z'.repeat(20_000) });
    expect(text.statusCode, text.body).toBe(201);
  });

  it('cuts the later document, never the first, when over the budget', async () => {
    const chunk = (name: string, content: string, id: string) => ({ document_id: id, document_name: name, content });
    const rows = [chunk('A.txt', 'a'.repeat(60), 'a'), chunk('B.txt', 'b'.repeat(60), 'b')];
    let call = 0;
    const tx = {
      execute: async () =>
        ++call === 1
          ? [
              { id: 'a', name: 'A.txt', status: 'ready', chunks: 1 },
              { id: 'b', name: 'B.txt', status: 'ready', chunks: 1 },
            ]
          : rows,
    };
    const out = await loadPromptKnowledge(tx as never, 'org', ['11111111-1111-1111-1111-111111111111'], 80, 'job');
    expect(out.content).toContain('A.txt');
    expect(out.content).not.toContain('B.txt');
    expect(out.issues).toEqual([{ document: 'B.txt', reason: 'too_long', scope: 'job' }]);
  });
});
