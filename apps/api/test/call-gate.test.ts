/**
 * ADR-013: one gate for every outgoing call. The gate in its order, the dashboard's consent step, the
 * opt-out list, contacts linked to candidates, the queue and the dial under the gate, platform stops,
 * limits counted under a lock, ending a call at the carrier, and the follow-up after our own fault.
 * Real app, real Postgres, real RLS.
 */

import 'reflect-metadata';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql, withoutTenantContext } from '@platform/db';

import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { createVoiceSessionService } from '../src/providers/elevenlabs/voice-session.service.js';
import { createCallRequestsService, type CallRequestsService } from '../src/integrations/call-requests.service.js';
import { createCallGate } from '../src/integrations/call-gate.js';
import { createSuppressions } from '../src/contacts/suppressions.service.js';
import { createFollowUps } from '../src/integrations/follow-ups.js';
import { IST_DAY_START, istMidnight } from '../src/integrations/calling-hours.js';
import { toCallE164 } from '../src/contacts/phone.js';
import type { CallJob } from '../src/jobs/queue.js';
import { AUDIT_SERVICE, ENV } from '../src/tokens.js';
import { CALL_REQUESTS_SERVICE, JOBS_SERVICE, VOICE_SESSION_SERVICE } from '../src/tokens.more.js';
import {
  acceptInvitation,
  createOrganization,
  inviteAndCaptureToken,
  registerUser,
  startApi,
  type ApiHarness,
  type TestActor,
} from './setup/api-harness.js';
import { callableCandidate } from './setup/call-fixtures.js';
import { superDatabase } from './setup/fixtures.js';

vi.mock('../src/hiring/screening-extract.js', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  extractScreeningResult: async () => ({ summary: null, answers: {} }),
}));

const ADMIN_EMAIL = `gate-admin-${Math.floor(Math.random() * 1e9)}@example.test`;
const VOICE_ENV: Record<string, string> = {
  ELEVENLABS_ENABLED: 'true',
  ELEVENLABS_API_KEY: 'test-key',
  ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
  ELEVENLABS_MAX_CONCURRENT_PHONE: '20',
  ELEVENLABS_DAILY_PHONE_SESSIONS: '500',
  PLATFORM_ADMIN_EMAILS: ADMIN_EMAIL,
};
const MIN = 60_000;

let api: ApiHarness;
let clock: Date;
let phoneSeq = 700;
const enqueued: { job: CallJob; startAfter?: Date }[] = [];
const queue = { enqueueCall: async (job: CallJob, startAfter?: Date) => void enqueued.push({ job, ...(startAfter ? { startAfter } : {}) }) };
const todayAtIst = (h: number) => new Date(istMidnight(new Date()).getTime() + h * 3_600_000);

interface Org {
  owner: TestActor;
  orgId: string;
  key: string;
  jobId: string;
  agentId: string;
}

async function superSql<T extends Record<string, unknown>>(query: ReturnType<typeof sql>) {
  const db = superDatabase();
  try {
    return await withoutTenantContext(db.db, (tx) => tx.execute<T>(query));
  } finally {
    await db.close();
  }
}

const v1 = (org: Org, method: 'GET' | 'POST', url: string, payload?: object) =>
  api.request({ method, url, headers: { authorization: `Bearer ${org.key}` }, ...(payload ? { payload } : {}) });

async function setupOrg(label: string, app: ApiHarness = api): Promise<Org> {
  const owner = await registerUser(app, label);
  const orgId = await createOrganization(app, owner, `${label} Co`);
  const minted = await app.request({
    method: 'POST',
    url: '/organization/api-keys',
    cookie: owner.cookie,
    payload: { name: 'ATS', mode: 'live', scopes: ['jobs', 'candidates', 'calls', 'results'] },
  });
  const agent = await app.request({
    method: 'POST',
    url: '/agents',
    cookie: owner.cookie,
    payload: { name: 'Screener', purpose: 'Screen', description: 'calls', agentType: 'hiring' },
  });
  const a = JSON.parse(agent.body) as { id: string; versionId: string };
  await app.request({ method: 'POST', url: `/agents/${a.id}/versions/${a.versionId}/publish`, cookie: owner.cookie, payload: {} });
  const key = JSON.parse(minted.body).key as string;
  const job = await app.request({ method: 'POST', url: '/v1/jobs', headers: { authorization: `Bearer ${key}` }, payload: { title: 'Picker' } });
  expect(job.statusCode, job.body).toBe(201);
  return { owner, orgId, key, jobId: JSON.parse(job.body).id, agentId: a.id };
}

/** A person on the org's job with a number and the company's confirmation (v1 records consent). */
async function person(org: Org, app: ApiHarness = api, consent = true): Promise<{ id: string; phone: string }> {
  const phone = `9000${String(++phoneSeq).padStart(6, '0')}`;
  const res = await app.request({
    method: 'POST',
    url: `/v1/jobs/${org.jobId}/candidates`,
    headers: { authorization: `Bearer ${org.key}` },
    payload: { fullName: `Cand ${phone}`, phone, consent },
  });
  expect(res.statusCode, res.body).toBe(201);
  return { id: JSON.parse(res.body).id, phone };
}

function callRequests(extra: Partial<Parameters<typeof createCallRequestsService>[0]> = {}): CallRequestsService {
  const app = api.built.app;
  return createCallRequestsService({
    database: api.built.database,
    voice: app.get(VOICE_SESSION_SERVICE),
    jobs: app.get(JOBS_SERVICE),
    queue,
    now: () => clock,
    ...extra,
  });
}

const actorOf = (o: Org) => ({ organizationId: o.orgId, userId: o.owner.userId });

async function requestAndPlace(org: Org, candidateId: string, service = callRequests()) {
  const res = await v1(org, 'POST', `/v1/jobs/${org.jobId}/candidates/${candidateId}/calls`);
  expect(res.statusCode, res.body).toBe(202);
  const id = JSON.parse(res.body).id as string;
  await service.place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: id });
  const [row] = await superSql<{ status: string; reason: string | null; voice_session_id: string | null }>(
    sql`select status, reason, voice_session_id from call_requests where id = ${id}`,
  );
  return { id, ...row! };
}

async function endSession(id: string, status: string, failureReason: string | null) {
  await superSql(sql`update voice_sessions set status = ${status}, failure_reason = ${failureReason}, ended_at = now() where id = ${id}`);
}

let org: Org;

beforeAll(async () => {
  api = await startApi(VOICE_ENV, createStubVoiceSessionAdapter());
  org = await setupOrg('gate');
}, 180_000);

afterAll(async () => {
  await api?.close();
});

describe('the gate, in ADR-013 order', () => {
  const at = new Date('2026-12-22T10:00:00+05:30');
  const night = new Date('2026-12-22T21:30:00+05:30');
  const ask = (gate: ReturnType<typeof createCallGate>, over: Partial<{ phone: string | null; consentedAt: Date | null; purpose: 'service' | 'promotional'; at: Date }> = {}) =>
    gate.check(actorOf(org), { phone: '+919876543210', purpose: 'service', consentedAt: at, at, ...over });
  const gate = (deps: Partial<Parameters<typeof createCallGate>[0]> = {}) =>
    createCallGate({ database: api.built.database, hoursEnforced: true, ...deps });

  it('lets an ordinary service call go', async () => {
    expect(await ask(gate())).toEqual({ ok: true });
  });

  it('checks a stopped company first, even before the number', async () => {
    await superSql(sql`update organizations set calls_blocked_at = now() where id = ${org.orgId}`);
    try {
      expect(await ask(gate(), { phone: null })).toMatchObject({ ok: false, reason: 'calls_blocked' });
    } finally {
      await superSql(sql`update organizations set calls_blocked_at = null where id = ${org.orgId}`);
    }
  });

  it('refuses a missing or bad number and a country we do not dial', async () => {
    expect(await ask(gate(), { phone: null })).toMatchObject({ reason: 'invalid_number' });
    expect(await ask(gate(), { phone: '12' })).toMatchObject({ reason: 'invalid_number' });
    expect(await ask(gate(), { phone: '+14155550123' })).toMatchObject({ reason: 'country_not_allowed' });
    expect(await ask(gate({ countryCodes: ['91', '1'] }), { phone: '+14155550123' })).toEqual({ ok: true });
  });

  it('refuses a number the platform blocked, before the company list', async () => {
    await superSql(sql`insert into platform_blocked_numbers (phone, reason) values ('+919876500001', 'abuse complaint')`);
    try {
      await createSuppressions(api.built.database).add(actorOf(org), { phone: '9876500001' });
      expect(await ask(gate(), { phone: '9876500001' })).toMatchObject({ reason: 'platform_blocked_number' });
    } finally {
      await superSql(sql`delete from platform_blocked_numbers where phone = '+919876500001'`);
    }
  });

  it('refuses an opted-out number however it is typed, then missing consent', async () => {
    await createSuppressions(api.built.database).add(actorOf(org), { phone: '+91 98765 00002' });
    expect(await ask(gate(), { phone: '09876500002' })).toMatchObject({ reason: 'opted_out' });
    expect(await ask(gate(), { consentedAt: null })).toMatchObject({ reason: 'no_consent' });
  });

  it('counts an agreement to service calls for 7 days, then asks again', async () => {
    const ago = (days: number) => new Date(at.getTime() - days * 86_400_000);
    // India days: any time on the 7th day still counts ("call me this time next Monday"), the 8th does not.
    expect(await ask(gate(), { consentedAt: ago(7) })).toEqual({ ok: true });
    expect(await ask(gate(), { consentedAt: new Date(ago(7).getTime() - 5 * 60_000) })).toEqual({ ok: true });
    expect(await ask(gate(), { consentedAt: ago(8) })).toMatchObject({ ok: false, reason: 'consent_expired' });
    expect(await ask(gate({ serviceConsentDays: 30 }), { consentedAt: ago(29) })).toEqual({ ok: true });
  });

  it('never asks the do-not-disturb list about a service call', async () => {
    const dnd = { check: vi.fn(async () => 'dnd' as const) };
    expect(await ask(gate({ dnd }))).toEqual({ ok: true });
    expect(dnd.check).not.toHaveBeenCalled();
  });

  it('waits for the company hours and says when they open', async () => {
    const wait = await ask(gate(), { at: night });
    expect(wait).toMatchObject({ ok: false, reason: 'outside_calling_hours', message: 'Calls go out between 9 am and 8 pm India time. Try again after 9 am.' });
    expect(wait.ok === false && wait.until?.toISOString()).toBe(new Date('2026-12-23T09:00:00+05:30').toISOString());
    expect(await ask(gate({ hoursEnforced: false }), { at: night })).toEqual({ ok: true });
  });

  describe('promotional calls (decision D-1)', () => {
    const open = { open: true, hasRegisteredNumber: async () => true };
    const promo = (over: object = {}) => ({ purpose: 'promotional' as const, ...over });

    it('are closed while the switch is off', async () => {
      expect(await ask(gate(), promo())).toMatchObject({ reason: 'promotional_not_allowed' });
      expect(await ask(gate({ dnd: { check: async () => 'ok' }, promotional: { open: false, hasRegisteredNumber: async () => true } }), promo())).toMatchObject({ reason: 'promotional_not_allowed' });
    });

    it('need all four conditions once the switch is on', async () => {
      const dnd = { check: async () => 'ok' as const };
      expect(await ask(gate({ dnd, promotional: open }), promo())).toEqual({ ok: true });
      // 1. a registered promotional number
      expect(await ask(gate({ dnd, promotional: { open: true, hasRegisteredNumber: async () => false } }), promo())).toMatchObject({ reason: 'promotional_not_allowed' });
      // 2. a do-not-disturb answer of "ok": unknown is a no
      expect(await ask(gate({ dnd: { check: async () => 'unknown' }, promotional: open }), promo())).toMatchObject({ reason: 'dnd' });
      expect(await ask(gate({ dnd: { check: async () => 'dnd' }, promotional: open }), promo())).toMatchObject({ reason: 'dnd' });
      // 3. promotional consent
      expect(await ask(gate({ dnd, promotional: open }), promo({ consentedAt: null }))).toMatchObject({ reason: 'no_consent' });
      // 4. 9 am to 9 pm, even for a company that calls at any hour, and even with hours enforcement off
      await api.request({ method: 'PUT', url: '/organization/settings', cookie: org.owner.cookie, payload: { callingHours: { startHour: 0, endHour: 24 } } });
      try {
        expect(await ask(gate({ dnd, promotional: open, hoursEnforced: false }), promo({ at: night }))).toMatchObject({ reason: 'outside_calling_hours' });
        expect(await ask(gate({ dnd, promotional: open }), { at: night })).toEqual({ ok: true });
      } finally {
        await api.request({ method: 'PUT', url: '/organization/settings', cookie: org.owner.cookie, payload: { callingHours: { startHour: 9, endHour: 20 } } });
      }
    });
  });
});

describe('the dashboard Call button needs the company to confirm consent', () => {
  it('is refused with a plain message, then allowed once consent is confirmed', async () => {
    const p = await callableCandidate(api, org.owner, { consent: false });
    const check = async () => JSON.parse((await api.request({ method: 'GET', url: `/jobs/${p.jobId}/candidates/${p.candidateId}/call-check`, cookie: org.owner.cookie })).body).reason;
    expect(await check()).toBe('Confirm that this person agreed to be called first.');
    const done = await api.request({ method: 'POST', url: `/jobs/${p.jobId}/candidates/${p.candidateId}/consent`, cookie: org.owner.cookie, payload: {} });
    expect(done.statusCode, done.body).toBe(200);
    expect(JSON.parse(done.body)).toMatchObject({ consentSource: 'customer' });
    expect(await check()).toBeNull();
    const [audit] = await superSql<{ n: number }>(sql`select count(*)::int as n from audit_events where resource_id = ${p.candidateId} and event_type = 'candidate.consent_confirmed'`);
    expect(audit!.n).toBe(1);
  });

  it('keeps the person’s own consent, needs candidates.update and a real candidate', async () => {
    const p = await callableCandidate(api, org.owner, { consent: false });
    await superSql(sql`update candidates set consent_at = now(), consent_source = 'candidate' where id = ${p.candidateId}`);
    const done = await api.request({ method: 'POST', url: `/jobs/${p.jobId}/candidates/${p.candidateId}/consent`, cookie: org.owner.cookie, payload: {} });
    expect(JSON.parse(done.body).consentSource).toBe('candidate');
    const viewer = await registerUser(api, 'gate-viewer');
    const token = await inviteAndCaptureToken(api, org.owner, viewer.email, 'viewer');
    await acceptInvitation(api, viewer, token);
    const denied = await api.request({ method: 'POST', url: `/jobs/${p.jobId}/candidates/${p.candidateId}/consent`, cookie: viewer.cookie, payload: {} });
    expect(denied.statusCode).toBe(403);
    const missing = await api.request({ method: 'POST', url: `/jobs/${p.jobId}/candidates/00000000-0000-4000-8000-000000000001/consent`, cookie: org.owner.cookie, payload: {} });
    expect(missing.statusCode).toBe(404);
  });

  it('asks again once the agreement is over 7 days old, and keeps the first date', async () => {
    const p = await callableCandidate(api, org.owner);
    const check = async () => JSON.parse((await api.request({ method: 'GET', url: `/jobs/${p.jobId}/candidates/${p.candidateId}/call-check`, cookie: org.owner.cookie })).body).reason;
    await superSql(sql`update candidates set consent_at = now() - interval '8 days' where id = ${p.candidateId}`);
    expect(await check()).toBe('Their agreement to be called ended after 7 days. Confirm that they still agree.');
    await api.request({ method: 'POST', url: `/jobs/${p.jobId}/candidates/${p.candidateId}/consent`, cookie: org.owner.cookie, payload: {} });
    expect(await check()).toBeNull();
    const [row] = await superSql<{ days: number }>(sql`select extract(day from now() - consent_at)::int as days from candidates where id = ${p.candidateId}`);
    expect(row!.days).toBe(8);
  });

  it('skips a waiting recruitment call from any route once the agreement ran out: no route is exempt (ADR-013 point 5)', async () => {
    clock = todayAtIst(10);
    for (const source of ['link', 'zoho', 'embed', 'follow_up', 'api']) {
      const p = await person(org);
      const made = await v1(org, 'POST', `/v1/jobs/${org.jobId}/candidates/${p.id}/calls`);
      const id = JSON.parse(made.body).id as string;
      await superSql(sql`update call_requests set source = ${source} where id = ${id}`);
      await superSql(sql`update candidates set consent_at = now() - interval '8 days' where id = ${p.id}`);
      await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: id });
      const [row] = await superSql<{ status: string; reason: string }>(sql`select status, reason from call_requests where id = ${id}`);
      expect(row, source).toEqual({ status: 'skipped', reason: 'consent_expired' });
    }
  });

  it('tells an API client at once that the agreement ran out, and takes a new one with the call or the candidate', async () => {
    clock = todayAtIst(10);
    const p = await person(org);
    const url = `/v1/jobs/${org.jobId}/candidates/${p.id}/calls`;
    const old = sql`update candidates set consent_at = now() - interval '8 days' where id = ${p.id}`;
    await superSql(old);
    const refused = await v1(org, 'POST', url);
    expect(refused.statusCode, refused.body).toBe(422);
    expect(JSON.parse(refused.body)).toMatchObject({ code: 'consent_required', details: { reason: 'consent_expired' } });
    expect((await v1(org, 'POST', url, { consent: false })).statusCode).toBe(422);
    const again = await v1(org, 'POST', url, { consent: true });
    expect(again.statusCode, again.body).toBe(202);
    // place() sees the same new agreement.
    await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: JSON.parse(again.body).id });
    const [row] = await superSql<{ status: string }>(sql`select status from call_requests where id = ${JSON.parse(again.body).id}`);
    expect(row!.status).toBe('placed');
  });
});

describe('the opt-out list', () => {
  it('adds in E.164, once, and refuses what is not a number', async () => {
    const add = (phone: string) => api.request({ method: 'POST', url: '/suppressions', cookie: org.owner.cookie, payload: { phone, note: 'asked by email' } });
    const a = await add('98765 11111');
    expect(a.statusCode, a.body).toBe(201);
    expect(JSON.parse(a.body).suppression).toMatchObject({ phone: '+919876511111', source: 'added_by_team', note: 'asked by email' });
    const again = await add('+919876511111');
    expect(JSON.parse(again.body).suppression.id).toBe(JSON.parse(a.body).suppression.id);
    expect((await add('abc')).statusCode).toBe(422);
  });

  it('lists newest first with cursor paging and searches by number', async () => {
    for (const n of ['9876522221', '9876522222', '9876522223']) {
      await api.request({ method: 'POST', url: '/suppressions', cookie: org.owner.cookie, payload: { phone: n } });
    }
    const page1 = JSON.parse((await api.request({ method: 'GET', url: '/suppressions?limit=2', cookie: org.owner.cookie })).body);
    expect(page1.suppressions.map((s: { phone: string }) => s.phone)).toEqual(['+919876522223', '+919876522222']);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = JSON.parse((await api.request({ method: 'GET', url: `/suppressions?limit=2&cursor=${page1.nextCursor}`, cookie: org.owner.cookie })).body);
    expect(page2.suppressions[0].phone).toBe('+919876522221');
    const found = JSON.parse((await api.request({ method: 'GET', url: '/suppressions?q=2222', cookie: org.owner.cookie })).body);
    expect(found.suppressions).toHaveLength(3);
    expect((await api.request({ method: 'GET', url: '/suppressions?q=abc', cookie: org.owner.cookie })).statusCode).toBe(422);
  });

  it('shows only the last four digits to a role that may not see phone numbers', async () => {
    const analyst = await registerUser(api, 'gate-analyst');
    await acceptInvitation(api, analyst, await inviteAndCaptureToken(api, org.owner, analyst.email, 'analyst'));
    const res = await api.request({ method: 'GET', url: '/suppressions?limit=1', cookie: analyst.cookie });
    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body).suppressions[0].phone).toMatch(/^••••\d{4}$/);
    expect((await api.request({ method: 'GET', url: '/suppressions?q=2222', cookie: analyst.cookie })).statusCode).toBe(403);
  });

  it('removes only with a reason, and audits it', async () => {
    const added = JSON.parse((await api.request({ method: 'POST', url: '/suppressions', cookie: org.owner.cookie, payload: { phone: '9876533333' } })).body);
    const id = added.suppression.id as string;
    expect((await api.request({ method: 'DELETE', url: `/suppressions/${id}`, cookie: org.owner.cookie, payload: {} })).statusCode).toBe(422);
    const gone = await api.request({ method: 'DELETE', url: `/suppressions/${id}`, cookie: org.owner.cookie, payload: { reason: 'They asked us to call again' } });
    expect(gone.statusCode, gone.body).toBe(200);
    expect((await api.request({ method: 'DELETE', url: `/suppressions/${id}`, cookie: org.owner.cookie, payload: { reason: 'They asked us to call again' } })).statusCode).toBe(404);
    const [e] = await superSql<{ n: number }>(sql`select count(*)::int as n from audit_events where resource_id = ${id} and event_type in ('suppression.added', 'suppression.removed')`);
    expect(e!.n).toBe(2);
  });

  it('lets an analyst read the list but not change it', async () => {
    const analyst = await registerUser(api, 'gate-analyst');
    await acceptInvitation(api, analyst, await inviteAndCaptureToken(api, org.owner, analyst.email, 'analyst'));
    expect((await api.request({ method: 'GET', url: '/suppressions', cookie: analyst.cookie })).statusCode).toBe(200);
    expect((await api.request({ method: 'POST', url: '/suppressions', cookie: analyst.cookie, payload: { phone: '9876544444' } })).statusCode).toBe(403);
  });

  it('stops every queued request to the number, takes consent back and refuses the next call', async () => {
    clock = todayAtIst(10);
    const p = await person(org);
    const res = await v1(org, 'POST', `/v1/jobs/${org.jobId}/candidates/${p.id}/calls`);
    const requestId = JSON.parse(res.body).id as string;
    const [link] = await superSql<{ contact_id: string }>(sql`select contact_id from candidates where id = ${p.id}`);
    expect(link!.contact_id).toBeTruthy();

    const added = await api.request({ method: 'POST', url: '/suppressions', cookie: org.owner.cookie, payload: { phone: p.phone } });
    expect(JSON.parse(added.body).cancelledCalls).toBe(1);
    const [row] = await superSql<{ status: string; reason: string }>(sql`select status, reason from call_requests where id = ${requestId}`);
    expect(row).toEqual({ status: 'cancelled', reason: 'opted_out' });
    const consents = await superSql<{ purpose: string; granted: boolean }>(sql`select purpose, granted from contact_consents where contact_id = ${link!.contact_id} order by purpose`);
    expect(consents).toEqual([{ purpose: 'service', granted: false }]);

    // /v1 refuses at once, the dashboard says so, and the old consent on the candidate no longer counts.
    const again = await v1(org, 'POST', `/v1/jobs/${org.jobId}/candidates/${p.id}/calls`);
    expect(again.statusCode).toBe(409);
    expect(JSON.parse(again.body).details.reason).toBe('opted_out');
    const check = JSON.parse((await api.request({ method: 'GET', url: `/jobs/${org.jobId}/candidates/${p.id}/call-check`, cookie: org.owner.cookie })).body);
    expect(check.reason).toMatch(/asked not to be called/);
  });

  it('saves the number of a call that ended with "stop calling me", once, and ignores a call without one', async () => {
    clock = todayAtIst(10);
    const p = await person(org);
    const placed = await requestAndPlace(org, p.id);
    expect(placed.status).toBe('placed');
    const sup = createSuppressions(api.built.database);
    await sup.addFromCall(org.orgId, placed.voice_session_id!);
    await sup.addFromCall(org.orgId, placed.voice_session_id!);
    const rows = await superSql<{ phone: string; source: string; voice_session_id: string }>(sql`select phone, source, voice_session_id from suppressions where organization_id = ${org.orgId} and phone = ${'+91' + p.phone}`);
    expect(rows).toEqual([{ phone: '+91' + p.phone, source: 'asked_on_call', voice_session_id: placed.voice_session_id }]);
    const [before] = await superSql<{ n: number }>(sql`select count(*)::int as n from suppressions where organization_id = ${org.orgId}`);
    await superSql(sql`update voice_sessions set candidate_id = null where id = ${placed.voice_session_id}`);
    await sup.addFromCall(org.orgId, placed.voice_session_id!);
    await sup.addFromCall(org.orgId, '00000000-0000-4000-8000-000000000002');
    const [after] = await superSql<{ n: number }>(sql`select count(*)::int as n from suppressions where organization_id = ${org.orgId}`);
    expect(after!.n).toBe(before!.n);
  });
});

describe('contacts behind candidates', () => {
  const contactOf = async (candidateId: string) =>
    (await superSql<{ id: string | null; phone: string | null }>(sql`
      select ct.id, ct.phone from candidates c left join contacts ct on ct.id = c.contact_id where c.id = ${candidateId}`))[0]!;

  it('links a new candidate, and the same person on two jobs is one contact', async () => {
    const a = await callableCandidate(api, org.owner, { consent: false, phone: '9123400001' });
    const b = await callableCandidate(api, org.owner, { consent: false, phone: '+91 91234 00001' });
    const [ca, cb] = [await contactOf(a.candidateId), await contactOf(b.candidateId)];
    expect(ca.phone).toBe('+919123400001');
    expect(ca.id).toBeTruthy();
    expect(cb.id).toBe(ca.id);
  });

  it('follows a phone change and lets go of a cleared number', async () => {
    const a = await callableCandidate(api, org.owner, { consent: false, phone: '9123400002' });
    const first = await contactOf(a.candidateId);
    await superSql(sql`update candidates set phone = '9123400003' where id = ${a.candidateId}`);
    const moved = await contactOf(a.candidateId);
    expect(moved.phone).toBe('+919123400003');
    expect(moved.id).not.toBe(first.id);
    await superSql(sql`update candidates set phone = null where id = ${a.candidateId}`);
    expect((await contactOf(a.candidateId)).id).toBeNull();
  });

  it('links an import of 2,000 people in one pass', async () => {
    const job = await callableCandidate(api, org.owner, { consent: false, phone: '9123400004' });
    const started = Date.now();
    await superSql(sql`
      insert into candidates (organization_id, job_id, full_name, phone)
      select ${org.orgId}, ${job.jobId}, 'Bulk ' || g, '9' || lpad((200000000 + g)::text, 9, '0')
      from generate_series(1, 2000) g`);
    expect(Date.now() - started).toBeLessThan(15_000);
    const [r] = await superSql<{ linked: number; contacts: number }>(sql`
      select count(*) filter (where contact_id is not null)::int as linked,
             (select count(*)::int from contacts where organization_id = ${org.orgId} and phone like '+919%' and name like 'Bulk %') as contacts
      from candidates where job_id = ${job.jobId} and full_name like 'Bulk %'`);
    expect(r).toEqual({ linked: 2000, contacts: 2000 });
  });

  it('links an older row just before its call', async () => {
    const p = await callableCandidate(api, org.owner, { consent: true, phone: '9123400005' });
    await superSql(sql`update candidates set contact_id = null where id = ${p.candidateId}`);
    expect((await contactOf(p.candidateId)).id).toBeNull();
    await api.request({ method: 'GET', url: `/jobs/${p.jobId}/candidates/${p.candidateId}/call-check`, cookie: org.owner.cookie });
    expect((await contactOf(p.candidateId)).id).toBeTruthy();
  });

  it('reads numbers in SQL exactly as the dial does', async () => {
    const samples = ['9876543210', '+91 98765 43210', '09876543210', '919876543210', '(987) 654-3210', '+14155550123', '12345678', '1234567', '0123456789', '+0123456789', ' ', '', 'abc', '5551234567', '+9198765', '98765432101234567', '+91 0 9876543210'];
    const sqlValues = await superSql<{ raw: string; e: string | null }>(sql`
      select s as raw, normalize_phone_e164(s) as e from unnest(${sql`array[${sql.join(samples.map((s) => sql`${s}`), sql`, `)}]::text[]`}) as s`);
    for (const s of samples) {
      const expected = toCallE164(s);
      expect(sqlValues.find((r) => r.raw === s)?.e ?? null, JSON.stringify(s)).toBe(expected);
    }
  });
});

describe('the queue under the gate', () => {
  it('asks again right before the dial: an opt-out saved after the request is honoured', async () => {
    clock = todayAtIst(10);
    const p = await person(org);
    const res = await v1(org, 'POST', `/v1/jobs/${org.jobId}/candidates/${p.id}/calls`);
    const id = JSON.parse(res.body).id as string;
    await superSql(sql`insert into suppressions (organization_id, phone, source) values (${org.orgId}, ${'+91' + p.phone}, 'added_by_team')`);
    await callRequests().place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: id });
    const [row] = await superSql<{ status: string; reason: string; voice_session_id: string | null }>(sql`select status, reason, voice_session_id from call_requests where id = ${id}`);
    expect(row).toMatchObject({ status: 'skipped', reason: 'opted_out', voice_session_id: null });
  });

  it('holds a call for the calling hours instead of failing it', async () => {
    clock = todayAtIst(22);
    const placed = await requestAndPlace(org, (await person(org)).id);
    expect(placed.status).toBe('scheduled');
  });

  it('places a call of an agent to a contact through AgentCalls, and never pretends without it', async () => {
    clock = todayAtIst(10);
    const [ct] = await superSql<{ id: string }>(sql`
      insert into contacts (organization_id, name, phone) values (${org.orgId}, 'Reminder person', '+919123400099') returning id`);
    const makeRequest = async (purpose = 'service') =>
      (await superSql<{ id: string }>(sql`
        insert into call_requests (organization_id, agent_id, contact_id, purpose, source, status, requested_by_user_id)
        values (${org.orgId}, ${org.agentId}, ${ct!.id}, ${purpose}, 'api', 'queued', ${org.owner.userId}) returning id`))[0]!.id;
    const status = async (id: string) => (await superSql<{ status: string; reason: string | null }>(sql`select status, reason from call_requests where id = ${id}`))[0]!;
    const place = (service: CallRequestsService, id: string) => service.place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: id });

    const noConsent = await makeRequest();
    await place(callRequests(), noConsent);
    expect(await status(noConsent)).toEqual({ status: 'skipped', reason: 'no_consent' });

    await superSql(sql`insert into contact_consents (organization_id, contact_id, purpose, granted, source) values (${org.orgId}, ${ct!.id}, 'service', true, 'customer')`);
    const unwired = await makeRequest();
    await place(callRequests(), unwired);
    expect(await status(unwired)).toEqual({ status: 'failed', reason: 'agent_calls_unavailable' });

    const [vs] = await superSql<{ id: string }>(sql`
      select id from voice_sessions where organization_id = ${org.orgId} limit 1`);
    const dial = vi.fn(async () => ({ voiceSessionId: vs!.id }));
    const wired = await makeRequest();
    await place(callRequests({ agentCalls: { dial } }), wired);
    expect(dial).toHaveBeenCalledWith(actorOf(org), expect.objectContaining({ agentId: org.agentId, contactId: ct!.id, purpose: 'service' }));
    expect(await status(wired)).toEqual({ status: 'placed', reason: null });

    // Promotional stays closed, even with promotional consent.
    await superSql(sql`insert into contact_consents (organization_id, contact_id, purpose, granted, source) values (${org.orgId}, ${ct!.id}, 'promotional', true, 'customer')`);
    const promo = await makeRequest('promotional');
    await place(callRequests({ agentCalls: { dial } }), promo);
    expect(await status(promo)).toEqual({ status: 'skipped', reason: 'promotional_not_allowed' });

    // The rest of the queue survives such a row.
    await superSql(sql`update call_requests set status = 'scheduled', not_before = now() - interval '1 hour', updated_at = now() - interval '1 hour' where id = ${await makeRequest()}`);
    await expect(callRequests().sweepFollowUps(new Date())).resolves.toBeGreaterThanOrEqual(0);
    // A stuck contact request fails quietly: no /v1 call.failed event with a null job.
    await superSql(sql`insert into webhook_endpoints (organization_id, url, secret, events) values (${org.orgId}, 'https://example.test/hook', 'secret', array['call.failed'])`);
    await superSql(sql`update call_requests set status = 'placing', voice_session_id = null, updated_at = now() - interval '1 hour' where id = ${wired}`);
    await expect(callRequests().sweepStuckPlacing(new Date())).resolves.toBeGreaterThanOrEqual(1);
    expect(await status(wired)).toEqual({ status: 'failed', reason: 'internal_error' });
    expect(await superSql(sql`select 1 from webhook_deliveries where organization_id = ${org.orgId}`)).toHaveLength(0);
    await expect(callRequests().get({ ...actorOf(org), allowTranscript: false, allowRecording: false }, wired)).rejects.toMatchObject({ code: 'not_found' });
    expect((await api.request({ method: 'GET', url: '/hiring/activity', cookie: org.owner.cookie })).statusCode).toBe(200);
  });

  it('shows how a placed call ended: completed, or failed with the reason', async () => {
    clock = todayAtIst(10);
    const read = async (id: string) => JSON.parse((await v1(org, 'GET', `/v1/calls/${id}`)).body) as { status: string; reason: string | null };
    const mk = async () => requestAndPlace(org, (await person(org)).id);
    const a = await mk();
    expect(await read(a.id)).toMatchObject({ status: 'placed' });
    await endSession(a.voice_session_id!, 'ended', null);
    expect(await read(a.id)).toMatchObject({ status: 'completed' });
    const b = await mk();
    await endSession(b.voice_session_id!, 'failed', 'no_answer');
    expect(await read(b.id)).toMatchObject({ status: 'failed', reason: 'no_answer' });
    const c = await mk();
    await endSession(c.voice_session_id!, 'failed', 'callback_requested');
    expect(await read(c.id)).toMatchObject({ status: 'completed' });
  });
});

describe('platform controls', () => {
  let adminCookie: string;
  beforeAll(async () => {
    const res = await api.request({ method: 'POST', url: '/api/auth/sign-up/email', payload: { email: ADMIN_EMAIL, password: 'correct-horse-battery-staple', name: 'Admin', acceptedTerms: true } });
    expect(res.statusCode).toBe(200);
    const raw = res.headers['set-cookie'];
    adminCookie = (Array.isArray(raw) ? raw : [String(raw)]).map((c) => c.split(';')[0]).join('; ');
  });

  it('are invisible to anyone who is not a platform admin', async () => {
    expect((await api.request({ method: 'GET', url: '/admin/calls/blocks', cookie: org.owner.cookie })).statusCode).toBe(404);
    expect((await api.request({ method: 'POST', url: `/admin/calls/organizations/${org.orgId}/block`, cookie: org.owner.cookie, payload: { reason: 'x y z' } })).statusCode).toBe(404);
  });

  it('stop a company: no call goes out, /v1 answers 403, the data stays; and it can be turned back on', async () => {
    const victim = await setupOrg('gate-blocked');
    clock = todayAtIst(10);
    const p = await person(victim);
    const queued = JSON.parse((await v1(victim, 'POST', `/v1/jobs/${victim.jobId}/candidates/${p.id}/calls`)).body).id as string;

    const block = await api.request({ method: 'POST', url: `/admin/calls/organizations/${victim.orgId}/block`, cookie: adminCookie, payload: { reason: 'abuse complaints' } });
    expect(block.statusCode, block.body).toBe(200);
    const res = await v1(victim, 'POST', `/v1/jobs/${victim.jobId}/candidates/${p.id}/calls`);
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).message).toMatch(/stopped/);
    expect(JSON.parse((await api.request({ method: 'GET', url: `/jobs/${victim.jobId}/candidates/${p.id}/call-check`, cookie: victim.owner.cookie })).body).reason).toMatch(/stopped/);
    // The call already queued is not dialled, and nothing was deleted.
    await callRequests().place({ organizationId: victim.orgId, userId: victim.owner.userId, callRequestId: queued });
    const [row] = await superSql<{ status: string; reason: string }>(sql`select status, reason from call_requests where id = ${queued}`);
    expect(row).toEqual({ status: 'skipped', reason: 'calls_blocked' });
    expect((await v1(victim, 'GET', `/v1/jobs/${victim.jobId}/candidates`)).statusCode).toBe(200);
    const listed = JSON.parse((await api.request({ method: 'GET', url: '/admin/calls/blocks', cookie: adminCookie })).body);
    expect(listed.organizations.map((o: { id: string }) => o.id)).toContain(victim.orgId);

    expect((await api.request({ method: 'DELETE', url: `/admin/calls/organizations/${victim.orgId}/block`, cookie: adminCookie })).statusCode).toBe(200);
    expect((await v1(victim, 'POST', `/v1/jobs/${victim.jobId}/candidates/${p.id}/calls`)).statusCode).toBe(202);
    const audits = await superSql<{ event_type: string }>(sql`select event_type from audit_events where resource_id = ${victim.orgId} and event_type like 'platform.calls_%' order by created_at`);
    expect(audits.map((a) => a.event_type)).toEqual(['platform.calls_blocked', 'platform.calls_unblocked']);
  });

  it('block a number for every company, and unblock it', async () => {
    const add = await api.request({ method: 'POST', url: '/admin/calls/numbers', cookie: adminCookie, payload: { phone: '98765 77777', reason: 'complaint about our line' } });
    expect(add.statusCode, add.body).toBe(200);
    const gate = createCallGate({ database: api.built.database, hoursEnforced: false });
    expect(await gate.check(actorOf(org), { phone: '9876577777', purpose: 'service', consentedAt: new Date(), at: new Date() })).toMatchObject({ reason: 'platform_blocked_number' });
    expect((await api.request({ method: 'DELETE', url: '/admin/calls/numbers/%2B919876577777', cookie: adminCookie })).statusCode).toBe(200);
    expect(await gate.check(actorOf(org), { phone: '9876577777', purpose: 'service', consentedAt: new Date(), at: new Date() })).toEqual({ ok: true });
  });
});

describe('limits are counted under a lock', () => {
  it('ten parallel dials with a limit of three place exactly three', async () => {
    const o = await setupOrg('gate-race');
    await superSql(sql`insert into org_call_limits (organization_id, calls_per_day, max_concurrent) values (${o.orgId}, 50, 3) on conflict (organization_id) do update set max_concurrent = 3`);
    const people = await Promise.all(Array.from({ length: 10 }, () => person(o)));
    const voice = api.built.app.get(VOICE_SESSION_SERVICE);
    const results = await Promise.allSettled(
      people.map((p) => voice.startOutboundPhoneCall(actorOf(o), o.agentId, { jobId: o.jobId, candidateId: p.id, now: new Date() })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'call_limit_reached' });
  });

  it('stops counting a dial that crashed before the carrier answered', async () => {
    const o = await setupOrg('gate-orphan');
    await superSql(sql`insert into org_call_limits (organization_id, calls_per_day, max_concurrent) values (${o.orgId}, 50, 1) on conflict (organization_id) do update set max_concurrent = 1`);
    const voice = api.built.app.get(VOICE_SESSION_SERVICE);
    const dial = async () => voice.startOutboundPhoneCall(actorOf(o), o.agentId, { jobId: o.jobId, candidateId: (await person(o)).id, now: todayAtIst(10) });
    await dial();
    await expect(dial()).rejects.toMatchObject({ code: 'call_limit_reached' });
    await superSql(sql`update voice_sessions set external_conversation_id = null, started_at = now() - interval '2 days' where organization_id = ${o.orgId}`);
    await expect(dial()).resolves.toBeDefined();
  });

  it('wires the agent dial into the queue: the real app places an agent-to-contact request', async () => {
    const [ct] = await superSql<{ id: string }>(sql`
      insert into contacts (organization_id, name, phone) values (${org.orgId}, 'Wired person', '+919123400098') returning id`);
    await superSql(sql`insert into contact_consents (organization_id, contact_id, purpose, granted, source) values (${org.orgId}, ${ct!.id}, 'service', true, 'customer')`);
    const [r] = await superSql<{ id: string }>(sql`
      insert into call_requests (organization_id, agent_id, contact_id, purpose, source, status, requested_by_user_id)
      values (${org.orgId}, ${org.agentId}, ${ct!.id}, 'service', 'api', 'queued', ${org.owner.userId}) returning id`);
    await api.built.app.get<CallRequestsService>(CALL_REQUESTS_SERVICE).place({ organizationId: org.orgId, userId: org.owner.userId, callRequestId: r!.id });
    const [row] = await superSql<{ reason: string | null }>(sql`select reason from call_requests where id = ${r!.id}`);
    expect(row!.reason).not.toBe('agent_calls_unavailable');
  });

  it('use one India day everywhere', async () => {
    const [r] = await superSql<{ t: string }>(sql`select ${IST_DAY_START} as t`);
    expect(new Date(r!.t).getTime()).toBe(istMidnight(new Date()).getTime());
  });

  it('hold calls past the platform-wide cap instead of failing them', async () => {
    const [live] = await superSql<{ n: number }>(sql`select count(*)::int as n from voice_sessions where not is_test and ((status = 'pending' and created_at > now() - interval '10 minutes') or (status = 'active' and coalesce(started_at, created_at) > now() - interval '40 minutes'))`);
    const capped = await startApi({ ...VOICE_ENV, PLATFORM_MAX_CONCURRENT_CALLS: String(live!.n + 2) }, createStubVoiceSessionAdapter());
    try {
      const [a, b] = [await setupOrg('gate-cap-a', capped), await setupOrg('gate-cap-b', capped)];
      const voice = capped.built.app.get(VOICE_SESSION_SERVICE);
      const dial = async (o: Org) => voice.startOutboundPhoneCall(actorOf(o), o.agentId, { jobId: o.jobId, candidateId: (await person(o, capped)).id, now: todayAtIst(10) });
      await dial(a);
      await dial(b);
      await expect(dial(a)).rejects.toMatchObject({ code: 'call_limit_reached' });
      // Through the queue the third call waits for a free slot.
      clock = todayAtIst(10);
      const service = createCallRequestsService({ database: capped.built.database, voice, jobs: capped.built.app.get(JOBS_SERVICE), queue, now: () => clock });
      const p = await person(a, capped);
      const res = await capped.request({ method: 'POST', url: `/v1/jobs/${a.jobId}/candidates/${p.id}/calls`, headers: { authorization: `Bearer ${a.key}` } });
      const id = JSON.parse(res.body).id as string;
      await service.place({ organizationId: a.orgId, userId: a.owner.userId, callRequestId: id });
      const [row] = await superSql<{ status: string }>(sql`select status from call_requests where id = ${id}`);
      expect(row!.status).toBe('scheduled');
    } finally {
      await capped.close();
    }
  });
});

describe('ending a call', () => {
  it('hangs up at the carrier first, and only then closes the record', async () => {
    const o = await setupOrg('gate-hangup');
    const p = await person(o);
    const sessionRow = (await superSql<{ id: string }>(sql`
      insert into agent_sessions (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
      select ${o.orgId}, a.id, a.current_version_id, 'phone', ${o.owner.userId} from agents a where a.id = ${o.agentId}
      returning id`))[0]!.id;
    const vsId = (await superSql<{ id: string }>(sql`
      insert into voice_sessions (organization_id, session_id, provider, engine, status, job_id, candidate_id, external_conversation_id, provision_snapshot)
      values (${o.orgId}, ${sessionRow}, 'own_loop', 'own_loop_google_voice', 'active', ${o.jobId}, ${p.id}, 'carrier-call-1', '{"phoneProvider":"plivo"}'::jsonb)
      returning id`))[0]!.id;

    const hangUp = vi.fn(async () => {});
    const make = (h: { hangUp(callId: string, provider?: string | null): Promise<void> }) =>
      createVoiceSessionService(api.built.database, api.built.app.get(ENV), api.built.app.get(AUDIT_SERVICE), createStubVoiceSessionAdapter(), undefined, undefined, async () => {}, undefined, undefined, undefined, h);

    // A carrier that fails leaves the call open, with a message to try again.
    const failing = vi.fn(async () => { throw new Error('carrier down'); });
    await expect(make({ hangUp: failing }).endVoiceSession(actorOf(o), vsId)).rejects.toMatchObject({ code: 'service_unavailable' });
    expect((await superSql<{ status: string }>(sql`select status from voice_sessions where id = ${vsId}`))[0]!.status).toBe('active');

    await make({ hangUp }).endVoiceSession(actorOf(o), vsId);
    expect(hangUp).toHaveBeenCalledWith('carrier-call-1', 'plivo');
    expect((await superSql<{ status: string }>(sql`select status from voice_sessions where id = ${vsId}`))[0]!.status).toBe('ended');

    // Ending a call that already ended does not ring the carrier again.
    await make({ hangUp }).endVoiceSession(actorOf(o), vsId);
    expect(hangUp).toHaveBeenCalledTimes(1);
  });

  it('records a browser call that never connected as "didn\'t connect", not as a call that happened', async () => {
    const o = await setupOrg('gate-never-started');
    const p = await person(o);
    const sessionRow = (await superSql<{ id: string }>(sql`
      insert into agent_sessions (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
      select ${o.orgId}, a.id, a.current_version_id, 'phone', ${o.owner.userId} from agents a where a.id = ${o.agentId}
      returning id`))[0]!.id;
    const vsId = (await superSql<{ id: string }>(sql`
      insert into voice_sessions (organization_id, session_id, provider, engine, status, is_test, job_id, candidate_id, external_conversation_id)
      values (${o.orgId}, ${sessionRow}, 'own_loop', 'own_loop_google_voice', 'pending', true, ${o.jobId}, ${p.id}, 'test-never')
      returning id`))[0]!.id;
    const svc = createVoiceSessionService(api.built.database, api.built.app.get(ENV), api.built.app.get(AUDIT_SERVICE), createStubVoiceSessionAdapter());
    await svc.endVoiceSession(actorOf(o), vsId);
    const [row] = await superSql<{ status: string; failure_reason: string | null }>(sql`select status, failure_reason from voice_sessions where id = ${vsId}`);
    expect(row).toEqual({ status: 'failed', failure_reason: 'engine_error' });
  });
});

describe('calling again after our own fault', () => {
  it('rings once more after 30 minutes, whatever "call again" is set to, and no more', async () => {
    const o = await setupOrg('gate-engine');
    await superSql(sql`update organizations set call_again_times = 0 where id = ${o.orgId}`);
    clock = todayAtIst(10);
    const p = await person(o);
    const first = await requestAndPlace(o, p.id);
    await endSession(first.voice_session_id!, 'failed', 'engine_error');
    await createFollowUps({ database: api.built.database, queue, now: () => clock }).afterCallEnded(o.orgId, first.voice_session_id!);
    const [fu] = await superSql<{ id: string; follow_up_reason: string; attempt: number; not_before: string }>(sql`
      select id, follow_up_reason, attempt, not_before::text from call_requests where candidate_id = ${p.id} and source = 'follow_up'`);
    expect(fu).toMatchObject({ follow_up_reason: 'engine_error', attempt: 1 });
    expect(new Date(fu!.not_before).getTime()).toBe(clock.getTime() + 30 * MIN);

    // Placed, and broken again: not a third time.
    await callRequests().place({ organizationId: o.orgId, userId: o.owner.userId, callRequestId: fu!.id });
    const [second] = await superSql<{ voice_session_id: string | null }>(sql`select voice_session_id from call_requests where id = ${fu!.id}`);
    if (second?.voice_session_id) {
      await endSession(second.voice_session_id, 'failed', 'engine_error');
      await createFollowUps({ database: api.built.database, queue, now: () => clock }).afterCallEnded(o.orgId, second.voice_session_id);
    }
    const [n] = await superSql<{ n: number }>(sql`select count(*)::int as n from call_requests where candidate_id = ${p.id} and source = 'follow_up'`);
    expect(n!.n).toBe(1);
  });

  it('counts a "call me later" as answered on Home, and an engine error as not connected', async () => {
    const o = await setupOrg('gate-activity');
    clock = todayAtIst(10);
    const a = await requestAndPlace(o, (await person(o)).id);
    await endSession(a.voice_session_id!, 'failed', 'callback_requested');
    const b = await requestAndPlace(o, (await person(o)).id);
    await endSession(b.voice_session_id!, 'failed', 'engine_error');
    const body = JSON.parse((await api.request({ method: 'GET', url: '/hiring/activity', cookie: o.owner.cookie })).body) as { daily: { day: string; answered: number; notConnected: number }[] };
    const today = body.daily.at(-1)!;
    expect(today).toMatchObject({ answered: 1, notConnected: 1 });
  });
});

describe('no call reaches the phone supplier without the gate', () => {
  const SRC = join(__dirname, '..', 'src');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
    });
  const strip = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const DIAL = /\b(?:telephony!?|phone|line|plivo|exotel)\??\.placeCall\(|\badapter\.startOutboundPhoneCall\(/;

  it('dials only inside voice-session.service.ts, after the gate, or in an adapter that implements the dial', () => {
    const allowed = new Set(['providers/elevenlabs/voice-session.service.ts']);
    const offenders: string[] = [];
    for (const f of files(SRC)) {
      const rel = relative(SRC, f);
      const code = strip(readFileSync(f, 'utf8'));
      if (!DIAL.test(code)) continue;
      // The carriers' own code (their definitions) and the telephony index may mention it; every caller may not.
      if (rel.startsWith('telephony/') || rel.startsWith('providers/elevenlabs/adapter')) continue;
      // A caller of the dial is fine only when it asks the gate itself (the contacts' AgentCalls does).
      if (!allowed.has(rel) && !/\bgate\.check\(/.test(code)) offenders.push(rel);
    }
    expect(offenders, 'a new way to dial must go through the call gate (ADR-013); add it here only after it does').toEqual([]);
  });

  it('asks the gate before every dial in the voice service', () => {
    const code = strip(readFileSync(join(SRC, 'providers/elevenlabs/voice-session.service.ts'), 'utf8'));
    const start = code.indexOf('async startOutboundPhoneCall(actor, agentId, options)');
    const body = code.slice(start);
    // The request-time check and the one right before the dial.
    expect(body.indexOf('assertRealCallAllowed(')).toBeGreaterThan(-1);
    const before = body.indexOf('assertGateAllows(actor, candidateId, at)');
    expect(before).toBeGreaterThan(-1);
    for (const m of body.matchAll(new RegExp(DIAL.source, 'g'))) {
      expect(m.index!, 'a dial appears before the gate check').toBeGreaterThan(before);
    }
    expect(code).toMatch(/assertRealCallAllowed[\s\S]{0,1200}assertGateAllows\(actor, candidateId, at\)/);
    expect(code).toMatch(/gate\.check\(actor,/);
  });

  it('keeps a dial refused by the gate from reaching the carrier', async () => {
    const o = await setupOrg('gate-nodial');
    const p = await person(o);
    await superSql(sql`insert into suppressions (organization_id, phone, source) values (${o.orgId}, ${'+91' + p.phone}, 'added_by_team')`);
    const placeCall = vi.fn(async () => ({ provider: 'plivo' as const, from: '+910000000000', callId: 'c' }));
    const voice = createVoiceSessionService(api.built.database, api.built.app.get(ENV), api.built.app.get(AUDIT_SERVICE), createStubVoiceSessionAdapter(), undefined, { isConfigured: () => true, placeCall });
    await expect(voice.startOutboundPhoneCall(actorOf(o), o.agentId, { jobId: o.jobId, candidateId: p.id, now: todayAtIst(10) })).rejects.toMatchObject({ details: { reason: 'opted_out' } });
    expect(placeCall).not.toHaveBeenCalled();
  });
});
