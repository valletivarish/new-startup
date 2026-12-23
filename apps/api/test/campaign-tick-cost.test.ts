/**
 * How long one runner pass takes with 20 running campaigns of 10,000 people each (R3 "keep the tick cheap").
 * Opt-in, because it seeds 200,000 people: CAMPAIGN_BENCH=1 npx vitest run test/campaign-tick-cost.test.ts
 * It prints the three kinds of pass and the plan of the query that picks the next people.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, sql, type Database } from '@platform/db';

import { createCampaignRunner } from '../src/campaigns/runner.js';
import type { CallJob } from '../src/jobs/queue.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';

const BENCH = process.env['CAMPAIGN_BENCH'] === '1';
const CAMPAIGNS = 20;
const PEOPLE = 10_000;

let api: ApiHarness;
let db: Database;
let sdb: Database;
beforeAll(async () => {
  if (!BENCH) return;
  api = await startApi({ ELEVENLABS_ENABLED: 'true', ELEVENLABS_API_KEY: 'stub', ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx' });
  db = createDatabase({ url: process.env['TEST_DATABASE_URL']!, maxConnections: 5 });
  sdb = superDatabase();
}, 120_000);
afterAll(async () => {
  await db?.close();
  await sdb?.close();
  await api?.close();
});

describe.skipIf(!BENCH)('one pass with 20 running campaigns of 10,000 people', () => {
  it('measures', async () => {
    await sdb.db.execute(sql`update campaigns set state = 'cancelled' where state in ('running', 'scheduled', 'paused')`);
    const ids: { org: string; campaign: string }[] = [];
    for (let k = 0; k < CAMPAIGNS; k++) {
      const owner = await registerUser(api, `bench${k}`);
      const org = await createOrganization(api, owner, `bench-${k}-${Math.floor(Math.random() * 1e9)}`);
      const agent = (await sdb.db.execute<{ id: string }>(sql`
        insert into agents (organization_id, name, purpose, status) values (${org}, 'Bench', 'x', 'published') returning id`))[0]!.id;
      await sdb.db.execute(sql`insert into org_call_limits (organization_id, calls_per_day, max_concurrent) values (${org}, 100000, 50) on conflict do nothing`);
      const base = 7_000_000_000 + k * PEOPLE;
      await sdb.db.execute(sql`
        insert into contacts (organization_id, name, phone)
        select ${org}, 'P' || i, '+91' || (${base}::bigint + i)::text from generate_series(0, ${PEOPLE - 1}) i`);
      const c = (await sdb.db.execute<{ id: string }>(sql`
        insert into campaigns (organization_id, name, agent_id, state, started_by_user_id, created_by_user_id, started_at, calls_at_once, is_test)
        values (${org}, 'Bench', ${agent}, 'running', ${owner.userId}, ${owner.userId}, now() - interval '1 minute', 2, true) returning id`))[0]!.id;
      await sdb.db.execute(sql`
        insert into campaign_people (organization_id, campaign_id, contact_id, position, state)
        select ${org}, ${c}, id, row_number() over (order by id), 'waiting' from contacts where organization_id = ${org}`);
      ids.push({ org, campaign: c });
    }
    await sdb.db.execute(sql`analyze campaign_people`);
    await sdb.db.execute(sql`analyze contacts`);

    const jobs: CallJob[] = [];
    const runner = createCampaignRunner({
      database: db,
      queue: { enqueueCall: async (j: CallJob) => void jobs.push(j) },
      lineConnected: () => true,
      credits: { assertCanDial: async () => {}, practiceLeft: async () => ({ freeSeconds: 600, paidSeconds: 0 }) },
    });
    const time = async (label: string) => {
      const t = performance.now();
      const r = await runner.tick();
      const ms = performance.now() - t;
      console.log(`${label}: ${ms.toFixed(0)} ms for ${r.campaigns} campaigns, ${r.requests} requests made`);
      return ms;
    };
    const first = await time('pass 1, every campaign takes its first 2 people');
    const steady = await time('pass 2, every campaign has its 2 calls on the line (nothing to place)');
    // Every call ends: each pass settles 2 people and takes 2 more.
    await sdb.db.execute(sql`update call_requests set status = 'failed', reason = 'internal_error' where status in ('queued', 'placing')`);
    const refill = await time('pass 3, every campaign settles 2 people and takes 2 more');
    await time('pass 4, again (calls on the line)');
    console.log('lost-job sweep and the rest are inside these figures');

    const sample = ids[0]!;
    const plan = await sdb.db.execute<{ 'QUERY PLAN': string }>(sql.raw(`
      explain (analyze, buffers off, costs off)
      select p.id, p.contact_id, p.reason, p.state, p.position
      from campaign_people p join contacts ct on ct.id = p.contact_id
      where p.campaign_id = '${sample.campaign}' and p.state = 'waiting' and p.next_at is null
        and (extract(dow from (now() at time zone coalesce(ct.time_zone, 'Asia/Kolkata')))::int = any(array[0,1,2,3,4,5,6]))
        and not exists (select 1 from campaign_people o where o.organization_id = p.organization_id and o.contact_id = p.contact_id and o.state = 'calling' and o.campaign_id <> p.campaign_id)
      order by p.position limit 2`));
    console.log(plan.map((r) => r['QUERY PLAN']).join('\n'));
    expect(first).toBeLessThan(10_000);
    expect(steady).toBeLessThan(10_000);
    expect(refill).toBeLessThan(10_000);
  }, 900_000);
});
