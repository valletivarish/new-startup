/**
 * GET /hiring/reports?month=YYYY-MM: one month of calls and results counted in the database (reports-capped).
 * A workspace with 200 calls in a month shows all 200; test calls, the sample job, other months and other
 * companies are not in it.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withoutTenantContext } from '@platform/db';

import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { monthOf } from '../src/hiring/reports.js';
import { startApi, registerUser, createOrganization, type ApiHarness } from './setup/api-harness.js';
import { publishedAgent } from './setup/agent-fixtures.js';
import { superDatabase } from './setup/fixtures.js';

let api: ApiHarness;

beforeAll(async () => {
  api = await startApi({ ELEVENLABS_ENABLED: 'true', ELEVENLABS_API_KEY: 'stub', ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx' }, createStubVoiceSessionAdapter());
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

type Report = {
  month: string;
  total: { total: number; connected: number; notConnected: number; inProgress: number; minutes: number; reasons: { reason: string | null; count: number }[] };
  byDay: { day: string; calls: number }[];
  jobs: { jobId: string; title: string; calls: { total: number; connected: number }; byDay: { day: string; calls: number }[]; stages: { all: number; new: number } | null }[];
};

describe('GET /hiring/reports', () => {
  it('counts every call of the month (200, not the latest 50), by day and by job', async () => {
    const world = await publishedAgent(api, 'report-200');
    const org = world.organizationId;
    const jobs = await superSql<{ id: string; title: string }>(sql`
      insert into jobs (organization_id, title, agent_id, created_by_user_id)
      values (${org}, 'Picker', ${world.agentId}, ${world.owner.userId}), (${org}, 'Driver', ${world.agentId}, ${world.owner.userId}),
             (${org}, 'Sample', ${world.agentId}, ${world.owner.userId}) returning id, title`);
    const [picker, driver, sample] = [jobs.find((j) => j.title === 'Picker')!, jobs.find((j) => j.title === 'Driver')!, jobs.find((j) => j.title === 'Sample')!];
    await superSql(sql`update jobs set is_sample = true where id = ${sample.id}`);
    await superSql(sql`insert into candidates (organization_id, job_id, full_name, phone, screening_status)
      values (${org}, ${picker.id}, 'A', '+919000000001', 'new'), (${org}, ${picker.id}, 'B', '+919000000002', 'reviewed')`);
    // 200 real calls on 5 December 2026: 120 on Picker (100 answered, 20 no answer), 80 on Driver (busy).
    const call = (job: string, n: number, status: string, reason: string | null, extra = sql`false`, at = sql`timestamptz '2026-12-05 11:00+05:30'`) =>
      superSql(sql`
        with s as (
          insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
          select ${org}, ${world.agentId}, ${world.versionId}, 'phone' from generate_series(1, ${n}) returning id),
        numbered as (select id, row_number() over () as g from s)
        insert into voice_sessions (organization_id, session_id, provider, status, failure_reason, job_id, duration_seconds, is_test, started_at)
        select ${org}, id, 'own_loop', ${status}, ${reason}, ${job}, 60, ${extra}, ${at} + (g || ' seconds')::interval from numbered`);
    await call(picker.id, 100, 'ended', null);
    await call(picker.id, 20, 'failed', 'no_answer');
    await call(driver.id, 80, 'failed', 'busy');
    // Not counted: a test call, the sample job, the month before, and the month after.
    await call(picker.id, 3, 'ended', null, sql`true`);
    await call(sample.id, 4, 'ended', null);
    await call(picker.id, 5, 'ended', null, sql`false`, sql`timestamptz '2026-11-30 23:00+05:30'`);
    await call(picker.id, 6, 'ended', null, sql`false`, sql`timestamptz '2027-01-01 00:30+05:30'`);

    const res = await api.request({ method: 'GET', url: '/hiring/reports?month=2026-12', cookie: world.owner.cookie });
    expect(res.statusCode, res.body).toBe(200);
    const r = JSON.parse(res.body) as Report;
    expect(r.month).toBe('2026-12');
    expect(r.total).toMatchObject({ total: 200, connected: 100, notConnected: 100, inProgress: 0, minutes: 200 });
    expect(r.total.reasons).toEqual([{ reason: 'busy', count: 80 }, { reason: 'no_answer', count: 20 }]);
    expect(r.byDay).toHaveLength(31);
    expect(r.byDay.filter((d) => d.calls > 0)).toEqual([{ day: '2026-12-05', calls: 200 }]);
    expect(r.jobs.map((j) => j.title).sort()).toEqual(['Driver', 'Picker']);
    const p = r.jobs.find((j) => j.title === 'Picker')!;
    expect(p.calls).toMatchObject({ total: 120, connected: 100 });
    expect(p.byDay).toEqual([{ day: '2026-12-05', calls: 120 }]);
    expect(p.stages).toMatchObject({ all: 2, new: 1 });
    expect(r.jobs.find((j) => j.title === 'Driver')!.calls.total).toBe(80);

    // The last day of November is its own month.
    const nov = JSON.parse((await api.request({ method: 'GET', url: '/hiring/reports?month=2026-11', cookie: world.owner.cookie })).body) as Report;
    expect(nov.total.total).toBe(5);
  });

  it('is this company only, asks for a real month, and needs analytics.read', async () => {
    const other = await registerUser(api, 'report-other');
    await createOrganization(api, other, 'Report Other Co');
    const mine = JSON.parse((await api.request({ method: 'GET', url: '/hiring/reports?month=2026-12', cookie: other.cookie })).body) as Report;
    expect(mine.total.total).toBe(0);
    expect(mine.jobs).toEqual([]);
    for (const bad of ['2026-13', '2026-1', 'december', '2026-12-01', '9999-12', '0000-01', '0001-01']) {
      expect((await api.request({ method: 'GET', url: `/hiring/reports?month=${bad}`, cookie: other.cookie })).statusCode, bad).toBe(422);
    }
    expect((await api.request({ method: 'GET', url: '/hiring/reports' })).statusCode).toBe(401);
    // No month: this month in India time, whatever day the server's clock is on.
    expect(monthOf(undefined, new Date('2026-12-31T20:00:00Z')).month).toBe('2027-01');
    expect(monthOf('2026-12').end.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
});
