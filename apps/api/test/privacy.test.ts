/**
 * Privacy and accounts: erasing a person and a workspace's files, the person's export, the results file,
 * the retention sweep, sign-up terms, the access-level list, product access and the client error report.
 */

import 'reflect-metadata';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from '@platform/db';

import { createLocalObjectStorage } from '../src/knowledge/local-object-storage.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { createRecordingStore } from '../src/providers/own-loop/recordings.js';
import { sweepRetention } from '../src/privacy/erase.js';
import { csvCell } from '../src/privacy/export.js';
import { scrubPersonalData } from '../src/privacy/privacy.controller.js';
import { signRecordingLink, verifyRecordingLink } from '../src/privacy/recording-link.js';
import { LOGGER } from '../src/tokens.js';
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
import { appDatabase, superDatabase } from './setup/fixtures.js';

const TOKEN = 'internal-voice-token-for-tests-0123456789';
const storageRoot = mkdtempSync(join(tmpdir(), 'hrvoice-privacy-'));
const MP3 = Buffer.from([0xff, 0xfb, 0x90, 0x00, ...Array.from({ length: 400 }, (_, i) => i % 251)]);

let api: ApiHarness;

beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'stub',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      VOICE_OWN_LOOP_ENABLED: 'true',
      VOICE_INTERNAL_TOKEN: TOKEN,
      STORAGE_ROOT: storageRoot,
    },
    createStubVoiceSessionAdapter(),
  );
}, 180_000);

afterAll(async () => {
  await api?.close();
});

async function su<T>(run: (db: ReturnType<typeof superDatabase>['db']) => Promise<T>): Promise<T> {
  const database = superDatabase();
  try {
    return await run(database.db);
  } finally {
    await database.close();
  }
}

interface Call {
  owner: TestActor;
  orgId: string;
  jobId: string;
  candidateId: string;
  phone: string;
  vsId: string;
  file: string;
}

/** A workspace with a person who was called: audio stored, transcript, answers, fit, a webhook copy and a cost row. */
async function calledPerson(): Promise<Call> {
  const owner = await registerUser(api, 'priv');
  const orgId = await createOrganization(api, owner, `priv-org-${Math.floor(Math.random() * 1e6)}`);
  const agent = JSON.parse(
    (await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Screen', purpose: 'Screen candidates', description: 'privacy test' } })).body,
  ) as { id: string; versionId: string };
  await api.request({ method: 'POST', url: `/agents/${agent.id}/versions/${agent.versionId}/publish`, cookie: owner.cookie, payload: {} });
  const start = await api.request({ method: 'POST', url: `/agents/${agent.id}/voice-sessions`, cookie: owner.cookie, payload: {} });
  const vsId = (JSON.parse(start.body) as { voiceSessionId: string }).voiceSessionId;
  const callId = `exo${Math.floor(Math.random() * 1e12)}`;
  const { jobId, candidateId, phone } = await callableCandidate(api, owner);
  await su((db) =>
    db.execute(sql`
      update voice_sessions set provider = 'own_loop', engine = 'own_loop_sarvam_voice', status = 'active',
        external_conversation_id = ${callId}, job_id = ${jobId}, candidate_id = ${candidateId},
        provision_snapshot = ${JSON.stringify({ screeningLanguage: 'en', agentPrompt: 'Call Asha Rao about the Picker job', firstMessage: 'Hello Asha', evaluationCriteria: [{ id: 'q1', label: 'Notice period' }] })}::jsonb
      where id = ${vsId}`),
  );
  const up = await api.request({
    method: 'POST',
    url: `/internal/voice/calls/${callId}/recording`,
    headers: { 'x-voice-token': TOKEN },
    payload: { contentType: 'audio/mpeg', audioBase64: MP3.toString('base64') },
  });
  expect(up.statusCode).toBe(201);
  await su(async (db) => {
    await db.execute(sql`
      update voice_sessions set status = 'ended', ended_at = now(), duration_seconds = 90,
        transcript = ${JSON.stringify([{ role: 'user', message: 'I can join in 30 days' }])}::jsonb,
        summary = 'Asha can join in 30 days', structured_answers = ${JSON.stringify({ q1: { value: '30 days' } })}::jsonb,
        fit = ${JSON.stringify({ overall: 'meets_all', items: [], flags: [] })}::jsonb,
        results = ${JSON.stringify({ fields: { x: 1 } })}::jsonb, outcome = 'interested'
      where id = ${vsId}`);
    await db.execute(sql`
      insert into call_cost_ledger (organization_id, voice_session_id, channel, outcome, connected_seconds, total_cost)
      values (${orgId}, ${vsId}, 'phone', 'completed', 90, 3.5)`);
    const [endpoint] = await db.execute<{ id: string }>(sql`
      insert into webhook_endpoints (organization_id, url, secret, events)
      values (${orgId}, 'https://example.test/hook', 'secret', ARRAY['call.completed']) returning id`);
    await db.execute(sql`
      insert into webhook_deliveries (organization_id, endpoint_id, event, payload)
      values (${orgId}, ${endpoint!.id}, 'call.completed',
              ${JSON.stringify({ id: 'evt_1', type: 'call.completed', data: { callId: vsId, candidateId, result: { summary: 'Asha can join in 30 days' } } })}::jsonb)`);
  });
  return { owner, orgId, jobId, candidateId, phone, vsId, file: join(storageRoot, orgId, `recordings/${vsId}.mp3`) };
}

describe('erasing a person', () => {
  it('removes the audio, transcript, summary, answers, fit, webhook copy and contact, and keeps money and the do-not-call number', async () => {
    const c = await calledPerson();
    const [before] = await su((db) => db.execute<{ contact_id: string | null }>(sql`select contact_id from candidates where id = ${c.candidateId}`));
    expect(before?.contact_id).toBeTruthy();
    await su((db) => db.execute(sql`insert into suppressions (organization_id, phone, source) values (${c.orgId}, ${'+91' + c.phone}, 'asked_on_call')`));
    expect(existsSync(c.file)).toBe(true);

    const del = await api.request({ method: 'DELETE', url: `/candidates/${c.candidateId}`, cookie: c.owner.cookie });
    expect(del.statusCode).toBe(200);

    expect(existsSync(c.file)).toBe(false);
    const [row] = await su((db) =>
      db.execute<Record<string, unknown>>(sql`
        select transcript, summary, structured_answers, fit, results, outcome, candidate_id, contact_id, recording_key,
               provision_snapshot->>'agentPrompt' as prompt, provision_snapshot->>'firstMessage' as greeting,
               provision_snapshot->>'screeningLanguage' as language
        from voice_sessions where id = ${c.vsId}`),
    );
    expect(row).toMatchObject({
      transcript: null, summary: null, structured_answers: null, fit: null, results: null, outcome: null,
      candidate_id: null, contact_id: null, recording_key: null, prompt: null, greeting: null, language: 'en',
    });
    const left = await su(async (db) => ({
      candidate: await db.execute(sql`select 1 from candidates where id = ${c.candidateId}`),
      contact: await db.execute(sql`select 1 from contacts where id = ${before!.contact_id}`),
      webhook: await db.execute(sql`select 1 from webhook_deliveries where organization_id = ${c.orgId}`),
      ledger: await db.execute(sql`select total_cost from call_cost_ledger where voice_session_id = ${c.vsId}`),
      suppressed: await db.execute(sql`select 1 from suppressions where organization_id = ${c.orgId} and phone = ${'+91' + c.phone}`),
    }));
    expect(left.candidate).toHaveLength(0);
    expect(left.contact).toHaveLength(0);
    expect(left.webhook).toHaveLength(0);
    expect(left.ledger).toHaveLength(1);
    expect(left.suppressed).toHaveLength(1);
  });

  it('keeps the contact when the same person is on another job', async () => {
    const c = await calledPerson();
    const other = await callableCandidate(api, c.owner, { phone: c.phone });
    const [a] = await su((db) => db.execute<{ contact_id: string }>(sql`select contact_id from candidates where id = ${c.candidateId}`));
    const [b] = await su((db) => db.execute<{ contact_id: string }>(sql`select contact_id from candidates where id = ${other.candidateId}`));
    expect(a!.contact_id).toBe(b!.contact_id);

    expect((await api.request({ method: 'DELETE', url: `/candidates/${c.candidateId}`, cookie: c.owner.cookie })).statusCode).toBe(200);
    const kept = await su((db) => db.execute(sql`select 1 from contacts where id = ${a!.contact_id}`));
    expect(kept).toHaveLength(1);
  });

  it('refuses, removes nothing, and can be run again when a recording cannot be deleted', async () => {
    const c = await calledPerson();
    // A folder where the file was: the delete fails the way a storage outage would.
    rmSync(c.file);
    mkdirSync(c.file);
    writeFileSync(join(c.file, 'stuck'), 'x');

    const first = await api.request({ method: 'DELETE', url: `/candidates/${c.candidateId}`, cookie: c.owner.cookie });
    expect(first.statusCode).toBe(503);
    expect(JSON.parse(first.body).message ?? first.body).toMatch(/could not be deleted/);
    const still = await su(async (db) => ({
      candidate: await db.execute(sql`select 1 from candidates where id = ${c.candidateId}`),
      session: await db.execute<{ transcript: unknown; recording_key: string | null }>(sql`select transcript, recording_key from voice_sessions where id = ${c.vsId}`),
    }));
    expect(still.candidate).toHaveLength(1);
    expect(still.session[0]!.transcript).not.toBeNull();
    expect(still.session[0]!.recording_key).toBe(`recordings/${c.vsId}.mp3`);

    rmSync(c.file, { recursive: true });
    expect((await api.request({ method: 'DELETE', url: `/candidates/${c.candidateId}`, cookie: c.owner.cookie })).statusCode).toBe(200);
    const gone = await su((db) => db.execute(sql`select 1 from candidates where id = ${c.candidateId}`));
    expect(gone).toHaveLength(0);
  });
});

describe('closing a workspace', () => {
  it('deletes every stored recording first, and does not close while one remains', async () => {
    const c = await calledPerson();
    rmSync(c.file);
    mkdirSync(c.file);
    writeFileSync(join(c.file, 'stuck'), 'x');
    const refused = await api.request({ method: 'DELETE', url: '/organization', cookie: c.owner.cookie });
    expect(refused.statusCode).toBe(503);
    expect(await su((db) => db.execute(sql`select 1 from organizations where id = ${c.orgId}`))).toHaveLength(1);

    rmSync(c.file, { recursive: true });
    writeFileSync(c.file, MP3);
    const closed = await api.request({ method: 'DELETE', url: '/organization', cookie: c.owner.cookie });
    expect(closed.statusCode).toBe(200);
    expect(existsSync(c.file)).toBe(false);
    expect(await su((db) => db.execute(sql`select 1 from organizations where id = ${c.orgId}`))).toHaveLength(0);
  });
});

describe("a person's export and a job's results file", () => {
  it('carries every call with transcript, answers, summary, fit and a short-lived recording link', async () => {
    const c = await calledPerson();
    const res = await api.request({ method: 'GET', url: `/candidates/${c.candidateId}/export`, cookie: c.owner.cookie });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { candidate: { id: string }; calls: { id: string; transcript: unknown; summary: string; answers: Record<string, string>; fit: { overall: string }; recording: { url: string } | null }[] };
    expect(body.candidate.id).toBe(c.candidateId);
    expect(body.calls).toHaveLength(1);
    const call = body.calls[0]!;
    expect(call.summary).toBe('Asha can join in 30 days');
    expect(call.answers).toEqual({ 'Notice period': '30 days' });
    expect(call.fit.overall).toBe('meets_all');
    expect(JSON.stringify(call.transcript)).toContain('30 days');
    expect(call.recording).not.toBeNull();

    // The link plays without signing in; a changed link does not.
    const url = new URL(call.recording!.url);
    const played = await api.request({ method: 'GET', url: url.pathname + url.search });
    expect(played.statusCode).toBe(200);
    expect(Buffer.from(played.rawPayload).equals(MP3)).toBe(true);
    const forged = await api.request({ method: 'GET', url: `${url.pathname}?exp=${Number(url.searchParams.get('exp')) + 600}&sig=${url.searchParams.get('sig')}` });
    expect(forged.statusCode).toBe(404);
  });

  it('signs links that expire', () => {
    const now = new Date('2026-12-22T10:00:00Z');
    const { url } = signRecordingLink('s'.repeat(32), 'http://x', 'org', 'vs', now);
    const q = new URL(url).searchParams;
    const [exp, sig] = [Number(q.get('exp')), q.get('sig')!];
    expect(verifyRecordingLink('s'.repeat(32), 'org', 'vs', exp, sig, now)).toBe(true);
    expect(verifyRecordingLink('s'.repeat(32), 'org', 'vs', exp, sig, new Date(now.getTime() + 16 * 60_000))).toBe(false);
    expect(verifyRecordingLink('s'.repeat(32), 'org', 'other', exp, sig, now)).toBe(false);
  });

  it('downloads a job as a spreadsheet file: name, mobile, last call, fit, decision, each answer', async () => {
    const c = await calledPerson();
    await api.request({ method: 'PATCH', url: `/candidates/${c.candidateId}`, cookie: c.owner.cookie, payload: { fullName: "=HYPERLINK(\"http://evil\",\"x\")" } });
    const res = await api.request({ method: 'GET', url: `/jobs/${c.jobId}/results.csv`, cookie: c.owner.cookie });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['content-type'])).toMatch(/^text\/csv/);
    expect(String(res.headers['content-disposition'])).toMatch(/attachment; filename="results-.*\.csv"/);
    const lines = res.body.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Name,Mobile,Call,Fit,Decision,Notice period');
    // The name is not read as a formula, and the quote marks inside it are doubled.
    expect(lines[1]).toBe(`"'=HYPERLINK(""http://evil"",""x"")",${c.phone},Completed,Meets all,No decision yet,30 days`);
  });

  it('needs the export permission and the right job', async () => {
    const c = await calledPerson();
    expect((await api.request({ method: 'GET', url: `/jobs/${c.jobId}/results.csv` })).statusCode).toBe(401);
    const stranger = await calledPerson();
    const other = await api.request({ method: 'GET', url: `/jobs/${c.jobId}/results.csv`, cookie: stranger.owner.cookie });
    expect(other.body).toContain('not_found');
    expect(other.statusCode).toBe(404);
  });

  it('makes a cell safe for a spreadsheet', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('+91 98765 43210')).toBe('+91 98765 43210');
    expect(csvCell('+1+cmd()')).toBe("'+1+cmd()");
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell('plain')).toBe('plain');
  });
});

describe('keeping recordings for a set time', () => {
  it('keeps everything until a workspace sets a period, then erases audio and transcript past it', async () => {
    const c = await calledPerson();
    const database = appDatabase();
    const recordings = createRecordingStore(
      database,
      { VOICE_RECORDING_ENABLED: true, VOICE_MAX_CALL_SECONDS: 480 },
      createLocalObjectStorage(storageRoot),
    );
    const in40Days = new Date(Date.now() + 40 * 86_400_000);

    // Nothing set: nothing is erased, however old.
    await sweepRetention({ database, recordings }, in40Days);
    expect(existsSync(c.file)).toBe(true);

    const set = await api.request({ method: 'PUT', url: '/organization/settings', cookie: c.owner.cookie, payload: { recordingsKeptDays: 30 } });
    expect(set.statusCode).toBe(200);
    expect(JSON.parse(set.body).recordingsKeptDays).toBe(30);

    // 29 days in: still kept. 40 days in: gone, and the transcript with it; the summary and answers stay.
    await sweepRetention({ database, recordings }, new Date(Date.now() + 29 * 86_400_000));
    expect(existsSync(c.file)).toBe(true);
    await sweepRetention({ database, recordings }, in40Days);
    expect(existsSync(c.file)).toBe(false);
    const [row] = await su((db) =>
      db.execute<{ transcript: unknown; recording_key: string | null; summary: string | null }>(sql`select transcript, recording_key, summary from voice_sessions where id = ${c.vsId}`),
    );
    expect(row).toMatchObject({ transcript: null, recording_key: null, summary: 'Asha can join in 30 days' });

    // Empty again keeps everything from then on; a bad value is refused.
    expect((await api.request({ method: 'PUT', url: '/organization/settings', cookie: c.owner.cookie, payload: { recordingsKeptDays: 0 } })).statusCode).toBe(422);
    const cleared = await api.request({ method: 'PUT', url: '/organization/settings', cookie: c.owner.cookie, payload: { recordingsKeptDays: null } });
    expect(JSON.parse(cleared.body).recordingsKeptDays).toBeNull();
    await database.close();
  });

  it('keeps a transcript whose recording could not be deleted, for the next run', async () => {
    const c = await calledPerson();
    const database = appDatabase();
    const recordings = createRecordingStore(database, { VOICE_RECORDING_ENABLED: true, VOICE_MAX_CALL_SECONDS: 480 }, createLocalObjectStorage(storageRoot));
    await api.request({ method: 'PUT', url: '/organization/settings', cookie: c.owner.cookie, payload: { recordingsKeptDays: 1 } });
    rmSync(c.file);
    mkdirSync(c.file);
    writeFileSync(join(c.file, 'stuck'), 'x');
    const warn = vi.fn();
    await sweepRetention({ database, recordings }, new Date(Date.now() + 5 * 86_400_000), { warn });
    expect(warn).toHaveBeenCalled();
    const [row] = await su((db) => db.execute<{ transcript: unknown }>(sql`select transcript from voice_sessions where id = ${c.vsId}`));
    expect(row!.transcript).not.toBeNull();
    await database.close();
  });
});

describe('sign-up terms', () => {
  it('refuses a sign-up that did not accept, and stores when and which version for one that did', async () => {
    const email = `terms-${Math.floor(Math.random() * 1e9)}@example.test`;
    const no = await api.request({ method: 'POST', url: '/api/auth/sign-up/email', payload: { email, password: 'correct-horse-battery-staple', name: 'No Terms' } });
    expect(no.statusCode).toBe(400);
    expect(no.body).toMatch(/Terms and Privacy Policy/);
    const falsy = await api.request({ method: 'POST', url: '/api/auth/sign-up/email', payload: { email, password: 'correct-horse-battery-staple', name: 'No Terms', acceptedTerms: 'yes' } });
    expect(falsy.statusCode).toBe(400);
    expect(await su((db) => db.execute(sql`select 1 from users where email = ${email}`))).toHaveLength(0);

    const yes = await api.request({ method: 'POST', url: '/api/auth/sign-up/email', payload: { email, password: 'correct-horse-battery-staple', name: 'Terms', acceptedTerms: true } });
    expect(yes.statusCode).toBe(200);
    const [user] = await su((db) => db.execute<{ terms_accepted_at: Date; terms_version: string }>(sql`select terms_accepted_at, terms_version from users where email = ${email}`));
    expect(user!.terms_version).toBe('2026-12-22');
    expect(Math.abs(Date.now() - new Date(user!.terms_accepted_at).getTime())).toBeLessThan(60_000);
  });

  it('asks the same of a new person who joins by invitation', async () => {
    const owner = await registerUser(api, 'terms-owner');
    await createOrganization(api, owner, `terms-org-${Math.floor(Math.random() * 1e6)}`);
    const email = `invited-${Math.floor(Math.random() * 1e9)}@example.test`;
    const token = await inviteAndCaptureToken(api, owner, email, 'recruiter');
    const refused = await api.request({ method: 'POST', url: '/invitations/accept-new', payload: { token, name: 'Nia', password: 'a-good-password-1' } });
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toMatch(/Terms and Privacy Policy/);
    expect(await su((db) => db.execute(sql`select 1 from users where email = ${email}`))).toHaveLength(0);

    const ok = await api.request({ method: 'POST', url: '/invitations/accept-new', payload: { token, name: 'Nia', password: 'a-good-password-1', acceptedTerms: true } });
    expect(ok.statusCode).toBeLessThan(300);
    const [user] = await su((db) => db.execute<{ terms_accepted_at: Date | null; terms_version: string | null }>(sql`select terms_accepted_at, terms_version from users where email = ${email}`));
    expect(user!.terms_accepted_at).not.toBeNull();
    expect(user!.terms_version).toBe('2026-12-22');
  });
});

describe('access levels', () => {
  it('lists the permissions each level holds', async () => {
    const owner = await registerUser(api, 'roles');
    await createOrganization(api, owner, `roles-org-${Math.floor(Math.random() * 1e6)}`);
    const res = await api.request({ method: 'GET', url: '/roles', cookie: owner.cookie });
    expect(res.statusCode).toBe(200);
    const roles = (JSON.parse(res.body) as { roles: { key: string; permissions: string[] }[] }).roles;
    const byKey = Object.fromEntries(roles.map((r) => [r.key, r.permissions]));
    expect(byKey['owner']).toContain('organization.delete');
    expect(byKey['recruiter']).toContain('candidates.read');
    expect(byKey['recruiter']).not.toContain('organization.delete');
    expect(byKey['viewer']).not.toContain('candidates.export');
    expect(roles.every((r) => Array.isArray(r.permissions))).toBe(true);
  });
});

describe('product access', () => {
  it('refuses the receptionist to a member whose products leave it out', async () => {
    const owner = await registerUser(api, 'prod-owner');
    await createOrganization(api, owner, `prod-org-${Math.floor(Math.random() * 1e6)}`);
    const member = await registerUser(api, 'prod-member');
    expect((await acceptInvitation(api, member, await inviteAndCaptureToken(api, owner, member.email, 'agent_manager'))).statusCode).toBeLessThan(300);
    const list = JSON.parse((await api.request({ method: 'GET', url: '/organization/members', cookie: owner.cookie })).body) as { members: { membershipId: string; email: string }[] };
    const membershipId = list.members.find((m) => m.email === member.email)!.membershipId;
    const setProducts = (products: string[]) =>
      api.request({ method: 'PATCH', url: `/organization/members/${membershipId}/products`, cookie: owner.cookie, payload: { products } });

    expect((await setProducts(['hrvoice'])).statusCode).toBe(200);
    const denied = await api.request({ method: 'GET', url: '/receptionist', cookie: member.cookie });
    expect(denied.statusCode).toBe(403);
    expect(denied.body).toMatch(/does not include this product/);
    // Their own product still works, and the owner holds every product.
    expect((await api.request({ method: 'GET', url: '/jobs', cookie: member.cookie })).statusCode).toBe(200);
    expect((await api.request({ method: 'GET', url: '/receptionist', cookie: owner.cookie })).statusCode).toBe(200);

    expect((await setProducts(['hrvoice', 'receptionvoice'])).statusCode).toBe(200);
    expect((await api.request({ method: 'GET', url: '/receptionist', cookie: member.cookie })).statusCode).toBe(200);
  });
});

describe('POST /client-errors', () => {
  it('logs a broken screen with no sign-in, drops emails and numbers, and refuses anything else in the body', async () => {
    const logger = api.built.app.get(LOGGER) as { error: (...a: unknown[]) => void };
    const spy = vi.spyOn(logger, 'error');
    const res = await api.request({
      method: 'POST',
      url: '/client-errors',
      payload: { message: 'Cannot read x for asha@example.com on +91 98765 43210', path: '/jobs/abc?email=asha@example.com', digest: 'd1' },
    });
    expect(res.statusCode).toBe(204);
    const [fields, message] = spy.mock.calls.find((call) => call[1] === 'client.error')! as [{ clientError: Record<string, string> }, string];
    expect(message).toBe('client.error');
    expect(fields.clientError['message']).toBe('Cannot read x for [email] on [number]');
    expect(fields.clientError['path']).toBe('/jobs/abc');
    spy.mockRestore();

    expect((await api.request({ method: 'POST', url: '/client-errors', payload: { message: 'x', userEmail: 'a@b.co' } })).statusCode).toBe(422);
    expect((await api.request({ method: 'POST', url: '/client-errors', payload: { message: 'x'.repeat(501) } })).statusCode).toBe(422);
    expect((await api.request({ method: 'POST', url: '/client-errors', payload: {} })).statusCode).toBe(422);
  });

  it('is rate limited', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      codes.push((await api.request({ method: 'POST', url: '/client-errors', payload: { message: `loop ${i}` }, remoteAddress: '10.9.9.9' })).statusCode);
    }
    expect(codes.slice(0, 20).every((c) => c === 204)).toBe(true);
    expect(codes.slice(20)).toContain(429);
  });

  it('scrubs what it logs', () => {
    expect(scrubPersonalData('mail me at a.b@c.example now')).toBe('mail me at [email] now');
    expect(scrubPersonalData('call 098765 43210 or 9876543210')).toBe('call [number] or [number]');
  });
});
