/**
 * Own-loop call recordings: apps/voice uploads one compact file when a call ends; the API stores
 * it under the call's organization and serves it through the same permission as the provider's
 * recordings. Off by VOICE_RECORDING_ENABLED, gone with the person it belongs to.
 */

import 'reflect-metadata';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { maxRecordingBytes } from '../src/providers/own-loop/recordings.js';
import {
  acceptInvitation,
  createOrganization,
  inviteAndCaptureToken,
  registerUser,
  startApi,
  type ApiHarness,
  type TestActor,
} from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';

const TOKEN = 'internal-voice-token-for-tests-0123456789';
const storageRoot = mkdtempSync(join(tmpdir(), 'hrvoice-rec-'));
// An MPEG frame header is enough: the API stores bytes, it does not decode them.
const MP3 = Buffer.from([0xff, 0xfb, 0x90, 0x00, ...Array.from({ length: 400 }, (_, i) => i % 251)]);

let api: ApiHarness;
let off: ApiHarness;

beforeAll(async () => {
  const env = {
    ELEVENLABS_ENABLED: 'true',
    ELEVENLABS_API_KEY: 'stub',
    ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
    VOICE_OWN_LOOP_ENABLED: 'true',
    VOICE_INTERNAL_TOKEN: TOKEN,
    STORAGE_ROOT: storageRoot,
  };
  api = await startApi(env, createStubVoiceSessionAdapter());
  off = await startApi({ ...env, VOICE_RECORDING_ENABLED: 'false' }, createStubVoiceSessionAdapter());
}, 180_000);

afterAll(async () => {
  await api?.close();
  await off?.close();
});

interface Call {
  owner: TestActor;
  orgId: string;
  agentId: string;
  vsId: string;
  callId: string;
}

/** An organization with a published agent and a live own-loop session. */
async function ownLoopCall(harness: ApiHarness): Promise<Call> {
  const owner = await registerUser(harness, 'rec');
  const orgId = await createOrganization(harness, owner, `rec-org-${Math.floor(Math.random() * 1e6)}`);
  const agentRes = await harness.request({
    method: 'POST',
    url: '/agents',
    cookie: owner.cookie,
    payload: { name: 'Screen', purpose: 'Screen candidates', description: 'recording test' },
  });
  const { id: agentId, versionId } = JSON.parse(agentRes.body) as { id: string; versionId: string };
  await harness.request({ method: 'POST', url: `/agents/${agentId}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} });
  const start = await harness.request({ method: 'POST', url: `/agents/${agentId}/voice-sessions`, cookie: owner.cookie, payload: {} });
  const vsId = (JSON.parse(start.body) as { voiceSessionId: string }).voiceSessionId;
  const callId = `exo${Math.floor(Math.random() * 1e12)}`;
  const su = superDatabase();
  await su.db.execute(sql`
    update voice_sessions set provider = 'own_loop', engine = 'own_loop_sarvam_voice', status = 'active',
      external_conversation_id = ${callId},
      provision_snapshot = ${JSON.stringify({ screeningLanguage: 'en', agentPrompt: 'p', firstMessage: 'hi', evaluationCriteria: [] })}::jsonb
    where id = ${vsId}`);
  await su.close();
  return { owner, orgId, agentId, vsId, callId };
}

const upload = (harness: ApiHarness, callId: string, over: Record<string, unknown> = {}, headers: Record<string, string> = { 'x-voice-token': TOKEN }) =>
  harness.request({
    method: 'POST',
    url: `/internal/voice/calls/${callId}/recording`,
    headers,
    payload: { contentType: 'audio/mpeg', audioBase64: MP3.toString('base64'), ...over },
  });

const status = (harness: ApiHarness, c: Call, cookie = c.owner.cookie) =>
  harness.request({ method: 'GET', url: `/agents/${c.agentId}/voice-sessions/${c.vsId}/recording-status`, cookie });
const play = (harness: ApiHarness, c: Call, cookie = c.owner.cookie) =>
  harness.request({ method: 'GET', url: `/agents/${c.agentId}/voice-sessions/${c.vsId}/recording`, cookie });

describe('the plan', () => {
  it('tells apps/voice to record, unless VOICE_RECORDING_ENABLED is false', async () => {
    const on = await ownLoopCall(api);
    const planOn = await api.request({ method: 'GET', url: `/internal/voice/calls/${on.callId}`, headers: { 'x-voice-token': TOKEN } });
    expect(JSON.parse(planOn.body).record).toBe(true);
    const none = await ownLoopCall(off);
    const planOff = await off.request({ method: 'GET', url: `/internal/voice/calls/${none.callId}`, headers: { 'x-voice-token': TOKEN } });
    expect(JSON.parse(planOff.body).record).toBe(false);
  });
});

describe('uploading and playing a recording', () => {
  it('needs the shared secret', async () => {
    const c = await ownLoopCall(api);
    expect((await upload(api, c.callId, {}, {})).statusCode).toBe(404);
    expect((await upload(api, c.callId, {}, { 'x-voice-token': 'wrong' })).statusCode).toBe(404);
    expect(JSON.parse((await status(api, c)).body)).toEqual({ available: false });
  });

  it('stores the audio, says so, and plays it back with its content type', async () => {
    const c = await ownLoopCall(api);
    expect((await upload(api, c.callId)).statusCode).toBe(201);
    expect(JSON.parse((await status(api, c)).body)).toEqual({ available: true });
    const audio = await play(api, c);
    expect(audio.statusCode).toBe(200);
    expect(String(audio.headers['content-type'])).toMatch(/^audio\/mpeg/);
    expect(Buffer.from(audio.rawPayload).equals(MP3)).toBe(true);
    // The row says where it is and how big; the file sits under the organization.
    const su = superDatabase();
    const [row] = await su.db.execute<{ recording_key: string; recording_bytes: number; recording_content_type: string }>(
      sql`select recording_key, recording_bytes, recording_content_type from voice_sessions where id = ${c.vsId}`,
    );
    await su.close();
    expect(row).toMatchObject({ recording_key: `recordings/${c.vsId}.mp3`, recording_bytes: MP3.length, recording_content_type: 'audio/mpeg' });
    expect(existsSync(join(storageRoot, c.orgId, row!.recording_key))).toBe(true);
  });

  it('refuses audio that is the wrong type, empty, or too big for a call this long', async () => {
    const c = await ownLoopCall(api);
    expect((await upload(api, c.callId, { contentType: 'text/plain' })).statusCode).toBe(422);
    expect((await upload(api, c.callId, { audioBase64: '' })).statusCode).toBe(422);
    const big = Buffer.alloc(maxRecordingBytes(360) + 1, 1).toString('base64');
    expect((await upload(api, c.callId, { audioBase64: big })).statusCode).toBeGreaterThanOrEqual(400);
    expect(JSON.parse((await status(api, c)).body)).toEqual({ available: false });
  });

  it('keeps nothing while recording is off', async () => {
    const c = await ownLoopCall(off);
    expect((await upload(off, c.callId)).statusCode).toBeLessThan(300);
    expect(JSON.parse((await status(off, c)).body)).toEqual({ available: false });
    expect((await play(off, c)).statusCode).toBe(404);
  });

  it('plays only for people with calls.read_recording, only in their own organization', async () => {
    const c = await ownLoopCall(api);
    await upload(api, c.callId);
    const analyst = await registerUser(api, 'rec-analyst');
    const token = await inviteAndCaptureToken(api, c.owner, analyst.email, 'analyst');
    expect([200, 201]).toContain((await acceptInvitation(api, analyst, token)).statusCode);
    expect((await play(api, c, analyst.cookie)).statusCode).toBe(403);
    // Someone from another organization can't reach it by id.
    const other = await ownLoopCall(api);
    expect((await play(api, c, other.owner.cookie)).statusCode).toBe(404);
    expect((await api.request({ method: 'GET', url: `/agents/${c.agentId}/voice-sessions/${c.vsId}/recording` })).statusCode).toBe(401);
  });
});

describe('a deleted person takes their recordings with them', () => {
  it('removes the audio from storage and the row when the candidate is deleted', async () => {
    const c = await ownLoopCall(api);
    const job = JSON.parse((await api.request({ method: 'POST', url: '/jobs', cookie: c.owner.cookie, payload: { title: 'Cashier', description: 'Cashier role.' } })).body) as { id: string };
    const cand = JSON.parse(
      (await api.request({ method: 'POST', url: '/candidates', cookie: c.owner.cookie, payload: { jobId: job.id, fullName: 'Rec Person', phone: '9811119999', countryCode: '+91' } })).body,
    ) as { id: string };
    const su = superDatabase();
    await su.db.execute(sql`update voice_sessions set job_id = ${job.id}, candidate_id = ${cand.id} where id = ${c.vsId}`);
    await su.close();
    await upload(api, c.callId);
    const file = join(storageRoot, c.orgId, `recordings/${c.vsId}.mp3`);
    expect(existsSync(file)).toBe(true);

    const del = await api.request({ method: 'DELETE', url: `/candidates/${cand.id}`, cookie: c.owner.cookie });
    expect(del.statusCode).toBeLessThan(300);
    expect(existsSync(file)).toBe(false);
    expect(JSON.parse((await status(api, c)).body)).toEqual({ available: false });
    expect((await play(api, c)).statusCode).toBe(404);
  });
});
