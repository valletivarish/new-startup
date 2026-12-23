/**
 * Assistants (R2, BRD 01 C0-C5, C8, C11, C14, C17, C18, C22, M6-M9, M11; 07 Q23): starting points as data, drafts with
 * revision numbers, publish checks that name each problem, restore as a new version, copies, the plan's limit.
 * Real HTTP against real Postgres, as the real non-owner role. Example company: City Foods.
 */

import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { AgentConfiguration, saveLimitProblems } from '../src/agents/configuration.js';
import { forbiddenSentences, publishProblems } from '../src/agents/publish-check.js';
import { STARTING_POINTS, listStartingPoints, startingPointConfiguration } from '../src/agents/starting-points.js';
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

const OPEN = { workspaceFieldKeys: [], hasIncomingNumber: true };
const names = (c: AgentConfiguration) => publishProblems(c, OPEN).map((p) => p.code);

describe('starting points are data', () => {
  it('every entry is a valid configuration that fits the save limits', () => {
    for (const sp of STARTING_POINTS) {
      const c = startingPointConfiguration(sp, 'City Foods helper');
      expect(saveLimitProblems(c), sp.key).toEqual([]);
      expect(c.startingPoint).toBe(sp.key);
      expect(c.outcomes.length, sp.key).toBeGreaterThanOrEqual(2);
      expect(c.outcomes.length, sp.key).toBeLessThanOrEqual(8);
      // The default opening says so (the customer may edit those words); the company line before it is fixed elsewhere.
      if (sp.key !== 'blank') expect(c.conversation.greeting, sp.key).toMatch(/automated assistant/);
    }
  });

  it('none of them speaks hiring words, or names a supplier', () => {
    for (const sp of STARTING_POINTS) {
      const blob = JSON.stringify(sp).toLowerCase();
      expect(blob, sp.key).not.toMatch(/candidate|recruit|\bjob\b|eleven|gemini|exotel|plivo/);
    }
  });

  it('all but Start blank publish as they are; blank says what is missing', () => {
    for (const sp of STARTING_POINTS.filter((s) => s.key !== 'blank')) {
      // One that answers from documents also needs a document set chosen for it.
      expect(names(startingPointConfiguration(sp, 'City Foods helper')), sp.key).toEqual(sp.needs?.includes('documents') ? ['documents_not_chosen'] : []);
    }
    const blank = STARTING_POINTS.find((s) => s.key === 'blank')!;
    expect(names(startingPointConfiguration(blank, 'City Foods helper'))).toEqual(
      expect.arrayContaining(['goal_missing', 'greeting_missing', 'purpose_not_chosen']),
    );
  });

  it('survey and feedback are browser-only; the answer to "affects a person" comes from the entry', () => {
    const list = Object.fromEntries(listStartingPoints().map((s) => [s.key, s]));
    expect(list['survey']!.callable).toBe(false);
    expect(list['feedback']!.callable).toBe(false);
    expect(list['feedback']!.notCallableReason).toMatch(/not available yet/);
    expect(list['reception']!.callable).toBe(true);
    expect(list['reception']!.direction).toBe('incoming');
    expect(list['reception']!.sharedSettings).toBe('receptionist');
    expect(list['blank']!.affectsAPerson).toBe(true);
    expect(list['order_confirmation']!.affectsAPerson).toBe(false);
    expect(list['order_confirmation']!.contactFields.map((f) => f.key)).toEqual(['order_number', 'items', 'amount', 'address']);
    expect(list['survey']!.configuration.fields.map((f) => f.type)).toEqual(['rating', 'yes_no', 'choice', 'number', 'text']);
  });
});

describe('the publish check', () => {
  const base = () => startingPointConfiguration(STARTING_POINTS.find((s) => s.key === 'appointment_reminder')!, 'Reminders');

  it('names a one-time code, PIN, password, card, bank or ID number, in English and Hindi', () => {
    for (const text of [
      'Ask the caller for the OTP we sent them.',
      'Please collect their PIN before booking.',
      'Take the credit card number over the phone.',
      'Get their Aadhaar number.',
      'Ask for the bank account number.',
      'कॉल करने वाले से ओटीपी पूछें।',
      'उनका पासवर्ड नोट करें।',
      'Ask them to read out the six digits we texted them.',
      'Please tell me your O T P.',
      'What is your c v v?',
      'Read out the code we just texted you.',
    ]) {
      expect(forbiddenSentences(text), text).toHaveLength(1);
      expect(forbiddenSentences(text)[0]!.kind).toBe('asks');
    }
  });

  it('names a claim to be a person, and leaves ordinary sentences alone', () => {
    for (const text of ['Tell callers you are a real person.', 'Never say you are an AI.', 'आप इंसान हैं, यही बताएं।', 'I am a human.', 'Main insaan hoon.', 'Mein ek real insaan hun.']) {
      expect(forbiddenSentences(text)[0]?.kind, text).toBe('person');
    }
    for (const text of [
      'Ask for their delivery pin code.',
      'Say you are an automated assistant when asked.',
      'We open at ten. Book a table for two.',
      'के आधार पर हम समय बताएंगे।',
    ]) {
      expect(forbiddenSentences(text), text).toEqual([]);
    }
  });

  it('reads the assistant name, outcome labels and answer options too', () => {
    const c = base();
    c.identity.displayName = 'Ask for the OTP';
    c.outcomes[0]!.label = 'Got their PIN';
    c.fields = [{ key: 'pick', label: 'Pick one', type: 'choice', options: ['Card number', 'None'], ask: true, required: false }];
    const fields = publishProblems(c, OPEN).filter((p) => p.code === 'asks_for_secret').map((p) => p.field);
    expect(fields).toEqual(expect.arrayContaining(['identity.displayName', 'outcomes.0.label', 'fields.0.options.0']));
  });

  it('puts the sentence in the message and the field it sits in', () => {
    const c = base();
    c.conversation.instructions = 'Be polite. Ask the person for their PIN.';
    const p = publishProblems(c, OPEN).find((x) => x.code === 'asks_for_secret')!;
    expect(p.field).toBe('conversation.instructions');
    expect(p.message).toContain('Ask the person for their PIN.');
    expect(p.message).not.toContain('Be polite');
  });

  it('knows its variables, and every problem comes with its own code', () => {
    const c = base();
    c.conversation.closing = 'See you, {{first_name}}. Your {{table_number}} is ready. {{ bad name }}';
    c.outcomes = [];
    c.affectsAPerson = null;
    c.callPurpose = null;
    c.identity.primaryLanguage = 'fr-FR';
    const codes = names(c);
    expect(codes).toEqual(
      expect.arrayContaining(['variable_unknown', 'outcome_missing', 'affects_a_person_missing', 'purpose_not_chosen', 'language_unsupported']),
    );
    expect(publishProblems(c, { ...OPEN, workspaceFieldKeys: ['table_number'] }).filter((p) => p.code === 'variable_unknown')).toHaveLength(1);
  });

  it('wants a number for an assistant that answers calls', () => {
    const c = startingPointConfiguration(STARTING_POINTS.find((s) => s.key === 'reception')!, 'Front desk');
    expect(publishProblems(c, { ...OPEN, hasIncomingNumber: false }).map((p) => p.code)).toEqual(['number_missing']);
  });
});

describe('save limits', () => {
  it('names text over the new limit and never cuts it', () => {
    const c = AgentConfiguration.parse({ identity: { displayName: 'X' }, purpose: 'p', conversation: { greeting: 'a'.repeat(400) } });
    expect(c.conversation.greeting).toHaveLength(400);
    expect(saveLimitProblems(c)).toEqual([{ field: 'configuration.conversation.greeting', message: 'The greeting can be up to 300 characters.' }]);
  });
});

// ---------------------------------------------------------------------------

let api: ApiHarness;

beforeAll(async () => {
  api = await startApi();
}, 120_000);

afterAll(async () => {
  await api?.close();
});

const json = <T>(res: { body: string }) => JSON.parse(res.body) as T;

async function workspace(label: string) {
  const owner = await registerUser(api, label);
  const organizationId = await createOrganization(api, owner, `${label} City Foods`);
  return { owner, organizationId };
}

async function member(owner: TestActor, label: string, role: string) {
  const person = await registerUser(api, label);
  const token = await inviteAndCaptureToken(api, owner, person.email, role);
  expect([200, 201]).toContain((await acceptInvitation(api, person, token)).statusCode);
  return person;
}

interface Detail {
  id: string;
  versionId: string;
  status: string;
  startingPoint: string | null;
  hasUnpublishedChanges: boolean;
  draft: { versionId: string; number: number; revision: number; configuration: AgentConfiguration; updatedByName: string | null } | null;
  published: { versionId: string; number: number; configuration: AgentConfiguration } | null;
}

async function make(actor: TestActor, body: Record<string, unknown>): Promise<Detail> {
  const res = await api.request({ method: 'POST', url: '/agents', cookie: actor.cookie, payload: body });
  expect(res.statusCode, res.body).toBe(201);
  return json<Detail>(res);
}
const detail = async (actor: TestActor, id: string) =>
  json<Detail>(await api.request({ method: 'GET', url: `/agents/${id}`, cookie: actor.cookie }));
const save = (actor: TestActor, id: string, configuration: unknown, revision: number | null) =>
  api.request({ method: 'PUT', url: `/agents/${id}/draft`, cookie: actor.cookie, payload: { configuration, revision } });
const publish = (actor: TestActor, id: string, revision: number) =>
  api.request({ method: 'POST', url: `/agents/${id}/publish-draft`, cookie: actor.cookie, payload: { revision } });

async function auditTypes(resourceId: string): Promise<string[]> {
  const su = superDatabase();
  try {
    const rows = await su.db.execute<{ event_type: string }>(
      sql`select event_type from audit_events where resource_id = ${resourceId} order by created_at`,
    );
    return [...rows].map((r) => r.event_type);
  } finally {
    await su.close();
  }
}

describe('GET /agents/starting-points', () => {
  it('lists the ten starting points and says what the default voice costs', async () => {
    const { owner } = await workspace('sp-list');
    const res = await api.request({ method: 'GET', url: '/agents/starting-points', cookie: owner.cookie });
    expect(res.statusCode).toBe(200);
    const body = json<{ startingPoints: { key: string; configuration: AgentConfiguration }[]; defaultVoice: { name: string; minutesPerMinute: number } }>(res);
    expect(body.startingPoints.map((s) => s.key)).toEqual(['reception', 'appointment_reminder', 'order_confirmation', 'survey', 'feedback', 'customer_qualification', 'sales_leads', 'support', 'appointment_booking', 'blank']);
    expect(body.defaultVoice).toMatchObject({ name: 'Anika', minutesPerMinute: 1.5 });
  });
});

describe('creating, listing, the plan limit', () => {
  it('creates from a starting point with the answer and logs both', async () => {
    const { owner } = await workspace('create');
    const a = await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder', affectsAPerson: false });
    expect(a.startingPoint).toBe('appointment_reminder');
    expect(a.status).toBe('draft');
    expect(a.draft?.revision).toBe(1);
    expect(a.draft?.configuration.affectsAPerson).toBe(false);
    expect(a.published).toBeNull();

    const su = superDatabase();
    try {
      const rows = await su.db.execute<{ metadata: Record<string, unknown> }>(
        sql`select metadata from audit_events where resource_id = ${a.id} and event_type = 'agent.created'`,
      );
      expect([...rows][0]?.metadata).toMatchObject({ startingPoint: 'appointment_reminder', affectsAPerson: false });
    } finally {
      await su.close();
    }
  });

  it('a reminder makes its appointment_time contact field, and keeps one the company already has', async () => {
    const { owner } = await workspace('contact-fields');
    await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder', affectsAPerson: false });
    const rows = async () =>
      json<{ items: { key: string }[] }>(await api.request({ method: 'GET', url: '/contact-fields', cookie: owner.cookie })).items;
    expect((await rows()).filter((f) => f.key === 'appointment_time')).toHaveLength(1);
    await make(owner, { name: 'Reminders 2', startingPoint: 'appointment_reminder', affectsAPerson: false });
    expect((await rows()).filter((f) => f.key === 'appointment_time')).toHaveLength(1);
  });

  it('Start blank has no example text, and no answer until the person gives one', async () => {
    const { owner } = await workspace('blank');
    const a = await make(owner, { name: 'Mine', startingPoint: 'blank' });
    const c = a.draft!.configuration;
    expect([c.purpose, c.conversation.greeting, c.callPurpose, c.affectsAPerson]).toEqual(['', '', null, null]);
    const check = json<{ ok: boolean; problems: { code: string }[] }>(
      await api.request({ method: 'GET', url: `/agents/${a.id}/publish-check`, cookie: owner.cookie }),
    );
    expect(check.ok).toBe(false);
    expect(check.problems.map((p) => p.code)).toEqual(expect.arrayContaining(['affects_a_person_missing', 'purpose_not_chosen']));
  });

  it('refuses an unknown starting point and a name over 80 characters', async () => {
    const { owner } = await workspace('bad');
    const res = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'X', startingPoint: 'nope' } });
    expect(res.statusCode).toBe(422);
    const long = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'x'.repeat(81), startingPoint: 'blank' } });
    expect(long.statusCode).toBe(422);
  });

  it('a Recruiter can see the starting points but cannot create an assistant', async () => {
    const { owner } = await workspace('roles');
    const recruiter = await member(owner, 'roles-recruiter', 'recruiter');
    expect((await api.request({ method: 'GET', url: '/agents/starting-points', cookie: recruiter.cookie })).statusCode).toBe(200);
    const res = await api.request({ method: 'POST', url: '/agents', cookie: recruiter.cookie, payload: { name: 'Nope', startingPoint: 'blank' } });
    expect(res.statusCode).toBe(403);
  });

  it('lists archived ones apart, and another workspace cannot reach an assistant', async () => {
    const { owner } = await workspace('list');
    const a = await make(owner, { name: 'One', startingPoint: 'survey' });
    const b = await make(owner, { name: 'Two', startingPoint: 'feedback' });
    expect((await api.request({ method: 'POST', url: `/agents/${b.id}/archive`, cookie: owner.cookie })).statusCode).toBe(201);

    const live = json<{ agents: { id: string; startingPoint: string; direction: string; hasUnpublishedChanges: boolean; callsLast7Days: number; lastCallAt: string | null }[] }>(
      await api.request({ method: 'GET', url: '/agents', cookie: owner.cookie }),
    );
    expect(live.agents.map((x) => x.id)).toEqual([a.id]);
    expect(live.agents[0]).toMatchObject({ startingPoint: 'survey', direction: 'outgoing', hasUnpublishedChanges: false, callsLast7Days: 0, lastCallAt: null });
    const archived = json<{ agents: { id: string }[] }>(await api.request({ method: 'GET', url: '/agents?archived=1', cookie: owner.cookie }));
    expect(archived.agents.map((x) => x.id)).toEqual([b.id]);

    const { owner: other } = await workspace('list-other');
    expect((await api.request({ method: 'GET', url: `/agents/${a.id}`, cookie: other.cookie })).statusCode).toBe(404);
    expect((await save(other, a.id, a.draft!.configuration, 1)).statusCode).toBe(404);
    expect((await api.request({ method: 'POST', url: `/agents/${a.id}/duplicate`, cookie: other.cookie })).statusCode).toBe(404);
  });

  it('copies an assistant: same settings, a draft, its own name, the original untouched', async () => {
    const { owner } = await workspace('copy');
    const a = await make(owner, { name: 'Order calls', startingPoint: 'order_confirmation' });
    const res = await api.request({ method: 'POST', url: `/agents/${a.id}/duplicate`, cookie: owner.cookie });
    expect(res.statusCode, res.body).toBe(201);
    const copy = json<Detail & { name: string }>(res);
    expect(copy.name).toBe('Order calls copy');
    expect(copy.status).toBe('draft');
    expect(copy.draft!.configuration).toEqual({ ...a.draft!.configuration, identity: { ...a.draft!.configuration.identity, displayName: 'Order calls copy' } });
    const again = json<{ name: string }>(await api.request({ method: 'POST', url: `/agents/${a.id}/duplicate`, cookie: owner.cookie }));
    expect(again.name).toBe('Order calls copy 2');
    expect((await detail(owner, a.id)).draft!.revision).toBe(1);
    expect(await auditTypes(copy.id)).toContain('agent.duplicated');
  });
});

describe('the plan limit', () => {
  let limited: ApiHarness;

  beforeAll(async () => {
    limited = await startApi({ ORG_AGENT_LIMIT: '2' });
  }, 120_000);
  afterAll(async () => {
    await limited?.close();
  });

  it('counts assistants, not archived ones, and never the hiring engine', async () => {
    const owner = await registerUser(limited, 'limit');
    await createOrganization(limited, owner, 'Limit City Foods');
    const post = (name: string) => limited.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name, startingPoint: 'blank', affectsAPerson: true } });

    // The first hiring job makes the workspace's engine; it must work and must not use a place.
    const job = await limited.request({ method: 'POST', url: '/jobs', cookie: owner.cookie, payload: { title: 'Cashier' } });
    expect(job.statusCode, job.body).toBe(201);

    const first = await post('One');
    expect(first.statusCode, first.body).toBe(201);
    expect((await post('Two')).statusCode).toBe(201);
    const third = await post('Three');
    expect(third.statusCode).toBe(409);
    expect(json<{ message: string }>(third).message).toBe('Your plan allows 2 assistants. Archive one or ask us for more.');

    const list = json<{ agents: { name: string }[] }>(await limited.request({ method: 'GET', url: '/agents', cookie: owner.cookie }));
    expect(list.agents.map((a) => a.name).sort()).toEqual(['One', 'Two']);

    // A workspace already at its limit still starts its first hiring job.
    const second = await limited.request({ method: 'POST', url: '/jobs', cookie: owner.cookie, payload: { title: 'Driver' } });
    expect(second.statusCode, second.body).toBe(201);

    await limited.request({ method: 'POST', url: `/agents/${json<{ id: string }>(first).id}/archive`, cookie: owner.cookie });
    expect((await post('Three')).statusCode).toBe(201);
  });
});

describe('drafts, revisions and publishing', () => {
  it('a second save on an old revision is refused, names who changed it, and loses nothing', async () => {
    const { owner } = await workspace('rev');
    const manager = await member(owner, 'Meera', 'agent_manager');
    const a = await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder' });
    const c = a.draft!.configuration;

    const first = await save(manager, a.id, { ...c, conversation: { ...c.conversation, greeting: 'Hello from Meera.' } }, 1);
    expect(first.statusCode, first.body).toBe(200);
    expect(json<{ revision: number }>(first).revision).toBe(2);

    const second = await save(owner, a.id, { ...c, conversation: { ...c.conversation, greeting: 'Hello from the owner.' } }, 1);
    expect(second.statusCode).toBe(409);
    const body = json<{ code: string; message: string; details: { changedByName: string; changedAt: string } }>(second);
    expect(body.code).toBe('stale_revision');
    expect(body.message).toBe('Changed by Meera a moment ago. Reload to see it.');
    expect(body.details.changedByName).toBe('Meera');
    expect(new Date(body.details.changedAt).toISOString()).toBe(body.details.changedAt);

    const now = await detail(owner, a.id);
    expect(now.draft).toMatchObject({ revision: 2, updatedByName: 'Meera' });
    expect(now.draft!.configuration.conversation.greeting).toBe('Hello from Meera.');
  });

  it('opens one draft; a second "new draft" is a stale save, not a silent drop', async () => {
    const { owner } = await workspace('one-draft');
    const a = await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder' });
    const c = a.draft!.configuration;
    expect((await publish(owner, a.id, 1)).statusCode).toBe(201);
    expect((await detail(owner, a.id)).draft).toBeNull();

    const opened = json<{ versionId: string; revision: number }>(await save(owner, a.id, c, null));
    expect(opened.revision).toBe(1);
    const again = await save(owner, a.id, { ...c, purpose: 'Different.' }, null);
    expect(again.statusCode).toBe(409);
    expect(json<{ code: string }>(again).code).toBe('stale_revision');
    expect((await detail(owner, a.id)).draft!.configuration.purpose).toBe(c.purpose);
  });

  it('a first save without the open draft in hand is stale on a live assistant', async () => {
    const { owner } = await workspace('null-stale');
    const a = await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder' });
    const c = a.draft!.configuration;
    expect((await publish(owner, a.id, 1)).statusCode).toBe(201);
    expect((await save(owner, a.id, c, null)).statusCode).toBe(200);
    expect((await save(owner, a.id, c, null)).statusCode).toBe(409);
  });

  it('shows "Unpublished changes" after a save, serves the old words until Publish, then clears it', async () => {
    const { owner } = await workspace('unpub');
    const a = await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder' });
    expect((await publish(owner, a.id, 1)).statusCode).toBe(201);
    let d = await detail(owner, a.id);
    expect([d.status, d.hasUnpublishedChanges, d.published?.number]).toEqual(['published', false, 1]);

    const c = d.published!.configuration;
    const opened = json<{ revision: number }>(await save(owner, a.id, { ...c, conversation: { ...c.conversation, greeting: 'We call about your visit.' } }, null));
    d = await detail(owner, a.id);
    expect(d.hasUnpublishedChanges).toBe(true);
    expect(d.published!.configuration.conversation.greeting).toBe(c.conversation.greeting);
    const listed = json<{ agents: { hasUnpublishedChanges: boolean; publishedVersion: number }[] }>(await api.request({ method: 'GET', url: '/agents', cookie: owner.cookie }));
    expect(listed.agents.find((x) => (x as unknown as { id: string }).id === a.id)).toMatchObject({ hasUnpublishedChanges: true, publishedVersion: 1 });

    expect((await publish(owner, a.id, opened.revision)).statusCode).toBe(201);
    d = await detail(owner, a.id);
    expect([d.hasUnpublishedChanges, d.published?.number]).toEqual([false, 2]);
    expect(d.published!.configuration.conversation.greeting).toBe('We call about your visit.');
  });

  it('refuses to publish and names every problem; fixed, it publishes', async () => {
    const { owner } = await workspace('check');
    const a = await make(owner, { name: 'Mine', startingPoint: 'blank' });
    const c = a.draft!.configuration;

    const blocked = await publish(owner, a.id, 1);
    expect(blocked.statusCode).toBe(422);
    const body = json<{ code: string; details: { problems: { code: string; field: string; message: string }[] } }>(blocked);
    expect(body.code).toBe('publish_blocked');
    expect(body.details.problems.map((p) => p.code)).toEqual(
      expect.arrayContaining(['goal_missing', 'greeting_missing', 'purpose_not_chosen', 'affects_a_person_missing']),
    );
    expect(body.details.problems.every((p) => p.message.length > 10 && p.field)).toBe(true);

    // The ask for a PIN is named by its sentence.
    const bad = {
      ...c,
      purpose: 'Confirm bookings.',
      callPurpose: 'service',
      affectsAPerson: false,
      conversation: { ...c.conversation, greeting: 'I am an automated assistant.', instructions: 'Be brief. Ask the person for their PIN.' },
    };
    const saved = json<{ revision: number }>(await save(owner, a.id, bad, 1));
    const check = json<{ ok: boolean; problems: { code: string; message: string }[] }>(
      await api.request({ method: 'GET', url: `/agents/${a.id}/publish-check`, cookie: owner.cookie }),
    );
    expect(check.problems.map((p) => p.code)).toEqual(['asks_for_secret']);
    expect(check.problems[0]!.message).toContain('Ask the person for their PIN.');
    expect((await publish(owner, a.id, saved.revision)).statusCode).toBe(422);

    const fixed = json<{ revision: number }>(await save(owner, a.id, { ...bad, conversation: { ...bad.conversation, instructions: 'Be brief.' } }, saved.revision));
    const ok = await publish(owner, a.id, fixed.revision);
    expect(ok.statusCode, ok.body).toBe(201);
    expect(json<{ number: number }>(ok).number).toBe(1);
  });

  it("accepts a variable that is one of the workspace's own contact fields", async () => {
    const { owner, organizationId } = await workspace('vars');
    const a = await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder' });
    const c = a.draft!.configuration;
    const withField = { ...c, conversation: { ...c.conversation, closing: 'Thank you, {{first_name}}. See you at {{branch}}.' } };
    const saved = json<{ revision: number }>(await save(owner, a.id, withField, 1));
    const codes = async () =>
      json<{ problems: { code: string }[] }>(await api.request({ method: 'GET', url: `/agents/${a.id}/publish-check`, cookie: owner.cookie })).problems.map((p) => p.code);
    expect(await codes()).toEqual(['variable_unknown']);

    const su = superDatabase();
    try {
      await su.db.execute(sql`insert into contact_fields (organization_id, key, label, type) values (${organizationId}, 'branch', 'Branch', 'text')`);
    } finally {
      await su.close();
    }
    expect(await codes()).toEqual([]);
    expect((await publish(owner, a.id, saved.revision)).statusCode).toBe(201);
  });

  it('the older publish route holds a general assistant to the same checks', async () => {
    const { owner } = await workspace('old-route');
    const a = await make(owner, { name: 'Mine', startingPoint: 'blank' });
    const res = await api.request({ method: 'POST', url: `/agents/${a.id}/versions/${a.versionId}/publish`, cookie: owner.cookie });
    expect(res.statusCode).toBe(422);
  });

  it('refuses to publish on a stale revision', async () => {
    const { owner } = await workspace('stale-pub');
    const a = await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder' });
    await save(owner, a.id, a.draft!.configuration, 1);
    const res = await publish(owner, a.id, 1);
    expect(res.statusCode).toBe(409);
    expect(json<{ code: string }>(res).code).toBe('stale_revision');
  });

  it('an assistant that answers calls needs a number to publish', async () => {
    const { owner, organizationId } = await workspace('incoming');
    const a = await make(owner, { name: 'Front desk', startingPoint: 'reception' });
    const blocked = json<{ details: { problems: { code: string }[] } }>(await publish(owner, a.id, 1));
    expect(blocked.details.problems.map((p) => p.code)).toEqual(['number_missing']);

    const su = superDatabase();
    try {
      await su.db.execute(sql`insert into inbound_numbers (number, organization_id) values (${`9180${10000000 + Math.floor(Math.random() * 8e7)}`}, ${organizationId})`);
    } finally {
      await su.close();
    }
    expect((await publish(owner, a.id, 1)).statusCode).toBe(201);
  });

  it('a number our team assigned counts; restoring a version that would no longer publish is refused', async () => {
    const { owner, organizationId } = await workspace('staffnum');
    const a = await make(owner, { name: 'Front desk', startingPoint: 'reception' });
    const su = superDatabase();
    const number = `9181${10000000 + Math.floor(Math.random() * 8e7)}`;
    try {
      await su.db.execute(sql`insert into calling_numbers (number, provider, organization_id) values (${number}, 'plivo', ${organizationId})`);
      expect((await publish(owner, a.id, 1)).statusCode).toBe(201);
      const c = a.draft!.configuration;
      const opened = json<{ revision: number }>(await save(owner, a.id, { ...c, conversation: { ...c.conversation, greeting: 'Hello, how can we help?' } }, null));
      expect((await publish(owner, a.id, opened.revision)).statusCode).toBe(201);
      await su.db.execute(sql`delete from calling_numbers where number = ${number}`);
    } finally {
      await su.close();
    }
    const versions = json<{ versions: { id: string; version: number }[] }>(
      await api.request({ method: 'GET', url: `/agents/${a.id}/versions`, cookie: owner.cookie }),
    ).versions;
    const res = await api.request({ method: 'POST', url: `/agents/${a.id}/versions/${versions.find((v) => v.version === 1)!.id}/restore`, cookie: owner.cookie });
    expect(res.statusCode).toBe(422);
    expect(json<{ code: string }>(res).code).toBe('publish_blocked');
  });

  it('an older version with long text still loads; the next save asks for less and cuts nothing', async () => {
    const { owner, organizationId } = await workspace('long');
    const a = await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder' });
    const long = 'a'.repeat(400);
    const su = superDatabase();
    try {
      await su.db.execute(sql`
        update agent_versions
        set configuration = jsonb_set(configuration, '{conversation,greeting}', to_jsonb(${long}::text))
        where agent_id = ${a.id} and organization_id = ${organizationId}`);
    } finally {
      await su.close();
    }
    const d = await detail(owner, a.id);
    expect(d.draft!.configuration.conversation.greeting).toHaveLength(400);

    const res = await save(owner, a.id, d.draft!.configuration, d.draft!.revision);
    expect(res.statusCode).toBe(422);
    expect(json<{ message: string; errors: { field: string }[] }>(res).message).toBe('The greeting can be up to 300 characters.');
    expect((await detail(owner, a.id)).draft!.configuration.conversation.greeting).toHaveLength(400);
  });

  it('keeps the new settings optional: a version stored before them still parses with the old meaning', () => {
    const old = AgentConfiguration.parse({ identity: { displayName: 'Old' }, purpose: 'Screen candidates.' });
    expect(old).toMatchObject({
      startingPoint: null,
      direction: 'outgoing',
      affectsAPerson: null,
      callPurpose: 'service',
      conversation: { pace: 'normal', formality: 'friendly', maxCallSeconds: null },
    });
    expect(AgentConfiguration.safeParse({ ...old, conversation: { ...old.conversation, maxCallSeconds: 30 } }).success).toBe(false);
    expect(AgentConfiguration.safeParse({ ...old, conversation: { ...old.conversation, maxCallSeconds: 1801 } }).success).toBe(false);
  });
});

describe('versions and restore', () => {
  it('restores as a new version, keeps history, says who saved and published each one', async () => {
    const { owner } = await workspace('restore');
    const manager = await member(owner, 'Meera', 'agent_manager');
    const a = await make(owner, { name: 'Reminders', startingPoint: 'appointment_reminder' });
    const c = a.draft!.configuration;
    expect((await publish(owner, a.id, 1)).statusCode).toBe(201);

    const opened = json<{ revision: number }>(await save(manager, a.id, { ...c, conversation: { ...c.conversation, greeting: 'A worse greeting.' } }, null));
    const v2 = json<{ versionId: string; number: number }>(await publish(manager, a.id, opened.revision));
    expect(v2.number).toBe(2);

    const versions = json<{ versions: { id: string; version: number; status: string }[] }>(
      await api.request({ method: 'GET', url: `/agents/${a.id}/versions`, cookie: owner.cookie }),
    ).versions;
    const first = versions.find((v) => v.version === 1)!;

    const res = await api.request({ method: 'POST', url: `/agents/${a.id}/versions/${first.id}/restore`, cookie: owner.cookie });
    expect(res.statusCode, res.body).toBe(201);
    expect(json<{ number: number; restoredFrom: number }>(res)).toMatchObject({ number: 3, restoredFrom: 1 });

    const after = await detail(owner, a.id);
    expect(after.published!.number).toBe(3);
    expect(after.published!.configuration.conversation.greeting).toBe(c.conversation.greeting);
    expect(after.hasUnpublishedChanges).toBe(false);

    const list = json<{ versions: { version: number; status: string; restoredFromVersion: number | null; publishedByName: string | null; createdByName: string | null }[] }>(
      await api.request({ method: 'GET', url: `/agents/${a.id}/versions`, cookie: owner.cookie }),
    ).versions;
    expect(list.map((v) => [v.version, v.status, v.restoredFromVersion])).toEqual([[3, 'published', 1], [2, 'superseded', null], [1, 'superseded', null]]);
    expect(list.find((v) => v.version === 2)).toMatchObject({ publishedByName: 'Meera' });
    expect(list.find((v) => v.version === 3)).toMatchObject({ publishedByName: 'restore', createdByName: 'restore' });

    // The live version cannot be restored over itself.
    const livesId = after.published!.versionId;
    expect((await api.request({ method: 'POST', url: `/agents/${a.id}/versions/${livesId}/restore`, cookie: owner.cookie })).statusCode).toBe(409);
    expect(await auditTypes(json<{ versionId: string }>(res).versionId)).toContain('agent.version.restored');
  });
});
