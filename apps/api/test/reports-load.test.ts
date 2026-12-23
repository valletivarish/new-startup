/**
 * 04 L1 at size: one workspace with 50,000 calls. Reports, the Calls list with its total, and a search must answer
 * well inside the 10 seconds a person waits (04 section 5, "Report slow"). The times are printed so a run reports them.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';

const CALLS = 50_000;
let api: ApiHarness;
const sup = superDatabase();

beforeAll(async () => {
  api = await startApi({ ELEVENLABS_ENABLED: 'true', ELEVENLABS_API_KEY: 'stub', ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx' }, createStubVoiceSessionAdapter());
}, 120_000);
afterAll(async () => {
  await sup.close();
  await api?.close();
});

describe(`a workspace with ${CALLS} calls`, () => {
  it('answers Reports, the Calls list and a search in seconds, with the same numbers', async () => {
    const owner = await registerUser(api, 'load');
    const orgId = await createOrganization(api, owner, 'City Foods load');
    const run = <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) => sup.db.execute<T>(q);
    const agent = (await run<{ id: string }>(sql`insert into agents (organization_id, name, status) values (${orgId}, 'Orders', 'published') returning id`))[0]!.id;
    const cfg = { identity: { displayName: 'Maya' }, purpose: 'x', outcomes: [{ code: 'confirmed', label: 'Confirmed', when: '' }], goalOutcome: 'confirmed' };
    const version = (await run<{ id: string }>(sql`
      insert into agent_versions (organization_id, agent_id, version, configuration, status, published_at)
      values (${orgId}, ${agent}, 1, ${JSON.stringify(cfg)}::jsonb, 'published', now()) returning id`))[0]!.id;
    await run(sql`update agents set current_version_id = ${version} where id = ${agent}`);

    const seeded = Date.now();
    await run(sql`
      with s as (
        insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
        select ${orgId}, ${agent}, ${version}, 'phone' from generate_series(1, ${CALLS}) returning id
      ), n as (select id, row_number() over () as i, random() as r from s)
      insert into voice_sessions (organization_id, session_id, provider, engine, status, duration_seconds, failure_reason, is_test, transcript, summary, outcome, provision_snapshot, started_at, ended_at)
      select ${orgId}, id, 'own_loop', 'own_loop_google_voice',
             case when r < 0.25 then 'failed' else 'ended' end,
             case when r < 0.25 then null else 5 + (random() * 280)::int end,
             case when r < 0.1 then 'no_answer' when r < 0.18 then 'busy' when r < 0.25 then 'voicemail' end,
             false,
             jsonb_build_array(jsonb_build_object('role', 'agent', 'message', 'Hello, this is Maya'), jsonb_build_object('role', 'user', 'message', 'Yes please, ' || i || ' times')),
             'Call number ' || i || case when i = 31337 then ' mentioned quokkaberry' else '' end,
             case when r > 0.8 then 'confirmed' end,
             case when r > 0.9 then '{"direction":"inbound"}'::jsonb else '{}'::jsonb end,
             now() - (i * interval '1 minute') * 1.7, now() - (i * interval '1 minute') * 1.7
      from n`);
    await run(sql`
      insert into credit_ledger (organization_id, kind, milli_credits, voice_session_id, seconds, source)
      select organization_id, 'debit', -(duration_seconds * 1000 / 60), id, duration_seconds, 'call'
      from voice_sessions where organization_id = ${orgId} and duration_seconds > 10`);
    await run(sql`analyze voice_sessions`);
    await run(sql`analyze credit_ledger`);
    console.log(`seeded ${CALLS} calls in ${Date.now() - seeded} ms`);

    const timed = async (label: string, url: string) => {
      const t = Date.now();
      const res = await api.request({ method: 'GET', url, cookie: owner.cookie });
      const ms = Date.now() - t;
      console.log(`${label}: ${ms} ms (${res.statusCode})`);
      expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
      expect(ms, label).toBeLessThan(10_000);
      return JSON.parse(res.body);
    };
    const from = new Date(Date.now() - 70 * 86_400_000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const reports = await timed('GET /reports/calls (whole period)', `/reports/calls?from=${from}&to=${to}`);
    await timed('GET /reports/calls (again, warm)', `/reports/calls?from=${from}&to=${to}`);
    await timed('GET /reports/calls (one assistant, goal)', `/reports/calls?assistantId=${agent}`);
    const list = await timed('GET /calls (first page and total)', `/calls?from=${from}&to=${to}`);
    await timed('GET /calls (second page)', `/calls?from=${from}&to=${to}&cursor=${encodeURIComponent(list.nextCursor)}`);
    const found = await timed('GET /calls?q= (search, one hit)', '/calls?q=quokkaberry');
    await timed('GET /reports/assistants', '/reports/assistants');

    expect(reports.calls).toBe(CALLS);
    expect(list.total).toBe(CALLS);
    expect(reports.results.reduce((s: number, r: { count: number }) => s + r.count, 0)).toBe(CALLS);
    expect(found.total).toBe(1);
    const raw = (await run<{ n: number }>(sql`select count(*)::int n from voice_sessions where organization_id = ${orgId}`))[0]!.n;
    expect(raw).toBe(CALLS);
  }, 300_000);
});
