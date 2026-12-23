/**
 * A saved call's results go on the job queue (so a restart cannot lose them), are worked out for any subject,
 * and running the job twice changes nothing: one call-ended event, the same saved fields.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from '@platform/db';

import type { Env } from '../src/config.js';
import type { CallResultJob } from '../src/jobs/queue.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { ENV } from '../src/tokens.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

const found = vi.hoisted(() => ({ calls: 0, asked: true }));
vi.mock('../src/calls/results.js', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  extractCallResults: async () => {
    found.calls++;
    return { fields: { address_ok: true }, outcome: 'confirmed', summary: 'They confirmed.', askedForPerson: found.asked };
  },
}));

let api: ApiHarness;
beforeAll(async () => {
  api = await startApi({ ELEVENLABS_ENABLED: 'true', ELEVENLABS_API_KEY: 'stub', ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx', VOICE_OWN_LOOP_ENABLED: 'true', VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789' }, createStubVoiceSessionAdapter());
}, 120_000);
afterAll(async () => {
  await api?.close();
});

describe('call results on the queue', () => {
  it('saving a result enqueues one job; the job works the results out, safely twice', async () => {
    const owner = await registerUser(api, 'rq');
    await createOrganization(api, owner, `rq-org-${Math.floor(Math.random() * 1e9)}`);
    const a = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'A', purpose: 'x', description: 'x' } });
    const { id: agentId, versionId } = JSON.parse(a.body) as { id: string; versionId: string };
    await api.request({ method: 'POST', url: `/agents/${agentId}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} });
    const start = await api.request({ method: 'POST', url: `/agents/${agentId}/voice-sessions`, cookie: owner.cookie, payload: {} });
    const vsId = (JSON.parse(start.body) as { voiceSessionId: string }).voiceSessionId;
    const callId = `exo${Math.floor(Math.random() * 1e12)}`;
    const sup = superDatabase();
    const fields = [{ key: 'address_ok', label: 'Right?', type: 'yes_no', options: [], ask: true, required: false }];
    await sup.db.execute(sql`
      update voice_sessions set provider = 'own_loop', engine = 'own_loop_google_voice', status = 'active',
        external_conversation_id = ${callId}, results = '{"toolRuns":[{"name":"take_message"}]}'::jsonb,
        provision_snapshot = ${JSON.stringify({ kind: 'assistant', fields, outcomes: [{ code: 'confirmed', label: 'Confirmed', when: '' }] })}::jsonb
      where id = ${vsId}`);

    const queued: CallResultJob[] = [];
    // The call-ended event must find the results already saved.
    const summariesAtEnd: (string | null)[] = [];
    const loop = createOwnLoopService(appDatabase(), api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, async (_o, id) => {
      const r = await sup.db.execute<{ summary: string | null }>(sql`select summary from voice_sessions where id = ${id}`);
      summariesAtEnd.push(r[0]!.summary);
    }, null, null, null, null, {
      queue: { enqueueCallResult: async (job: CallResultJob) => void queued.push(job) },
    });
    await loop.saveCallResult(callId, {
      transcript: [{ role: 'agent', message: 'Right?' }, { role: 'user', message: 'Yes' }],
      durationSeconds: 30,
      endedReason: 'silence',
      usage: {},
    });
    // How the safety net ended it is on the call at once, beside what the tools wrote.
    const saved = await sup.db.execute<{ results: object }>(sql`select results from voice_sessions where id = ${vsId}`);
    expect(saved[0]!.results).toEqual({ systemResult: 'no_reply', toolRuns: [{ name: 'take_message' }] });
    // Nothing was worked in this process: the job carries it, ids only.
    expect(queued).toEqual([{ organizationId: expect.any(String), voiceSessionId: vsId, callId }]);
    expect(found.calls).toBe(0);

    await loop.processCallResult(queued[0]!);
    await loop.processCallResult(queued[0]!);
    const row = (await sup.db.execute<{ results: object; outcome: string; summary: string; structured_answers: unknown }>(sql`
      select results, outcome, summary, structured_answers from voice_sessions where id = ${vsId}`))[0]!;
    // They asked for a person: that is what the call shows, over how it ended.
    expect(row.results).toEqual({ fields: { address_ok: true }, systemResult: 'needs_person', toolRuns: [{ name: 'take_message' }] });
    expect(row).toMatchObject({ outcome: 'confirmed', summary: 'They confirmed.', structured_answers: null });
    expect(summariesAtEnd).toEqual(['They confirmed.', 'They confirmed.']);
    // A repeat run asks the model again but changes nothing; the real event emits once per call (events.ts).
    expect(found.calls).toBe(2);

    // A retry whose extraction no longer says they asked for a person replaces the earlier "needs a person".
    found.asked = false;
    await loop.processCallResult(queued[0]!);
    const after = await sup.db.execute<{ results: object }>(sql`select results from voice_sessions where id = ${vsId}`);
    expect(after[0]!.results).toEqual({ fields: { address_ok: true }, toolRuns: [{ name: 'take_message' }] });

    // But a hand-over that failed keeps its mark: nobody was reached, whatever the extraction says.
    await sup.db.execute(sql`update voice_sessions set results = '{"systemResult":"needs_person","toolRuns":[{"name":"pass_to_person","status":"failed"}]}'::jsonb where id = ${vsId}`);
    await loop.processCallResult(queued[0]!);
    const kept = await sup.db.execute<{ results: { systemResult?: string } }>(sql`select results from voice_sessions where id = ${vsId}`);
    expect(kept[0]!.results.systemResult).toBe('needs_person');
    await sup.close();
  });
});
