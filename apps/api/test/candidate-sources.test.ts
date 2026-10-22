import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sql, withoutTenantContext } from '@platform/db';

import { superDatabase } from './setup/fixtures.js';
import {
  createOrganization,
  registerUser,
  startApi,
  type ApiHarness,
  type TestActor,
} from './setup/api-harness.js';
import { runSourceBackfill } from './setup/source-backfill.js';

let api: ApiHarness;
let owner: TestActor;
let key: string;
let jobId: string;

async function superSql<T extends Record<string, unknown>>(query: ReturnType<typeof sql>) {
  const db = superDatabase();
  try {
    return await withoutTenantContext(db.db, (tx) => tx.execute<T>(query));
  } finally {
    await db.close();
  }
}

const sourceOf = async (phone: string) =>
  (await superSql<{ source: string }>(sql`select source from candidates where job_id = ${jobId} and phone = ${phone}`))[0]
    ?.source;

beforeAll(async () => {
  api = await startApi();
  owner = await registerUser(api, 'sources-a');
  await createOrganization(api, owner, 'Sources Co');
  const agent = await api.request({
    method: 'POST',
    url: '/agents',
    cookie: owner.cookie,
    payload: { name: 'Screener', purpose: 'Screen', description: 'sources', agentType: 'hiring' },
  });
  const a = JSON.parse(agent.body) as { id: string; versionId: string };
  await api.request({
    method: 'POST',
    url: `/agents/${a.id}/versions/${a.versionId}/publish`,
    cookie: owner.cookie,
    payload: {},
  });
  const minted = await api.request({
    method: 'POST',
    url: '/organization/api-keys',
    cookie: owner.cookie,
    payload: { name: 'ATS', mode: 'live', scopes: ['jobs', 'candidates'] },
  });
  key = (JSON.parse(minted.body) as { key: string }).key;
  const job = await api.request({
    method: 'POST',
    url: '/v1/jobs',
    headers: { authorization: `Bearer ${key}` },
    payload: { title: 'Sources job' },
  });
  jobId = (JSON.parse(job.body) as { id: string }).id;
}, 120_000);

afterAll(async () => {
  await api?.close();
});

describe('candidates.source is written at every entry path', () => {
  it('typed in: manual', async () => {
    const res = await api.request({
      method: 'POST',
      url: '/candidates',
      cookie: owner.cookie,
      payload: { jobId, fullName: 'Typed Tina', phone: '9111100001' },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(await sourceOf('9111100001')).toBe('manual');
  });

  it('a resume: resume', async () => {
    const res = await api.request({
      method: 'POST',
      url: '/candidates',
      cookie: owner.cookie,
      payload: { jobId, fullName: 'Resume Ravi', phone: '9111100002', resumeText: 'Ravi, 5 years in sales.' },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(await sourceOf('9111100002')).toBe('resume');
  });

  it('CSV upload: csv', async () => {
    const res = await api.request({
      method: 'POST',
      url: `/jobs/${jobId}/candidates/import/confirm`,
      cookie: owner.cookie,
      payload: {
        rows: [
          { fullName: 'Csv One', countryCode: '+91', phone: '9812345603' },
          { fullName: 'Csv Two', countryCode: '+91', phone: '9812345604' },
        ],
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(JSON.parse(res.body).created, res.body).toHaveLength(2);
    const rows = await superSql<{ source: string }>(
      sql`select source from candidates where job_id = ${jobId} and full_name like 'Csv %'`,
    );
    expect(rows.map((r) => r.source)).toEqual(['csv', 'csv']);
  });

  it('/v1: api', async () => {
    const res = await api.request({
      method: 'POST',
      url: `/v1/jobs/${jobId}/candidates`,
      headers: { authorization: `Bearer ${key}` },
      payload: { fullName: 'Api Asha', phone: '9111100005', countryCode: '+91', consent: true },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(await sourceOf('9111100005')).toBe('api');
  });
});

describe('backfill of old rows (migration 0041, run as platform_migrator under FORCE RLS)', () => {
  it('relabels only what a record proves, and leaves the rest as manual', async () => {
    const [org] = await superSql<{ id: string }>(sql`select organization_id as id from jobs where id = ${jobId}`);
    const orgId = org!.id;
    const [user] = await superSql<{ id: string }>(sql`select id from users limit 1`);
    const add = async (name: string, phone: string, extra: { consent?: string; external?: string }) =>
      (
        await superSql<{ id: string }>(sql`
          insert into candidates (organization_id, job_id, full_name, phone, country_code, source, consent_source, external_id)
          values (${orgId}, ${jobId}, ${name}, ${phone}, '+91', 'manual', ${extra.consent ?? null}, ${extra.external ?? null})
          returning id`)
      )[0]!.id;
    const link = (candidateId: string, hours: number) =>
      superSql(sql`
        insert into candidate_links (organization_id, job_id, candidate_id, created_by_user_id, token_hash, expires_at, created_at)
        values (${orgId}, ${jobId}, ${candidateId}, ${user!.id}, ${`h-${candidateId}`}, now() + interval '1 day',
                now() + make_interval(hours => ${hours}))`);
    const embedRequest = (candidateId: string) =>
      superSql(sql`
        insert into call_requests (organization_id, job_id, candidate_id, source, status)
        values (${orgId}, ${jobId}, ${candidateId}, 'embed', 'queued')`);

    await add('Old Zoho', '9222200001', { consent: 'customer', external: 'zoho:A1' });
    await add('Old Api', '9222200002', { consent: 'customer', external: 'my-ats-7' });
    await add('Old Typed', '9222200003', {});
    await add('Unprovable Candidate', '9222200004', { consent: 'candidate' });
    // Created by an unbound link: the link predates the person.
    await link(await add('Old Link', '9222200005', { consent: 'candidate' }), -1);
    // Typed in first, later updated through a bound link: the link is newer, so still manual.
    await link(await add('Old Bound', '9222200006', { consent: 'candidate' }), 1);
    await embedRequest(await add('Old Careers', '9222200007', { consent: 'candidate' }));

    await runSourceBackfill();

    const sources = Object.fromEntries(
      (
        await superSql<{ phone: string; source: string }>(
          sql`select phone, source from candidates where phone like '92222%' and job_id = ${jobId}`,
        )
      ).map((r) => [r.phone, r.source]),
    );
    expect(sources).toEqual({
      '9222200001': 'zoho',
      '9222200002': 'api',
      '9222200003': 'manual',
      // The candidate's own consent without a link or form record proves nothing.
      '9222200004': 'manual',
      '9222200005': 'link',
      '9222200006': 'manual',
      '9222200007': 'careers_form',
    });
    // FORCE RLS is back on every table the backfill touched.
    const forced = await superSql<{ relforcerowsecurity: boolean }>(
      sql`select relforcerowsecurity from pg_class
          where relname in ('candidates', 'zoho_applicants', 'candidate_links', 'call_requests')`,
    );
    expect(forced).toHaveLength(4);
    expect(forced.every((r) => r.relforcerowsecurity)).toBe(true);
  });
});
