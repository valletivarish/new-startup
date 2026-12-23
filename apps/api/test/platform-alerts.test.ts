/**
 * The platform admins hear of failures (no-monitoring-alerts, observability-m19, robustness B11), and
 * /health turns unhealthy when the billing sweep stops (sweep-single-point).
 *   - one email per kind per hour per admin, with the count and what to do, in plain words
 *   - a call that ends as engine_error, a voice that fell back to a backup, a stale sweep: each raises one
 *   - /health answers 503 with status "unhealthy" when the last sweep is over three hours old, and keeps its body
 */

import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql, withoutTenantContext } from '@platform/db';

import { HealthController } from '../src/controllers.js';
import { alertIfSweepStale, createPlatformAlerts } from '../src/observability/platform-alerts.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import type { Env } from '../src/config.js';
import { ENV } from '../src/tokens.js';
import { startApi, type ApiHarness } from './setup/api-harness.js';
import { publishedAgent } from './setup/agent-fixtures.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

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

afterEach(() => vi.useRealTimers());

function fakeMail() {
  const sent: { to: string; subject: string; text: string }[] = [];
  return { sent, notifications: { sendEmail: async (m: { to: string; subject: string; text: string }) => void sent.push(m) } };
}

describe('the platform admin email', () => {
  it('goes once an hour per kind to every admin, with the count, and says what to do', async () => {
    const { sent, notifications } = fakeMail();
    let t = new Date('2026-12-22T10:00:00Z');
    const alerts = createPlatformAlerts({ notifications, adminEmails: ['a@x.test', 'b@x.test'], now: () => t });
    await alerts.raise('engine_error');
    await alerts.raise('engine_error');
    await alerts.raise('engine_error');
    expect(sent.map((m) => m.to)).toEqual(['a@x.test', 'b@x.test']);
    expect(sent[0]!.text).toMatch(/^1 call ended/);
    expect(sent[0]!.text).toMatch(/What to do:/);
    // Another kind has its own hour.
    await alerts.raise('voice_supplier', { text: 'the voice' });
    expect(sent).toHaveLength(4);
    // An hour on, the two suppressed ones are counted in the next email.
    t = new Date(t.getTime() + 61 * 60_000);
    await alerts.raise('engine_error');
    expect(sent).toHaveLength(6);
    expect(sent[4]!.text).toMatch(/^3 calls ended/);
    expect(sent.map((m) => m.text).join(' ')).not.toMatch(/ElevenLabs|Gemini|Deepgram|Plivo|Exotel|agent/i);
  });

  it('does not throw when nobody is listed or the mail fails', async () => {
    const quiet = createPlatformAlerts({ notifications: { sendEmail: async () => { throw new Error('down'); } }, adminEmails: [] });
    await expect(quiet.raise('engine_error')).resolves.toBeUndefined();
    const broken = createPlatformAlerts({ notifications: { sendEmail: async () => { throw new Error('down'); } }, adminEmails: ['a@x.test'] });
    await expect(broken.raise('engine_error')).resolves.toBeUndefined();
  });
});

describe('the alert email, when mail is partly broken', () => {
  it('reaches the second admin when the first address fails, and tries again if nobody got it', async () => {
    const sent: string[] = [];
    let fail: (to: string) => boolean = (to) => to === 'a@x.test';
    const notifications = { sendEmail: async (m: { to: string }) => { if (fail(m.to)) throw new Error('down'); sent.push(m.to); } };
    let t = new Date('2026-12-22T10:00:00Z');
    const alerts = createPlatformAlerts({ notifications, adminEmails: ['a@x.test', 'b@x.test'], now: () => t });
    await alerts.raise('engine_error');
    expect(sent).toEqual(['b@x.test']);
    // Nobody got it: the hour is not used up.
    const all = createPlatformAlerts({ notifications, adminEmails: ['a@x.test'], now: () => t });
    await all.raise('engine_error');
    fail = () => false;
    t = new Date(t.getTime() + 60_000);
    await all.raise('engine_error');
    expect(sent).toEqual(['b@x.test', 'a@x.test']);
  });

  it('sends one email per admin however many raises arrive while it is sending, and warns once when nobody is listed', async () => {
    let calls = 0;
    const slow = { sendEmail: async () => { calls += 1; await new Promise((r) => setTimeout(r, 10)); } };
    const alerts = createPlatformAlerts({ notifications: slow, adminEmails: ['a@x.test', 'b@x.test'] });
    await Promise.all(Array.from({ length: 50 }, () => alerts.raise('engine_error')));
    expect(calls).toBe(2);
    const warn = vi.fn();
    const none = createPlatformAlerts({ notifications: slow, adminEmails: [], logger: { warn } });
    for (let i = 0; i < 20; i++) await none.raise('engine_error');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('gives the worker the admin list in both compose files', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['docker-compose.yml', 'docker-compose.gcp.yml']) {
      const text = readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8');
      const api = text.slice(text.indexOf('\n  api:'), text.indexOf('\n  worker:'));
      expect(api, `${f} api`).toContain('PLATFORM_ADMIN_EMAILS');
      const worker = text.slice(text.indexOf('\n  worker:'));
      expect(worker.slice(0, worker.indexOf('\n  mailpit:') > 0 ? worker.indexOf('\n  mailpit:') : undefined), f).toContain('PLATFORM_ADMIN_EMAILS');
    }
  });
});

describe('a call that ends badly', () => {
  async function ring(result: Record<string, unknown>) {
    const world = await publishedAgent(api, `alert-${randomUUID().slice(0, 6)}`);
    const callId = `exo${Math.floor(Math.random() * 1e12)}`;
    const session = await withoutTenantContext(superDatabase().db, (tx) =>
      tx.execute<{ id: string }>(sql`
        with s as (insert into agent_sessions (organization_id, agent_id, agent_version_id, channel, started_by_user_id)
                   values (${world.organizationId}, ${world.agentId}, ${world.versionId}, 'phone', ${world.owner.userId}) returning id)
        insert into voice_sessions (organization_id, session_id, provider, engine, status, external_conversation_id, provision_snapshot)
        select ${world.organizationId}, s.id, 'own_loop', 'own_loop_google_voice', 'active', ${callId}, '{}'::jsonb from s returning id`),
    );
    expect(session).toHaveLength(1);
    const { sent, notifications } = fakeMail();
    const alerts = createPlatformAlerts({ notifications, adminEmails: ['admin@x.test'] });
    const db = appDatabase();
    try {
      const loop = createOwnLoopService(db, api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, undefined, null, null, null, null, { alerts });
      await loop.saveCallResult(callId, { transcript: [], durationSeconds: 5, usage: {}, ...result } as never);
      await loop.drain();
      // Posting the same result again changes nothing and raises nothing more.
      await loop.saveCallResult(callId, { transcript: [], durationSeconds: 5, usage: {}, ...result } as never);
    } finally {
      await db.close();
    }
    return sent;
  }

  it('engine_error emails the admins once', async () => {
    const sent = await ring({ endedReason: 'engine_error' });
    expect(sent.map((m) => m.subject)).toEqual(['HRVoice: calls are failing on our side']);
  });

  it('a voice that fell back to its backup emails the admins; a clean call does not', async () => {
    const sent = await ring({ endedReason: 'completed', usage: { ttsFallbackCharacters: 120 } });
    expect(sent.map((m) => m.subject)).toEqual(['HRVoice: a voice supplier is failing']);
    expect(sent[0]!.text).toMatch(/the voice/);
    expect(await ring({ endedReason: 'completed', failedSuppliers: ['thinking'] }).then((s) => s[0]?.text)).toMatch(/the part that thinks/);
    expect(await ring({ endedReason: 'completed' })).toEqual([]);
  });
});

describe('a stopped billing sweep', () => {
  const FIVE_HOURS = 5 * 3_600_000;
  async function oneSweepRow() {
    const sup = superDatabase();
    try {
      await withoutTenantContext(sup.db, (tx) => tx.execute(sql`insert into billing_sweeps (started_at, ok) values (now(), true)`));
    } finally {
      await sup.close();
    }
  }

  it('turns /health to 503 "unhealthy" and emails the admins, but only once it is over three hours old', async () => {
    await oneSweepRow();
    const health = new HealthController({ ...api.built.app.get<Env>(ENV), JOBS_ENABLED: true } as Env, api.built.database);
    const call = async () => {
      let code = 200;
      const body = await health.health({ status: (c: number) => void (code = c) } as never);
      return { code, body };
    };
    const fresh = await call();
    expect(fresh.code).toBe(200);
    expect(fresh.body).toMatchObject({ status: 'ok', readiness: { billingSweep: 'ok' } });

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + FIVE_HOURS);
    const stale = await call();
    expect(stale.code).toBe(503);
    // What the uptime check and scripts/ops-check.mjs read stays where it was.
    expect(stale.body).toMatchObject({ status: 'unhealthy', readiness: { billingSweep: 'stale', openOutbound: expect.any(Boolean) } });

    const { sent, notifications } = fakeMail();
    const alerts = createPlatformAlerts({ notifications, adminEmails: ['admin@x.test'] });
    expect(await alertIfSweepStale(api.built.database, alerts, new Date())).toBe(true);
    expect(await alertIfSweepStale(api.built.database, alerts, new Date())).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('HRVoice: the billing sweep has stopped');
    expect(sent[0]!.text).toMatch(/about [5-9] hours/);
  });
});
