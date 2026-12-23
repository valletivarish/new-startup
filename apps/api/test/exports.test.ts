/**
 * Downloads of people and calls (G13, K13, H14), the activity log of them, erasing, and taking a number off the
 * do-not-call list (R3). Real API, real row-level security, files in a temporary folder.
 */
import 'reflect-metadata';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';
import type { Permission } from '@platform/permissions';

import { createLocalObjectStorage } from '../src/knowledge/local-object-storage.js';
import { createExports, deleteExportFiles, type ExportJob } from '../src/exports/exports.service.js';
import { expireExports } from '../src/privacy/erase.js';
import { EXPORTS } from '../src/tokens.more.js';
import { acceptInvitation, createOrganization, inviteAndCaptureToken, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const root = mkdtempSync(join(tmpdir(), 'exports-test-'));
const db = appDatabase();
const sup = superDatabase();
const run = <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) => sup.db.execute<T>(q);
let api: ApiHarness;
let owner: TestActor;
let rival: TestActor;
let analyst: TestActor;
let viewer: TestActor;
let orgId: string;
let agentId: string;
let versionId: string;
let counter = 0;

const CONFIG = {
  identity: { displayName: 'Maya', voice: null },
  purpose: 'Confirm cash-on-delivery orders before they ship.',
  fields: [
    { key: 'address_ok', label: 'Is the address right?', type: 'yes_no', required: true },
    { key: 'slot', label: 'Best time', type: 'text', required: false },
  ],
  outcomes: [{ code: 'confirmed', label: 'Confirmed', when: 'They agree to the order' }],
};

beforeAll(async () => {
  api = await startApi({ STORAGE_ROOT: root });
  owner = await registerUser(api, 'ex-owner');
  rival = await registerUser(api, 'ex-rival');
  analyst = await registerUser(api, 'ex-analyst');
  viewer = await registerUser(api, 'ex-viewer');
  orgId = await createOrganization(api, owner, 'City Foods');
  await createOrganization(api, rival, 'Rival Foods');
  for (const [actor, role] of [[analyst, 'analyst'], [viewer, 'viewer']] as const) {
    const token = await inviteAndCaptureToken(api, owner, actor.email, role);
    expect((await acceptInvitation(api, actor, token)).statusCode).toBeLessThan(300);
  }
  agentId = (await run<{ id: string }>(sql`
    insert into agents (organization_id, name, status, created_by_user_id) values (${orgId}, 'Orders', 'published', ${owner.userId}) returning id`))[0]!.id;
  versionId = (await run<{ id: string }>(sql`
    insert into agent_versions (organization_id, agent_id, version, configuration, status, published_at)
    values (${orgId}, ${agentId}, 1, ${JSON.stringify(CONFIG)}::jsonb, 'published', now()) returning id`))[0]!.id;
}, 120_000);

afterAll(async () => {
  await db.close();
  await sup.close();
  await api?.close();
  rmSync(root, { recursive: true, force: true });
});

async function call<T = Any>(actor: TestActor, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  const res = await api.request({ method, url, cookie: actor.cookie, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: (res.body && res.headers['content-type']?.toString().includes('json') ? JSON.parse(res.body) : null) as T, raw: res.rawPayload, text: res.body };
}

/** A spreadsheet as rows of cells (quotes, doubled quotes, line breaks inside a cell), after the byte-order mark. */
function parseCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') continue;
    else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  return rows;
}
const fileOf = async (actor: TestActor, id: string) => call(actor, 'GET', `/exports/${id}/file`);

async function seedCall(contactId: string | null, o: { at?: Date; outcome?: string | null; reason?: string | null; campaignId?: string | null; practice?: boolean; transcript?: object[]; answers?: object; summary?: string | null } = {}) {
  const session = (await run<{ id: string }>(sql`
    insert into agent_sessions (organization_id, agent_id, agent_version_id, channel) values (${orgId}, ${agentId}, ${versionId}, 'phone') returning id`))[0]!;
  const at = (o.at ?? new Date()).toISOString();
  return (await run<{ id: string }>(sql`
    insert into voice_sessions (organization_id, session_id, provider, engine, status, duration_seconds, failure_reason, is_test, contact_id, campaign_id,
                                outcome, summary, results, transcript, provision_snapshot, started_at, ended_at)
    values (${orgId}, ${session.id}, 'own_loop', 'own_loop_google_voice', ${o.reason ? 'failed' : 'ended'}, ${o.reason ? 0 : 45}, ${o.reason ?? null}, ${o.practice ?? false},
            ${contactId}, ${o.campaignId ?? null}, ${o.outcome ?? null}, ${o.summary ?? null}, ${JSON.stringify({ fields: o.answers ?? {} })}::jsonb,
            ${JSON.stringify(o.transcript ?? [{ role: 'agent', message: 'Hello' }, { role: 'user', message: 'Hi, yes' }])}::jsonb,
            ${JSON.stringify({ kind: 'assistant' })}::jsonb, ${at}::timestamptz, ${at}::timestamptz)
    returning id`))[0]!.id;
}

describe('contacts download (G13)', () => {
  let listId: string;
  const ids: string[] = [];

  beforeAll(async () => {
    expect((await call(owner, 'POST', '/contact-fields', { key: 'plan', label: 'Plan', type: 'text' })).status).toBe(201);
    expect((await call(owner, 'POST', '/contact-fields', { key: 'city', label: 'City', type: 'text' })).status).toBe(201);
    listId = (await call(owner, 'POST', '/contact-lists', { name: 'Practice list' })).body.id;
    for (let i = 0; i < 20; i += 1) {
      const name = i === 0 ? 'आशा राव' : i === 1 ? '=HYPERLINK("http://x.example.test")' : `Person ${i}, Jr`;
      const made = await call(owner, 'POST', '/contacts', { name, phone: `98${String(40_000_000 + (counter += 1))}`, email: `p${i}@example.test`, tags: ['vip'], fields: { plan: 'Gold' } });
      expect(made.status).toBe(201);
      ids.push(made.body.id);
    }
    expect((await call(owner, 'POST', '/contacts/bulk', { select: { ids }, action: 'add_to_list', value: listId })).body.changed).toBe(20);
    // Practice calls: a result, a summary, and saved answers. Two assistants' questions, one of them only in some calls.
    for (const [i, id] of ids.entries()) {
      await seedCall(id, {
        outcome: 'confirmed', practice: true, summary: i === 0 ? 'पता सही है' : `Confirmed ${i}`,
        answers: i % 2 === 0 ? { address_ok: true, slot: 'Evening' } : { address_ok: false },
        transcript: [{ role: 'agent', message: 'Hello' }, { role: 'user', message: `Yes, line ${i}\nsecond line` }],
      });
    }
  }, 120_000);

  it('gives a list of 20 as a file with 20 rows, the answers as columns and Hindi that opens', async () => {
    const made = await call(owner, 'POST', '/exports', { kind: 'contacts', listId });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ status: 'ready', rows: 20, kind: 'contacts', includes: { phone: true, transcripts: false, recordings: false } });
    const info = await call(owner, 'GET', `/exports/${made.body.id}`);
    expect(info.body.expiresAt).toBe(made.body.expiresAt);
    expect(new Date(made.body.expiresAt).getTime() - new Date(made.body.createdAt).getTime()).toBe(24 * 3_600_000);

    const file = await fileOf(owner, made.body.id);
    expect(file.status).toBe(200);
    expect(file.raw.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const rows = parseCsv(file.raw.toString('utf8'));
    expect(rows).toHaveLength(21);
    const head = rows[0]!;
    // Columns by their labels, in a fixed order: own fields as set up, then the answers in the assistant's order.
    expect(head).toEqual(expect.arrayContaining(['Name', 'Phone', 'Plan', 'City', 'Last result', 'Summary', 'Is the address right?', 'Best time']));
    expect(head.indexOf('Is the address right?')).toBeLessThan(head.indexOf('Best time'));
    expect(head).not.toContain('Transcript');
    const text = file.raw.toString('utf8');
    expect(text).toContain('आशा राव');
    expect(text).toContain('पता सही है');
    // A cell that would run as a formula is saved with a quote in front.
    expect(text).toContain(`'=HYPERLINK`);
    const col = (name: string) => head.indexOf(name);
    const asha = rows.find((r) => r[col('Name')] === 'आशा राव')!;
    expect(asha[col('Last result')]).toBe('Confirmed');
    expect(asha[col('Is the address right?')]).toBe('Yes');
    expect(asha[col('Plan')]).toBe('Gold');
  });

  it('adds a transcript column only when ticked, and keeps line breaks inside one cell', async () => {
    const made = await call(owner, 'POST', '/exports', { kind: 'contacts', listId, transcripts: true });
    const rows = parseCsv((await fileOf(owner, made.body.id)).raw.toString('utf8'));
    expect(rows).toHaveLength(21);
    const t = rows[0]!.indexOf('Transcript');
    expect(t).toBeGreaterThan(-1);
    expect(rows.slice(1).every((r) => r.length === rows[0]!.length)).toBe(true);
    expect(rows.slice(1).some((r) => r[t]!.includes('Person: Yes, line') && r[t]!.includes('\nsecond line'))).toBe(true);
  });

  it('works from a selection and from a search, and as many rows as the People list says', async () => {
    const some = await call(owner, 'POST', '/exports', { kind: 'contacts', ids: ids.slice(0, 7) });
    expect(some.body.rows).toBe(7);
    const search = await call(owner, 'POST', '/exports', { kind: 'contacts', filter: { q: 'Person' } });
    const total = (await call(owner, 'GET', '/contacts?q=Person')).body.total;
    expect(search.body.rows).toBe(total);
    expect(parseCsv((await fileOf(owner, search.body.id)).raw.toString('utf8'))).toHaveLength(total + 1);
    // Nothing to give is a file with only its header, not an error.
    const none = await call(owner, 'POST', '/exports', { kind: 'contacts', filter: { q: 'nobody-called-this' } });
    expect(none.body.rows).toBe(0);
    expect(parseCsv((await fileOf(owner, none.body.id)).raw.toString('utf8'))).toHaveLength(1);
  });

  it('refuses what cannot be asked for, and anyone without the right', async () => {
    expect((await call(owner, 'POST', '/exports', { kind: 'contacts' })).status).toBe(422);
    expect((await call(owner, 'POST', '/exports', { kind: 'contacts', listId, ids })).status).toBe(422);
    expect((await call(owner, 'POST', '/exports', { kind: 'contacts', listId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    expect((await call(owner, 'POST', '/exports', { kind: 'campaign' })).status).toBe(422);
    expect((await call(owner, 'POST', '/exports', { kind: 'campaign', campaignId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    expect((await call(owner, 'POST', '/exports', { kind: 'contacts', listId, extra: 1 })).status).toBe(422);
    for (const who of [analyst, viewer]) expect((await call(who, 'POST', '/exports', { kind: 'contacts', listId })).status).toBe(403);
  });

  it('gives one person’s full data in one go: every call with transcript, summary, answers and a recording link of 15 minutes', async () => {
    const callId = await seedCall(ids[2]!, { outcome: 'confirmed', summary: 'Second call', answers: { slot: 'Morning' } });
    await run(sql`update voice_sessions set recording_key = 'recordings/p.mp3' where id = ${callId}`);
    const res = await call<Any>(owner, 'GET', `/exports/contact/${ids[2]}`);
    expect(res.status).toBe(200);
    expect(res.body.person).toMatchObject({ name: 'Person 2, Jr', onDoNotCallList: false });
    expect(res.body.person.phone).toMatch(/^\+91/);
    expect(res.body.lists).toEqual(['Practice list']);
    expect(res.body.calls).toHaveLength(2);
    const second = res.body.calls.find((c: Any) => c.id === callId);
    expect(second).toMatchObject({ summary: 'Second call', answers: { 'Best time': 'Morning' } });
    expect(second.transcript.length).toBeGreaterThan(0);
    const minutes = (new Date(second.recording.expiresAt).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
    expect(second.recording.url).toContain(`/recordings/${orgId}/${callId}?exp=`);
    expect((await call(analyst, 'GET', `/exports/contact/${ids[2]}`)).status).toBe(403);
    expect((await call(rival, 'GET', `/exports/contact/${ids[2]}`)).status).toBe(404);
    expect((await call(owner, 'GET', '/exports/contact/not-an-id')).status).toBe(422);
    const logged = await run<{ metadata: Record<string, unknown> }>(sql`select metadata from audit_events where resource_id = ${ids[2]} and event_type = 'contacts.exported'`);
    expect(logged[0]!.metadata).toMatchObject({ rows: 2, transcripts: true, recordings: true });
  });

  it('is open to the roles that may export, with the same rows, and shut to the rest', async () => {
    for (const role of ['administrator', 'recruiter', 'agent_manager', 'knowledge_manager'] as const) {
      const who = await registerUser(api, `ex-${role}`);
      expect((await acceptInvitation(api, who, await inviteAndCaptureToken(api, owner, who.email, role))).statusCode).toBeLessThan(300);
      const res = await call(who, 'POST', '/exports', { kind: 'contacts', listId });
      if (['administrator', 'recruiter'].includes(role)) {
        expect(res.status, role).toBe(201);
        expect(res.body.rows).toBe(20);
        expect(res.body.includes.phone).toBe(true);
      } else {
        expect(res.status, role).toBe(403);
      }
    }
  });

  it('is kept apart by workspace', async () => {
    const made = await call(owner, 'POST', '/exports', { kind: 'contacts', listId });
    for (const url of [`/exports/${made.body.id}`, `/exports/${made.body.id}/file`]) {
      expect((await call(rival, 'GET', url)).status).toBe(404);
      expect((await call(analyst, 'GET', url)).status).toBe(403);
    }
    // Their own export of the same list id finds no list.
    expect((await call(rival, 'POST', '/exports', { kind: 'contacts', listId })).status).toBe(404);
    expect((await call(rival, 'POST', '/exports', { kind: 'contacts', ids })).body.rows).toBe(0);
  });

  it('writes each download to the activity log with the filter, the rows and what it holds, without the search words', async () => {
    const made = await call(owner, 'POST', '/exports', { kind: 'contacts', filter: { q: 'Person' }, transcripts: true });
    await fileOf(owner, made.body.id);
    const events = await run<{ event_type: string; metadata: Record<string, unknown> }>(sql`
      select event_type, metadata from audit_events where organization_id = ${orgId} and resource_id = ${made.body.id} order by created_at`);
    const done = events.find((e) => e.event_type === 'contacts.exported')!;
    expect(done.metadata).toMatchObject({ rows: made.body.rows, transcripts: true, recordings: false });
    expect(String(done.metadata['filter'])).toContain('[search]');
    expect(String(done.metadata['filter'])).not.toContain('Person');
    expect(events.map((e) => e.event_type)).toContain('exports.downloaded');
  });

  it('puts a name or a number nowhere in the log', async () => {
    const rowsLogged = await run<{ metadata: unknown }>(sql`select metadata from audit_events where organization_id = ${orgId} and event_type like '%exported'`);
    const all = JSON.stringify(rowsLogged);
    expect(all).not.toContain('आशा');
    expect(all).not.toMatch(/\+91\d{10}/);
  });
});

describe('calls download (K13, H14)', () => {
  it('has exactly as many rows as the Calls list says, for the same filter', async () => {
    const contact = (await call(owner, 'POST', '/contacts', { name: 'Call Person', phone: `98${String(50_000_000 + (counter += 1))}` })).body.id as string;
    const base = Date.now() - 2 * 86_400_000;
    for (let i = 0; i < 37; i += 1) await seedCall(contact, { at: new Date(base + i * 60_000), outcome: i % 3 === 0 ? 'confirmed' : null, answers: i % 3 === 0 ? { address_ok: true } : {} });
    for (let i = 0; i < 5; i += 1) await seedCall(contact, { at: new Date(base + i * 61_000), reason: 'no_answer' });
    await seedCall(contact, { practice: true });

    for (const filter of [{}, { result: 'confirmed' }, { result: 'didnt_connect' }, { direction: 'out', minSeconds: 30 }]) {
      const q = new URLSearchParams(filter as Record<string, string>).toString();
      const list = await call(owner, 'GET', `/calls?${q}`);
      const made = await call(owner, 'POST', '/exports', { kind: 'calls', filter });
      expect(made.body.rows).toBe(list.body.total);
      const rows = parseCsv((await fileOf(owner, made.body.id)).raw.toString('utf8'));
      expect(rows).toHaveLength(list.body.total + 1);
      expect(rows[0]).toEqual(expect.arrayContaining(['Call id', 'Date and time (India)', 'Direction', 'Assistant', 'Seconds', 'Minutes charged', 'Result', 'Reason it did not connect']));
    }
    const all = parseCsv((await fileOf(owner, (await call(owner, 'POST', '/exports', { kind: 'calls', filter: { result: 'didnt_connect' } })).body.id)).raw.toString('utf8'));
    expect(all.slice(1).every((r) => r[all[0]!.indexOf('Reason it did not connect')] !== '')).toBe(true);
    // The same practice-call rule as the list: asked for, they are there.
    const withPractice = await call(owner, 'POST', '/exports', { kind: 'calls', filter: { practice: true } });
    expect(withPractice.body.rows).toBe((await call(owner, 'GET', '/calls?practice=true')).body.total);
    expect((await call(owner, 'POST', '/exports', { kind: 'calls', filter: { from: 'yesterday-ish' } })).status).toBe(422);
    expect((await call(owner, 'POST', '/exports', { kind: 'calls', filter: { nope: 1 } })).status).toBe(422);
  });

  it('gives a campaign one row for each attempt, numbered, and nothing of another campaign', async () => {
    const campaign = (await run<{ id: string }>(sql`insert into campaigns (organization_id, name) values (${orgId}, 'December orders') returning id`))[0]!.id;
    const other = (await run<{ id: string }>(sql`insert into campaigns (organization_id, name) values (${orgId}, 'Other') returning id`))[0]!.id;
    const people: string[] = [];
    for (let i = 0; i < 3; i += 1) people.push((await call(owner, 'POST', '/contacts', { name: `Camp ${i}`, phone: `98${String(60_000_000 + (counter += 1))}` })).body.id);
    const t0 = Date.now() - 3_600_000;
    for (const [i, id] of people.entries()) {
      await seedCall(id, { campaignId: campaign, at: new Date(t0 + i * 1000), reason: 'no_answer' });
      await seedCall(id, { campaignId: campaign, at: new Date(t0 + 600_000 + i * 1000), outcome: 'confirmed', summary: `Done ${i}`, answers: { address_ok: true } });
    }
    await seedCall(people[0]!, { campaignId: other });
    const made = await call(owner, 'POST', '/exports', { kind: 'campaign', campaignId: campaign });
    expect(made.body.rows).toBe(6);
    const rows = parseCsv((await fileOf(owner, made.body.id)).raw.toString('utf8'));
    const head = rows[0]!;
    expect(rows).toHaveLength(7);
    const attempts = rows.slice(1).map((r) => `${r[head.indexOf('Name')]}:${r[head.indexOf('Attempt')]}:${r[head.indexOf('Result')]}`).sort();
    expect(attempts).toEqual(['Camp 0:1:Didn\'t connect, rang out', 'Camp 0:2:Confirmed', 'Camp 1:1:Didn\'t connect, rang out', 'Camp 1:2:Confirmed', 'Camp 2:1:Didn\'t connect, rang out', 'Camp 2:2:Confirmed']);
    expect(rows.every((r) => r[head.indexOf('Campaign')] === 'December orders' || r === head)).toBe(true);
    expect(head).toContain('Is the address right?');
    const log = await run<{ event_type: string }>(sql`select event_type from audit_events where resource_id = ${made.body.id}`);
    expect(log.map((e) => e.event_type)).toContain('campaigns.exported');
  });
});

describe('who may have a file, and what it holds', () => {
  const org = () => ({ organizationId: orgId, userId: owner.userId });
  const logged: string[] = [];
  const service = (boss: { send: (queue: string, job: object) => Promise<unknown> } | null) =>
    createExports({
      database: db,
      storage: createLocalObjectStorage(root),
      audit: { record: async (e) => void logged.push(`${e.eventType}:${e.resourceId}`) },
      apiUrl: 'http://localhost:3001',
      boss: boss as never,
    });
  const canOf = (...held: Permission[]) => (p: Permission) => held.includes(p);
  const RECRUITER_WITHOUT_NUMBERS = canOf('contacts.export', 'contacts.read', 'candidates.read', 'calls.read', 'calls.read_transcript', 'calls.read_recording');
  const WITH_NUMBERS = canOf('contacts.export', 'contacts.read', 'candidates.read', 'candidates.read_pii', 'calls.read', 'calls.read_transcript', 'calls.read_recording');

  it('leaves the phone column out without number access, and transcripts and recording links without theirs', async () => {
    const exports = service(null);
    const without = await exports.start(org(), canOf('contacts.export', 'contacts.read', 'candidates.read'), { kind: 'contacts', filter: { q: 'Person' }, transcripts: true, recordings: true });
    expect(without.includes).toEqual({ phone: false, transcripts: false, recordings: false });
    const rows = parseCsv(Buffer.concat(await collect((await exports.file(org(), WITH_NUMBERS, without.id))!.stream)).toString('utf8'));
    expect(rows[0]).not.toContain('Phone');
    expect(rows[0]).not.toContain('Email');
    expect(rows[0]).not.toContain('Transcript');
    expect(JSON.stringify(rows)).not.toMatch(/\+91\d{10}/);

    const full = await exports.start(org(), WITH_NUMBERS, { kind: 'contacts', filter: { q: 'Person' }, transcripts: true, recordings: true });
    expect(full.includes).toEqual({ phone: true, transcripts: true, recordings: true });
    // Someone who may not see numbers or transcripts cannot have this file, whoever asked for it.
    expect(await exports.get(org(), RECRUITER_WITHOUT_NUMBERS, full.id)).toBeNull();
    expect(await exports.file(org(), RECRUITER_WITHOUT_NUMBERS, full.id)).toBeNull();
    expect(await exports.file(org(), canOf('contacts.read', 'candidates.read_pii', 'calls.read_transcript', 'calls.read_recording'), full.id)).toBeNull();
    expect(await exports.file(org(), WITH_NUMBERS, full.id)).not.toBeNull();
    // The calls kind is for those who hold the calls download right.
    await expect(exports.start(org(), WITH_NUMBERS, { kind: 'calls' })).rejects.toMatchObject({ status: 403 });
    const calls = await exports.start(org(), canOf('candidates.export', 'calls.read', 'contacts.read'), { kind: 'calls' });
    expect(parseCsv(Buffer.concat(await collect((await exports.file(org(), canOf('candidates.export', 'calls.read', 'contacts.read'), calls.id))!.stream)).toString('utf8'))[0]).not.toContain('Phone');
  });

  it('gives recording links only for calls that have a recording, as a sign-in link', async () => {
    const withRec = await seedCall((await call(owner, 'POST', '/contacts', { name: 'Rec Person', phone: `98${String(70_000_000 + (counter += 1))}` })).body.id);
    await run(sql`update voice_sessions set recording_key = 'recordings/x.mp3' where id = ${withRec}`);
    const may = canOf('candidates.export', 'candidates.read_pii', 'contacts.read', 'calls.read', 'calls.read_transcript', 'calls.read_recording');
    const made = await service(null).start(org(), may, { kind: 'calls', filter: { q: 'Hi, yes' }, recordings: true });
    const rows = parseCsv(Buffer.concat(await collect((await service(null).file(org(), may, made.id))!.stream)).toString('utf8'));
    const col = rows[0]!.indexOf('Recording link');
    expect(col).toBeGreaterThan(-1);
    const links = rows.slice(1).map((r) => r[col]).filter(Boolean);
    const recorded = await run<{ id: string }>(sql`select id from voice_sessions where organization_id = ${orgId} and recording_key is not null`);
    expect(links.sort()).toEqual(recorded.map((r) => `http://localhost:3001/calls/${r.id}/recording`).sort());
    expect(links).toContain(`http://localhost:3001/calls/${withRec}/recording`);
  });

  it('prepares a large file in the queue, safe to run twice, in batches, and removes it after 24 hours', async () => {
    await run(sql`
      insert into contacts (organization_id, phone, name, tags, source)
      select ${orgId}::uuid, '+91' || (7100000000 + i)::text, 'Bulk ' || i, '{}'::text[], 'csv' from generate_series(1, 1200) i`);
    const sent: { queue: string; job: ExportJob }[] = [];
    const exports = service({ send: async (queue, job) => void sent.push({ queue, job: job as ExportJob }) });
    const made = await exports.start(org(), WITH_NUMBERS, { kind: 'contacts', filter: { q: 'Bulk' } });
    expect(made).toMatchObject({ status: 'preparing', rows: null });
    expect(sent).toHaveLength(1);
    expect((await exports.file(org(), WITH_NUMBERS, made.id).catch((e: Any) => e.status))).toBe(409);

    // A run cut short left a part behind: the next run removes it.
    const stale = `exports/${made.id}/stale`;
    const storage = createLocalObjectStorage(root);
    await storage.put({ organizationId: orgId, key: `${stale}/000000.csv`, contentType: 'text/csv', body: Buffer.from('old') });
    await run(sql`update data_exports set object_key = ${stale} where id = ${made.id}`);

    await exports.work(sent[0]!.job, 0, 5);
    await exports.work(sent[0]!.job, 1, 5);
    expect(await storage.exists(orgId, `${stale}/000000.csv`)).toBe(false);
    const ready = (await exports.get(org(), WITH_NUMBERS, made.id))!;
    expect(ready).toMatchObject({ status: 'ready', rows: 1200 });
    const rows = parseCsv(Buffer.concat(await collect((await exports.file(org(), WITH_NUMBERS, made.id))!.stream)).toString('utf8'));
    expect(rows).toHaveLength(1201);
    expect(new Set(rows.slice(1).map((r) => r[0])).size).toBe(1200);
    // Parts of 500 rows: three of them, no more.
    const key = (await run<{ object_key: string; request: { parts: number } }>(sql`select object_key, request from data_exports where id = ${made.id}`))[0]!;
    expect(key.request.parts).toBe(3);
    // One entry in the activity log, though the job ran twice.
    expect(logged.filter((e) => e === `contacts.exported:${made.id}`)).toHaveLength(1);

    // After 24 hours the sweep removes the file and its record.
    await run(sql`update data_exports set expires_at = now() - interval '1 minute' where id = ${made.id}`);
    expect(await exports.file(org(), WITH_NUMBERS, made.id).catch((e: Any) => e.status)).toBe(410);
    expect(await exports.get(org(), WITH_NUMBERS, made.id).catch((e: Any) => e.status)).toBe(410);
    const swept = await exports.sweep();
    expect(swept.removed).toBeGreaterThanOrEqual(1);
    expect(await storage.exists(orgId, `${key.object_key}/000000.csv`)).toBe(false);
    expect((await run(sql`select 1 from data_exports where id = ${made.id}`)).length).toBe(0);
  }, 120_000);

  it('marks a file failed when the job keeps failing, and keeps nothing of it', async () => {
    const sent: ExportJob[] = [];
    const exports = service({ send: async (_q, job) => void sent.push(job as ExportJob) });
    await run(sql`
      insert into contacts (organization_id, phone, name, source) select ${orgId}::uuid, '+91' || (7300000000 + i)::text, 'Fail ' || i, 'csv' from generate_series(1, 600) i`);
    const made = await exports.start(org(), WITH_NUMBERS, { kind: 'contacts', filter: { q: 'Fail ' } });
    // The workspace's storage goes away mid-way: the run throws, the queue tries again, and the last try marks it failed.
    const broken = createExports({ database: db, storage: { ...createLocalObjectStorage(root), put: async () => { throw new Error('disk full'); } }, audit: { record: async () => undefined }, apiUrl: 'x', boss: null });
    await expect(broken.work(sent[0]!, 0, 5)).rejects.toThrow('disk full');
    expect((await exports.get(org(), WITH_NUMBERS, made.id))!.status).toBe('preparing');
    await broken.work(sent[0]!, 5, 5);
    expect(await exports.get(org(), WITH_NUMBERS, made.id)).toMatchObject({ status: 'failed', error: expect.stringContaining('Ask for it again') });
    await expect(exports.file(org(), WITH_NUMBERS, made.id)).rejects.toMatchObject({ status: 410 });
  });
});

describe('erasing', () => {
  it('stops prepared files working at once and removes them, when a person is erased', async () => {
    const person = (await call(owner, 'POST', '/contacts', { name: 'Gone Soon', phone: `98${String(80_000_000 + (counter += 1))}` })).body.id as string;
    const made = await call(owner, 'POST', '/exports', { kind: 'contacts', ids: [person] });
    expect(parseCsv((await fileOf(owner, made.body.id)).raw.toString('utf8'))[1]![0]).toBe('Gone Soon');
    expect((await call(owner, 'DELETE', `/contacts/${person}`)).status).toBeLessThan(300);
    expect((await fileOf(owner, made.body.id)).status).toBe(410);
    expect((await call(owner, 'GET', `/exports/${made.body.id}`)).status).toBe(410);
    // The next sweep removes the bytes and the record.
    const swept = await api.built.app.get<ReturnType<typeof createExports>>(EXPORTS).sweep();
    expect(swept.removed).toBeGreaterThanOrEqual(1);
    expect((await run(sql`select 1 from data_exports where id = ${made.body.id}`)).length).toBe(0);
    const left = readdirSync(join(root, orgId), { recursive: true }).filter((f) => String(f).startsWith(`exports/${made.body.id}`) && String(f).endsWith('.csv'));
    expect(left).toEqual([]);
  });

  it('forgets a search word in the request of a download when the person is erased', async () => {
    const person = (await call(owner, 'POST', '/contacts', { name: 'Zorba Quillfeather', phone: `98${String(80_000_000 + (counter += 1))}` })).body.id as string;
    const made = await call(owner, 'POST', '/exports', { kind: 'contacts', filter: { q: 'Zorba' } });
    expect((await call(owner, 'DELETE', `/contacts/${person}`)).status).toBeLessThan(300);
    expect(JSON.stringify((await run(sql`select request from data_exports where id = ${made.body.id}`))[0])).not.toContain('Zorba');
  });

  it('removes every prepared file of a workspace being deleted', async () => {
    const made = await call(owner, 'POST', '/exports', { kind: 'contacts', filter: { q: 'Person' } });
    const storage = createLocalObjectStorage(root);
    const prefix = (await run<{ object_key: string }>(sql`select object_key from data_exports where id = ${made.body.id}`))[0]!.object_key;
    expect(await storage.exists(orgId, `${prefix}/000000.csv`)).toBe(true);
    await deleteExportFiles(db, storage, orgId);
    expect(await storage.exists(orgId, `${prefix}/000000.csv`)).toBe(false);
  });

  it('expires files in the same step as the erase, whoever runs it', async () => {
    const made = await call(owner, 'POST', '/exports', { kind: 'contacts', filter: { q: 'Person' } });
    await db.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.current_org_id', ${orgId}, true), set_config('app.current_user_id', ${owner.userId}, true)`);
      await expireExports(tx as never, orgId);
    });
    expect((await call(owner, 'GET', `/exports/${made.body.id}`)).status).toBe(410);
  });
});

describe('taking a number off the do-not-call list', () => {
  it('writes an event on each person with that number, and the person’s History shows it', async () => {
    const phone = `98${String(90_000_000 + (counter += 1))}`;
    const person = (await call(owner, 'POST', '/contacts', { name: 'Back Again', phone })).body.id as string;
    const other = (await call(owner, 'POST', '/contacts', { name: 'Never Blocked', phone: `98${String(91_000_000 + (counter += 1))}` })).body.id as string;
    const added = await call(owner, 'POST', '/suppressions', { phone });
    expect(added.status).toBe(201);
    const before = (await call(owner, 'GET', `/contacts/${person}/timeline`)).body.items as { type: string }[];
    expect(before.map((i) => i.type)).toContain('do_not_call');
    expect(before.map((i) => i.type)).not.toContain('do_not_call_removed');

    const removed = await call(owner, 'DELETE', `/suppressions/${added.body.suppression.id}`, { reason: 'They asked to hear from us again' });
    expect(removed.status).toBe(200);
    const items = (await call(owner, 'GET', `/contacts/${person}/timeline`)).body.items as { type: string; byName?: string }[];
    expect(items.filter((i) => i.type === 'do_not_call_removed')).toHaveLength(1);
    expect(items.find((i) => i.type === 'do_not_call_removed')!.byName).toBe('ex-owner');
    expect(items.map((i) => i.type)).not.toContain('do_not_call');
    expect(((await call(owner, 'GET', `/contacts/${other}/timeline`)).body.items as { type: string }[]).map((i) => i.type)).not.toContain('do_not_call_removed');
    // A second removal finds nothing and writes nothing more.
    expect((await call(owner, 'DELETE', `/suppressions/${added.body.suppression.id}`, { reason: 'Again please' })).status).toBe(404);
    expect((await run(sql`select 1 from contact_events where contact_id = ${person}`)).length).toBe(1);
  });
});

async function collect(stream: AsyncIterable<unknown>): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for await (const chunk of stream) out.push(Buffer.from(chunk as Buffer));
  return out;
}
