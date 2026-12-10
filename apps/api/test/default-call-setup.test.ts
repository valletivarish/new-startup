/**
 * Which call setup a new job gets when none is named (migration 0042):
 * (a) the workspace default if still published, (b) the only published hiring setup that is not
 * the Sample's, (c) the Sample's when there is nothing else, (d) otherwise call_setup_choice_needed.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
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
let owner: TestActor;
let recruiter: TestActor;
let rival: TestActor;
let ownerOrg: string;
let key: string;

async function call<T = any>(actor: TestActor, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) {
  const res = await api.request({ method, url, cookie: actor.cookie, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: (res.body ? JSON.parse(res.body) : null) as T };
}

async function newSetup(actor: TestActor, name: string, publish = true): Promise<string> {
  const created = await call<{ id: string; versionId: string }>(actor, 'POST', '/agents', {
    name, purpose: 'Screen', description: 'x', agentType: 'hiring',
  });
  expect(created.status).toBe(201);
  if (publish) {
    const pub = await call(actor, 'POST', `/agents/${created.body.id}/versions/${created.body.versionId}/publish`, {});
    expect([200, 201]).toContain(pub.status);
  }
  return created.body.id;
}

async function sampleAgent(actor: TestActor): Promise<string> {
  const jobs = await call<{ jobs: { isSample: boolean; agentId: string }[] }>(actor, 'GET', '/jobs');
  return jobs.body.jobs.find((j) => j.isSample)!.agentId;
}

async function settings(actor: TestActor) {
  return (await call<{ defaultCallSetupId: string | null }>(actor, 'GET', '/organization/settings')).body;
}

function createJob(actor: TestActor, extra: object = {}) {
  return call<{ id: string }>(actor, 'POST', '/jobs', { title: 'Role', ...extra });
}

async function jobAgent(actor: TestActor, id: string): Promise<string | null> {
  return (await call<{ agentId: string | null }>(actor, 'GET', `/jobs/${id}`)).body.agentId;
}

async function v1create(k: string, payload: object = { title: 'Via API' }) {
  const res = await api.request({ method: 'POST', url: '/v1/jobs', headers: { authorization: `Bearer ${k}` }, payload });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

async function sqlRows(q: ReturnType<typeof sql>): Promise<Record<string, unknown>[]> {
  const db = superDatabase();
  try {
    return [...(await db.db.execute(q))] as Record<string, unknown>[];
  } finally {
    await db.close();
  }
}

beforeAll(async () => {
  api = await startApi(ENV, createStubVoiceSessionAdapter());
  owner = await registerUser(api, 'dcs-owner');
  recruiter = await registerUser(api, 'dcs-recruiter');
  rival = await registerUser(api, 'dcs-rival');
  ownerOrg = await createOrganization(api, owner, 'Default Setup Org');
  await createOrganization(api, rival, 'Default Setup Rival');
  const token = await inviteAndCaptureToken(api, owner, recruiter.email, 'recruiter');
  expect((await acceptInvitation(api, recruiter, token)).statusCode).toBeLessThan(300);
  const k = await call<{ key: string }>(owner, 'POST', '/organization/api-keys', {
    name: 'ATS', mode: 'live', scopes: ['jobs', 'candidates'],
  });
  key = k.body.key;
}, 180_000);

afterAll(async () => {
  await api?.close();
});

describe('choosing a call setup for a new job', () => {
  let first: string;
  let second: string;

  it('(c) uses the Sample setup when it is the only one', async () => {
    const sample = await sampleAgent(owner);
    expect((await settings(owner)).defaultCallSetupId).toBeNull();
    const res = await v1create(key);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await jobAgent(owner, res.body.id)).toBe(sample);
  });

  it('(b) uses the only published setup that is not the Sample one; the first one becomes the default', async () => {
    first = await newSetup(owner, 'Main');
    expect((await settings(owner)).defaultCallSetupId).toBe(first);
    await sqlRows(sql`update organizations set default_agent_id = null where id = ${ownerOrg}`);
    const res = await v1create(key);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await jobAgent(owner, res.body.id)).toBe(first);
  });

  it('(d) refuses with call_setup_choice_needed when several are published and there is no default', async () => {
    second = await newSetup(owner, 'Second');
    expect((await settings(owner)).defaultCallSetupId).toBeNull();
    const res = await v1create(key);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('call_setup_choice_needed');
    expect(res.body.message).toBe(
      'You have more than one call setup. Pick one for this job, or choose a default in Settings → Calling.',
    );
  });

  it('dashboard create leaves the job unlinked when it cannot choose, and honours a named setup', async () => {
    const unlinked = await createJob(owner);
    expect(unlinked.status).toBe(201);
    expect(await jobAgent(owner, unlinked.body.id)).toBeNull();
    const named = await createJob(owner, { agentId: second });
    expect(await jobAgent(owner, named.body.id)).toBe(second);
  });

  it('only a published hiring setup in the same workspace can be the default', async () => {
    const draft = await newSetup(owner, 'Draft', false);
    expect((await call(owner, 'PUT', '/organization/settings', { defaultCallSetupId: draft })).status).toBe(409);
    const foreign = await newSetup(rival, 'Rival setup');
    expect((await call(owner, 'PUT', '/organization/settings', { defaultCallSetupId: foreign })).status).toBe(404);
    expect((await call(owner, 'PUT', '/organization/settings', { defaultCallSetupId: 'not-a-uuid' })).status).toBe(422);
    expect((await settings(owner)).defaultCallSetupId).toBeNull();
  });

  it('(a) the default wins, for /v1 and the dashboard', async () => {
    const put = await call<{ defaultCallSetupId: string; autoAdvanceMeetsAll: boolean }>(
      owner, 'PUT', '/organization/settings', { defaultCallSetupId: second },
    );
    expect(put.status).toBe(200);
    expect(put.body.defaultCallSetupId).toBe(second);
    expect(put.body.autoAdvanceMeetsAll).toBe(false); // the other setting is left alone
    const res = await v1create(key);
    expect(res.status).toBe(201);
    expect(await jobAgent(owner, res.body.id)).toBe(second);
    const dash = await createJob(owner);
    expect(await jobAgent(owner, dash.body.id)).toBe(second);
  });

  it('a default that is no longer published is ignored', async () => {
    await sqlRows(sql`update agents set status = 'archived' where id = ${second}`);
    const res = await v1create(key);
    expect(res.status).toBe(201);
    expect(await jobAgent(owner, res.body.id)).toBe(first);
    await sqlRows(sql`update agents set status = 'published' where id = ${second}`);
  });

  it('a recruiter cannot change the default, but can read it', async () => {
    expect((await call(recruiter, 'PUT', '/organization/settings', { defaultCallSetupId: first })).status).toBe(403);
    expect((await settings(recruiter)).defaultCallSetupId).toBe(second);
  });

  it('can be cleared, and a job can still name any setup itself', async () => {
    const cleared = await call<{ defaultCallSetupId: string | null }>(owner, 'PUT', '/organization/settings', { defaultCallSetupId: null });
    expect(cleared.body.defaultCallSetupId).toBeNull();
    const pick = await createJob(owner, { agentId: first });
    expect(await jobAgent(owner, pick.body.id)).toBe(first);
  });
});

describe('tenant isolation', () => {
  it('another workspace never inherits this default', async () => {
    const sample = await sampleAgent(rival);
    expect((await settings(rival)).defaultCallSetupId).not.toBeNull(); // its own first setup, published above
    const rk = await call<{ key: string }>(rival, 'POST', '/organization/api-keys', {
      name: 'ATS', mode: 'live', scopes: ['jobs'],
    });
    const res = await v1create(rk.body.key);
    expect(res.status).toBe(201);
    const job = await call<{ agentId: string }>(rival, 'GET', `/jobs/${res.body.id}`);
    expect(job.body.agentId).not.toBe(sample);
    expect(job.body.agentId).toBe((await settings(rival)).defaultCallSetupId);
  });
});
