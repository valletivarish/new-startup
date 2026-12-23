import { expect } from 'vitest';

import type { ApiHarness, TestActor } from './api-harness.js';

let seq = 0;

/**
 * A job and a person with a valid number, ready for the call gate (ADR-013): by default the company has
 * confirmed the person agreed to be called. Pass `consent: false` for one it has not.
 */
export async function callableCandidate(
  api: ApiHarness,
  owner: TestActor,
  opts: { consent?: boolean; jobId?: string; phone?: string } = {},
): Promise<{ jobId: string; candidateId: string; phone: string }> {
  let jobId = opts.jobId;
  if (!jobId) {
    const job = await api.request({ method: 'POST', url: '/jobs', cookie: owner.cookie, payload: { title: 'Picker', description: 'Pick and pack orders.' } });
    expect(job.statusCode, job.body).toBe(201);
    jobId = (JSON.parse(job.body) as { id: string }).id;
  }
  const phone = opts.phone ?? `9${String((Date.now() * 7 + ++seq * 13) % 1_000_000_000).padStart(9, '0')}`;
  const cand = await api.request({
    method: 'POST',
    url: '/candidates',
    cookie: owner.cookie,
    payload: { jobId, fullName: 'Asha Rao', countryCode: '+91', phone },
  });
  expect(cand.statusCode, cand.body).toBe(201);
  const candidateId = (JSON.parse(cand.body) as { id: string }).id;
  if (opts.consent !== false) {
    const agreed = await api.request({ method: 'POST', url: `/jobs/${jobId}/candidates/${candidateId}/consent`, cookie: owner.cookie, payload: {} });
    expect(agreed.statusCode, agreed.body).toBe(200);
  }
  return { jobId, candidateId, phone };
}
