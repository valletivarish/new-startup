/**
 * Secrets and web actions on the screens' routes (BRD 05 J1, J11, J12, 4.2, 4.3): what can be saved, who may, that a
 * secret's value comes back nowhere, and the Test button. A small web server on this machine plays the customer's system.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenantContext } from '@platform/db';

import { problemsWith, withDefaults, ActionInput } from '../src/actions/schema.js';
import { open, seal } from '../src/secrets/secret-box.js';
import { acceptInvitation, createOrganization, inviteAndCaptureToken, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { startCustomerSystem, type CustomerSystem } from './setup/customer-system.js';
import { appDatabase, expectRlsDenied, superDatabase } from './setup/fixtures.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const KEY = 'test-secrets-key-0123456789-abcdefghij';
const TOKEN = 'tok_live_ABCDEF1234567890';
let api: ApiHarness;
let system: CustomerSystem;
let owner: TestActor;
let viewer: TestActor;
let rival: TestActor;
let orgId: string;
let rivalOrgId: string;
const sup = superDatabase();

beforeAll(async () => {
  process.env['SECRETS_KEY'] = KEY;
  system = await startCustomerSystem();
  api = await startApi({ ACTIONS_ALLOW_PRIVATE: 'true' });
  owner = await registerUser(api, 'act-owner');
  viewer = await registerUser(api, 'act-viewer');
  rival = await registerUser(api, 'act-rival');
  orgId = await createOrganization(api, owner, 'City Foods');
  rivalOrgId = await createOrganization(api, rival, 'Rival Foods');
  const token = await inviteAndCaptureToken(api, owner, viewer.email, 'viewer');
  expect((await acceptInvitation(api, viewer, token)).statusCode).toBeLessThan(300);
}, 120_000);

afterAll(async () => {
  delete process.env['SECRETS_KEY'];
  delete process.env['SECRETS_KEY_OLD'];
  await system?.close();
  await sup.close();
  await api?.close();
});

async function call(actor: TestActor, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  const res = await api.request({ method, url, cookie: actor.cookie, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: (res.body && res.headers['content-type']?.toString().includes('json') ? JSON.parse(res.body) : null) as Any, text: res.body };
}

const action = (over: Record<string, unknown> = {}) => ({
  name: 'check_order',
  description: 'Look up the status of an order by its number.',
  url: `${system.url}/order/{orderNumber}`,
  inputs: [{ name: 'orderNumber', type: 'text', description: 'The order number' }],
  keepFields: ['status'],
  ...over,
});

describe('secrets (J11)', () => {
  it('saves a secret and shows only its name, kind and when it changed; the value comes back nowhere', async () => {
    const made = await call(owner, 'POST', '/secrets', { name: 'Orders API', kind: 'bearer', value: TOKEN });
    expect(made.status).toBe(201);
    expect(Object.keys(made.body).sort()).toEqual(['createdAt', 'id', 'kind', 'name', 'updatedAt', 'usedBy']);
    const list = await call(owner, 'GET', '/secrets');
    expect(list.body.secrets).toHaveLength(1);
    expect(list.text).not.toContain(TOKEN);
    expect(made.text).not.toContain(TOKEN);
    // Sealed in the database, never the value; and the activity log has the name only.
    const row = (await sup.db.execute<{ sealed: string }>(sql`select sealed from workspace_secrets where id = ${made.body.id}`))[0]!;
    expect(row.sealed).not.toContain(TOKEN);
    expect(JSON.parse(open(row.sealed))).toEqual({ value: TOKEN });
    const logged = await sup.db.execute<{ event_type: string; metadata: object }>(sql`
      select event_type, metadata from audit_events where organization_id = ${orgId} and event_type like 'integrations.secret_%'`);
    expect(logged.map((l) => l.event_type)).toEqual(['integrations.secret_created']);
    expect(JSON.stringify(logged)).not.toContain(TOKEN);
    expect(logged[0]!.metadata).toEqual({ name: 'Orders API' });
  });

  it('a name is used once; a value needs plain characters; basic needs a user name and nothing else does', async () => {
    expect((await call(owner, 'POST', '/secrets', { name: 'orders api', kind: 'bearer', value: TOKEN })).status).toBe(409);
    expect((await call(owner, 'POST', '/secrets', { name: 'Bad', kind: 'bearer', value: 'line one\r\nX-Evil: 1' })).status).toBe(422);
    expect((await call(owner, 'POST', '/secrets', { name: 'Short', kind: 'bearer', value: 'abc' })).status).toBe(422);
    expect((await call(owner, 'POST', '/secrets', { name: 'B1', kind: 'basic', value: 'pass1234' })).status).toBe(422);
    expect((await call(owner, 'POST', '/secrets', { name: 'B2', kind: 'bearer', value: 'tok-1234', username: 'x' })).status).toBe(422);
    expect((await call(owner, 'POST', '/secrets', { name: 'B3', kind: 'basic', value: 'pass1234', username: 'shop' })).status).toBe(201);
  });

  it('replacing puts the new value in at once; the old value is gone', async () => {
    const made = await call(owner, 'POST', '/secrets', { name: 'Replace me', kind: 'header', value: 'old-value-1' });
    const replaced = await call(owner, 'PUT', `/secrets/${made.body.id}`, { value: 'new-value-2' });
    expect(replaced.status).toBe(200);
    expect(replaced.text).not.toContain('new-value-2');
    const sealed = (await sup.db.execute<{ sealed: string }>(sql`select sealed from workspace_secrets where id = ${made.body.id}`))[0]!.sealed;
    expect(open(sealed)).toContain('new-value-2');
    expect(open(sealed)).not.toContain('old-value-1');
    const events = await sup.db.execute<{ event_type: string }>(sql`select event_type from audit_events where organization_id = ${orgId} and resource_id = ${made.body.id}`);
    expect(events.map((e) => e.event_type).sort()).toEqual(['integrations.secret_created', 'integrations.secret_replaced']);
  });

  it('survives a change of the key: the old key opens old values, and the login secret has nothing to do with it', async () => {
    const sealedUnderOld = seal('kept-through-rotation');
    process.env['SECRETS_KEY_OLD'] = KEY;
    process.env['SECRETS_KEY'] = 'a-completely-new-secrets-key-9876543210';
    try {
      expect(open(sealedUnderOld)).toBe('kept-through-rotation');
      expect(seal('x').split('.')[0]).not.toBe(sealedUnderOld.split('.')[0]);
      // Without the old key the old value cannot be opened, and says so rather than returning anything.
      delete process.env['SECRETS_KEY_OLD'];
      expect(() => open(sealedUnderOld)).toThrow();
    } finally {
      process.env['SECRETS_KEY'] = KEY;
      delete process.env['SECRETS_KEY_OLD'];
    }
    expect(open(sealedUnderOld)).toBe('kept-through-rotation');
    // A changed text never opens.
    const parts = sealedUnderOld.split('.');
    expect(() => open([parts[0], parts[1], parts[2], Buffer.from('tampered').toString('base64url')].join('.'))).toThrow();
  });

  it('without a key the server still runs and saving says secrets are not set up', async () => {
    delete process.env['SECRETS_KEY'];
    try {
      const res = await call(owner, 'POST', '/secrets', { name: 'No key', kind: 'bearer', value: 'tok-1234' });
      expect(res.status).toBe(503);
      expect(res.body.error?.code ?? res.body.code).toBe('not_available');
      expect(res.text).toContain('Secrets are not set up on this server yet.');
      expect((await call(owner, 'GET', '/secrets')).status).toBe(200);
    } finally {
      process.env['SECRETS_KEY'] = KEY;
    }
  });

  it('is private to its workspace, and a person without the permission cannot save one', async () => {
    const mine = (await call(owner, 'GET', '/secrets')).body.secrets[0];
    expect((await call(rival, 'GET', '/secrets')).body.secrets).toEqual([]);
    expect((await call(rival, 'PUT', `/secrets/${mine.id}`, { value: 'stolen-1234' })).status).toBe(404);
    expect((await call(rival, 'DELETE', `/secrets/${mine.id}`)).status).toBe(404);
    expect((await call(viewer, 'POST', '/secrets', { name: 'Nope', kind: 'bearer', value: 'tok-1234' })).status).toBe(403);
    expect((await call(viewer, 'DELETE', `/secrets/${mine.id}`)).status).toBe(403);
  });

  it('cannot be deleted while an action uses it, and the refusal names the action', async () => {
    const secret = (await call(owner, 'POST', '/secrets', { name: 'In use', kind: 'bearer', value: 'tok-in-use-1' })).body;
    const made = await call(owner, 'POST', '/actions', action({ name: 'uses_secret', access: { type: 'bearer', secretId: secret.id } }));
    expect(made.status, made.text).toBe(201);
    const refused = await call(owner, 'DELETE', `/secrets/${secret.id}`);
    expect(refused.status).toBe(409);
    expect(refused.text).toContain('uses_secret');
    expect((await call(owner, 'GET', '/secrets')).body.secrets.find((s: Any) => s.id === secret.id).usedBy).toEqual([{ id: made.body.id, name: 'uses_secret' }]);
    expect((await call(owner, 'DELETE', `/actions/${made.body.id}`)).status).toBe(204);
    expect((await call(owner, 'DELETE', `/secrets/${secret.id}`)).status).toBe(204);
  });
});

describe('saving an action (4.2)', () => {
  it('saves a read, defaults it, and shows it with what uses it', async () => {
    const made = await call(owner, 'POST', '/actions', action());
    expect(made.status, made.text).toBe(201);
    expect(made.body).toMatchObject({ name: 'check_order', kind: 'read', method: 'GET', timeoutSeconds: 5, tries: 2, confirmFirst: false, usedBy: [], lastRun: null });
    expect((await call(owner, 'GET', `/actions/${made.body.id}`)).body.id).toBe(made.body.id);
    expect((await call(owner, 'GET', '/actions')).body.actions.map((a: Any) => a.name)).toContain('check_order');
    expect((await call(owner, 'POST', '/actions', action())).status).toBe(422); // the name is used once
    const logged = await sup.db.execute<{ metadata: Record<string, unknown> }>(sql`
      select metadata from audit_events where organization_id = ${orgId} and event_type = 'integrations.action_created' and resource_id = ${made.body.id}`);
    // The host only: never the path, the query or an input.
    expect(logged[0]!.metadata).toEqual({ name: 'check_order', method: 'GET', host: new URL(system.url).host });
  });

  it('a change defaults to asking first and one try; a change needs a body method', async () => {
    const made = await call(owner, 'POST', '/actions', action({ name: 'confirm_order', kind: 'write', method: 'POST', url: `${system.url}/echo`, inputs: [{ name: 'status', type: 'choice', choices: ['confirmed', 'cancelled'] }] }));
    expect(made.status, made.text).toBe(201);
    expect(made.body).toMatchObject({ kind: 'write', tries: 1, confirmFirst: true });
    expect((await call(owner, 'POST', '/actions', action({ name: 'bad_write', kind: 'write', method: 'GET' }))).status).toBe(422);
    expect((await call(owner, 'POST', '/actions', action({ name: 'bad_read', kind: 'read', method: 'POST' }))).status).toBe(422);
    expect((await call(owner, 'POST', '/actions', action({ name: 'retry_write', kind: 'write', method: 'POST', tries: 2 }))).status).toBe(422);
    expect((await call(owner, 'POST', '/actions', action({ name: 'retry_ok', kind: 'write', method: 'POST', tries: 2, retryWrites: true }))).status).toBe(201);
  });

  it('refuses what asks a caller for a code, PIN, password, card, bank or ID number', async () => {
    const otp = await call(owner, 'POST', '/actions', action({ name: 'verify_user', description: 'Check the OTP the caller received.' }));
    expect(otp.status).toBe(422);
    expect(otp.text).toContain('Callers cannot be asked for this over the phone.');
    const input = await call(owner, 'POST', '/actions', action({ name: 'check_two', inputs: [{ name: 'orderNumber', description: 'Their card number' }] }));
    expect(input.status).toBe(422);
    expect(input.text).toContain('Callers cannot be asked for this over the phone.');
  });

  it('refuses a name the call already has, a placeholder that is not an input, one in the host, and a secret of another kind', async () => {
    expect((await call(owner, 'POST', '/actions', action({ name: 'take_message' }))).status).toBe(422);
    expect((await call(owner, 'POST', '/actions', action({ name: 'lookup_two', url: `${system.url}/order/{nothing}` }))).status).toBe(422);
    expect((await call(owner, 'POST', '/actions', action({ name: 'lookup_three', url: 'https://{orderNumber}.example.test/x' }))).status).toBe(422);
    const bearer = (await call(owner, 'GET', '/secrets')).body.secrets.find((s: Any) => s.kind === 'bearer');
    const wrong = await call(owner, 'POST', '/actions', action({ name: 'lookup_four', access: { type: 'basic', secretId: bearer.id } }));
    expect(wrong.status).toBe(422);
    expect((await call(owner, 'POST', '/actions', action({ name: 'lookup_five', access: { type: 'bearer', secretId: '00000000-0000-4000-8000-000000000000' } }))).status).toBe(422);
    // Another workspace's secret is not found, whatever its id.
    const theirs = (await call(rival, 'POST', '/secrets', { name: 'Theirs', kind: 'bearer', value: 'tok-theirs-1' })).body;
    expect((await call(owner, 'POST', '/actions', action({ name: 'lookup_six', access: { type: 'bearer', secretId: theirs.id } }))).status).toBe(422);
  });

  it('the typed address is checked in full when it is not the local setting', () => {
    const base = withDefaults(ActionInput.parse(action({ url: 'https://orders.example.test/order/{orderNumber}' })));
    const strict = (url: string) => problemsWith({ ...base, url }, { allowPrivate: false }).filter((p) => p.field === 'url');
    expect(strict('https://orders.example.test/order/{orderNumber}')).toEqual([]);
    // A placeholder cannot stand in for the host, even when the address has no // for the check to find.
    for (const u of ['https:{orderNumber}/orders', 'https:/{orderNumber}/x', 'https:\\\\{orderNumber}/x', 'https:{orderNumber}', 'https:///{orderNumber}/p', 'https:////{orderNumber}/p', 'https:///{orderNumber}']) expect(strict(u).length, u).toBeGreaterThan(0);
    for (const u of ['http://orders.example.test/x', 'https://orders.example.test:8443/x', 'https://user:pw@orders.example.test/x', 'https://127.0.0.1/x', 'https://2130706433/x', 'https://[::1]/x', 'https://169.254.169.254/x', 'https://localhost/x']) {
      expect(strict(u).length, u).toBeGreaterThan(0);
    }
    expect(strict('https://10.0.0.1/x')[0]!.message).toBe('That address is not public.');
  });

  it('is private to its workspace, needs the right permission, and a delete is logged', async () => {
    const mine = (await call(owner, 'GET', '/actions')).body.actions[0];
    expect((await call(rival, 'GET', '/actions')).body.actions).toEqual([]);
    expect((await call(rival, 'GET', `/actions/${mine.id}`)).status).toBe(404);
    expect((await call(rival, 'PUT', `/actions/${mine.id}`, action())).status).toBe(404);
    expect((await call(rival, 'DELETE', `/actions/${mine.id}`)).status).toBe(404);
    expect((await call(rival, 'POST', `/actions/${mine.id}/test`, { inputs: { orderNumber: '1' } })).status).toBe(404);
    expect((await call(viewer, 'POST', '/actions', action({ name: 'viewer_made' }))).status).toBe(403);
    expect((await call(viewer, 'DELETE', `/actions/${mine.id}`)).status).toBe(403);
    expect((await call(viewer, 'POST', `/actions/${mine.id}/test`, {})).status).toBe(403);
    const temp = (await call(owner, 'POST', '/actions', action({ name: 'to_delete' }))).body;
    expect((await call(owner, 'PUT', `/actions/${temp.id}`, action({ name: 'to_delete', description: 'Changed description.' }))).body.description).toBe('Changed description.');
    expect((await call(owner, 'DELETE', `/actions/${temp.id}`)).status).toBe(204);
    const events = await sup.db.execute<{ event_type: string }>(sql`select event_type from audit_events where resource_id = ${temp.id} order by created_at`);
    expect(events.map((e) => e.event_type)).toEqual(['integrations.action_created', 'integrations.action_updated', 'integrations.action_deleted']);
  });
});

describe('the Test button (J12)', () => {
  beforeAll(() => system.reset());

  it('shows what was sent with the secret hidden, what came back, the time, and sends one request', async () => {
    system.reset();
    const secret = (await call(owner, 'POST', '/secrets', { name: 'For test', kind: 'bearer', value: TOKEN + 'T' })).body;
    const made = (await call(owner, 'POST', '/actions', action({ name: 'echo_test', url: `${system.url}/echo`, keepFields: ['method'], inputs: [{ name: 'q', description: 'A question' }], access: { type: 'bearer', secretId: secret.id } }))).body;
    const res = await call(owner, 'POST', `/actions/${made.id}/test`, { inputs: { q: 'hello' } });
    expect(res.status, res.text).toBe(200);
    expect(res.body).toMatchObject({ ok: true, status: 200, reason: null, assistantSees: 'method: GET' });
    expect(res.body.sent.headers.authorization).toBe('Bearer [hidden]');
    expect(res.body.sent.url).toContain('q=hello');
    expect(res.body.ms).toBeGreaterThanOrEqual(0);
    // The customer system echoed our authorization header straight back: it must not reach the screen.
    expect(system.seen).toHaveLength(1);
    expect(system.seen[0]!.headers.authorization).toBe(`Bearer ${TOKEN}T`);
    expect(res.text).not.toContain(TOKEN);
    expect(res.body.reply).toContain('[hidden]');
    const logged = await sup.db.execute<{ metadata: object }>(sql`select metadata from audit_events where organization_id = ${orgId} and event_type = 'integrations.action_tested'`);
    expect(JSON.stringify(logged)).not.toContain(TOKEN);
  });

  it('a wrong address says it plainly and shows no raw error text', async () => {
    const made = (await call(owner, 'POST', '/actions', action({ name: 'wrong_address', url: 'http://127.0.0.1:1/nothing' }))).body;
    const res = await call(owner, 'POST', `/actions/${made.id}/test`, { inputs: { orderNumber: '1' } });
    expect(res.body).toMatchObject({ ok: false, status: null, reason: 'We could not reach that address.' });
    expect(res.text).not.toMatch(/ECONNREFUSED|errno|at\s+\S+\.ts/i);
  });

  it('says why: a refusal with its code, a slow system with the limit, a reply of the wrong kind', async () => {
    system.reset();
    system.answer('/order/401', 401, { error: 'no' });
    system.answer('/order/404', 404, { error: 'none' });
    const made = (await call(owner, 'POST', '/actions', action({ name: 'plain_reasons', timeoutSeconds: 1, tries: 1 }))).body;
    const test = (n: string) => call(owner, 'POST', `/actions/${made.id}/test`, { inputs: { orderNumber: n } });
    // This action has no sign-in, so "check the secret" would misdirect; a missing order is not "said no".
    expect((await test('401')).body.reason).toBe('Your system said no (code 401). This action has no sign-in set. Check whether your system needs one.');
    expect((await test('404')).body.reason).toBe('Your system could not find it (code 404).');
    const slow = (await call(owner, 'POST', '/actions', action({ name: 'slow_one', url: `${system.url}/slow`, timeoutSeconds: 1, tries: 1, inputs: [] }))).body;
    system.slowMs = 1600;
    expect((await call(owner, 'POST', `/actions/${slow.id}/test`, {})).body.reason).toBe('Your system took longer than 1 second.');
    const html = (await call(owner, 'POST', '/actions', action({ name: 'html_one', url: `${system.url}/html`, inputs: [] }))).body;
    expect((await call(owner, 'POST', `/actions/${html.id}/test`, {})).body.reason).toBe('The reply was not JSON or text.');
    const redirect = (await call(owner, 'POST', '/actions', action({ name: 'redirect_one', url: `${system.url}/redirect`, inputs: [] }))).body;
    system.reset();
    expect((await call(owner, 'POST', `/actions/${redirect.id}/test`, {})).body.reason).toBe('Your system sent us to another address. We do not follow that.');
    expect(system.seen.map((s) => s.path)).toEqual(['/redirect']);
  });

  it('a change warns first and sends nothing until the person confirms; then it is sent once', async () => {
    system.reset();
    const made = (await call(owner, 'POST', '/actions', action({ name: 'real_change', kind: 'write', method: 'POST', url: `${system.url}/echo`, inputs: [{ name: 'status', type: 'text' }] }))).body;
    const first = await call(owner, 'POST', `/actions/${made.id}/test`, { inputs: { status: 'confirmed' } });
    expect(first.body.needsConfirmation).toBe(true);
    expect(first.body.warning).toContain('really send the change');
    expect(system.seen).toHaveLength(0);
    const second = await call(owner, 'POST', `/actions/${made.id}/test`, { inputs: { status: 'confirmed' }, confirmed: true });
    expect(second.body.ok).toBe(true);
    expect(system.seen).toHaveLength(1);
    expect(JSON.parse(system.seen[0]!.body)).toEqual({ status: 'confirmed' });
  });

  it('a missing required input is a plain 422, and nothing is sent', async () => {
    system.reset();
    const made = (await call(owner, 'POST', '/actions', action({ name: 'needs_input' }))).body;
    expect((await call(owner, 'POST', `/actions/${made.id}/test`, { inputs: {} })).status).toBe(422);
    expect(system.seen).toHaveLength(0);
  });
});

describe('row-level security refuses the same access directly (PR-7)', () => {
  const db = appDatabase();
  afterAll(() => db.close());
  const asRival = <T>(fn: Parameters<typeof withTenantContext<T>>[2]) => withTenantContext(db.db, { organizationId: rivalOrgId, userId: rival.userId }, fn);

  it('another workspace sees none of the secrets, actions or runs', async () => {
    for (const table of ['workspace_secrets', 'web_actions', 'action_runs']) {
      const rows = await asRival((tx) => tx.execute(sql.raw(`select id from ${table} where organization_id = '${orgId}'`)));
      expect(rows, table).toEqual([]);
    }
  });

  it('cannot write into another workspace, or use its secret in its own action', async () => {
    const mine = (await call(owner, 'GET', '/secrets')).body.secrets[0];
    await expectRlsDenied(() =>
      asRival((tx) => tx.execute(sql`insert into workspace_secrets (organization_id, name, kind, sealed) values (${orgId}, 'smuggled', 'bearer', 'x')`)),
    );
    await expectRlsDenied(() =>
      asRival((tx) => tx.execute(sql`insert into web_actions (organization_id, name, description, url) values (${orgId}, 'smuggled', 'x', 'https://x.example.test')`)),
    );
    // Its own action cannot point at the other workspace's secret: the database refuses the pair.
    let refused: unknown;
    try {
      await asRival((tx) =>
        tx.execute(sql`insert into web_actions (organization_id, name, description, url, access_type, secret_id)
                       values (${rivalOrgId}, 'borrowed', 'x', 'https://x.example.test', 'bearer', ${mine.id})`),
      );
    } catch (e) {
      refused = e;
    }
    expect(refused).toBeDefined();
  });
});
