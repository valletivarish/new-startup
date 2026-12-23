/**
 * Review fixes on voice-session.service: real calls only go out 9 am - 8 pm IST (M3), the call
 * length cap reaches the ElevenLabs baseline (S2), and the sample's 3-a-day cap holds under
 * parallel requests (S4).
 */

import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { baselineMaxCallSeconds } from '../src/providers/elevenlabs/voice-session.service.js';
import { SAMPLE_TEST_CALLS_PER_DAY } from '../src/hiring/sample-job.js';
import { VOICE_SESSION_SERVICE } from '../src/tokens.more.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { callableCandidate } from './setup/call-fixtures.js';
import { superDatabase } from './setup/fixtures.js';

let api: ApiHarness;
let owner: TestActor;
let orgId: string;
/** A real person on a real job: the gate looks at their number and consent before the hours. */
let person: { jobId: string; candidateId: string };

const actor = () => ({ organizationId: orgId, userId: owner.userId });
// 04:30 UTC = 10:00 IST (open); 17:30 UTC = 23:00 IST (closed); 02:00 UTC = 07:30 IST (closed).
const OPEN = new Date('2026-10-22T04:30:00Z');
const NIGHT = new Date('2026-10-22T17:30:00Z');
const EARLY = new Date('2026-10-22T02:00:00Z');

beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'stub',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      SAMPLE_JOB_ON_SIGNUP: 'true',
      CALLING_HOURS_ENFORCED: 'true',
    },
    createStubVoiceSessionAdapter(),
  );
  owner = await registerUser(api, 'window-owner');
  orgId = await createOrganization(api, owner, 'Window Co');
  person = await callableCandidate(api, owner);
}, 180_000);

afterAll(async () => {
  await api?.close();
});

describe('M3: real calls respect the 9 am - 8 pm India window', () => {
  const place = (now: Date, extra: { testCallId?: string } = {}) =>
    api.built.app
      .get(VOICE_SESSION_SERVICE)
      .startOutboundPhoneCall(actor(), randomUUID(), { jobId: person.jobId, candidateId: person.candidateId, now, ...extra });

  it('refuses at night and before 9 am with a plain message', async () => {
    for (const at of [NIGHT, EARLY]) {
      await expect(place(at)).rejects.toThrow('Calls go out between 9 am and 8 pm India time. Try again after 9 am.');
    }
  });

  it('does not stop a call inside the window (it fails later for other reasons)', async () => {
    const error = await place(OPEN).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toMatch(/9 am and 8 pm/);
  });

  it('never applies to a browser test call', async () => {
    const error = await place(NIGHT, { testCallId: randomUUID() }).catch((e: Error) => e);
    expect((error as Error).message).not.toMatch(/9 am and 8 pm/);
  });
});

describe('whyCannotCall: the dial refusals, asked without dialling', () => {
  const why = (now: Date, jobId: string = person.jobId) =>
    api.built.app.get(VOICE_SESSION_SERVICE).whyCannotCall(actor(), jobId, person.candidateId, now);

  it('gives the hours refusal in the dial own words, outside 9 am - 8 pm', async () => {
    for (const at of [NIGHT, EARLY]) {
      expect(await why(at)).toBe('Calls go out between 9 am and 8 pm India time. Try again after 9 am.');
    }
  });

  it('is null inside the window when nothing else stands in the way', async () => {
    expect(await why(OPEN)).toBeNull();
  });

  it('says the sample job never phones anyone', async () => {
    const jobs = (
      JSON.parse((await api.request({ method: 'GET', url: '/jobs', cookie: owner.cookie })).body) as {
        jobs: { id: string; isSample: boolean }[];
      }
    ).jobs;
    const sample = jobs.find((j) => j.isSample)!;
    expect(await why(OPEN, sample.id as string)).toMatch(/sample job can only be tried with a practice call/);
  });

  it('is answered over HTTP too, for people who may place calls', async () => {
    const res = await api.request({
      method: 'GET',
      url: `/jobs/${randomUUID()}/candidates/${randomUUID()}/call-check`,
      cookie: owner.cookie,
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toHaveProperty('reason');
    expect((await api.request({ method: 'GET', url: `/jobs/${randomUUID()}/candidates/${randomUUID()}/call-check` })).statusCode).toBe(401);
  });
});

describe('S2: the 6-minute cap reaches the ElevenLabs baseline', () => {
  it('is the lower of the provider minutes and VOICE_MAX_CALL_SECONDS (360 by default)', () => {
    expect(
      baselineMaxCallSeconds({ ELEVENLABS_MAX_TEST_MINUTES: 10, ELEVENLABS_MAX_PHONE_MINUTES: 20, VOICE_MAX_CALL_SECONDS: 360 }),
    ).toBe(360);
    // A lower provider setting still wins.
    expect(
      baselineMaxCallSeconds({ ELEVENLABS_MAX_TEST_MINUTES: 2, ELEVENLABS_MAX_PHONE_MINUTES: 3, VOICE_MAX_CALL_SECONDS: 360 }),
    ).toBe(180);
  });
});

describe('S4: the sample-call cap is atomic', () => {
  it('parallel test calls on the sample never exceed the daily cap', async () => {
    const jobs = JSON.parse((await api.request({ method: 'GET', url: '/jobs', cookie: owner.cookie })).body).jobs as {
      id: string;
      isSample: boolean;
      agentId: string;
    }[];
    const sample = jobs.find((j) => j.isSample)!;
    const people = JSON.parse(
      (await api.request({ method: 'GET', url: `/jobs/${sample.id}/candidates`, cookie: owner.cookie })).body,
    ).candidates as { candidateId: string }[];
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        api.request({
          method: 'POST',
          url: `/agents/${sample.agentId}/voice-sessions`,
          cookie: owner.cookie,
          payload: { jobId: sample.id, candidateId: people[0]!.candidateId },
        }),
      ),
    );
    const created = results.filter((r) => r.statusCode === 201).length;
    const db = superDatabase();
    try {
      const rows = await db.db.execute<{ n: number }>(
        sql`select count(*)::int as n from voice_sessions where organization_id = ${orgId} and job_id = ${sample.id}`,
      );
      expect(rows[0]!.n).toBeLessThanOrEqual(SAMPLE_TEST_CALLS_PER_DAY);
    } finally {
      await db.close();
    }
    expect(created).toBeGreaterThanOrEqual(1);
    expect(created).toBeLessThanOrEqual(SAMPLE_TEST_CALLS_PER_DAY);
  });
});

describe('calling hours are the company\'s own setting', () => {
  const why = (now: Date) =>
    api.built.app.get(VOICE_SESSION_SERVICE).whyCannotCall(actor(), person.jobId, person.candidateId, now);
  const setHours = (callingHours: { startHour: number; endHour: number }) =>
    api.request({
      method: 'PUT',
      url: '/organization/settings',
      cookie: owner.cookie,
      payload: { callingHours },
    });

  it('starts at 9 am to 8 pm', async () => {
    const res = await api.request({ method: 'GET', url: '/organization/settings', cookie: owner.cookie });
    expect(JSON.parse(res.body).callingHours).toEqual({ startHour: 9, endHour: 20 });
  });

  it('lets calls go out at night once the company chooses any hour', async () => {
    const res = await setHours({ startHour: 0, endHour: 24 });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).callingHours).toEqual({ startHour: 0, endHour: 24 });
    for (const at of [NIGHT, EARLY, OPEN]) expect(await why(at)).toBeNull();
  });

  it('holds calls outside the hours the company picked, and says those hours', async () => {
    expect((await setHours({ startHour: 12, endHour: 23 })).statusCode).toBe(200);
    // 10:00 IST is before noon; 23:00 IST is the closing hour itself.
    for (const at of [OPEN, NIGHT]) {
      expect(await why(at)).toBe('Calls go out between noon and 11 pm India time. Try again after noon.');
    }
  });

  it('refuses hours that end before they start', async () => {
    expect((await setHours({ startHour: 20, endHour: 9 })).statusCode).toBe(422);
    expect((await setHours({ startHour: 9, endHour: 25 })).statusCode).toBe(422);
  });
});
