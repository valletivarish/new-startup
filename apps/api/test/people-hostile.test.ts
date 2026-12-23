/**
 * GET /people and the live-call endpoints against hostile input and the wrong person asking:
 * q injection, bad limits and ids, tampered cursors, cross-company ids, missing permissions.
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
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { superDatabase } from './setup/fixtures.js';

interface Page {
  people: { candidateId: string; fullName: string }[];
  nextCursor: string | null;
}

let api: ApiHarness;
let owner: TestActor;
let rival: TestActor;
let viewer: TestActor;
let analyst: TestActor;
let phone = 0;

async function json<T>(actor: TestActor, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) {
  const res = await api.request({ method, url, cookie: actor.cookie, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: JSON.parse(res.body || 'null') as T };
}
async function job(actor: TestActor, title: string) {
  const created = await json<{ id: string }>(actor, 'POST', '/jobs', { title, description: `${title} role.` });
  await json(actor, 'PATCH', `/jobs/${created.body.id}`, { status: 'open' });
  return created.body.id;
}
async function person(actor: TestActor, jobId: string, fullName: string) {
  phone += 1;
  const res = await json<{ id: string }>(actor, 'POST', '/candidates', {
    jobId, fullName, phone: `97${String(30_000_000 + phone)}`, countryCode: '+91',
  });
  expect(res.status).toBe(201);
  return res.body.id;
}
async function agent(actor: TestActor) {
  const a = await json<{ id: string; versionId: string }>(actor, 'POST', '/agents', {
    name: 'Screen', purpose: 'Screen candidates', description: 'hostile test',
  });
  await json(actor, 'POST', `/agents/${a.body.id}/versions/${a.body.versionId}/publish`, {});
  return a.body.id;
}

beforeAll(async () => {
  api = await startApi(
    { ELEVENLABS_ENABLED: 'true', ELEVENLABS_API_KEY: 'stub', ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx' },
    createStubVoiceSessionAdapter(),
  );
  owner = await registerUser(api, 'hos-owner');
  rival = await registerUser(api, 'hos-rival');
  viewer = await registerUser(api, 'hos-viewer');
  analyst = await registerUser(api, 'hos-analyst');
  await createOrganization(api, owner, 'Hostile Org');
  await createOrganization(api, rival, 'Hostile Rival Org');
  for (const [actor, role] of [[viewer, 'viewer'], [analyst, 'analyst']] as const) {
    const token = await inviteAndCaptureToken(api, owner, actor.email, role);
    expect((await acceptInvitation(api, actor, token)).statusCode).toBeLessThan(300);
  }
}, 120_000);

afterAll(async () => {
  await api?.close();
});

const enc = encodeURIComponent;

describe('GET /people with hostile input', () => {
  let mine: string;
  beforeAll(async () => {
    mine = await person(owner, await job(owner, 'Hostile job'), "O'Brien; drop table candidates;--");
  });
  const names = async (qs: string) => (await json<Page>(owner, 'GET', `/people?${qs}`)).body.people.map((p) => p.fullName);

  it('treats quotes, wildcards and backslashes in q as plain text', async () => {
    expect(await names(`q=${enc("O'Brien")}`)).toEqual(["O'Brien; drop table candidates;--"]);
    for (const q of ['%', '_', '\\', "'", '"; select 1; --', '%%%%', '\\%']) {
      expect((await json(owner, 'GET', `/people?q=${enc(q)}`)).status, q).toBe(200);
    }
    expect(await names(`q=${enc('zzz%')}`)).toEqual([]);
  });

  it('never answers 500 for a NUL or control character in q', async () => {
    for (const q of ['a\u0000b', 'a\u0007b', '\u0000']) {
      expect((await json(owner, 'GET', `/people?q=${enc(q)}`)).status, JSON.stringify(q)).toBeLessThan(500);
    }
  });

  it('refuses an oversized q, a bad limit and a bad jobId', async () => {
    expect((await json(owner, 'GET', `/people?q=${'a'.repeat(121)}`)).status).toBe(422);
    for (const limit of ['0', '501', 'abc', '-1', '1.5']) {
      expect((await json(owner, 'GET', `/people?limit=${limit}`)).status, limit).toBe(422);
    }
    expect((await json(owner, 'GET', '/people?jobId=not-a-uuid')).status).toBe(422);
    expect((await json(owner, 'GET', `/people?jobId=${enc("x' or '1'='1")}`)).status).toBe(422);
  });

  it('refuses a tampered cursor with 422, never a server error', async () => {
    const forge = (c: unknown) => Buffer.from(JSON.stringify(c), 'utf8').toString('base64url');
    const bad = [
      'not-base64!!',
      forge({ createdAt: 'yesterday', id: mine }),
      forge({ createdAt: "2026-01-01'; drop table candidates;--", id: mine }),
      forge({ createdAt: '2026-01-01T00:00:00Z', id: 'not-a-uuid' }),
      forge({ createdAt: 5, id: mine }),
      forge({}),
      forge([1, 2]),
      'a'.repeat(501),
    ];
    for (const cursor of bad) {
      expect((await json(owner, 'GET', `/people?cursor=${enc(cursor)}`)).status, cursor.slice(0, 40)).toBe(422);
    }
  });

  it('a well-formed cursor naming another company’s person only pages through your own rows', async () => {
    const forge = (c: object) => Buffer.from(JSON.stringify(c), 'utf8').toString('base64url');
    const rivalId = await person(rival, await job(rival, 'Rival cursor job'), 'Rhea Cursor');
    const res = await json<Page>(owner, 'GET', `/people?cursor=${forge({ createdAt: '2999-01-01T00:00:00Z', id: rivalId })}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('Rhea Cursor');
  });
});

describe('GET /jobs next step', () => {
  it('lists only your company’s jobs, and needs jobs.read', async () => {
    await job(rival, 'Rival only job');
    const mineList = JSON.stringify((await json(owner, 'GET', '/jobs')).body);
    expect(mineList).not.toContain('Rival only job');
    expect((await api.request({ method: 'GET', url: '/jobs' })).statusCode).toBe(401);
  });

  it('is the same for a member who cannot read people, with no names in it', async () => {
    const res = await json<{ jobs: { title: string; setupNext: unknown }[] }>(viewer, 'GET', '/jobs');
    expect(res.status).toBe(200);
    expect(res.body.jobs.length).toBeGreaterThan(0);
    for (const j of res.body.jobs) expect(j).toHaveProperty('setupNext');
    expect(JSON.stringify(res.body)).not.toContain('Brien');
  });
});

describe('the live-call endpoints', () => {
  let sessionId: string;
  let agentId: string;
  beforeAll(async () => {
    agentId = await agent(owner);
    const start = await json<{ voiceSessionId: string }>(owner, 'POST', `/agents/${agentId}/voice-sessions`, {});
    expect(start.status).toBeLessThan(300);
    sessionId = start.body.voiceSessionId;
    // The list is hiring calls: an assistant's own calls are on the Calls page.
    const jobId = await job(owner, 'Live call job');
    const sup = superDatabase();
    await sup.db.execute(sql`update voice_sessions set job_id = ${jobId} where id = ${sessionId}`);
    await sup.close();
  });

  it('lists live calls to people who can read sessions, never another company’s', async () => {
    const own = await json<{ sessions: { id: string }[] }>(owner, 'GET', '/voice-sessions');
    expect(own.body.sessions.map((s) => s.id)).toContain(sessionId);
    const theirs = await json<{ sessions: { id: string }[] }>(rival, 'GET', '/voice-sessions');
    expect(theirs.body.sessions.map((s) => s.id)).not.toContain(sessionId);
    // Viewer and analyst hold neither agents.sessions.read nor a reason to see who is on a call.
    expect((await json(viewer, 'GET', '/voice-sessions')).status).toBe(403);
    expect((await json(analyst, 'GET', '/voice-sessions')).status).toBe(403);
  });

  it('refuses End call to a member who cannot place or test calls, and to another company', async () => {
    expect((await json(viewer, 'POST', `/agents/${agentId}/voice-sessions/${sessionId}/end`, {})).status).toBe(403);
    expect((await json(analyst, 'POST', `/agents/${agentId}/voice-sessions/${sessionId}/end`, {})).status).toBe(403);
    const foreign = await json(rival, 'POST', `/agents/${agentId}/voice-sessions/${sessionId}/end`, {});
    expect(foreign.status).toBe(404);
    // Still live after the refused attempts.
    const still = await json<{ sessions: { id: string; status: string }[] }>(owner, 'GET', '/voice-sessions');
    expect(still.body.sessions.find((s) => s.id === sessionId)?.status).not.toBe('ended');
  });

  it('refuses a malformed id, and ending twice is harmless', async () => {
    expect((await json(owner, 'POST', `/agents/${agentId}/voice-sessions/not-a-uuid/end`, {})).status).toBe(422);
    const first = await json(owner, 'POST', `/agents/${agentId}/voice-sessions/${sessionId}/end`, {});
    const second = await json(owner, 'POST', `/agents/${agentId}/voice-sessions/${sessionId}/end`, {});
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
  });
});
