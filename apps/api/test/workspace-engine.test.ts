/**
 * One hiring engine per workspace, and the voice chosen on the job.
 * HR never sees or picks an "agent": a job made with no agent uses the workspace's engine, which
 * is the one already recorded, else the earliest published hiring agent, else a new one.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sql, withoutTenantContext } from '@platform/db';

import { resolveVoice } from '../src/hiring/voice.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { migratorDatabase, superDatabase } from './setup/fixtures.js';

let api: ApiHarness;

async function rows<T extends Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> {
  const db = superDatabase();
  try {
    return [...(await db.db.execute<T>(query))] as T[];
  } finally {
    await db.close();
  }
}

async function workspace(label: string): Promise<{ owner: TestActor; orgId: string }> {
  const owner = await registerUser(api, label);
  const orgId = await createOrganization(api, owner, `${label} Co`);
  return { owner, orgId };
}

async function publishHiringAgent(owner: TestActor, name: string): Promise<string> {
  const res = await api.request({
    method: 'POST', url: '/agents', cookie: owner.cookie,
    payload: { name, purpose: 'Screen', description: '', agentType: 'hiring' },
  });
  expect(res.statusCode, res.body).toBe(201);
  const a = JSON.parse(res.body) as { id: string; versionId: string };
  const pub = await api.request({
    method: 'POST', url: `/agents/${a.id}/versions/${a.versionId}/publish`, cookie: owner.cookie, payload: {},
  });
  expect([200, 201]).toContain(pub.statusCode);
  return a.id;
}

async function newJob(owner: TestActor, payload: Record<string, unknown> = {}) {
  const res = await api.request({
    method: 'POST', url: '/jobs', cookie: owner.cookie, payload: { title: 'Cashier', ...payload },
  });
  expect(res.statusCode, res.body).toBe(201);
  return (JSON.parse(res.body) as { id: string }).id;
}

async function jobRow(owner: TestActor, id: string) {
  const res = await api.request({ method: 'GET', url: `/jobs/${id}`, cookie: owner.cookie });
  expect(res.statusCode, res.body).toBe(200);
  return JSON.parse(res.body) as { agentId: string | null; voicePersona: string };
}

beforeAll(async () => {
  api = await startApi();
}, 120_000);

afterAll(async () => {
  await api?.close();
});

describe('the workspace engine', () => {
  it('is created on the first job, recorded on the workspace, and shared by every later job', async () => {
    const { owner, orgId } = await workspace('engine-new');
    const first = await jobRow(owner, await newJob(owner));
    const second = await jobRow(owner, await newJob(owner, { title: 'Driver' }));
    expect(first.agentId).toBeTruthy();
    expect(second.agentId).toBe(first.agentId);
    const org = await rows<{ engine_agent_id: string }>(sql`select engine_agent_id from organizations where id = ${orgId}`);
    expect(org[0]!.engine_agent_id).toBe(first.agentId);
    const agents = await rows<{ n: number; published: number }>(sql`
      select count(*)::int as n, count(*) filter (where status = 'published')::int as published
      from agents where organization_id = ${orgId}`);
    expect(agents[0]).toEqual({ n: 1, published: 1 });
  });

  it('adopts the earliest published hiring agent and never fails with more than one', async () => {
    const { owner, orgId } = await workspace('engine-adopt');
    const earliest = await publishHiringAgent(owner, 'First setup');
    await publishHiringAgent(owner, 'Second setup');
    const job = await jobRow(owner, await newJob(owner));
    expect(job.agentId).toBe(earliest);
    const org = await rows<{ engine_agent_id: string }>(sql`select engine_agent_id from organizations where id = ${orgId}`);
    expect(org[0]!.engine_agent_id).toBe(earliest);
    // Creating more setups later does not change which one jobs use.
    await publishHiringAgent(owner, 'Third setup');
    expect((await jobRow(owner, await newJob(owner, { title: 'Another' }))).agentId).toBe(earliest);
  });

  it('keeps an agent given on the job, and leaves existing jobs alone', async () => {
    const { owner } = await workspace('engine-keep');
    const old = await publishHiringAgent(owner, 'Old setup');
    const existing = await newJob(owner, { agentId: old });
    await publishHiringAgent(owner, 'Newer setup');
    const given = await publishHiringAgent(owner, 'Chosen');
    expect((await jobRow(owner, existing)).agentId).toBe(old);
    expect((await jobRow(owner, await newJob(owner, { agentId: given }))).agentId).toBe(given);
  });
});

describe('the voice on the job', () => {
  it('resolves job voice, then workspace default, then the engine default', () => {
    expect(resolveVoice('iapetus', 'kore')).toBe('iapetus');
    expect(resolveVoice(null, 'iapetus')).toBe('iapetus');
    expect(resolveVoice(undefined, null)).toBe('anika');
    expect(resolveVoice('nonsense', 'iapetus')).toBe('iapetus');
  });

  it('a new job follows the workspace default until a voice is chosen on it', async () => {
    const { owner } = await workspace('voice-flow');
    const before = await newJob(owner);
    expect((await jobRow(owner, before)).voicePersona).toBe('anika');

    const set = await api.request({ method: 'PUT', url: '/organization/settings', cookie: owner.cookie, payload: { defaultVoice: 'iapetus' } });
    expect(set.statusCode, set.body).toBe(200);
    const settings = await api.request({ method: 'GET', url: '/organization/settings', cookie: owner.cookie });
    expect(JSON.parse(settings.body)).toMatchObject({ defaultVoice: 'iapetus', autoAdvanceMeetsAll: false });

    const next = await newJob(owner, { title: 'Driver' });
    expect((await jobRow(owner, next)).voicePersona).toBe('iapetus');

    const chosen = await api.request({ method: 'PATCH', url: `/jobs/${next}`, cookie: owner.cookie, payload: { voicePersona: 'kore' } });
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect((await jobRow(owner, next)).voicePersona).toBe('kore');

    const back = await api.request({ method: 'PATCH', url: `/jobs/${next}`, cookie: owner.cookie, payload: { voicePersona: null } });
    expect(back.statusCode, back.body).toBe(200);
    expect((await jobRow(owner, next)).voicePersona).toBe('iapetus');
  });

  it('jobs made before Anika became the default keep the voice, and the price, they had (migration 0059)', async () => {
    const plain = await workspace('voice-before');
    const plainJob = await newJob(plain.owner);
    const picked = await workspace('voice-before-org');
    await api.request({ method: 'PUT', url: '/organization/settings', cookie: picked.owner.cookie, payload: { defaultVoice: 'iapetus' } });
    const pickedJob = await newJob(picked.owner);
    // As the role that runs migrations; rolled back, so the other test files' jobs are untouched.
    const db = migratorDatabase();
    let voices: Record<string, string | null> = {};
    const undo = new Error('undo');
    try {
      await withoutTenantContext(db.db, async (tx) => {
        const parts = readFileSync(new URL('../../../packages/db/drizzle/0059_anika_default.sql', import.meta.url), 'utf8').split('--> statement-breakpoint');
        // RLS stays lifted for the read below; the rollback puts it back.
        for (const part of parts.slice(0, 2)) await tx.execute(sql.raw(part));
        const rows = await tx.execute<{ id: string; voice_persona: string | null }>(sql`select id, voice_persona from jobs where id in (${plainJob}, ${pickedJob})`);
        voices = Object.fromEntries(rows.map((r) => [r.id, r.voice_persona]));
        throw undo;
      });
    } catch (err) {
      if (err !== undo) throw err;
    } finally {
      await db.close();
    }
    expect(voices).toEqual({ [plainJob]: 'kore', [pickedJob]: 'iapetus' });
  });

  it('refuses a voice that is not approved', async () => {
    const { owner } = await workspace('voice-bad');
    const id = await newJob(owner);
    const res = await api.request({ method: 'PATCH', url: `/jobs/${id}`, cookie: owner.cookie, payload: { voicePersona: 'vindemiatrix' } });
    expect(res.statusCode).toBe(422);
    const org = await api.request({ method: 'PUT', url: '/organization/settings', cookie: owner.cookie, payload: { defaultVoice: 'puck' } });
    expect(org.statusCode).toBe(422);
  });

  it('keeps any of the eight voices and a speaking style, and refuses an unknown style', async () => {
    const { owner } = await workspace('voice-style');
    const id = await newJob(owner);
    const ok = await api.request({
      method: 'PATCH',
      url: `/jobs/${id}`,
      cookie: owner.cookie,
      payload: { voicePersona: 'achird', voiceStyle: 'upbeat' },
    });
    expect(ok.statusCode).toBeLessThan(300);
    const job = await api.request({ method: 'GET', url: `/jobs/${id}`, cookie: owner.cookie });
    expect(job.json()).toMatchObject({ voicePersona: 'achird', voiceStyle: 'upbeat' });
    const bad = await api.request({ method: 'PATCH', url: `/jobs/${id}`, cookie: owner.cookie, payload: { voiceStyle: 'shouty' } });
    expect(bad.statusCode).toBe(422);
  });
});
