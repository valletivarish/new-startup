/**
 * GET /people: everyone on the open jobs in one list (the People page and search). One query
 * however many jobs there are; names need candidates.read, mobile numbers need candidates.read_pii;
 * another organization never shows up.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import {
  acceptInvitation,
  createOrganization,
  inviteAndCaptureToken,
  registerUser,
  startApi,
  type ApiHarness,
  type TestActor,
} from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';

interface Person {
  candidateId: string;
  fullName: string;
  jobId: string;
  jobTitle: string;
  status: string;
  callStatus: string;
  failureReason: string | null;
  source: string;
  phone?: string | null;
}
interface Page {
  people: Person[];
  nextCursor: string | null;
}

let api: ApiHarness;
let owner: TestActor;
let rival: TestActor;
let analyst: TestActor;
let viewer: TestActor;
let phoneCounter = 0;

beforeAll(async () => {
  api = await startApi(
    { ELEVENLABS_ENABLED: 'true', ELEVENLABS_API_KEY: 'stub', ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx' },
    createStubVoiceSessionAdapter(),
  );
  owner = await registerUser(api, 'ppl-owner');
  rival = await registerUser(api, 'ppl-rival');
  analyst = await registerUser(api, 'ppl-analyst');
  viewer = await registerUser(api, 'ppl-viewer');
  await createOrganization(api, owner, 'People Org');
  await createOrganization(api, rival, 'Rival People Org');
  for (const [actor, role] of [[analyst, 'analyst'], [viewer, 'viewer']] as const) {
    const token = await inviteAndCaptureToken(api, owner, actor.email, role);
    expect((await acceptInvitation(api, actor, token)).statusCode).toBeLessThan(300);
  }
}, 120_000);

afterAll(async () => {
  await api?.close();
});

async function json<T>(actor: TestActor, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) {
  const res = await api.request({ method, url, cookie: actor.cookie, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: JSON.parse(res.body || 'null') as T };
}

async function job(actor: TestActor, title: string, status?: 'open' | 'closed'): Promise<string> {
  const created = await json<{ id: string }>(actor, 'POST', '/jobs', { title, description: `${title} role.` });
  if (status) await json(actor, 'PATCH', `/jobs/${created.body.id}`, { status });
  return created.body.id;
}

async function candidate(actor: TestActor, jobId: string, fullName: string, phone?: string): Promise<string> {
  phoneCounter += 1;
  const created = await json<{ id: string }>(actor, 'POST', '/candidates', {
    jobId, fullName, phone: phone ?? `98${String(20_000_000 + phoneCounter)}`, countryCode: '+91',
  });
  expect(created.status).toBe(201);
  return created.body.id;
}

async function failedCall(actor: TestActor, agentId: string, jobId: string, candidateId: string) {
  const start = await json<{ voiceSessionId: string }>(actor, 'POST', `/agents/${agentId}/voice-sessions`, {});
  const id = start.body.voiceSessionId;
  const su = superDatabase();
  await su.db.execute(sql`
    update voice_sessions set job_id = ${jobId}, candidate_id = ${candidateId}, status = 'failed',
      failure_reason = 'no_answer' where id = ${id}`);
  await su.db.execute(sql`
    update agent_sessions set channel = 'phone' where id = (select session_id from voice_sessions where id = ${id})`);
  await su.close();
}

describe('GET /people', () => {
  let agentId: string;
  let open: string;
  let other: string;
  let closed: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const agent = await json<{ id: string; versionId: string }>(owner, 'POST', '/agents', {
      name: 'Screen', purpose: 'Screen candidates', description: 'people test',
    });
    await json(owner, 'POST', `/agents/${agent.body.id}/versions/${agent.body.versionId}/publish`, {});
    agentId = agent.body.id;
    open = await job(owner, 'Barista', 'open');
    other = await job(owner, 'Cashier', 'open');
    closed = await job(owner, 'Old role', 'closed');
    ids['Asha'] = await candidate(owner, open, 'Asha Rao', '9811110001');
    ids['Bela'] = await candidate(owner, open, 'Bela Nair', '9811110002');
    ids['Chitra'] = await candidate(owner, other, 'Chitra Iyer', '9811110003');
    ids['Gone'] = await candidate(owner, closed, 'Gita Closed', '9811110004');
    await failedCall(owner, agentId, open, ids['Asha']!);
  }, 120_000);

  it('lists the open jobs’ people newest first, with job title, call state, reason and source', async () => {
    const res = await json<Page>(owner, 'GET', '/people');
    expect(res.status).toBe(200);
    expect(res.body.people.map((p) => p.fullName)).toEqual(['Chitra Iyer', 'Bela Nair', 'Asha Rao']);
    const asha = res.body.people.find((p) => p.fullName === 'Asha Rao')!;
    expect(asha).toMatchObject({
      candidateId: ids['Asha'], jobId: open, jobTitle: 'Barista', status: 'new',
      callStatus: 'failed', failureReason: 'no_answer', phone: expect.stringContaining('9811110001'),
    });
    expect(asha.source).toEqual(expect.any(String));
    expect(res.body.people.find((p) => p.fullName === 'Bela Nair')).toMatchObject({ callStatus: 'not_called', failureReason: null });
    expect(res.body.nextCursor).toBeNull();
  });

  it('searches by name, job title or mobile number', async () => {
    const names = async (q: string) => (await json<Page>(owner, 'GET', `/people?q=${encodeURIComponent(q)}`)).body.people.map((p) => p.fullName).sort();
    expect(await names('nair')).toEqual(['Bela Nair']);
    expect(await names('cashier')).toEqual(['Chitra Iyer']);
    expect(await names('9811110002')).toEqual(['Bela Nair']);
    expect(await names('nobody')).toEqual([]);
  });

  it('narrows to one job, a closed one too', async () => {
    const one = await json<Page>(owner, 'GET', `/people?jobId=${open}`);
    expect(one.body.people.map((p) => p.fullName).sort()).toEqual(['Asha Rao', 'Bela Nair']);
    const old = await json<Page>(owner, 'GET', `/people?jobId=${closed}`);
    expect(old.body.people.map((p) => p.fullName)).toEqual(['Gita Closed']);
  });

  it('pages with a cursor', async () => {
    const first = await json<Page>(owner, 'GET', '/people?limit=2');
    expect(first.body.people.map((p) => p.fullName)).toEqual(['Chitra Iyer', 'Bela Nair']);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await json<Page>(owner, 'GET', `/people?limit=2&cursor=${first.body.nextCursor}`);
    expect(second.body.people.map((p) => p.fullName)).toEqual(['Asha Rao']);
    expect(second.body.nextCursor).toBeNull();
    expect((await json(owner, 'GET', '/people?cursor=garbage')).status).toBe(422);
  });

  it('leaves out mobile numbers (and does not search them) without candidates.read_pii', async () => {
    const res = await json<Page>(analyst, 'GET', '/people');
    expect(res.status).toBe(200);
    expect(res.body.people).toHaveLength(3);
    expect(JSON.stringify(res.body)).not.toContain('98111100');
    const byPhone = await json<Page>(analyst, 'GET', '/people?q=9811110002');
    expect(byPhone.body.people).toEqual([]);
  });

  it('shows nothing, not even a count, without candidates.read', async () => {
    expect((await json(viewer, 'GET', '/people')).status).toBe(403);
  });

  it('needs a session', async () => {
    expect((await api.request({ method: 'GET', url: '/people' })).statusCode).toBe(401);
  });

  it('never shows another organization anything, and vice versa', async () => {
    const rivalJob = await job(rival, 'Rival secret job', 'open');
    await candidate(rival, rivalJob, 'Rhea Rival');
    const mine = JSON.stringify((await json<Page>(owner, 'GET', '/people')).body);
    expect(mine).not.toContain('Rhea Rival');
    expect(mine).not.toContain('Rival secret job');
    const theirs = (await json<Page>(rival, 'GET', '/people')).body.people;
    expect(theirs.map((p) => p.fullName)).toEqual(['Rhea Rival']);
    // A foreign job id matches nothing rather than leaking.
    expect((await json<Page>(rival, 'GET', `/people?jobId=${open}`)).body.people).toEqual([]);
  });

  it('counts people per source with the last arrival, for the workspace or one job', async () => {
    type Counts = { sources: { source: string; count: number; lastAt: string }[] };
    const all = await json<Counts>(owner, 'GET', '/people/sources');
    expect(all.status).toBe(200);
    const manual = all.body.sources.find((s) => s.source === 'manual')!;
    expect(manual.count).toBe(4);
    expect(Number.isNaN(Date.parse(manual.lastAt))).toBe(false);
    const one = await json<Counts>(owner, 'GET', `/people/sources?jobId=${open}`);
    expect(one.body.sources).toEqual([expect.objectContaining({ source: 'manual', count: 2 })]);
    expect(JSON.stringify(all.body)).not.toContain('Asha');
  });

  it('keeps source counts to people who can read candidates, and to their own organization', async () => {
    expect((await json(viewer, 'GET', '/people/sources')).status).toBe(403);
    expect((await api.request({ method: 'GET', url: '/people/sources' })).statusCode).toBe(401);
    type Counts = { sources: { source: string; count: number }[] };
    const theirs = await json<Counts>(rival, 'GET', '/people/sources');
    expect(theirs.body.sources.reduce((n, s) => n + s.count, 0)).toBeLessThan(
      (await json<Counts>(owner, 'GET', '/people/sources')).body.sources.reduce((n, s) => n + s.count, 0),
    );
  });
});
