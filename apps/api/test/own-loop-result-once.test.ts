/**
 * B4 (docs/robustness-gaps.md): apps/voice posts a call's result again when a save is slow. The same
 * result posted twice (at once, and again later) is worked through once: one extraction, one debit,
 * one call-ended event; and the save answers before the extraction finishes.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from '@platform/db';

import type { Env } from '../src/config.js';
import type { CreditsService } from '../src/credits/credits.service.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { ENV } from '../src/tokens.js';
import { CREDITS_SERVICE } from '../src/tokens.more.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

const extraction = vi.hoisted(() => ({ calls: 0, release: () => {} }));
vi.mock('../src/hiring/screening-extract.js', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  // Slow, like a model being retried: it finishes only when the test says so.
  extractScreeningResult: async () => {
    extraction.calls++;
    await new Promise<void>((resolve) => (extraction.release = resolve));
    return { summary: 'Notice period is thirty days.', answers: { notice_period: '30 days' } };
  },
}));

let api: ApiHarness;

beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'stub',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      VOICE_OWN_LOOP_ENABLED: 'true',
      VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789',
    },
    createStubVoiceSessionAdapter(),
  );
}, 120_000);

afterAll(async () => {
  await api?.close();
});

describe('saving a call result', () => {
  it('is worked through once however many times it is posted', async () => {
    const owner = await registerUser(api, 'once');
    await createOrganization(api, owner, `once-org-${Math.floor(Math.random() * 1e6)}`);
    const agentRes = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Screen', purpose: 'Screen', description: 'once' } });
    const { id: agentId, versionId } = JSON.parse(agentRes.body) as { id: string; versionId: string };
    await api.request({ method: 'POST', url: `/agents/${agentId}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} });
    const start = await api.request({ method: 'POST', url: `/agents/${agentId}/voice-sessions`, cookie: owner.cookie, payload: {} });
    const vsId = (JSON.parse(start.body) as { voiceSessionId: string }).voiceSessionId;
    const callId = `exo${Math.floor(Math.random() * 1e12)}`;
    const sup = superDatabase();
    await sup.db.execute(sql`
      update voice_sessions set provider = 'own_loop', engine = 'own_loop_sarvam_voice', status = 'active',
        external_conversation_id = ${callId},
        provision_snapshot = ${JSON.stringify({ evaluationCriteria: [{ id: 'notice_period', label: 'Notice period?' }] })}::jsonb
      where id = ${vsId}`);
    // A real phone call, so the call is charged.
    await sup.db.execute(sql`update agent_sessions set channel = 'phone' where id = (select session_id from voice_sessions where id = ${vsId})`);

    const ended: string[] = [];
    const db = appDatabase();
    const costs = { recordCallCost: vi.fn(async () => {}) };
    const loop = createOwnLoopService(
      db,
      api.built.app.get<Env>(ENV),
      costs,
      null,
      async (_org, id) => void ended.push(id),
      null,
      null,
      null,
      api.built.app.get<CreditsService>(CREDITS_SERVICE),
    );
    const result = {
      transcript: [
        { role: 'agent' as const, message: 'What is your notice period?' },
        { role: 'user' as const, message: 'Thirty days.' },
      ],
      durationSeconds: 125,
      endedReason: 'completed' as const,
      usage: {},
    };

    // Two posts at once, both answered while the extraction is still running.
    await Promise.all([loop.saveCallResult(callId, result), loop.saveCallResult(callId, result)]);
    const mid = await sup.db.execute<{ status: string; summary: string | null }>(sql`select status, summary from voice_sessions where id = ${vsId}`);
    expect(mid[0]).toEqual({ status: 'ended', summary: null });
    // And a retry after the first one finished.
    extraction.release();
    await loop.drain();
    await loop.saveCallResult(callId, result);
    await loop.drain();

    const after = await sup.db.execute<{ summary: string; answers: Record<string, string> }>(sql`
      select summary, structured_answers as answers from voice_sessions where id = ${vsId}`);
    const debits = await sup.db.execute<{ kind: string; milli: number }>(sql`
      select kind, milli_credits::int as milli from credit_ledger where voice_session_id = ${vsId} order by created_at`);
    await sup.close();
    await db.close();

    expect(extraction.calls).toBe(1);
    expect(ended).toEqual([vsId]);
    expect(costs.recordCallCost).toHaveBeenCalledTimes(1);
    expect(debits).toEqual([{ kind: 'debit', milli: -2083 }]);
    expect(after[0]).toEqual({ summary: 'Notice period is thirty days.', answers: { notice_period: '30 days' } });
  });
});
