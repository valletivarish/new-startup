/**
 * The Sample job: a callable demo job that only NEW workspaces get. It is left out of Reports,
 * usage, /hiring/summary, webhooks and /v1; it can only be tried with a test call in the browser
 * (3 a day per workspace); real calls to it are refused; one request deletes it.
 */

import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { recentCallEvents } from '../src/integrations/events.js';
import { createUsageService } from '../src/integrations/usage.service.js';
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

const ENV = {
  ELEVENLABS_ENABLED: 'true',
  ELEVENLABS_API_KEY: 'stub',
  ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
  SAMPLE_JOB_ON_SIGNUP: 'true',
};

let api: ApiHarness;
let legacyApi: ApiHarness;
let owner: TestActor;
let viewer: TestActor;
let rival: TestActor;
let ownerOrg: string;
let rivalOrg: string;
let phoneCounter = 0;

interface JobJson {
  id: string;
  title: string;
  status: string;
  isSample: boolean;
  agentId: string | null;
  screeningQuestions: { id: string; label: string }[];
  requirements: Record<string, unknown> | null;
}

async function json<T>(a: ApiHarness, actor: TestActor, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) {
  const res = await a.request({ method, url, cookie: actor.cookie, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, text: res.body, body: (res.body ? JSON.parse(res.body) : null) as T };
}

async function sampleOf(actor: TestActor, a: ApiHarness = api): Promise<JobJson | undefined> {
  const res = await json<{ jobs: JobJson[] }>(a, actor, 'GET', '/jobs');
  return res.body.jobs.find((j) => j.isSample);
}

async function sampleCandidateId(actor: TestActor, jobId: string): Promise<string> {
  const res = await json<{ candidates: { candidateId: string }[] }>(api, actor, 'GET', `/jobs/${jobId}/candidates`);
  return res.body.candidates[0]!.candidateId;
}

async function sql_<T extends Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> {
  const db = superDatabase();
  try {
    return [...(await db.db.execute<T>(query))] as T[];
  } finally {
    await db.close();
  }
}

async function realJob(actor: TestActor, title: string): Promise<string> {
  const created = await json<{ id: string }>(api, actor, 'POST', '/jobs', { title, description: `${title} role.` });
  await api.request({ method: 'PATCH', url: `/jobs/${created.body.id}`, cookie: actor.cookie, payload: { status: 'open' } });
  return created.body.id;
}

async function realCandidate(actor: TestActor, jobId: string, name: string): Promise<string> {
  phoneCounter += 1;
  const res = await json<{ id: string }>(api, actor, 'POST', '/candidates', {
    jobId, fullName: name, phone: `98${String(20_000_000 + phoneCounter)}`, countryCode: '+91',
  });
  expect(res.status).toBe(201);
  return res.body.id;
}

/** Start a browser test call on the sample and end it again (one browser call may run at a time). */
async function testCallOnSample(actor: TestActor, job: JobJson, candidateId: string, ended = true) {
  const res = await json<{ voiceSessionId: string }>(api, actor, 'POST', `/agents/${job.agentId}/voice-sessions`, {
    jobId: job.id, candidateId,
  });
  if (res.status === 201 && ended) {
    await sql_(sql`update voice_sessions set status = 'ended', ended_at = now() where id = ${res.body.voiceSessionId}`);
  }
  return res;
}

beforeAll(async () => {
  api = await startApi(ENV, createStubVoiceSessionAdapter());
  legacyApi = await startApi({ ...ENV, SAMPLE_JOB_ON_SIGNUP: 'false' }, createStubVoiceSessionAdapter());
  owner = await registerUser(api, 'sample-owner');
  viewer = await registerUser(api, 'sample-viewer');
  rival = await registerUser(api, 'sample-rival');
  ownerOrg = await createOrganization(api, owner, 'Sample Org');
  rivalOrg = await createOrganization(api, rival, 'Rival Sample Org');
  const token = await inviteAndCaptureToken(api, owner, viewer.email, 'viewer');
  expect((await acceptInvitation(api, viewer, token)).statusCode).toBeLessThan(300);
}, 180_000);

afterAll(async () => {
  await api?.close();
  await legacyApi?.close();
});

describe('a new workspace', () => {
  it('gets exactly one Sample job with questions, requirements and one sample person', async () => {
    const jobs = await json<{ jobs: JobJson[] }>(api, owner, 'GET', '/jobs');
    expect(jobs.body.jobs).toHaveLength(1);
    const sample = jobs.body.jobs[0]!;
    expect(sample.isSample).toBe(true);
    expect(sample.title).toBe('Sample: Software engineer');
    expect(sample.status).toBe('open');
    expect(sample.agentId).toBeTruthy();
    expect(sample.screeningQuestions.length).toBeGreaterThanOrEqual(3);
    expect(sample.requirements).not.toBeNull();

    const people = await json<{ candidates: { candidate: { fullName: string; phone: string | null } }[] }>(
      api, owner, 'GET', `/jobs/${sample.id}/candidates`,
    );
    expect(people.body.candidates).toHaveLength(1);
    // A phone number that can never reach a real person: the fake-line test range.
    expect(people.body.candidates[0]!.candidate.phone).toMatch(/^9000000\d{3}$/);
  });

  it('is not created again when the workspace is bootstrapped a second time', async () => {
    const again = await json(api, owner, 'POST', '/organizations/ensure', { name: 'Sample Org' });
    expect(again.status).toBeLessThan(300);
    const rows = await sql_<{ n: number }>(sql`select count(*)::int as n from jobs where organization_id = ${ownerOrg} and is_sample`);
    expect(rows[0]!.n).toBe(1);
  });

  it('gets its own Sample: the rival workspace has one, with a different job', async () => {
    const mine = await sampleOf(owner);
    const theirs = await sampleOf(rival);
    expect(theirs).toBeDefined();
    expect(theirs!.id).not.toBe(mine!.id);
    const rows = await sql_<{ n: number }>(sql`select count(*)::int as n from jobs where organization_id = ${rivalOrg} and is_sample`);
    expect(rows[0]!.n).toBe(1);
  });
});

describe('existing workspaces', () => {
  it('the migration only adds the column: no insert, no update', () => {
    const migration = readFileSync(new URL('../../../packages/db/drizzle/0039_sample_job.sql', import.meta.url), 'utf8')
      .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(migration).toMatch(/ADD COLUMN "is_sample" boolean NOT NULL DEFAULT false/);
    expect(migration).not.toMatch(/\b(insert|update|delete)\b/i);
  });

  it('a workspace created without the sample switch (or before it) has no sample job', async () => {
    const legacy = await registerUser(legacyApi, 'sample-legacy');
    const orgId = await createOrganization(legacyApi, legacy, 'Legacy Org');
    expect(await sampleOf(legacy, legacyApi)).toBeUndefined();
    const jobs = await json<{ jobs: unknown[] }>(legacyApi, legacy, 'GET', '/jobs');
    expect(jobs.body.jobs).toEqual([]);
    const rows = await sql_<{ n: number }>(sql`select count(*)::int as n from jobs where organization_id = ${orgId}`);
    expect(rows[0]!.n).toBe(0);
  });

  it('every existing job is not a sample (the column defaults to false)', async () => {
    const col = await sql_<{ is_nullable: string; column_default: string }>(sql`
      select is_nullable, column_default from information_schema.columns
      where table_name = 'jobs' and column_name = 'is_sample'`);
    expect(col[0]).toEqual({ is_nullable: 'NO', column_default: 'false' });
  });
});

describe('what a person without candidates.read sees', () => {
  it('sees the job but never the sample person’s name', async () => {
    const sample = (await sampleOf(owner))!;
    const people = await json<{ candidates: { candidate: { fullName: string } }[] }>(api, owner, 'GET', `/jobs/${sample.id}/candidates`);
    const name = people.body.candidates[0]!.candidate.fullName;

    const jobs = await json(api, viewer, 'GET', '/jobs');
    expect(jobs.status).toBe(200);
    expect(jobs.text).not.toContain(name);
    const summary = await json(api, viewer, 'GET', '/hiring/summary');
    expect(summary.text).not.toContain(name);
    const direct = await json(api, viewer, 'GET', `/jobs/${sample.id}/candidates`);
    expect(direct.status).toBe(403);
  });
});

describe('the Sample job stays out of the numbers', () => {
  it('/hiring/summary counts neither the job nor its person', async () => {
    const summary = await json<{
      counts: { agents: number; openJobs: number; candidates: number };
      totals: { jobs: number };
      jobs: unknown[];
      queues: Record<string, { total: number; items: unknown[] }>;
    }>(api, owner, 'GET', '/hiring/summary');
    expect(summary.body.counts.openJobs).toBe(0);
    expect(summary.body.counts.candidates).toBe(0);
    // The sample's own screening setup is not "an agent you set up": first-run must not tick it.
    expect(summary.body.counts.agents).toBe(0);
    expect(summary.body.totals.jobs).toBe(0);
    expect(summary.body.jobs).toEqual([]);
    for (const q of Object.values(summary.body.queues)) expect(q).toEqual({ total: 0, items: [] });

    // A real job beside it shows up, the sample still does not.
    const real = await realJob(owner, 'Real role');
    await realCandidate(owner, real, 'Real Person');
    const after = await json<{ counts: { openJobs: number; candidates: number }; jobs: { jobId: string }[] }>(
      api, owner, 'GET', '/hiring/summary',
    );
    expect(after.body.counts).toMatchObject({ openJobs: 1, candidates: 1 });
    expect(after.body.jobs.map((j) => j.jobId)).toEqual([real]);
  });

  it('the calls list that feeds Reports leaves the sample’s test calls out, but the person’s own page keeps them', async () => {
    const sample = (await sampleOf(owner))!;
    const cid = await sampleCandidateId(owner, sample.id);
    const call = await testCallOnSample(owner, sample, cid);
    expect(call.status, call.text).toBe(201);
    const all = await json<{ sessions: { id: string }[] }>(api, owner, 'GET', '/voice-sessions');
    expect(all.body.sessions.map((s) => s.id)).not.toContain(call.body.voiceSessionId);
    const forJob = await json<{ sessions: { id: string }[] }>(api, owner, 'GET', `/voice-sessions?jobId=${sample.id}`);
    expect(forJob.body.sessions.map((s) => s.id)).toContain(call.body.voiceSessionId);
  });

  it('usage counts no sample call, even a phone one', async () => {
    const sample = (await sampleOf(owner))!;
    const cid = await sampleCandidateId(owner, sample.id);
    const vsId = await seedEndedSession(ownerOrg, sample.id, cid, 'phone');
    const usage = createUsageService(api.built.database);
    const month = new Date().toISOString().slice(0, 7);
    expect((await usage.month(ownerOrg, month)).callsPlaced).toBe(0);
    expect(vsId).toBeTruthy();
  });

  it('no webhook event is built for a sample call', async () => {
    const sample = (await sampleOf(owner))!;
    const cid = await sampleCandidateId(owner, sample.id);
    const real = await realJob(owner, 'Webhook role');
    const realCid = await realCandidate(owner, real, 'Hook Person');
    await seedEndedSession(ownerOrg, sample.id, cid, 'phone');
    const realSession = await seedEndedSession(ownerOrg, real, realCid, 'phone');
    const events = await recentCallEvents(
      api.built.database,
      { organizationId: ownerOrg, userId: '00000000-0000-0000-0000-000000000000', isTest: false },
      undefined,
      10,
    );
    const ids = events.map((e) => e.data.jobId);
    expect(ids).not.toContain(sample.id);
    expect(ids).toContain(real);
    expect(realSession).toBeTruthy();
  });

  it('/v1 cannot read or change it, or its person', async () => {
    const sample = (await sampleOf(owner))!;
    const cid = await sampleCandidateId(owner, sample.id);
    const minted = await json<{ key: string }>(api, owner, 'POST', '/organization/api-keys', {
      name: 'ATS3', mode: 'live', scopes: ['jobs', 'candidates', 'calls', 'results'],
    });
    const headers = { authorization: `Bearer ${minted.body.key}` };
    const hit = (method: 'GET' | 'PATCH' | 'POST', url: string, payload?: object) =>
      api.request({ method, url, headers, ...(payload ? { payload } : {}) });
    expect((await hit('GET', `/v1/jobs/${sample.id}`)).statusCode).toBe(404);
    expect((await hit('PATCH', `/v1/jobs/${sample.id}`, { title: 'Renamed' })).statusCode).toBe(404);
    expect((await hit('GET', `/v1/jobs/${sample.id}/candidates`)).statusCode).toBe(404);
    expect((await hit('GET', `/v1/jobs/${sample.id}/candidates/${cid}`)).statusCode).toBe(404);
    expect((await hit('POST', `/v1/jobs/${sample.id}/candidates`, { fullName: 'X Y', phone: '9000000777', consent: true })).statusCode).toBe(404);
    const rows = await sql_<{ title: string }>(sql`select title from jobs where id = ${sample.id}`);
    expect(rows[0]!.title).toBe('Sample: Software engineer');
  });

  it('/v1 does not list it', async () => {
    const minted = await json<{ key: string }>(api, owner, 'POST', '/organization/api-keys', {
      name: 'ATS', mode: 'live', scopes: ['jobs', 'candidates', 'calls', 'results'],
    });
    const list = await api.request({ method: 'GET', url: '/v1/jobs', headers: { authorization: `Bearer ${minted.body.key}` } });
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain('Sample: Software engineer');
  });
});

/** A finished call on a job (inserted directly: the fake line is not under test here). */
async function seedEndedSession(orgId: string, jobId: string, candidateId: string, channel: 'phone' | 'browser'): Promise<string> {
  const agent = await sql_<{ id: string; version: string }>(sql`
    select a.id, a.current_version_id as version from agents a where a.organization_id = ${orgId} limit 1`);
  const session = await sql_<{ id: string }>(sql`
    insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
    values (${orgId}, ${agent[0]!.id}, ${agent[0]!.version}, ${channel}) returning id`);
  const vs = await sql_<{ id: string }>(sql`
    insert into voice_sessions (organization_id, session_id, provider, status, job_id, candidate_id, started_at, ended_at, duration_seconds, transcript, summary)
    values (${orgId}, ${session[0]!.id}, 'elevenlabs', 'ended', ${jobId}, ${candidateId}, now(), now(), 60,
            '[{"role":"agent","text":"Hello"}]'::jsonb, 'A summary')
    returning id`);
  return vs[0]!.id;
}

describe('only a test call in the browser can reach it', () => {
  it('refuses a real call from the dashboard', async () => {
    const sample = (await sampleOf(owner))!;
    const cid = await sampleCandidateId(owner, sample.id);
    const res = await json(api, owner, 'POST', `/jobs/${sample.id}/candidates/${cid}/outbound-call`);
    expect(res.status).toBe(409);
    expect(res.text).toMatch(/practice call in your browser/i);
  });

  it('refuses a real call from /v1', async () => {
    const sample = (await sampleOf(owner))!;
    const cid = await sampleCandidateId(owner, sample.id);
    const minted = await json<{ key: string }>(api, owner, 'POST', '/organization/api-keys', {
      name: 'ATS2', mode: 'live', scopes: ['jobs', 'candidates', 'calls', 'results'],
    });
    const res = await api.request({
      method: 'POST', url: `/v1/jobs/${sample.id}/candidates/${cid}/calls`,
      headers: { authorization: `Bearer ${minted.body.key}` },
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatch(/practice call in your browser/i);
    const queued = await sql_<{ n: number }>(sql`select count(*)::int as n from call_requests where job_id = ${sample.id}`);
    expect(queued[0]!.n).toBe(0);
  });
});

describe('test calls on the sample are capped at 3 per workspace per day', () => {
  it('refuses the 4th with a plain message, and counts nothing from yesterday or another workspace', async () => {
    const sample = (await sampleOf(owner))!;
    const cid = await sampleCandidateId(owner, sample.id);
    // One call already happened in the earlier test; add two more.
    const second = await testCallOnSample(owner, sample, cid);
    expect(second.status, second.text).toBe(201);
    const third = await testCallOnSample(owner, sample, cid);
    expect(third.status, third.text).toBe(201);

    const fourth = await testCallOnSample(owner, sample, cid);
    expect(fourth.status).toBe(409);
    expect(fourth.text).toMatch(/3 test calls a day/i);
    expect(fourth.text).toMatch(/tomorrow/i);

    // The rival workspace has its own allowance.
    const theirs = (await sampleOf(rival))!;
    const theirCid = await sampleCandidateId(rival, theirs.id);
    const rivalCall = await json(api, rival, 'POST', `/agents/${theirs.agentId}/voice-sessions`, {
      jobId: theirs.id, candidateId: theirCid,
    });
    expect(rivalCall.status, rivalCall.text).toBe(201);

    // Yesterday's calls do not count.
    await sql_(sql`
      update voice_sessions set started_at = now() - interval '2 days',
        ended_at = case when ended_at is null then null else now() - interval '2 days' end
      where organization_id = ${ownerOrg} and job_id = ${sample.id}`);
    const again = await testCallOnSample(owner, sample, cid);
    expect(again.status, again.text).toBe(201);
  });

  it('does not limit browser test calls on a real job', async () => {
    const sample = (await sampleOf(owner))!;
    const real = await realJob(owner, 'Uncapped role');
    const cid = await realCandidate(owner, real, 'Uncapped Person');
    await sql_(sql`update voice_sessions set status = 'ended', ended_at = now() where organization_id = ${ownerOrg} and status in ('pending','active')`);
    for (let i = 0; i < 4; i++) {
      const res = await json<{ voiceSessionId: string }>(api, owner, 'POST', `/agents/${sample.agentId}/voice-sessions`, {
        jobId: real, candidateId: cid,
      });
      expect(res.status, res.text).toBe(201);
      await sql_(sql`update voice_sessions set status = 'ended', ended_at = now() where id = ${res.body.voiceSessionId}`);
    }
  });
});

describe('one tap deletes the Sample job', () => {
  it('another workspace cannot delete it, and a viewer cannot', async () => {
    const sample = (await sampleOf(owner))!;
    expect((await json(api, rival, 'DELETE', `/jobs/${sample.id}/sample`)).status).toBe(404);
    expect((await json(api, viewer, 'DELETE', `/jobs/${sample.id}/sample`)).status).toBe(403);
    expect(await sampleOf(owner)).toBeDefined();
  });

  it('refuses to delete a real job', async () => {
    const real = await realJob(owner, 'Keep me');
    const res = await json(api, owner, 'DELETE', `/jobs/${real}/sample`);
    expect(res.status).toBe(404);
    const rows = await sql_<{ n: number }>(sql`select count(*)::int as n from jobs where id = ${real}`);
    expect(rows[0]!.n).toBe(1);
  });

  it('removes the job, its people and its calls', async () => {
    const sample = (await sampleOf(owner))!;
    const rows = await sql_<{ id: string }>(sql`select id from voice_sessions where organization_id = ${ownerOrg} and job_id = ${sample.id}`);
    expect(rows.length).toBeGreaterThan(0);
    await sql_(sql`
      update voice_sessions set structured_answers = '{"a":"x"}'::jsonb, results = '{"b":"y"}'::jsonb, outcome = 'done'
      where organization_id = ${ownerOrg} and job_id = ${sample.id}`);

    const res = await json(api, owner, 'DELETE', `/jobs/${sample.id}/sample`);
    expect(res.status, res.text).toBe(204);
    const logged = await sql_<{ n: number }>(sql`
      select count(*)::int as n from audit_events where resource_id = ${sample.id} and event_type = 'hiring.sample_job_deleted'`);
    expect(logged[0]!.n).toBe(1);

    expect(await sampleOf(owner)).toBeUndefined();
    const job = await sql_<{ n: number }>(sql`select count(*)::int as n from jobs where id = ${sample.id}`);
    expect(job[0]!.n).toBe(0);
    const people = await sql_<{ n: number }>(sql`select count(*)::int as n from candidates where job_id = ${sample.id}`);
    expect(people[0]!.n).toBe(0);

    // The calls are gone from every list and their content is wiped.
    const leftovers = await sql_<{ transcript: unknown; summary: string | null; job_id: string | null; structured_answers: unknown; results: unknown; outcome: string | null }>(sql`
      select transcript, summary, job_id, structured_answers, results, outcome from voice_sessions where id = any(${sql`array[${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)}]`})`);
    for (const l of leftovers) {
      expect(l).toEqual({ transcript: null, summary: null, job_id: null, structured_answers: null, results: null, outcome: null });
    }
    const list = await json<{ sessions: { id: string }[] }>(api, owner, 'GET', '/voice-sessions');
    for (const r of rows) expect(list.body.sessions.map((s) => s.id)).not.toContain(r.id);
    // Deleting twice is a plain not-found, and the rival's sample is untouched.
    expect((await json(api, owner, 'DELETE', `/jobs/${sample.id}/sample`)).status).toBe(404);
    expect(await sampleOf(rival)).toBeDefined();
  });
});
