/**
 * A download of 10,000 rows (G13, K13): how long it takes and how much memory the process holds while it is made.
 * The numbers are printed; the test only fails if a count is wrong or the file is made far too slowly.
 */
import 'reflect-metadata';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';
import type { Permission } from '@platform/permissions';

import { createLocalObjectStorage } from '../src/knowledge/local-object-storage.js';
import { createExports } from '../src/exports/exports.service.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

const ROWS = 10_000;
const root = mkdtempSync(join(tmpdir(), 'exports-scale-'));
const db = appDatabase();
const sup = superDatabase();
let api: ApiHarness;
let orgId: string;
let userId: string;
const ALL: Permission[] = ['contacts.export', 'candidates.export', 'contacts.read', 'candidates.read', 'candidates.read_pii', 'calls.read', 'calls.read_transcript', 'calls.read_recording'];

beforeAll(async () => {
  api = await startApi({ STORAGE_ROOT: root });
  const owner = await registerUser(api, 'exscale-owner');
  userId = owner.userId;
  orgId = await createOrganization(api, owner, 'City Foods');
  const agent = (await sup.db.execute<{ id: string }>(sql`
    insert into agents (organization_id, name, status, created_by_user_id) values (${orgId}, 'Orders', 'published', ${userId}) returning id`))[0]!;
  const version = (await sup.db.execute<{ id: string }>(sql`
    insert into agent_versions (organization_id, agent_id, version, configuration, status, published_at)
    values (${orgId}, ${agent.id}, 1, ${JSON.stringify({ fields: [{ key: 'ok', label: 'Address right?' }], outcomes: [{ code: 'confirmed', label: 'Confirmed' }] })}::jsonb, 'published', now())
    returning id`))[0]!;
  await sup.db.execute(sql`
    insert into contacts (organization_id, phone, name, email, tags, source)
    select ${orgId}::uuid, '+91' || (6000000000 + i)::text, 'Person ' || i, 'p' || i || '@example.test', array['vip'], 'csv' from generate_series(1, ${ROWS}) i`);
  await sup.db.execute(sql`
    with s as (
      insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
      select ${orgId}::uuid, ${agent.id}::uuid, ${version.id}::uuid, 'phone' from generate_series(1, ${ROWS}) returning id
    ), n as (select id, row_number() over () as k from s), c as (select id, row_number() over () as k from contacts where organization_id = ${orgId})
    insert into voice_sessions (organization_id, session_id, provider, engine, status, duration_seconds, contact_id, outcome, summary, results, transcript, provision_snapshot, started_at, ended_at)
    select ${orgId}::uuid, n.id, 'own_loop', 'own_loop_google_voice', 'ended', 40, c.id, 'confirmed', 'Confirmed the order',
           '{"fields":{"ok":true}}'::jsonb,
           (select jsonb_agg(jsonb_build_object('role', case when t % 2 = 0 then 'user' else 'agent' end, 'message', 'Line number ' || t || ' of the call, said in the usual way')) from generate_series(1, 20) t),
           '{"kind":"assistant"}'::jsonb, now() - (n.k || ' seconds')::interval, now() - (n.k || ' seconds')::interval
    from n join c using (k)`);
  await sup.db.execute(sql`analyze contacts`);
  await sup.db.execute(sql`analyze voice_sessions`);
}, 300_000);

afterAll(async () => {
  await db.close();
  await sup.close();
  await api?.close();
  rmSync(root, { recursive: true, force: true });
});

/** Time and the most memory the process held while `fn` ran (sampled every 20 ms, after a collection). */
async function measured<T>(fn: () => Promise<T>) {
  (globalThis as { gc?: () => void }).gc?.();
  const before = process.memoryUsage();
  let peakHeap = before.heapUsed;
  let peakRss = before.rss;
  const timer = setInterval(() => {
    const m = process.memoryUsage();
    peakHeap = Math.max(peakHeap, m.heapUsed);
    peakRss = Math.max(peakRss, m.rss);
  }, 20);
  const started = performance.now();
  try {
    const value = await fn();
    return { value, seconds: (performance.now() - started) / 1000, heapMb: (peakHeap - before.heapUsed) / 1e6, rssMb: (peakRss - before.rss) / 1e6 };
  } finally {
    clearInterval(timer);
  }
}

describe(`${ROWS} rows`, () => {
  const actor = () => ({ organizationId: orgId, userId });
  const exports = () => createExports({ database: db, storage: createLocalObjectStorage(root), audit: { record: async () => undefined }, apiUrl: 'http://localhost:3001', boss: null });
  const can = (p: Permission) => ALL.includes(p);

  for (const [name, body] of [
    ['people, with transcripts', { kind: 'contacts', filter: { q: 'Person' }, transcripts: true }],
    ['calls, with transcripts', { kind: 'calls', filter: {}, transcripts: true }],
  ] as const) {
    it(`makes ${name} in a few seconds, with the same number of rows as the list`, async () => {
      const service = exports();
      const run = await measured(() => service.start(actor(), can, body as never));
      const view = run.value;
      expect(view.status).toBe('ready');
      expect(view.rows).toBe(ROWS);
      let bytes = 0;
      let newlines = 0;
      for await (const chunk of (await service.file(actor(), can, view.id))!.stream) {
        bytes += (chunk as Buffer).length;
        newlines += (chunk as Buffer).toString('utf8').split('\r\n').length - 1;
      }
      // One record per row plus the header (line breaks inside a transcript are bare \n, so they do not add to this).
      expect(newlines).toBe(ROWS + 1);
      console.log(`[exports-scale] ${name}: ${ROWS} rows, ${(bytes / 1e6).toFixed(1)} MB file, ${run.seconds.toFixed(1)} s, heap +${run.heapMb.toFixed(0)} MB, rss +${run.rssMb.toFixed(0)} MB`);
      expect(run.seconds).toBeLessThan(120);
    }, 300_000);
  }
});
