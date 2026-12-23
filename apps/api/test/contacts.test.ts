/**
 * People in Contacts (G1, G4 to G9, G14): add, update, search, tags, lists, own fields, saved filters, the
 * timeline, consent and erasing a person, on the real API with real row-level security.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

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

// Response bodies are checked field by field; their shapes are the routes' own.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

let api: ApiHarness;
let owner: TestActor;
let rival: TestActor;
let analyst: TestActor;
let viewer: TestActor;
let orgId: string;
let counter = 0;
const phone = () => `98${String(30_000_000 + (counter += 1))}`;

beforeAll(async () => {
  api = await startApi();
  owner = await registerUser(api, 'ct-owner');
  rival = await registerUser(api, 'ct-rival');
  analyst = await registerUser(api, 'ct-analyst');
  viewer = await registerUser(api, 'ct-viewer');
  orgId = await createOrganization(api, owner, 'City Foods');
  await createOrganization(api, rival, 'Rival Foods');
  for (const [actor, role] of [[analyst, 'analyst'], [viewer, 'viewer']] as const) {
    const token = await inviteAndCaptureToken(api, owner, actor.email, role);
    expect((await acceptInvitation(api, actor, token)).statusCode).toBeLessThan(300);
  }
}, 120_000);

afterAll(async () => {
  await api?.close();
});

async function call<T = Any>(actor: TestActor, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  const res = await api.request({ method, url, cookie: actor.cookie, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: (res.body ? JSON.parse(res.body) : null) as T };
}
const add = (actor: TestActor, body: object) => call(actor, 'POST', '/contacts', body);
/** A published assistant in the owner's company: its id and the published version's id. */
async function assistant(name: string): Promise<{ agentId: string; versionId: string }> {
  const created = await call<{ id: string; versionId: string }>(owner, 'POST', '/agents', { name, purpose: 'Contacts test', description: 'contacts test' });
  expect(created.status).toBe(201);
  const published = await call(owner, 'POST', `/agents/${created.body.id}/versions/${created.body.versionId}/publish`, {});
  expect(published.status).toBe(201);
  return { agentId: created.body.id, versionId: created.body.versionId };
}
const names = async (actor: TestActor, query: string) =>
  ((await call(actor, 'GET', `/contacts${query}`)).body.items as { name: string }[]).map((p) => p.name).sort();

describe('adding a person (G1, G3, G4)', () => {
  it('saves a person from name and number and shows it at once', async () => {
    const res = await add(owner, { name: 'Asha Rao', phone: '98765 43210', email: 'asha@example.com', language: 'Hindi', tags: ['Hot'], timeZone: 'Asia/Kolkata' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: 'Asha Rao', phone: '+919876543210', created: true, callable: true, language: 'hi', tags: ['hot'], source: 'manual' });
    const list = await call(owner, 'GET', '/contacts?q=asha');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.total).toBe(1);
  });

  it('refuses an empty name and says which field', async () => {
    const res = await add(owner, { name: '', phone: phone() });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain('Add a name');
  });

  it('says a typed bad number does not look right, not that it is missing', async () => {
    const res = await add(owner, { name: 'Bad Number', phone: '12345' });
    expect(res.status).toBe(422);
    expect(res.body.message).toContain('doesn’t look right');
    expect(JSON.stringify(res.body)).not.toContain('Add a phone number');
    expect((await add(owner, { name: 'No Number', phone: '' })).body.errors).toMatchObject([{ field: 'phone', message: 'Add a phone number.' }]);
  });

  it('saves a number outside India with the reason it cannot be called, and warns about a landline', async () => {
    const abroad = await add(owner, { name: 'Sam', phone: '+1 415 555 0132' });
    expect(abroad.status).toBe(201);
    expect(abroad.body).toMatchObject({ callable: false, phoneNote: expect.stringContaining('only call Indian numbers') });
    const landline = await add(owner, { name: 'Office', phone: '2212345678' });
    expect(landline.body).toMatchObject({ callable: true, phoneNote: expect.stringContaining('landline') });
  });

  it('shows the sample job\'s person as not callable, so no screen offers Call', async () => {
    const person = await add(owner, { name: 'Asha Rao (sample)', phone: phone() });
    const sup = superDatabase();
    const job = (await sup.db.execute<{ id: string }>(sql`insert into jobs (organization_id, title, is_sample) values (${orgId}, 'Sample: Software engineer', true) returning id`))[0]!;
    await sup.db.execute(sql`insert into candidates (organization_id, job_id, contact_id, full_name, phone) values (${orgId}, ${job.id}, ${person.body.id}, 'Asha Rao (sample)', ${person.body.phone})`);
    await sup.close();
    const found = await call(owner, 'GET', '/contacts?q=asha rao (sample)');
    expect(found.body.items[0]).toMatchObject({ callable: false, phoneNote: expect.stringContaining('never phones anyone') });
  });

  it('updates the person who has the number: 200, created false, and a blank value never erases', async () => {
    const first = await add(owner, { name: 'Dev Patel', phone: '9811100001', email: 'dev@example.com' });
    const again = await add(owner, { name: '', phone: '+91 98111 00001', language: 'ta' });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ id: first.body.id, created: false, name: 'Dev Patel', email: 'dev@example.com', language: 'ta' });
    expect((await call(owner, 'GET', '/contacts?q=9811100001')).body.total).toBe(1);
    expect((await call(owner, 'GET', '/contacts?q=09811100001')).body.total).toBe(1);
    expect((await call(owner, 'GET', '/contacts?q=009811100001')).body.total).toBe(1);
  });

  it('keeps the same number in another company a separate person', async () => {
    const mine = await add(owner, { name: 'Same Number', phone: '9811100002' });
    const theirs = await add(rival, { name: 'Same Number', phone: '9811100002' });
    expect(theirs.body.id).not.toBe(mine.body.id);
    expect((await call(rival, 'GET', `/contacts/${mine.body.id}`)).status).toBe(404);
    expect((await call(rival, 'PATCH', `/contacts/${mine.body.id}`, { name: 'x' })).status).toBe(404);
    expect((await call(rival, 'DELETE', `/contacts/${mine.body.id}`)).status).toBe(404);
  });

  it('edits a person, refuses another person’s number, and clears a value with null', async () => {
    const a = await add(owner, { name: 'Edit Me', phone: '9811100003', email: 'e@example.com' });
    const b = await add(owner, { name: 'Other', phone: '9811100004' });
    const patched = await call(owner, 'PATCH', `/contacts/${a.body.id}`, { name: 'Edited', email: null });
    expect(patched.body).toMatchObject({ name: 'Edited', email: null });
    expect((await call(owner, 'PATCH', `/contacts/${a.body.id}`, { name: '' })).status).toBe(422);
    expect((await call(owner, 'PATCH', `/contacts/${a.body.id}`, { phone: '9811100004' })).status).toBe(409);
    expect(b.status).toBe(201);
  });
});

describe('who sees what', () => {
  it('masks the number without candidates.read_pii, and switches number search off', async () => {
    await add(owner, { name: 'Masked Mum', phone: '9822200001' });
    const seen = await call(analyst, 'GET', '/contacts?q=Masked');
    expect(seen.status).toBe(200);
    expect(seen.body.items[0]).toMatchObject({ phone: '••••0001', phoneMasked: true });
    expect(seen.body.phoneSearch.on).toBe(false);
    expect(seen.body.phoneSearch.reason).toMatch(/can’t see phone numbers/);
    expect((await call(analyst, 'GET', '/contacts?q=98222')).body.items).toHaveLength(0);
    expect((await call(owner, 'GET', '/contacts?q=98222')).body.items.length).toBeGreaterThan(0);
  });

  it('hides the email (and an email in an own field) from a role without candidates.read_pii, and does not search by it', async () => {
    await add(owner, { name: 'Pii Person', phone: '9811717777', email: 'pii.analyst@example.com' });
    const seen = await call(analyst, 'GET', '/contacts?q=Pii Person');
    expect(seen.body.items[0].email).toBeNull();
    expect((await call(analyst, 'GET', `/contacts/${seen.body.items[0].id}`)).body.email).toBeNull();
    expect((await call(analyst, 'GET', '/contacts?q=pii.analyst')).body.items).toHaveLength(0);
    expect((await call(owner, 'GET', '/contacts?q=pii.analyst')).body.items).toHaveLength(1);
  });

  it('refuses a role with no contacts permission, and a write by a read-only role', async () => {
    expect((await call(viewer, 'GET', '/contacts')).status).toBe(403);
    expect((await call(analyst, 'POST', '/contacts', { name: 'No', phone: phone() })).status).toBe(403);
    expect((await call(analyst, 'DELETE', `/contacts/${(await add(owner, { name: 'Keep', phone: phone() })).body.id}`)).status).toBe(403);
  });
});

describe('search, tags, lists and saved filters (G6 to G8)', () => {
  const ids: string[] = [];
  beforeAll(async () => {
    for (let i = 0; i < 6; i += 1) {
      const res = await add(owner, { name: i < 3 ? `Mum ${i}` : `Dad ${i}`, phone: phone(), email: `p${i}@kitchen.test` });
      ids.push(res.body.id);
    }
  });

  it('tags many people at once, treats VIP and vip as one tag, and removes it again', async () => {
    expect((await call(owner, 'POST', '/contacts/bulk', { select: { ids: ids.slice(0, 4) }, action: 'add_tag', value: 'VIP' })).body.changed).toBe(4);
    expect((await names(owner, '?tag=vip')).length).toBe(4);
    // The filter offers every tag, whoever is on the page.
    expect((await call(owner, 'GET', '/contacts/choices')).body.tags).toContain('vip');
    expect(await names(owner, '?tag=VIP')).toEqual(await names(owner, '?tag=vip'));
    // A second time changes no one.
    expect((await call(owner, 'POST', '/contacts/bulk', { select: { ids: ids.slice(0, 4) }, action: 'add_tag', value: 'vip' })).body.changed).toBe(0);
    expect((await call(owner, 'POST', '/contacts/bulk', { select: { ids: ids.slice(0, 4) }, action: 'add_tag', value: 'x'.repeat(41) })).status).toBe(422);
    expect((await call(owner, 'POST', '/contacts/bulk', { select: { filter: { tag: 'vip' } }, action: 'remove_tag', value: 'vip' })).body.changed).toBe(4);
    expect((await call(owner, 'GET', '/contacts?tag=vip')).body.total).toBe(0);
  });

  it('combines filters: Mum and vip only', async () => {
    await call(owner, 'POST', '/contacts/bulk', { select: { ids: [ids[0], ids[3]] }, action: 'add_tag', value: 'vip' });
    expect(await names(owner, '?q=Mum&tag=vip')).toEqual(['Mum 0']);
    // Searching part of a name, an email or a number works.
    expect(await names(owner, '?q=kitchen.test')).toHaveLength(6);
  });

  it('saves a filter with a name and brings it back', async () => {
    const saved = await call(owner, 'POST', '/contact-views', { name: 'VIP Mums', filter: { q: 'Mum', tag: 'vip' } });
    expect(saved.status).toBe(201);
    expect((await call(owner, 'POST', '/contact-views', { name: 'vip mums', filter: {} })).status).toBe(409);
    const views = (await call(owner, 'GET', '/contact-views')).body.items as { name: string; filter: object }[];
    expect(views.find((v) => v.name === 'VIP Mums')?.filter).toEqual({ q: 'Mum', tag: 'vip' });
    expect((await call(owner, 'DELETE', `/contact-views/${saved.body.id}`)).status).toBe(200);
  });

  it('makes a list, adds from a search, removes some, and deleting the list keeps the people', async () => {
    const list = await call(owner, 'POST', '/contact-lists', { name: 'Kitchen team' });
    expect(list.status).toBe(201);
    expect((await call(owner, 'POST', '/contact-lists', { name: 'kitchen TEAM' })).status).toBe(409);
    const added = await call(owner, 'POST', '/contacts/bulk', { select: { filter: { q: 'kitchen.test' } }, action: 'add_to_list', value: list.body.id });
    expect(added.body.changed).toBe(6);
    expect((await call(owner, 'POST', '/contacts/bulk', { select: { filter: { q: 'kitchen.test' } }, action: 'add_to_list', value: list.body.id })).body.changed).toBe(0);
    expect((await call(owner, 'GET', `/contacts?listId=${list.body.id}`)).body.total).toBe(6);
    expect((await call(owner, 'POST', '/contacts/bulk', { select: { ids: ids.slice(0, 2) }, action: 'remove_from_list', value: list.body.id })).body.changed).toBe(2);
    const lists = (await call(owner, 'GET', '/contact-lists')).body.items as { id: string; count: number }[];
    expect(lists.find((l) => l.id === list.body.id)?.count).toBe(4);
    expect((await call(owner, 'DELETE', `/contact-lists/${list.body.id}`)).status).toBe(200);
    expect((await call(owner, 'GET', '/contacts?q=kitchen.test')).body.total).toBe(6);
    // Another company cannot use my list.
    const mine = await call(owner, 'POST', '/contact-lists', { name: 'Private' });
    expect((await call(rival, 'POST', '/contacts/bulk', { select: { filter: {} }, action: 'add_to_list', value: mine.body.id })).status).toBe(404);
  });
});

describe('the company’s own fields (G5)', () => {
  it('defines a field, saves values, filters on it, and refuses to delete it while a published version uses it', async () => {
    expect((await call(owner, 'POST', '/contact-fields', { key: 'name', label: 'Name', type: 'text' })).status).toBe(422);
    expect((await call(owner, 'POST', '/contact-fields', { key: 'plan', label: 'Plan', type: 'choice', options: ['Gold'] })).status).toBe(422);
    const field = await call(owner, 'POST', '/contact-fields', { key: 'plan', label: 'Plan', type: 'choice', options: ['Gold', 'Basic'] });
    expect(field.status).toBe(201);
    expect((await call(owner, 'POST', '/contact-fields', { key: 'plan', label: 'Again', type: 'text' })).status).toBe(409);

    const p = await add(owner, { name: 'Plan Person', phone: phone(), fields: { plan: 'gold' } });
    expect(p.body.fields).toEqual({ plan: 'Gold' });
    expect((await add(owner, { name: 'Bad Plan', phone: phone(), fields: { plan: 'Platinum' } })).status).toBe(422);
    expect(await names(owner, '?field.plan=Gold')).toEqual(['Plan Person']);
    expect((await call(owner, 'GET', '/contacts?field.nope=x')).status).toBe(422);

    // A published version that says {{plan}}.
    const world = await assistant('Plan reminder');
    const su = superDatabase();
    // A published version is frozen, so say it the way a version would: with the immutability trigger out of the way.
    await su.db.execute(sql`alter table agent_versions disable trigger user`);
    await su.db.execute(sql`
      update agent_versions set configuration = jsonb_set(configuration, '{extra}', '"Your plan is {{plan}}"'::jsonb)
      where id = ${world.versionId}`);
    await su.db.execute(sql`alter table agent_versions enable trigger user`);
    const refused = await call(owner, 'DELETE', `/contact-fields/${field.body.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/Plan is used by the published version/);

    await su.db.execute(sql`update agent_versions set status = 'archived' where id = ${world.versionId}`);
    await su.close();
    expect((await call(owner, 'DELETE', `/contact-fields/${field.body.id}`)).status).toBe(200);
    expect((await call(owner, 'GET', `/contacts/${p.body.id}`)).body.fields).toEqual({});
  });
});

describe('consent and the timeline (G9, G10)', () => {
  it('only adds consent records, and shows both calls, the consent and the list, newest first', async () => {
    const person = await add(owner, { name: 'Practice Contact', phone: phone() });
    const id = person.body.id as string;
    expect(person.body.consent.service.state).toBe('none');
    expect((await call(owner, 'POST', `/contacts/${id}/consent`, { granted: true, wording: 'Filled in the form' })).body).toMatchObject({ state: 'given' });
    expect((await call(owner, 'POST', `/contacts/${id}/consent`, { granted: false })).body).toMatchObject({ state: 'withdrawn' });
    expect((await call(owner, 'GET', `/contacts/${id}`)).body.consent.service.state).toBe('withdrawn');
    expect((await call(owner, 'GET', '/contacts?consent=withdrawn&q=Practice')).body.total).toBe(1);

    const list = await call(owner, 'POST', '/contact-lists', { name: 'Timeline list' });
    await call(owner, 'POST', '/contacts/bulk', { select: { ids: [id] }, action: 'add_to_list', value: list.body.id });

    // Two calls from two different assistants.
    const su = superDatabase();
    const a = await assistant('First Assistant');
    const b = await assistant('Second Assistant');
    for (const [world, secs, at] of [[a, 61, '2026-12-20 10:00+00'], [b, 122, '2026-12-21 10:00+00']] as const) {
      const [session] = await su.db.execute<{ id: string }>(sql`
        insert into agent_sessions (organization_id, agent_id, agent_version_id) values (${orgId}, ${world.agentId}, ${world.versionId}) returning id`);
      await su.db.execute(sql`
        insert into voice_sessions (organization_id, session_id, status, contact_id, outcome, duration_seconds, started_at, is_test, transcript)
        values (${orgId}, ${session!.id}, 'ended', ${id}, 'confirmed', ${secs}, ${at}, true, '[]'::jsonb)`);
    }
    await su.close();

    const timeline = (await call(owner, 'GET', `/contacts/${id}/timeline`)).body.items as Any[];
    const calls = timeline.filter((i) => i.type === 'call');
    expect(calls.map((c) => c.assistantName)).toEqual(['Second Assistant', 'First Assistant']);
    expect(calls[0]).toMatchObject({ outcome: 'confirmed', seconds: 122, practice: true, hasTranscript: true });
    expect(timeline.filter((i) => i.type === 'consent').map((c) => c.granted)).toEqual([false, true]);
    expect(timeline.find((i) => i.type === 'list_added')).toMatchObject({ listName: 'Timeline list' });
    expect(timeline.map((i) => i.at)).toEqual([...timeline.map((i) => i.at)].sort().reverse());
    // The last outcome shows on the list and filters it.
    expect((await call(owner, 'GET', `/contacts/${id}`)).body.lastCall).toMatchObject({ outcome: 'confirmed' });
    expect((await call(owner, 'GET', '/contacts?outcome=confirmed')).body.total).toBe(1);
    // An analyst sees the calls but no link to a transcript.
    const seen = (await call(analyst, 'GET', `/contacts/${id}/timeline`)).body.items as Any[];
    expect(seen.filter((i) => i.type === 'call')).toHaveLength(2);
    expect(JSON.stringify(seen)).not.toContain('hasTranscript');
  });

  it('shows a number on the do-not-call list and filters by it', async () => {
    const number = phone();
    const person = await add(owner, { name: 'Stop Caller', phone: number });
    expect((await call(owner, 'POST', '/suppressions', { phone: number })).status).toBe(201);
    expect((await call(owner, 'GET', `/contacts/${person.body.id}`)).body).toMatchObject({ blocked: true });
    expect(await names(owner, '?blocked=1&q=Stop')).toEqual(['Stop Caller']);
    expect(await names(owner, '?blocked=0&q=Stop')).toEqual([]);
    const types = ((await call(owner, 'GET', `/contacts/${person.body.id}/timeline`)).body.items as { type: string }[]).map((i) => i.type);
    expect(types).toContain('do_not_call');
  });

  it('takes consent back once, never invents a promotional yes, and a reason needs 5 characters', async () => {
    const number = phone();
    const person = await add(owner, { name: 'Once Only', phone: number });
    const sup = await call(owner, 'POST', '/suppressions', { phone: number });
    expect((await call(owner, 'DELETE', `/suppressions/${sup.body.suppression?.id ?? sup.body.id}`, { reason: 'abc' })).status).toBe(422);
    expect((await call(owner, 'DELETE', `/suppressions/${sup.body.suppression?.id ?? sup.body.id}`, { reason: 'They asked again' })).status).toBe(200);
    await call(owner, 'POST', '/suppressions', { phone: number });
    const items = (await call(owner, 'GET', `/contacts/${person.body.id}/timeline`)).body.items as { type: string; purpose: string; granted: boolean }[];
    const withdrawn = items.filter((i) => i.type === 'consent' && !i.granted);
    expect(withdrawn.filter((i) => i.purpose === 'service')).toHaveLength(1);
    expect(withdrawn.filter((i) => i.purpose === 'promotional')).toHaveLength(0);
  });
});

describe('deleting a person (G14)', () => {
  it('removes the person and what is about them, keeps the call row without them, and keeps the do-not-call entry', async () => {
    const number = phone();
    const person = await add(owner, { name: 'Gone Soon', phone: number, email: 'gone@example.com' });
    const id = person.body.id as string;
    await call(owner, 'POST', '/suppressions', { phone: number });
    await call(owner, 'POST', `/contacts/${id}/consent`, { granted: true });
    const world = await assistant('Erase test');
    const su = superDatabase();
    const [session] = await su.db.execute<{ id: string }>(sql`
      insert into agent_sessions (organization_id, agent_id, agent_version_id) values (${orgId}, ${world.agentId}, ${world.versionId}) returning id`);
    const [voice] = await su.db.execute<{ id: string }>(sql`
      insert into voice_sessions (organization_id, session_id, status, contact_id, outcome, summary, duration_seconds, ended_at, provision_snapshot)
      values (${orgId}, ${session!.id}, 'ended', ${id}, 'confirmed', 'Talked about the order', 90, now(), '{"callerPhone":"919800000000","agentPrompt":"Hi Gone"}'::jsonb) returning id`);

    // A teammate's note on their call may carry their name.
    await su.db.execute(sql`insert into call_reviews (organization_id, voice_session_id, note, flagged) values (${orgId}, ${voice!.id}, 'Gone Soon wants a call after Diwali', true)`);

    expect((await call(analyst, 'DELETE', `/contacts/${id}`)).status).toBe(403);
    expect((await call(owner, 'DELETE', `/contacts/${id}`)).body).toEqual({ deleted: true });
    expect((await su.db.execute<{ note: string | null }>(sql`select note from call_reviews where voice_session_id = ${voice!.id}`))[0]!.note).toBeNull();
    expect((await call(owner, 'GET', `/contacts/${id}`)).status).toBe(404);
    expect((await call(owner, 'GET', '/contacts?q=Gone Soon')).body.total).toBe(0);
    expect((await call(owner, 'GET', '/contacts?q=gone@example')).body.total).toBe(0);

    const [row] = await su.db.execute<Any>(sql`select * from voice_sessions where id = ${voice!.id}`);
    expect(row).toMatchObject({ contact_id: null, summary: null, outcome: null, duration_seconds: 90 });
    expect(JSON.stringify(row.provision_snapshot)).not.toMatch(/callerPhone|Hi Gone/);
    const [left] = await su.db.execute<{ consents: string; blocked: string }>(sql`
      select (select count(*) from contact_consents where contact_id = ${id})::text as consents,
             (select count(*) from suppressions where organization_id = ${orgId} and phone = ${`+91${number}`})::text as blocked`);
    expect(left).toEqual({ consents: '0', blocked: '1' });
    const audits = await su.db.execute<{ metadata: unknown }>(sql`select metadata from audit_events where event_type = 'contact.deleted' and resource_id = ${id}`);
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0])).not.toContain(number);

    // A saved filter typed with a space is removed with the person (r2-2-2).
    const spaced = await add(owner, { name: 'Spaced Filter', phone: '+91 98117 22222' });
    const view = await call(owner, 'POST', '/contact-views', { name: 'Spaced', filter: { q: '98117 22222' } });
    expect((await call(owner, 'DELETE', `/contacts/${spaced.body.id}`)).status).toBe(200);
    expect(((await call(owner, 'GET', '/contact-views')).body.items ?? (await call(owner, 'GET', '/contact-views')).body).some((v: Any) => v.id === view.body.id)).toBe(false);

    // A call on the line must end first.
    const live = await add(owner, { name: 'On The Line', phone: phone() });
    const [liveSession] = await su.db.execute<{ id: string }>(sql`
      insert into agent_sessions (organization_id, agent_id, agent_version_id) values (${orgId}, ${world.agentId}, ${world.versionId}) returning id`);
    await su.db.execute(sql`
      insert into voice_sessions (organization_id, session_id, status, contact_id) values (${orgId}, ${liveSession!.id}, 'active', ${live.body.id})`);
    const refused = await call(owner, 'DELETE', `/contacts/${live.body.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/on a call now/);
    await su.close();
  });
});

describe('a person who applied for a job (G0, G14)', () => {
  it('shows up in Contacts, and deleting them there removes the candidate too', async () => {
    const job = await call(owner, 'POST', '/jobs', { title: 'Barista', description: 'Make coffee.' });
    const number = phone();
    const candidate = await call(owner, 'POST', '/candidates', { jobId: job.body.id, fullName: 'Applied Person', phone: number, countryCode: '+91' });
    expect(candidate.status).toBe(201);
    const found = await call(owner, 'GET', '/contacts?q=Applied Person');
    expect(found.body.total).toBe(1);
    expect(found.body.items[0]).toMatchObject({ source: 'recruitment' });
    expect((await call(owner, 'DELETE', `/contacts/${found.body.items[0].id}`)).status).toBe(200);
    const su = superDatabase();
    const [left] = await su.db.execute<{ n: string }>(sql`select count(*)::text as n from candidates where id = ${candidate.body.id}`);
    await su.close();
    expect(left!.n).toBe('0');
    expect((await call(owner, 'GET', '/contacts?q=Applied Person')).body.total).toBe(0);
  });
});

describe('deleting a candidate keeps what Contacts owns', () => {
  it('leaves the person, their list and their consent when the same number is on a list', async () => {
    const job = await call(owner, 'POST', '/jobs', { title: 'Cashier', description: 'Take payments.' });
    const number = phone();
    const candidate = await call(owner, 'POST', '/candidates', { jobId: job.body.id, fullName: 'Also A Customer', phone: number, countryCode: '+91' });
    const id = (await call(owner, 'GET', '/contacts?q=Also A Customer')).body.items[0].id as string;
    const list = await call(owner, 'POST', '/contact-lists', { name: 'Reminders' });
    await call(owner, 'POST', '/contacts/bulk', { select: { ids: [id] }, action: 'add_to_list', value: list.body.id });
    await call(owner, 'POST', `/contacts/${id}/consent`, { granted: true, wording: 'Said yes at the till' });
    expect((await call(owner, 'DELETE', `/candidates/${candidate.body.id}`)).status).toBe(200);
    const after = await call(owner, 'GET', `/contacts/${id}`);
    expect(after.status).toBe(200);
    const items = (await call(owner, 'GET', `/contacts/${id}/timeline`)).body.items as { type: string; source?: string }[];
    expect(items.map((i) => i.type)).toEqual(expect.arrayContaining(['consent', 'list_added']));
    // The answer given from a person's page says who asked.
    expect(items.find((i) => i.type === 'consent')!.source).toMatch(/^asked by /);
  });
});

describe('closing a workspace', () => {
  it('takes every People table with it', async () => {
    const mine = await call(rival, 'POST', '/contacts', { name: 'Closing', phone: phone(), tags: ['x'] });
    await call(rival, 'POST', '/contact-fields', { key: 'plan', label: 'Plan', type: 'text' });
    const list = await call(rival, 'POST', '/contact-lists', { name: 'Bye' });
    await call(rival, 'POST', '/contact-views', { name: 'Bye view', filter: {} });
    await call(rival, 'POST', '/contacts/bulk', { select: { ids: [mine.body.id] }, action: 'add_to_list', value: list.body.id });
    const up = await call(rival, 'POST', '/contact-imports', { fileName: 'a.csv', content: 'Name,Phone\nA,9811800001\n' });
    const su = superDatabase();
    const [org] = await su.db.execute<{ id: string }>(sql`select organization_id as id from contacts where id = ${mine.body.id}`);
    await su.db.execute(sql`delete from organizations where id = ${org!.id}`);
    const [left] = await su.db.execute<{ n: string }>(sql`
      select ((select count(*) from contacts where organization_id = ${org!.id}) + (select count(*) from contact_fields where organization_id = ${org!.id})
            + (select count(*) from contact_lists where organization_id = ${org!.id}) + (select count(*) from contact_list_members where organization_id = ${org!.id})
            + (select count(*) from contact_views where organization_id = ${org!.id}) + (select count(*) from contact_imports where organization_id = ${org!.id}))::text as n`);
    await su.close();
    expect(up.status).toBe(201);
    expect(left!.n).toBe('0');
  });
});
