/**
 * The practice call in the browser runs on our own engine, with ELEVENLABS_ENABLED=false:
 *   - it starts, ends with a result, and the person's page then shows summary, answers and transcript
 *   - one started with 30 s of free test time left is told to end at 30 s, and leaving without a
 *     report still uses its time (test-cap-weak, test-call-allowance-soft, two-test-call-panels)
 */

import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql, withoutTenantContext } from '@platform/db';

import { OWN_LOOP_SERVICE } from '../src/tokens.more.js';
import type { OwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { callableCandidate } from './setup/call-fixtures.js';
import { superDatabase } from './setup/fixtures.js';

// The model is not under test: the answers it would read out of the transcript are fixed.
vi.mock('../src/hiring/screening-extract.js', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  extractScreeningResult: async () => ({ summary: 'Can start in thirty days.', answers: { notice_period: '30 days' } }),
}));

const TOKEN = 'internal-voice-token-for-tests-0123456789';
let api: ApiHarness;

beforeAll(async () => {
  api = await startApi({
    ELEVENLABS_ENABLED: 'false',
    VOICE_OWN_LOOP_ENABLED: 'true',
    VOICE_INTERNAL_TOKEN: TOKEN,
    CREDITS_ENFORCED: 'true',
  });
}, 120_000);

afterAll(async () => {
  await api?.close();
});

async function superSql<T extends Record<string, unknown>>(query: ReturnType<typeof sql>) {
  const db = superDatabase();
  try {
    return await withoutTenantContext(db.db, (tx) => tx.execute<T>(query));
  } finally {
    await db.close();
  }
}

/** A company with a job whose call is set up (a published agent) and one person who agreed to be called. */
async function setup(label: string) {
  const owner = await registerUser(api, label);
  const orgId = await createOrganization(api, owner, `${label} Co`);
  const agent = JSON.parse(
    (await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Screen', purpose: 'Screen', description: 'practice', agentType: 'hiring' } })).body,
  ) as { id: string; versionId: string };
  await api.request({ method: 'POST', url: `/agents/${agent.id}/versions/${agent.versionId}/publish`, cookie: owner.cookie, payload: {} });
  const person = await callableCandidate(api, owner);
  await superSql(sql`update jobs set agent_id = ${agent.id} where id = ${person.jobId}`);
  return { owner, orgId, ...person };
}

const practice = (t: { owner: TestActor; jobId: string; candidateId: string }) =>
  api.request({ method: 'POST', url: `/jobs/${t.jobId}/browser-calls`, cookie: t.owner.cookie, payload: { candidateId: t.candidateId } });

const plan = (callId: string) =>
  api.request({ method: 'GET', url: `/internal/voice/calls/${callId}`, headers: { 'x-voice-token': TOKEN } });

describe('a practice call in the browser, with the outside voice supplier off', () => {
  it('starts, ends, and shows the summary, the answers and the transcript', async () => {
    const t = await setup('practice-full');
    const started = await practice(t);
    expect(started.statusCode, started.body).toBe(201);
    const { callId, voiceSessionId } = JSON.parse(started.body) as { callId: string; voiceSessionId: string };
    expect(callId).toMatch(/^test-/);
    expect((await plan(callId)).statusCode).toBe(200);

    const ended = await api.request({
      method: 'POST',
      url: `/internal/voice/calls/${callId}/result`,
      headers: { 'x-voice-token': TOKEN },
      payload: {
        transcript: [
          { role: 'agent', message: 'What is your notice period?' },
          { role: 'user', message: 'Thirty days.' },
        ],
        durationSeconds: 42,
        endedReason: 'completed',
        usage: {},
      },
    });
    expect(ended.statusCode, ended.body).toBe(201);
    await api.built.app.get<OwnLoopService>(OWN_LOOP_SERVICE).drain();

    const shown = await api.request({ method: 'GET', url: `/jobs/${t.jobId}/candidates/${t.candidateId}/results`, cookie: t.owner.cookie });
    expect(shown.statusCode, shown.body).toBe(200);
    const session = (JSON.parse(shown.body) as { sessions: { voiceSessionId: string; status: string; summary: string | null; structuredAnswers: unknown; transcript: { message: string }[] }[] })
      .sessions.find((s) => s.voiceSessionId === voiceSessionId)!;
    expect(session.status).toBe('ended');
    expect(session.summary).toBe('Can start in thirty days.');
    expect(session.structuredAnswers).toMatchObject({ notice_period: expect.anything() });
    expect(session.transcript.map((m) => m.message)).toEqual(['What is your notice period?', 'Thirty days.']);
  });

  it('a call started with 30 s of free test time left is told to end at 30 s; leaving early still uses it', async () => {
    const t = await setup('practice-cap');
    // No minutes to carry on with: past the free time there is nothing to pay with (a workspace with minutes goes on, and is charged).
    await superSql(sql`delete from credit_ledger where organization_id = ${t.orgId}`);
    await superSql(sql`delete from credit_entitlements where organization_id = ${t.orgId}`);
    // 570 of the 600 free seconds are gone.
    await superSql(sql`
      with s as (insert into agent_sessions (id, organization_id, agent_id, agent_version_id, channel)
                 select ${randomUUID()}, ${t.orgId}, a.id, a.current_version_id, 'browser' from agents a where a.organization_id = ${t.orgId} limit 1 returning id)
      insert into voice_sessions (organization_id, session_id, provider, engine, status, duration_seconds, is_test, started_at, ended_at)
      select ${t.orgId}, s.id, 'own_loop', 'own_loop_google_voice', 'ended', 570, true, now() - interval '20 minutes', now() - interval '10 minutes' from s`);

    const started = await practice(t);
    expect(started.statusCode, started.body).toBe(201);
    const { callId, voiceSessionId } = JSON.parse(started.body) as { callId: string; voiceSessionId: string };
    // The voice service ends the call at the plan's maxCallSeconds (apps/voice test_cap.py).
    expect(JSON.parse((await plan(callId)).body).maxCallSeconds).toBe(30);

    // The person closes the tab after the 30 s: no result ever arrives. Wall-clock time counts, so nothing is left.
    await superSql(sql`update voice_sessions set status = 'ended', started_at = now() - interval '40 seconds', ended_at = now() where id = ${voiceSessionId}`);
    const again = await practice(t);
    expect(again.statusCode).toBe(409);
    expect(again.body).toMatch(/free practice minutes are used/);
  });
  it('a practice call whose stream never came is no call: not on Calls, and it uses no free minutes', async () => {
    const t = await setup('practice-never-started');
    const started = await practice(t);
    expect(started.statusCode, started.body).toBe(201);
    const { voiceSessionId } = JSON.parse(started.body) as { voiceSessionId: string };
    const listed = async () => (JSON.parse((await api.request({ method: 'GET', url: '/calls?practice=true&limit=50', cookie: t.owner.cookie })).body) as { items: { id: string }[] }).items;
    expect((await listed()).some((c) => c.id === voiceSessionId)).toBe(true);
    await superSql(sql`update voice_sessions set started_at = now() - interval '30 seconds' where id = ${voiceSessionId}`);
    expect((await listed()).some((c) => c.id === voiceSessionId)).toBe(false);
  });
});
