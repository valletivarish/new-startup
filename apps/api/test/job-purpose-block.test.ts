/**
 * Server-side job purpose check, end to end: saving a job runs the check (a fake model over HTTP),
 * a flagged job cannot place a real candidate call, an ordinary sales or collections job can,
 * and the admin sees the audit event. Real app, real RLS.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withoutTenantContext } from '@platform/db';

import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { JOB_PURPOSE_BLOCKED_MESSAGE } from '../src/hiring/job-purpose.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';

/** A model that calls a product pitch "not_hiring" and anything else "hiring". */
function startFakeGemini(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const verdict = /Buy our water purifier/.test(raw) ? 'not_hiring' : 'hiring';
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ verdict, reason: 'fake' }) }] } }] }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })));
}

let api: ApiHarness;
let gemini: { server: Server; url: string };
let owner: TestActor;
let agentId: string;

const createJob = async (title: string, description: string) => {
  const res = await api.request({ method: 'POST', url: '/jobs', cookie: owner.cookie, payload: { title, description } });
  expect(res.statusCode).toBe(201);
  const jobId = (JSON.parse(res.body) as { id: string }).id;
  await api.request({ method: 'PATCH', url: `/jobs/${jobId}`, cookie: owner.cookie, payload: { agentId } });
  const cand = await api.request({
    method: 'POST',
    url: '/candidates',
    cookie: owner.cookie,
    payload: { jobId, fullName: 'Asha Rao', phone: '+919876543210', countryCode: '+91' },
  });
  expect(cand.statusCode).toBe(201);
  return { jobId, candidateId: (JSON.parse(cand.body) as { id: string }).id };
};

const call = (jobId: string, candidateId: string) =>
  api.request({ method: 'POST', url: `/jobs/${jobId}/candidates/${candidateId}/outbound-call`, cookie: owner.cookie, payload: {} });

beforeAll(async () => {
  gemini = await startFakeGemini();
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'test-key',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      GEMINI_API_KEY: 'k',
      GEMINI_BASE_URL: gemini.url,
      GEMINI_MODEL: 'm',
    },
    createStubVoiceSessionAdapter(),
  );
  owner = await registerUser(api, 'purpose');
  await createOrganization(api, owner, 'Purpose Co');
  const agent = await api.request({
    method: 'POST',
    url: '/agents',
    cookie: owner.cookie,
    payload: { name: 'Screener', purpose: 'Screen candidates', description: 'calls', agentType: 'hiring' },
  });
  const a = JSON.parse(agent.body) as { id: string; versionId: string };
  agentId = a.id;
  await api.request({ method: 'POST', url: `/agents/${a.id}/versions/${a.versionId}/publish`, cookie: owner.cookie, payload: {} });
}, 120_000);

afterAll(async () => {
  await api?.close();
  gemini?.server.close();
});

describe('job purpose check', () => {
  it('a clear non-hiring job is flagged on save and cannot place a real call', async () => {
    const { jobId, candidateId } = await createJob('Special offer', 'Buy our water purifier today and get 40% off. Call now.');
    const res = await call(jobId, candidateId);
    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body) as { error?: { code?: string; message?: string; details?: { reason?: string } } };
    expect(JSON.stringify(body)).toContain(JOB_PURPOSE_BLOCKED_MESSAGE);
    expect(JSON.stringify(body)).toContain('job_purpose');

    const db = superDatabase();
    try {
      const events = await withoutTenantContext(db.db, (tx) =>
        tx.execute<{ event_type: string }>(sql`select event_type from audit_events where resource_id = ${jobId} and event_type = 'hiring.job_purpose_flagged'`),
      );
      expect(events).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it('an ordinary collections job is allowed to call', async () => {
    const { jobId, candidateId } = await createJob(
      'Collections Officer',
      'Recover overdue loan instalments from retail customers by phone. Banking experience preferred. Salary 3 LPA.',
    );
    const res = await call(jobId, candidateId);
    expect(res.statusCode).toBe(201);
  });

  it('fixing the text clears the flag when the job is saved again', async () => {
    const { jobId, candidateId } = await createJob('Special offer', 'Buy our water purifier today. Call now.');
    expect((await call(jobId, candidateId)).statusCode).toBe(403);
    await api.request({
      method: 'PATCH',
      url: `/jobs/${jobId}`,
      cookie: owner.cookie,
      payload: { title: 'Sales Executive', description: 'Sell water purifiers to homes in Pune. 1+ year in field sales. Salary 3 LPA plus incentives.' },
    });
    expect((await call(jobId, candidateId)).statusCode).toBe(201);
  });
});
