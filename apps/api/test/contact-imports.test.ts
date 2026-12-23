/**
 * Uploading people from a spreadsheet (G2 to G5, G10): preview before saving, an existing person updated and
 * never erased, consent only for people who have none, the do-not-call list never cleared, big files in
 * batches that survive a restart and a second press of "Add".
 */

import 'reflect-metadata';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createContactImports, type ImportJob } from '../src/contacts/contact-imports.service.js';
import {
  createOrganization,
  registerUser,
  startApi,
  type ApiHarness,
  type TestActor,
} from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

// Response bodies are checked field by field; their shapes are the routes' own.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

let api: ApiHarness;
let owner: TestActor;
let rival: TestActor;
let orgId: string;

beforeAll(async () => {
  api = await startApi();
  owner = await registerUser(api, 'ci-owner');
  rival = await registerUser(api, 'ci-rival');
  orgId = await createOrganization(api, owner, 'City Foods');
  await createOrganization(api, rival, 'Rival Foods');
}, 120_000);

afterAll(async () => {
  await api?.close();
});

async function call<T = Any>(actor: TestActor, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object | Buffer | string, headers?: Record<string, string>) {
  const res = await api.request({ method, url, cookie: actor.cookie, ...(payload !== undefined ? { payload: payload as Any } : {}), ...(headers ? { headers } : {}) });
  let body: unknown = res.body;
  try { body = JSON.parse(res.body); } catch { /* a CSV */ }
  return { status: res.statusCode, body: body as T, raw: res.body };
}
const upload = (csv: string, fileName = 'people.csv') => call(owner, 'POST', '/contact-imports', { fileName, content: csv });
const ASK = { agreed: true, wording: 'Filled in the enquiry form on our website', listId: null };
const person = async (query: string) => (await call(owner, 'GET', `/contacts?q=${encodeURIComponent(query)}`)).body.items[0];

describe('a file that is not a CSV, and erasing a person who is in an upload', () => {
  it('refuses a spreadsheet saved as Excel with a plain 422, not a crash', async () => {
    const binary = await call(owner, 'POST', '/contact-imports', 'PK\u0003\u0004\u0000\u0000\nrandom\nbytes\n', { 'content-type': 'text/csv' });
    expect(binary.status).toBe(422);
    expect((await call(owner, 'POST', '/contact-imports', { fileName: 'a.csv', content: 'Name,Phone\nA\u0000B,9811800002\n' })).status).toBe(422);
    expect((await call(owner, 'POST', '/contact-imports', Buffer.from('Name,Phone\nJos\xe9,9811000001\n', 'latin1'), { 'content-type': 'text/csv' })).status).toBe(422);
    expect((await call(owner, 'POST', '/contact-imports', { fileName: 'a.csv', content: `Name,Phone\n${'x'.repeat(6000)},9811800003\n` })).status).toBe(422);
  });

  it('leaves no trace of an erased person in skipped rows, an unfinished file or a saved filter', async () => {
    const number = '9811722222';
    const made = await call(owner, 'POST', '/contacts', { name: 'Quentin Zzyzx', phone: number });
    await call(owner, 'POST', '/contact-views', { name: 'Find Quentin', filter: { q: 'Quentin Zzyzx' } });
    const other = await call(owner, 'POST', '/contact-views', { name: 'Other search', filter: { q: '981' } });
    const first = await call(owner, 'POST', '/contact-views', { name: 'Just Quen', filter: { q: 'Quen' } });
    const done = await upload(`Name,Phone\nQuentin Zzyzx,${number}\nQuentin Zzyzx,${number}\nNobody,\n`);
    await call(owner, 'POST', `/contact-imports/${done.body.id}/preview`, { mapping: { Name: 'name', Phone: 'phone' } });
    await call(owner, 'POST', `/contact-imports/${done.body.id}/confirm`, { agreed: false, listId: null });
    const waiting = await upload(`Name,Phone\nQuentin Zzyzx,${number}\nOther Person,9811722223\n`);
    expect((await call(owner, 'DELETE', `/contacts/${made.body.id}`)).status).toBe(200);
    const su = superDatabase();
    const [left] = await su.db.execute<{ n: string; raw: string }>(sql`
      select ((select count(*) from contact_views where organization_id = ${orgId} and (name || filter::text) ilike '%quentin%')
            + (select count(*) from contact_imports where organization_id = ${orgId} and (skipped::text || coalesce(raw, '')) ilike '%quentin%'))::text as n,
             (select raw from contact_imports where id = ${waiting.body.id}) as raw`);
    await su.close();
    expect(left!.n).toBe('0');
    expect(left!.raw).toContain('Other Person');
    // A part of their name or number may be someone else's search: it stays.
    const views = (await call(owner, 'GET', '/contact-views')).body;
    const ids = (views.items ?? views).map((v: { id: string }) => v.id);
    expect(ids).toEqual(expect.arrayContaining([other.body.id, first.body.id]));
  });
});

describe('upload and preview', () => {
  it('reads a CSV sent as a file, as plain text and as JSON, and a TSV by its tab', async () => {
    const csv = 'Full Name,Mobile Number,Plan\nAsha,98765 43210,Gold\n';
    const multipart = Buffer.from(`--B\r\nContent-Disposition: form-data; name="file"; filename="people.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--B--\r\n`);
    const a = await call(owner, 'POST', '/contact-imports', multipart, { 'content-type': 'multipart/form-data; boundary=B' });
    expect(a.status).toBe(201);
    expect(a.body.columns).toEqual([{ name: 'Full Name', target: 'name' }, { name: 'Mobile Number', target: 'phone' }, { name: 'Plan', target: null }]);
    expect(a.body.sample).toEqual([{ 'Full Name': 'Asha', 'Mobile Number': '98765 43210', Plan: 'Gold' }]);
    const b = await call(owner, 'POST', '/contact-imports', csv, { 'content-type': 'text/csv' });
    expect(b.body.totalRows).toBe(1);
    const c = await upload('Name\tPhone\nAsha\t9876543210\n');
    expect(c.body).toMatchObject({ delimiter: '\t', totalRows: 1 });
  });

  it('finds the number and the name by what is in the columns when the headings are in another language', async () => {
    const up = await upload('नाम,शहर कोड,फ़ोन\nआशा राव,560001,+91 98100 01234\nरवि,110001,98100 05678\n');
    expect((up.body.columns as { target: string | null }[]).map((c) => c.target)).toEqual(['name', null, 'phone']);
    // Nothing that is a number everywhere: the person chooses.
    const none = await upload('क,ख\nआशा,12\nरवि,98100 05678\n');
    expect((none.body.columns as { target: string | null }[]).some((c) => c.target === 'phone')).toBe(false);
  });

  it('adds nothing for a file with no phone column, and says so', async () => {
    const up = await upload('Name,Email\nAsha,a@example.com\n');
    const res = await call(owner, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping: { Name: 'name', Email: 'email' } });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain('Choose which column has the phone number');
  });

  it('refuses a file over 10 MB and one with over 10,000 rows, stating the limit', async () => {
    const big = await upload(`Name,Phone\n${'x'.repeat(11 * 1024 * 1024)},1\n`);
    expect(big.status).toBe(422);
    expect(JSON.stringify(big.body)).toContain('10 MB');
    const rows = await upload(`Name,Phone\n${'a,9876543210\n'.repeat(10_001)}`);
    expect(rows.status).toBe(422);
    expect(JSON.stringify(rows.body)).toContain('10000');
    expect((await upload('Name,Phone\n')).status).toBe(422);
  });

  it('shows what would happen before anything is saved', async () => {
    const up = await upload('Name,Phone,Email\nAsha,9811200001,\n,9811200002,\nBela,12345,\nCharu,9811200003,not-an-email\nDeep,9811200001,\n');
    const preview = await call(owner, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping: { Name: 'name', Phone: 'phone', Email: 'email' } });
    expect(preview.body).toMatchObject({ total: 5, ready: 1, existing: 0, needsFixing: 3, blocked: 0, repeated: 1 });
    expect(preview.body.rows).toEqual([
      { row: 3, reason: 'Name is missing.' },
      { row: 4, reason: 'Phone number doesn’t look right.' },
      { row: 5, reason: 'Email doesn’t look right.' },
    ]);
    expect((await call(owner, 'GET', '/contacts?q=9811200001')).body.total).toBe(0);
  });
});

describe('adding people (G4, G10)', () => {
  it('updates a person already there, never erases with a blank, and never clears the do-not-call list', async () => {
    await call(owner, 'POST', '/contacts', { name: 'Existing Person', phone: '9811300001', email: 'old@example.com', tags: ['vip'] });
    await call(owner, 'POST', '/contacts', { name: 'Blocked Person', phone: '9811300002' });
    await call(owner, 'POST', '/suppressions', { phone: '9811300002' });
    const up = await upload('Name,Phone,Email,Tags\n,98113 00001,new@example.com,"east, Hot"\nBlocked New Name,9811300002,b@example.com,\nFresh,9811300003,,\n');
    const mapping = { Name: 'name', Phone: 'phone', Email: 'email', Tags: 'tags' };
    expect((await call(owner, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping })).body).toMatchObject({ ready: 1, existing: 1, blocked: 1 });
    const done = await call(owner, 'POST', `/contact-imports/${up.body.id}/confirm`, ASK);
    expect(done.body).toMatchObject({ status: 'done', created: 1, updated: 1, skipped: 1, percent: 100 });

    expect(await person('9811300001')).toMatchObject({ name: 'Existing Person', email: 'new@example.com', tags: ['east', 'hot', 'vip'] });
    expect((await call(owner, 'GET', '/contacts?q=9811300001')).body.total).toBe(1);
    // The blocked person is untouched and still blocked.
    expect(await person('9811300002')).toMatchObject({ name: 'Blocked Person', email: null, blocked: true });
    const report = await call(owner, 'GET', `/contact-imports/${up.body.id}/skipped.csv`);
    expect(report.raw).toContain('3,On your do-not-call list.');
    expect((await call(owner, 'GET', '/suppressions')).body.suppressions).toHaveLength(1);
  });

  it('writes one consent record per person who has none, with source import, and keeps what is already there', async () => {
    await call(owner, 'POST', '/contacts', { name: 'Took It Back', phone: '9811400001' });
    const taken = await person('9811400001');
    await call(owner, 'POST', `/contacts/${taken.id}/consent`, { granted: false });
    const up = await upload('Name,Phone\nTook It Back,9811400001\nNew One,9811400002\nNew Two,9811400003\n');
    await call(owner, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping: { Name: 'name', Phone: 'phone' } });
    // No answer to the question: nothing is added.
    expect((await call(owner, 'POST', `/contact-imports/${up.body.id}/confirm`, { listId: null })).status).toBe(422);
    expect((await call(owner, 'POST', `/contact-imports/${up.body.id}/confirm`, { agreed: true, listId: null })).status).toBe(422);
    expect((await call(owner, 'GET', '/contacts?q=9811400002')).body.total).toBe(0);
    await call(owner, 'POST', `/contact-imports/${up.body.id}/confirm`, ASK);

    const su = superDatabase();
    const rows = await su.db.execute<{ phone: string; granted: boolean; source: string; wording: string | null }>(sql`
      select c.phone, cc.granted, cc.source, cc.wording from contact_consents cc join contacts c on c.id = cc.contact_id
      where c.organization_id = ${orgId} and c.phone like '+919811400%' order by c.phone, cc.created_at`);
    await su.close();
    expect(rows).toEqual([
      { phone: '+919811400001', granted: false, source: 'customer', wording: null },
      { phone: '+919811400002', granted: true, source: 'import', wording: ASK.wording },
      { phone: '+919811400003', granted: true, source: 'import', wording: ASK.wording },
    ]);
  });

  it('adds people without consent when the answer is no, and puts them on the list chosen', async () => {
    const list = await call(owner, 'POST', '/contact-lists', { name: 'Imported' });
    const up = await upload('Name,Phone\nNo Consent,9811500001\n');
    await call(owner, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping: { Name: 'name', Phone: 'phone' } });
    await call(owner, 'POST', `/contact-imports/${up.body.id}/confirm`, { agreed: false, listId: list.body.id });
    expect(await person('9811500001')).toMatchObject({ consent: { service: { state: 'none' } }, lists: [{ name: 'Imported' }], source: 'csv' });
    expect(((await call(owner, 'GET', '/contact-lists')).body.items as { id: string; count: number }[]).find((l) => l.id === list.body.id)?.count).toBe(1);
  });

  it('keeps the order of the file in the list, which is the order a campaign calls in', async () => {
    const list = await call(owner, 'POST', '/contact-lists', { name: 'In order' });
    const names = ['Zoya', 'Arun', 'Meera', 'Bala', 'Yash', 'Chitra'];
    const up = await upload(`Name,Phone\n${names.map((n, i) => `${n},98117${String(i).padStart(5, '0')}`).join('\n')}\n`);
    await call(owner, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping: { Name: 'name', Phone: 'phone' } });
    await call(owner, 'POST', `/contact-imports/${up.body.id}/confirm`, { agreed: false, listId: list.body.id });
    const su = superDatabase();
    const rows = await su.db.execute<{ name: string }>(sql`select c.name from contact_list_members m join contacts c on c.id = m.contact_id where m.list_id = ${list.body.id} order by m.added_at, m.contact_id`);
    await su.close();
    expect(rows.map((r) => r.name)).toEqual(names);
  });

  it('makes a cell that starts with = + - or @ safe in the report', async () => {
    const up = await upload('Name,Phone\n=HYPERLINK("http://x"),123\n@cmd,9811600001\n');
    await call(owner, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping: { Name: 'name', Phone: 'phone' } });
    await call(owner, 'POST', `/contact-imports/${up.body.id}/confirm`, { agreed: false, listId: null });
    const report = (await call(owner, 'GET', `/contact-imports/${up.body.id}/skipped.csv`)).raw;
    expect(report).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(report).not.toMatch(/(^|,)=HYPERLINK/m);
  });

  it('keeps one company’s uploads away from another', async () => {
    const up = await upload('Name,Phone\nPrivate,9811700001\n');
    expect((await call(rival, 'GET', `/contact-imports/${up.body.id}`)).status).toBe(404);
    expect((await call(rival, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping: { Name: 'name', Phone: 'phone' } })).status).toBe(404);
    expect((await call(rival, 'GET', `/contact-imports/${up.body.id}/skipped.csv`)).status).toBe(404);
  });
});

describe('a big file (G2)', () => {
  it('adds 4,980 of 5,000 rows with three own fields, reports the 20 bad ones, and does nothing the second time', async () => {
    for (const [key, type] of [['plan', 'text'], ['city', 'text'], ['visits', 'number']] as const) {
      await call(owner, 'POST', '/contact-fields', { key, label: key, type });
    }
    const lines = ['Name,Mobile,Plan,City,Visits'];
    for (let i = 0; i < 5000; i += 1) {
      const bad = i % 250 === 0; // 20 rows
      lines.push(`Person ${i},${bad ? 'oops' : `97${String(10_000_000 + i)}`},Gold,Pune,${i}`);
    }
    const up = await upload(lines.join('\n'));
    expect(up.body.columns.map((c: { target: string | null }) => c.target)).toEqual(['name', 'phone', 'field:plan', 'field:city', 'field:visits']);
    const mapping = Object.fromEntries(up.body.columns.map((c: { name: string; target: string }) => [c.name, c.target]));
    const preview = await call(owner, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping });
    expect(preview.body).toMatchObject({ total: 5000, ready: 4980, needsFixing: 20, existing: 0 });
    expect(preview.body.rows).toHaveLength(20);

    const done = await call(owner, 'POST', `/contact-imports/${up.body.id}/confirm`, ASK);
    expect(done.body).toMatchObject({ status: 'done', created: 4980, skipped: 20, processedRows: 5000, percent: 100 });
    const again = await call(owner, 'POST', `/contact-imports/${up.body.id}/confirm`, ASK);
    expect(again.body).toMatchObject({ status: 'done', created: 4980 });
    expect(await person('9710000001')).toMatchObject({ fields: { plan: 'Gold', city: 'Pune', visits: 1 } });

    const report = (await call(owner, 'GET', `/contact-imports/${up.body.id}/skipped.csv`)).raw.trim().split('\r\n');
    expect(report).toHaveLength(21);
    expect(report[1]).toBe('2,Phone number doesn’t look right.,Person 0,oops,Gold,Pune,0');
    // The file's text is gone once the import is done.
    const su = superDatabase();
    const [kept] = await su.db.execute<{ raw: string | null }>(sql`select raw from contact_imports where id = ${up.body.id}`);
    await su.close();
    expect(kept!.raw).toBeNull();
  }, 120_000);

  it('carries on after a restart and changes nothing when run twice', async () => {
    const lines = ['Name,Phone'];
    for (let i = 0; i < 1200; i += 1) lines.push(`Batch ${i},${String(9_600_000_000 + i)}`);
    const up = await upload(lines.join('\n'));
    await call(owner, 'POST', `/contact-imports/${up.body.id}/preview`, { mapping: { Name: 'name', Phone: 'phone' } });

    // The queue is a stand-in that only records the job; the batches are run by hand.
    const queued: { name: string; job: ImportJob }[] = [];
    const boss = { send: async (name: string, job: ImportJob) => void queued.push({ name, job }) } as unknown as PgBoss;
    const database = appDatabase();
    const first = createContactImports({ database, boss });
    const started = await first.confirm({ organizationId: orgId, userId: owner.userId }, up.body.id, { ...ASK, purpose: 'service', listId: null });
    expect(started).toMatchObject({ status: 'running', processedRows: 0 });
    expect(queued).toHaveLength(1);
    // Pressing it again changes nothing and queues nothing more.
    await first.confirm({ organizationId: orgId, userId: owner.userId }, up.body.id, { ...ASK, purpose: 'service', listId: null });
    expect(queued).toHaveLength(1);

    const job = queued[0]!.job;
    expect(await first.run(job, 1)).toBe('running');
    expect(await first.get({ organizationId: orgId, userId: owner.userId }, up.body.id)).toMatchObject({ status: 'running', processedRows: 500, created: 500, percent: 41 });

    // The process dies. A new one finds the import still running and queues it again.
    const second = createContactImports({ database, boss });
    expect(await second.resumeRunning()).toBeGreaterThanOrEqual(1);
    expect(queued.at(-1)!.job.importId).toBe(up.body.id);
    expect(await second.run(job, 1)).toBe('running');
    expect(await second.run(job)).toBe('done');
    // A leftover duplicate job does nothing.
    expect(await second.run(job)).toBe('done');
    expect(await second.get({ organizationId: orgId, userId: owner.userId }, up.body.id)).toMatchObject({ status: 'done', created: 1200, updated: 0, skipped: 0, processedRows: 1200 });
    expect((await call(owner, 'GET', '/contacts?q=96000')).body.total).toBe(1200);
    await database.close();
  }, 120_000);
});
