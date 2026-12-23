/**
 * Calling again: a real outbound call that was not answered (or where the person said "call me at
 * 6") gets exactly one follow-up call request, which goes through the same place() as any call.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql, withoutTenantContext } from '@platform/db';

import type { Env } from '../src/config.js';
import type { CreditsService } from '../src/credits/credits.service.js';
import { meterCall } from '../src/credits/rating.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createCallRequestsService, type CallRequestsService } from '../src/integrations/call-requests.service.js';
import { callbackTime, createFollowUps, followUpsFor, notReachedAmong } from '../src/integrations/follow-ups.js';
import { istMidnight } from '../src/integrations/calling-hours.js';
import type { CallJob } from '../src/jobs/queue.js';
import { ENV } from '../src/tokens.js';
import { CREDITS_SERVICE, JOBS_SERVICE, VOICE_SESSION_SERVICE } from '../src/tokens.more.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

vi.mock('../src/hiring/screening-extract.js', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  extractScreeningResult: async () => ({ summary: null, answers: {} }),
}));

const VOICE_ENV: Record<string, string> = {
  ELEVENLABS_ENABLED: 'true',
  ELEVENLABS_API_KEY: 'test-key',
  ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
};

let api: ApiHarness;
let clock: Date;
let phoneSeq = 600;
const enqueued: { job: CallJob; startAfter?: Date }[] = [];
const queue = { enqueueCall: async (job: CallJob, startAfter?: Date) => void enqueued.push({ job, ...(startAfter ? { startAfter } : {}) }) };
const todayAtIst = (h: number) => new Date(istMidnight(new Date()).getTime() + h * 3_600_000);
const MIN = 60_000;

interface Org {
  owner: TestActor;
  orgId: string;
  key: string;
  jobId: string;
}

const followUps = () => createFollowUps({ database: api.built.database, queue, now: () => clock });

function callRequests(): CallRequestsService {
  const app = api.built.app;
  return createCallRequestsService({
    database: api.built.database,
    voice: app.get(VOICE_SESSION_SERVICE),
    jobs: app.get(JOBS_SERVICE),
    queue,
    dnd: { check: async () => 'ok' },
    now: () => clock,
  });
}

const v1 = (org: Org, method: 'GET' | 'POST', url: string, payload?: object) =>
  api.request({ method, url, headers: { authorization: `Bearer ${org.key}` }, ...(payload ? { payload } : {}) });

async function superSql<T extends Record<string, unknown>>(query: ReturnType<typeof sql>) {
  const db = superDatabase();
  try {
    return await withoutTenantContext(db.db, (tx) => tx.execute<T>(query));
  } finally {
    await db.close();
  }
}

async function setupOrg(label: string): Promise<Org> {
  const owner = await registerUser(api, label);
  const orgId = await createOrganization(api, owner, `${label} Co`);
  const minted = await api.request({
    method: 'POST',
    url: '/organization/api-keys',
    cookie: owner.cookie,
    payload: { name: 'ATS', mode: 'live', scopes: ['jobs', 'candidates', 'calls', 'results'] },
  });
  const agent = await api.request({
    method: 'POST',
    url: '/agents',
    cookie: owner.cookie,
    payload: { name: 'Screener', purpose: 'Screen', description: 'calls', agentType: 'hiring' },
  });
  const a = JSON.parse(agent.body) as { id: string; versionId: string };
  await api.request({ method: 'POST', url: `/agents/${a.id}/versions/${a.versionId}/publish`, cookie: owner.cookie, payload: {} });
  const org = { owner, orgId, key: JSON.parse(minted.body).key as string, jobId: '' };
  const job = await v1(org, 'POST', '/v1/jobs', { title: 'Picker' });
  org.jobId = JSON.parse(job.body).id;
  return org;
}

async function candidate(org: Org): Promise<string> {
  const phone = `9000000${++phoneSeq}`;
  const res = await v1(org, 'POST', `/v1/jobs/${org.jobId}/candidates`, { fullName: `Cand ${phone}`, phone, consent: true });
  expect(res.statusCode, res.body).toBe(201);
  return JSON.parse(res.body).id;
}

/** A real call to a new person, placed and then ended the way the carrier or engine would end it. */
async function endedCall(
  org: Org,
  end: { status: 'ended' | 'failed'; failureReason: string | null; callbackAt?: string | null },
  candidateId?: string,
) {
  clock = todayAtIst(10);
  const cand = candidateId ?? (await candidate(org));
  const res = await v1(org, 'POST', `/v1/jobs/${org.jobId}/candidates/${cand}/calls`);
  expect(res.statusCode, res.body).toBe(202);
  const requestId = JSON.parse(res.body).id as string;
  await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: requestId });
  const sessionId = await finish(requestId, end);
  return { candidateId: cand, requestId, sessionId };
}

async function finish(requestId: string, end: { status: string; failureReason: string | null; callbackAt?: string | null }) {
  const [row] = await superSql<{ voice_session_id: string }>(sql`select voice_session_id from call_requests where id = ${requestId}`);
  expect(row?.voice_session_id).toBeTruthy();
  await superSql(sql`
    update voice_sessions set status = ${end.status}, failure_reason = ${end.failureReason},
      callback_at = ${end.callbackAt ?? null}::timestamptz, ended_at = now()
    where id = ${row!.voice_session_id}`);
  return row!.voice_session_id;
}

const followUpRows = (candidateId: string) =>
  superSql<{ id: string; status: string; reason: string | null; follow_up_reason: string; attempt: number; not_before: string; user_id: string }>(sql`
    select id, status, reason, follow_up_reason, attempt, not_before::text, requested_by_user_id as user_id
    from call_requests where candidate_id = ${candidateId} and source = 'follow_up' order by created_at`);

let org: Org;

beforeAll(async () => {
  api = await startApi(VOICE_ENV, createStubVoiceSessionAdapter());
  org = await setupOrg('follow-up');
}, 120_000);

afterAll(async () => {
  await api?.close();
});

describe('callbackTime', () => {
  const now = new Date('2026-12-22T10:00:00+05:30');
  it('is two hours on when the person named no time', () => {
    expect(callbackTime(null, now).toISOString()).toBe(new Date(now.getTime() + 120 * MIN).toISOString());
  });
  it('is never less than 5 minutes ahead, never more than 7 days', () => {
    expect(callbackTime(new Date(now.getTime() - 3_600_000), now).getTime() - now.getTime()).toBe(5 * MIN);
    expect(callbackTime(new Date(now.getTime() + 30 * 86_400_000), now).getTime() - now.getTime()).toBe(7 * 86_400_000);
    const at = new Date(now.getTime() + 3_600_000);
    expect(callbackTime(at, now)).toEqual(at);
  });
});

describe('calling again after a call nobody answered', () => {
  it('schedules one follow-up, 3 hours on after no answer, for the one who placed the call', async () => {
    const call = await endedCall(org, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    const rows = await followUpRows(call.candidateId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'scheduled', follow_up_reason: 'no_answer', attempt: 1, user_id: org.owner.userId });
    expect(new Date(rows[0]!.not_before).toISOString()).toBe(new Date(todayAtIst(13)).toISOString());
    expect(enqueued.at(-1)).toMatchObject({ job: { callRequestId: rows[0]!.id, userId: org.owner.userId } });
    expect(enqueued.at(-1)?.startAfter?.toISOString()).toBe(todayAtIst(13).toISOString());
  });

  it('waits 30 minutes after busy, and 3 hours after voicemail', async () => {
    const busy = await endedCall(org, { status: 'failed', failureReason: 'busy' });
    await followUps().afterCallEnded(org.orgId, busy.sessionId);
    const vm = await endedCall(org, { status: 'ended', failureReason: 'voicemail' });
    await followUps().afterCallEnded(org.orgId, vm.sessionId);
    expect(new Date((await followUpRows(busy.candidateId))[0]!.not_before).getTime()).toBe(todayAtIst(10).getTime() + 30 * MIN);
    expect(new Date((await followUpRows(vm.candidateId))[0]!.not_before).getTime()).toBe(todayAtIst(13).getTime());
  });

  it('is one follow-up even when the end is reported twice, or at the same moment', async () => {
    const call = await endedCall(org, { status: 'failed', failureReason: 'network' });
    await Promise.all(Array.from({ length: 5 }, () => followUps().afterCallEnded(org.orgId, call.sessionId)));
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    expect(await followUpRows(call.candidateId)).toHaveLength(1);
  });

  it('keeps the follow-up inside the calling hours', async () => {
    const call = await endedCall(org, { status: 'failed', failureReason: 'no_answer' });
    clock = todayAtIst(19); // 3 hours on is 10 pm
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    expect(new Date((await followUpRows(call.candidateId))[0]!.not_before).getTime()).toBe(todayAtIst(33).getTime());
  });

  it('stops after the company\'s limit (2 by default), counting calls since a person asked', async () => {
    const first = await endedCall(org, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(org.orgId, first.sessionId);
    let [f] = await followUpRows(first.candidateId);
    for (const wanted of [2, 2]) {
      clock = todayAtIst(14);
      await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: f!.id });
      const sessionId = await finish(f!.id, { status: 'failed', failureReason: 'no_answer' });
      await followUps().afterCallEnded(org.orgId, sessionId);
      const rows = await followUpRows(first.candidateId);
      expect(rows).toHaveLength(wanted);
      f = rows.at(-1)!;
    }
    expect(f).toMatchObject({ attempt: 2 });
    expect(await followUpRows(first.candidateId)).toHaveLength(2);
  });

  it('does nothing when the company turned it off (0)', async () => {
    const off = await setupOrg('follow-up-off');
    const res = await api.request({ method: 'PUT', url: '/organization/settings', cookie: off.owner.cookie, payload: { callAgainTimes: 0 } });
    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body).callAgainTimes).toBe(0);
    const call = await endedCall(off, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(off.orgId, call.sessionId);
    expect(await followUpRows(call.candidateId)).toHaveLength(0);
  });

  it('never for a test call, an incoming call, the receptionist, a reviewed person or a closed job', async () => {
    const cases: { name: string; patch: (c: { sessionId: string; candidateId: string }) => ReturnType<typeof sql> }[] = [
      { name: 'test', patch: (c) => sql`update voice_sessions set is_test = true where id = ${c.sessionId}` },
      { name: 'incoming', patch: (c) => sql`update voice_sessions set provision_snapshot = coalesce(provision_snapshot, '{}'::jsonb) || '{"direction":"inbound"}'::jsonb where id = ${c.sessionId}` },
      { name: 'receptionist', patch: (c) => sql`update voice_sessions set provision_snapshot = coalesce(provision_snapshot, '{}'::jsonb) || '{"kind":"receptionist"}'::jsonb where id = ${c.sessionId}` },
      { name: 'reviewed', patch: (c) => sql`update candidates set screening_status = 'reviewed' where id = ${c.candidateId}` },
      { name: 'sample', patch: (c) => sql`update jobs set is_sample = true where id = (select job_id from candidates where id = ${c.candidateId})` },
    ];
    for (const c of cases) {
      const o = await setupOrg(`follow-up-${c.name}`);
      const call = await endedCall(o, { status: 'failed', failureReason: 'no_answer' });
      await superSql(c.patch(call));
      await followUps().afterCallEnded(o.orgId, call.sessionId);
      expect(await followUpRows(call.candidateId), c.name).toHaveLength(0);
    }
    const closed = await setupOrg('follow-up-closed');
    const call = await endedCall(closed, { status: 'failed', failureReason: 'no_answer' });
    await superSql(sql`update jobs set status = 'closed' where id = ${closed.jobId}`);
    await followUps().afterCallEnded(closed.orgId, call.sessionId);
    expect(await followUpRows(call.candidateId)).toHaveLength(0);
  });

  it('does nothing for a call that was answered', async () => {
    const call = await endedCall(org, { status: 'ended', failureReason: null });
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    expect(await followUpRows(call.candidateId)).toHaveLength(0);
  });
});

describe('"call me later"', () => {
  it('calls at the time asked, and at 2 hours when no time was named', async () => {
    clock = todayAtIst(10);
    const at = new Date(todayAtIst(10).getTime() + 5 * 3_600_000 + 30 * MIN);
    const asked = await endedCall(org, { status: 'failed', failureReason: 'callback_requested', callbackAt: at.toISOString() });
    await followUps().afterCallEnded(org.orgId, asked.sessionId);
    const none = await endedCall(org, { status: 'failed', failureReason: 'callback_requested' });
    await followUps().afterCallEnded(org.orgId, none.sessionId);
    const a = (await followUpRows(asked.candidateId))[0]!;
    expect(a).toMatchObject({ follow_up_reason: 'callback_requested', attempt: 0 });
    expect(new Date(a.not_before).getTime()).toBe(at.getTime());
    expect(new Date((await followUpRows(none.candidateId))[0]!.not_before).getTime()).toBe(todayAtIst(12).getTime());
  });

  it('moves a time outside the calling hours to when they open, and holds one 6 days away until it is near', async () => {
    const late = await endedCall(org, { status: 'failed', failureReason: 'callback_requested', callbackAt: todayAtIst(22).toISOString() });
    await followUps().afterCallEnded(org.orgId, late.sessionId);
    expect(new Date((await followUpRows(late.candidateId))[0]!.not_before).getTime()).toBe(todayAtIst(33).getTime());

    const far = await endedCall(org, { status: 'failed', failureReason: 'callback_requested', callbackAt: new Date(todayAtIst(15).getTime() + 6 * 86_400_000).toISOString() });
    const before = enqueued.length;
    await followUps().afterCallEnded(org.orgId, far.sessionId);
    expect(enqueued.length).toBe(before); // no queue job yet: it would not outlive the queue's retention
    const [row] = await followUpRows(far.candidateId);

    // Five days on it is due within a day: the sweep gives it its queue job.
    const service = callRequests();
    await service.sweepFollowUps(clock);
    expect(enqueued.some((e) => e.job.callRequestId === row!.id)).toBe(false);
    const near = new Date(new Date(row!.not_before).getTime() - 3_600_000);
    await service.sweepFollowUps(near);
    expect(enqueued.find((e) => e.job.callRequestId === row!.id)?.startAfter?.toISOString()).toBe(
      new Date(row!.not_before).toISOString(),
    );
    // Once queued it is not queued again.
    await service.sweepFollowUps(near);
    expect(enqueued.filter((e) => e.job.callRequestId === row!.id).length).toBe(1);
  });

  it('allows 3 callbacks for one person on one job, not a fourth', async () => {
    const first = await endedCall(org, { status: 'failed', failureReason: 'callback_requested' });
    await followUps().afterCallEnded(org.orgId, first.sessionId);
    let current = (await followUpRows(first.candidateId))[0]!;
    for (let i = 0; i < 3; i++) {
      clock = todayAtIst(14);
      await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: current.id });
      const sessionId = await finish(current.id, { status: 'failed', failureReason: 'callback_requested' });
      await followUps().afterCallEnded(org.orgId, sessionId);
      const rows = await followUpRows(first.candidateId);
      if (i < 2) current = rows.at(-1)!;
    }
    expect(await followUpRows(first.candidateId)).toHaveLength(3);
  });
});

describe('when the follow-up comes due', () => {
  it('is skipped (quietly) when the person was reviewed, or the job closed', async () => {
    for (const patch of [
      (c: string, _j: string) => sql`update candidates set screening_status = 'declined' where id = ${c}`,
      (_c: string, j: string) => sql`update jobs set status = 'closed' where id = ${j}`,
    ]) {
      const o = await setupOrg('follow-up-due');
      const call = await endedCall(o, { status: 'failed', failureReason: 'no_answer' });
      await followUps().afterCallEnded(o.orgId, call.sessionId);
      const [f] = await followUpRows(call.candidateId);
      await superSql(patch(call.candidateId, o.jobId));
      clock = todayAtIst(14);
      await callRequests().place({ organizationId: o.orgId, userId: o.owner.userId, callRequestId: f!.id });
      const [after] = await followUpRows(call.candidateId);
      expect(after).toMatchObject({ status: 'skipped' });
      const events = await superSql(sql`select 1 from webhook_deliveries where organization_id = ${o.orgId}`);
      expect(events).toHaveLength(0);
    }
  });

  it('is skipped when a newer call exists, or the person already completed a screening', async () => {
    const newer = await endedCall(org, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(org.orgId, newer.sessionId);
    const [f] = await followUpRows(newer.candidateId);
    clock = todayAtIst(14);
    // HR calls from the dashboard meanwhile.
    const dial = await api.request({ method: 'POST', url: `/jobs/${org.jobId}/candidates/${newer.candidateId}/outbound-call`, cookie: org.owner.cookie });
    expect(dial.statusCode, dial.body).toBe(201);
    await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: f!.id });
    expect((await followUpRows(newer.candidateId))[0]).toMatchObject({ status: 'skipped', reason: 'newer_call' });

    const done = await endedCall(org, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(org.orgId, done.sessionId);
    const [g] = await followUpRows(done.candidateId);
    await superSql(sql`
      update voice_sessions set created_at = now() - interval '1 day', status = 'ended', failure_reason = null
      where id = ${done.sessionId}`);
    await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: g!.id });
    expect((await followUpRows(done.candidateId))[0]).toMatchObject({ status: 'skipped', reason: 'already_screened' });
  });

  it('is dialled through place(): consent still applies', async () => {
    const call = await endedCall(org, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    const [f] = await followUpRows(call.candidateId);
    await superSql(sql`update candidates set consent_at = null where id = ${call.candidateId}`);
    clock = todayAtIst(14);
    await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: f!.id });
    expect((await followUpRows(call.candidateId))[0]).toMatchObject({ status: 'skipped', reason: 'no_consent' });
  });

  it('places the call when still needed', async () => {
    const call = await endedCall(org, { status: 'failed', failureReason: 'busy' });
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    const [f] = await followUpRows(call.candidateId);
    clock = todayAtIst(14);
    await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: f!.id });
    expect((await followUpRows(call.candidateId))[0]).toMatchObject({ status: 'placed' });
  });

  it('never dials once HR cancelled it; cancelling needs the permission to place calls', async () => {
    const call = await endedCall(org, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    const [f] = await followUpRows(call.candidateId);

    const list = JSON.parse(
      (await api.request({ method: 'GET', url: `/jobs/${org.jobId}/candidates`, cookie: org.owner.cookie })).body,
    ).candidates as { candidateId: string; followUp: { id: string; at: string; reason: string } | null }[];
    expect(list.find((p) => p.candidateId === call.candidateId)?.followUp).toMatchObject({ id: f!.id, reason: 'no_answer' });
    const people = JSON.parse((await api.request({ method: 'GET', url: '/people', cookie: org.owner.cookie })).body).people as {
      candidateId: string;
      followUp: { id: string } | null;
    }[];
    expect(people.find((p) => p.candidateId === call.candidateId)?.followUp?.id).toBe(f!.id);

    const url = `/jobs/${org.jobId}/candidates/${call.candidateId}/follow-up`;
    expect((await api.request({ method: 'DELETE', url })).statusCode).toBe(401);
    const res = await api.request({ method: 'DELETE', url, cookie: org.owner.cookie });
    expect(res.statusCode, res.body).toBe(200);
    expect((await api.request({ method: 'DELETE', url, cookie: org.owner.cookie })).statusCode).toBe(404);

    clock = todayAtIst(14);
    await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: f!.id });
    expect((await followUpRows(call.candidateId))[0]).toMatchObject({ status: 'cancelled' });
    const sessions = await superSql(sql`select 1 from voice_sessions where candidate_id = ${call.candidateId}`);
    expect(sessions).toHaveLength(1);
    // A cancelled follow-up is not made again for the same call.
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    expect(await followUpRows(call.candidateId)).toHaveLength(1);
  });

  it('is picked up again by the sweep when its queue job was lost', async () => {
    const call = await endedCall(org, { status: 'failed', failureReason: 'busy' });
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    const [f] = await followUpRows(call.candidateId);
    const late = new Date(new Date(f!.not_before).getTime() + 20 * MIN);
    const service = callRequests();
    await service.sweepFollowUps(late);
    const mine = enqueued.filter((e) => e.job.callRequestId === f!.id);
    expect(mine.at(-1)?.startAfter).toBeUndefined();
    // Not again within 15 minutes.
    const count = mine.length;
    await service.sweepFollowUps(new Date(late.getTime() + 5 * MIN));
    expect(enqueued.filter((e) => e.job.callRequestId === f!.id).length).toBe(count);
  });
});

describe('what HR sees, and what survives', () => {
  const actor = () => ({ organizationId: org.orgId, userId: org.owner.userId });
  const planned = async (candidateId: string) => (await followUpsFor(api.built.database, actor(), [candidateId])).get(candidateId);
  let own: Org;
  beforeAll(async () => {
    own = await setupOrg('follow-up-keep');
  }, 60_000);

  it('shows no planned call once the person was declined or already completed a screening', async () => {
    const call = await endedCall(org, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    expect(await planned(call.candidateId)).toMatchObject({ reason: 'no_answer' });
    await superSql(sql`update candidates set screening_status = 'declined' where id = ${call.candidateId}`);
    expect(await planned(call.candidateId)).toBeUndefined();

    const done = await endedCall(org, { status: 'failed', failureReason: 'busy' });
    await followUps().afterCallEnded(org.orgId, done.sessionId);
    await superSql(sql`
      update voice_sessions set status = 'ended', failure_reason = null, created_at = now() - interval '1 day' where id = ${done.sessionId}`);
    expect(await planned(done.candidateId)).toBeUndefined();
  });

  it('keeps its time, and stays cancellable, while held for minutes', async () => {
    const call = await endedCall(org, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(org.orgId, call.sessionId);
    const [f] = await followUpRows(call.candidateId);
    await superSql(sql`update call_requests set status = 'scheduled', reason = 'out_of_minutes' where id = ${f!.id}`);
    expect(await planned(call.candidateId)).toMatchObject({ id: f!.id, at: new Date(f!.not_before).toISOString() });
  });

  it('a callback the person asked for is not overtaken by an earlier automatic retry', async () => {
    const asked = await endedCall(own, { status: 'failed', failureReason: 'callback_requested', callbackAt: todayAtIst(18).toISOString() });
    await followUps().afterCallEnded(own.orgId, asked.sessionId);
    const [cb] = await followUpRows(asked.candidateId);
    // A later no-answer call schedules a retry for 1 pm, before the 6 pm the person asked for.
    const retry = await endedCall(own, { status: 'failed', failureReason: 'no_answer' }, asked.candidateId);
    await followUps().afterCallEnded(own.orgId, retry.sessionId);
    const rows = await followUpRows(asked.candidateId);
    const auto = rows.find((r) => r.follow_up_reason === 'no_answer')!;
    clock = todayAtIst(13);
    await callRequests().place({ organizationId: own.orgId, userId: own.owner.userId, callRequestId: auto.id });
    expect((await followUpRows(asked.candidateId)).find((r) => r.id === auto.id)).toMatchObject({ status: 'skipped', reason: 'callback_pending' });
    await callRequests().place({ organizationId: own.orgId, userId: own.owner.userId, callRequestId: cb!.id });
    expect((await followUpRows(asked.candidateId)).find((r) => r.id === cb!.id)?.reason ?? '').not.toMatch(/newer_/);
  });

  it('the sweep makes the follow-up of a callback whose work was lost after the call', async () => {
    const asked = await endedCall(own, { status: 'failed', failureReason: 'callback_requested' });
    expect(await followUpRows(asked.candidateId)).toHaveLength(0);
    const service = callRequests();
    await service.sweepFollowUps(new Date(Date.now() + 20 * MIN));
    await service.sweepFollowUps(new Date(Date.now() + 25 * MIN));
    expect(await followUpRows(asked.candidateId)).toHaveLength(1);
  });
});

describe('a callback the sweep finds too late, and the home chart', () => {
  it('is not recovered when the time they named passed long ago', async () => {
    const o = await setupOrg('follow-up-stale');
    const asked = await endedCall(o, {
      status: 'failed',
      failureReason: 'callback_requested',
      callbackAt: new Date(Date.now() - 2 * 60 * MIN).toISOString(),
    });
    const service = callRequests();
    await service.sweepFollowUps(new Date(Date.now() + 20 * MIN));
    expect(await followUpRows(asked.candidateId)).toHaveLength(0);
  });

  it('counts a "call me later" as answered, not as not connected', async () => {
    const o = await setupOrg('follow-up-chart');
    await endedCall(o, { status: 'failed', failureReason: 'callback_requested' });
    const db = appDatabase();
    try {
      const { loadHiringActivity } = await import('../src/hiring/activity.js');
      const { daily } = await loadHiringActivity(
        db,
        { organizationId: o.orgId, userId: o.owner.userId },
        { canReadUsage: false, liveCallLimit: 5, dailyCallLimit: 100 },
      );
      expect(daily.reduce((n, d) => n + d.answered, 0)).toBe(1);
      expect(daily.reduce((n, d) => n + d.notConnected, 0)).toBe(0);
    } finally {
      await db.close();
    }
  });
});

describe('the hiring home leaves an assistant\'s calls out', () => {
  it('counts only calls that belong to a job', async () => {
    const o = await setupOrg('follow-up-assistant-only');
    const call = await endedCall(o, { status: 'failed', failureReason: 'no_answer' });
    await superSql(sql`update voice_sessions set job_id = null where id = ${call.sessionId}`);
    const db = appDatabase();
    try {
      const { loadHiringActivity } = await import('../src/hiring/activity.js');
      const { today, daily } = await loadHiringActivity(db, { organizationId: o.orgId, userId: o.owner.userId }, { canReadUsage: false, liveCallLimit: 5, dailyCallLimit: 100 });
      expect(today.callsPlaced).toBe(0);
      expect(daily.reduce((n, d) => n + d.answered, 0)).toBe(0);
    } finally {
      await db.close();
    }
  });
});

describe('a result with callback_requested (own voice loop)', () => {
  it('is stored as a call that did not connect, with the time asked, and its connected time is still charged', async () => {
    const o = await setupOrg('follow-up-result');
    const asked = new Date(todayAtIst(10).getTime() + 8 * 3_600_000); // 6 pm IST
    const call = await endedCall(o, { status: 'failed', failureReason: null });
    const callId = `exo${Math.floor(Math.random() * 1e12)}`;
    await superSql(sql`
      update voice_sessions set provider = 'own_loop', engine = 'own_loop_sarvam_voice', status = 'active',
        external_conversation_id = ${callId}, failure_reason = null, ended_at = null, webhook_received_at = null
      where id = ${call.sessionId}`);
    const ist = (d: Date) => new Date(d.getTime() + 330 * MIN).toISOString().replace('Z', '').replace(/\.\d+$/, '') + '+05:30';
    const db = appDatabase();
    const loop = createOwnLoopService(
      db,
      api.built.app.get<Env>(ENV),
      { recordCallCost: vi.fn(async () => {}) },
      null,
      (org, id) => followUps().afterCallEnded(org, id),
      null,
      null,
      null,
      api.built.app.get<CreditsService>(CREDITS_SERVICE),
    );
    const plan = await loop.getCallPlan(callId);
    expect(plan.callingHours).toEqual({ startHour: 9, endHour: 20 });
    expect(plan.canCallBack).toBe(true);
    // Someone who rings in about their screening is rung back when they ask; any other incoming caller is not.
    await superSql(sql`update voice_sessions set provision_snapshot = coalesce(provision_snapshot, '{}'::jsonb) || '{"direction":"inbound"}'::jsonb where id = ${call.sessionId}`);
    expect((await loop.getCallPlan(callId)).canCallBack).toBe(true);
    await superSql(sql`update voice_sessions set provision_snapshot = provision_snapshot || '{"kind":"assistant"}'::jsonb where id = ${call.sessionId}`);
    expect((await loop.getCallPlan(callId)).canCallBack).toBe(false);
    // Rang in, and asked for 6 pm: the call back below is made for an incoming call.
    await superSql(sql`update voice_sessions set provision_snapshot = provision_snapshot - 'kind' where id = ${call.sessionId}`);
    await loop.saveCallResult(callId, {
      transcript: [{ role: 'user', message: 'Can you call me at 6?' }],
      durationSeconds: 30,
      endedReason: 'callback_requested',
      callbackAt: ist(asked),
      usage: {},
    });
    await loop.drain();
    await db.close();
    const [vs] = await superSql<{ status: string; failure_reason: string; callback_at: string }>(sql`
      select status, failure_reason, callback_at::text from voice_sessions where id = ${call.sessionId}`);
    expect(vs).toMatchObject({ status: 'failed', failure_reason: 'callback_requested' });
    expect(new Date(vs!.callback_at).getTime()).toBe(asked.getTime());
    const [f] = await followUpRows(call.candidateId);
    expect(f).toMatchObject({ follow_up_reason: 'callback_requested', status: 'scheduled' });
    expect(new Date(f!.not_before).getTime()).toBe(asked.getTime());
    const [debit] = await superSql<{ source: string }>(sql`select source from credit_ledger where voice_session_id = ${call.sessionId} limit 1`);
    expect(debit?.source).not.toMatch(/free:callback/);
  });

  it('is metered as connected time', () => {
    const base = { id: 'x', isTest: false, channel: 'phone', isSample: false, kind: null, status: 'failed', seconds: 30 };
    expect(meterCall({ ...base, failureReason: 'callback_requested' })?.outcome).toBe('connected');
    expect(meterCall({ ...base, failureReason: 'voicemail' })?.outcome).toBe('voicemail');
  });
});

describe('a request whose queue job was lost', () => {
  it('is queued again by the sweep and placed, once', async () => {
    const o = await setupOrg('lost-job');
    clock = todayAtIst(10);
    const cand = await candidate(o);
    // The app's own queue is off in tests, so this request is saved as 'queued' and no job exists: the job is "deleted".
    const res = await v1(o, 'POST', `/v1/jobs/${o.jobId}/candidates/${cand}/calls`);
    expect(res.statusCode, res.body).toBe(202);
    const id = JSON.parse(res.body).id as string;
    const status = async () => (await superSql<{ status: string }>(sql`select status from call_requests where id = ${id}`))[0]!.status;
    const service = callRequests();
    // Too new to be called lost.
    enqueued.length = 0;
    await service.sweepFollowUps(new Date());
    expect(enqueued.filter((e) => e.job.callRequestId === id)).toHaveLength(0);

    await superSql(sql`update call_requests set created_at = now() - interval '20 minutes' where id = ${id}`);
    await service.sweepFollowUps(new Date());
    const jobs = enqueued.filter((e) => e.job.callRequestId === id);
    expect(jobs).toHaveLength(1);
    // The next sweep does not queue it a second time.
    await service.sweepFollowUps(new Date());
    expect(enqueued.filter((e) => e.job.callRequestId === id)).toHaveLength(1);

    // The worker runs the job (twice, as a duplicate would): the call is placed once.
    await service.place(jobs[0]!.job);
    await service.place(jobs[0]!.job);
    expect(await status()).toBe('placed');
    expect(await superSql(sql`select 1 from voice_sessions where id = (select voice_session_id from call_requests where id = ${id})`)).toHaveLength(1);
  });
});

describe('after the last try', () => {
  const actor = (o: Org) => ({ organizationId: o.orgId, userId: o.owner.userId });
  const notReached = (o: Org, id: string) => notReachedAmong(api.built.database, actor(o), [id]).then((s) => s.has(id));

  it('marks a person who never picked up as not reached, once nothing is waiting to ring them', async () => {
    const o = await setupOrg('not-reached');
    const call = await endedCall(o, { status: 'failed', failureReason: 'no_answer' });
    await followUps().afterCallEnded(o.orgId, call.sessionId);
    // A try is still waiting: not given up yet.
    expect(await notReached(o, call.candidateId)).toBe(false);

    // The last try goes out and nobody picks up again.
    const [retry] = await followUpRows(call.candidateId);
    await superSql(sql`update call_requests set status = 'placed' where id = ${retry!.id}`);
    expect(await notReached(o, call.candidateId)).toBe(true);

    // The list the screens read says so, and a person someone already reviewed is left alone.
    const list = await api.request({ method: 'GET', url: `/jobs/${o.jobId}/candidates`, cookie: o.owner.cookie });
    expect(JSON.parse(list.body).candidates.find((c: { candidateId: string }) => c.candidateId === call.candidateId)).toMatchObject({ notReached: true, followUp: null });
    await superSql(sql`update candidates set screening_status = 'reviewed' where id = ${call.candidateId}`);
    expect(await notReached(o, call.candidateId)).toBe(false);
  });

  it('does not mark someone who was reached, or whose call failed for a reason a retry cannot fix', async () => {
    const o = await setupOrg('not-reached-other');
    const talked = await endedCall(o, { status: 'ended', failureReason: null });
    const bad = await endedCall(o, { status: 'failed', failureReason: 'invalid_number' });
    expect([await notReached(o, talked.candidateId), await notReached(o, bad.candidateId)]).toEqual([false, false]);
    // Our own fault after they spoke: they were reached.
    const spoke = await endedCall(o, { status: 'failed', failureReason: 'engine_error' });
    await superSql(sql`update voice_sessions set duration_seconds = 180 where id = ${spoke.sessionId}`);
    expect(await notReached(o, spoke.candidateId)).toBe(false);
  });
});
