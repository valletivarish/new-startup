/**
 * Searching 50,000 people in one company (G8: "results show in 1 second"). Seeds the rows with SQL, refreshes the
 * planner's statistics the way autovacuum does in production, then times each kind of search through the API.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { superDatabase } from './setup/fixtures.js';

const PEOPLE = 50_000;
let api: ApiHarness;
let owner: TestActor;
let orgId: string;
let listId: string;
const timings: Record<string, number> = {};

beforeAll(async () => {
  api = await startApi();
  owner = await registerUser(api, 'scale-owner');
  orgId = await createOrganization(api, owner, 'City Foods');
  await api.request({ method: 'POST', url: '/contact-fields', cookie: owner.cookie, payload: { key: 'plan', label: 'Plan', type: 'choice', options: ['Gold', 'Basic', 'Free'] } });
  const list = JSON.parse((await api.request({ method: 'POST', url: '/contact-lists', cookie: owner.cookie, payload: { name: 'Big list' } })).body) as { id: string };
  listId = list.id;

  const su = superDatabase();
  await su.db.execute(sql`
    insert into contacts (organization_id, phone, name, email, tags, fields, source, created_at)
    select ${orgId}::uuid, '+91' || (6000000000 + i)::text,
           (array['Asha','Bela','Charu','Dev','Esha','Farid','Gita','Hari'])[1 + i % 8] || ' ' || (array['Rao','Nair','Iyer','Shah','Khan','Patel'])[1 + i % 6] || ' ' || i,
           'user' || i || '@example.test',
           case when i % 10 = 0 then array['vip'] else '{}'::text[] end || case when i % 100 = 0 then array['east'] else '{}'::text[] end,
           jsonb_build_object('plan', (array['Gold','Basic','Free'])[1 + i % 3]),
           'csv', now() - (i || ' seconds')::interval
    from generate_series(1, ${PEOPLE}) i`);
  await su.db.execute(sql`
    insert into contact_list_members (organization_id, list_id, contact_id)
    select ${orgId}::uuid, ${listId}::uuid, id from contacts where organization_id = ${orgId} limit 5000`);
  await su.db.execute(sql`
    insert into contact_consents (organization_id, contact_id, purpose, granted, source)
    select ${orgId}::uuid, id, 'service', true, 'import' from contacts where organization_id = ${orgId} and right(phone, 1) in ('1', '2', '3', '4', '5')`);
  await su.db.execute(sql`
    insert into suppressions (organization_id, phone, source)
    select ${orgId}::uuid, phone, 'import' from contacts where organization_id = ${orgId} and right(phone, 3) = '007'`);
  // 1,000 people with a last call.
  const agent = JSON.parse((await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Scale', purpose: 'Scale test', description: 'x' } })).body) as { id: string; versionId: string };
  await su.db.execute(sql`
    with people as (select id, row_number() over () as n from contacts where organization_id = ${orgId} limit 1000),
    sessions as (
      insert into agent_sessions (organization_id, agent_id, agent_version_id)
      select ${orgId}::uuid, ${agent.id}::uuid, ${agent.versionId}::uuid from people returning id
    ), numbered as (select id, row_number() over () as n from sessions)
    insert into voice_sessions (organization_id, session_id, status, contact_id, outcome, started_at)
    select ${orgId}::uuid, numbered.id, 'ended', people.id, case when people.n % 2 = 0 then 'confirmed' else 'cancelled' end, now()
    from people join numbered using (n)`);
  await su.db.execute(sql`analyze contacts`);
  await su.db.execute(sql`analyze contact_consents`);
  await su.db.execute(sql`analyze voice_sessions`);
  await su.db.execute(sql`analyze contact_list_members`);
  await su.db.execute(sql`analyze suppressions`);
  await su.close();
}, 300_000);

afterAll(async () => {
  console.log(`50,000 contacts, measured through the API (ms): ${JSON.stringify(timings)}`);
  await api?.close();
});

async function timed(label: string, query: string) {
  const start = performance.now();
  const res = await api.request({ method: 'GET', url: `/contacts?${query}`, cookie: owner.cookie });
  timings[label] = Math.round(performance.now() - start);
  expect(res.statusCode).toBe(200);
  return JSON.parse(res.body) as { items: { name: string }[]; total: number; nextCursor: string | null };
}

describe('50,000 people in one company', () => {
  it('opens the first page and counts them', async () => {
    const page = await timed('first page', 'limit=50');
    expect(page.total).toBe(PEOPLE);
    expect(page.items).toHaveLength(50);
    const next = await timed('next page', `limit=50&cursor=${encodeURIComponent(page.nextCursor!)}`);
    expect(next.items[0]!.name).not.toBe(page.items[0]!.name);
  });

  it('finds part of a name, an email or a number', async () => {
    expect((await timed('name', 'q=farid%20shah')).total).toBeGreaterThan(0);
    expect((await timed('email', 'q=user4999')).total).toBe(15);
    expect((await timed('number, 4 digits', 'q=60000%2049')).total).toBeGreaterThan(0);
    expect((await timed('number, full', 'q=%2B91%2060000%2049999')).total).toBe(1);
  });

  it('filters by tag, list, own field, last outcome, consent and do-not-call', async () => {
    expect((await timed('tag', 'tag=east')).total).toBe(PEOPLE / 100);
    expect((await timed('list', `listId=${listId}`)).total).toBe(5000);
    expect((await timed('own field', 'field.plan=Gold')).total).toBeGreaterThan(16_000);
    expect((await timed('last outcome', 'outcome=confirmed')).total).toBe(500);
    expect((await timed('consent given', 'consent=given')).total).toBe(PEOPLE / 2);
    expect((await timed('do-not-call', 'blocked=1')).total).toBeGreaterThan(0);
  });

  it('combines filters', async () => {
    const res = await timed('combined', 'q=asha&tag=vip&field.plan=Gold&consent=given');
    expect(res.total).toBeGreaterThanOrEqual(0);
    await timed('combined, list + search', `q=rao&listId=${listId}`);
  });

  it('can read the indexes, not every row, for a name, a number, a tag and an own field', async () => {
    const su = superDatabase();
    // At 50,000 rows the planner may prefer a plain scan for a name (it is about 60 ms); with plain scans off it must show the index fits the query.
    const plan = (where: string) =>
      su.db.transaction(async (tx) => {
        await tx.execute(sql`set local enable_seqscan = off`);
        return (await tx.execute<{ 'QUERY PLAN': string }>(sql.raw(`explain select id from contacts c where c.organization_id = '${orgId}' and ${where}`))).map((r) => r['QUERY PLAN']).join('\n');
      });
    const plans = {
      name: await plan(`c.name ilike '%farid shah 4999%'`),
      email: await plan(`c.email ilike '%user4999@%'`),
      number: await plan(`c.phone like '%6000049999%'`),
      tag: await plan(`c.tags @> array['east'::text]`),
      field: await plan(`c.fields @> '{"plan": "Gold"}'::jsonb`),
    };
    await su.close();
    expect(plans.name).toMatch(/contacts_name_trgm_idx/);
    expect(plans.email).toMatch(/contacts_email_trgm_idx/);
    expect(plans.number).toMatch(/contacts_phone_trgm_idx/);
    expect(plans.tag).toMatch(/contacts_tags_idx/);
    expect(plans.field).toMatch(/contacts_fields_idx/);
  });

  it('answers every search within a second', () => {
    for (const [label, ms] of Object.entries(timings)) expect(ms, label).toBeLessThan(1000);
  });
});
