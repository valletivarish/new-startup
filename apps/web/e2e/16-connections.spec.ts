/**
 * Connecting your own systems, start to finish, as the owner of a new workspace: save a secret and never see it again; make a
 * look-up action and a change action from the form and Test both (the change asks first); paste a document and ask it a question;
 * give an assistant the document and both actions and publish it; call two people named Order and Question in a small campaign;
 * open the calls (the look-up and the change are shown as done, the customer's system got exactly one change with an
 * Idempotency-Key, "Answered from" names the document); a questions-and-answers set is searched first; Developers: a key with
 * the people scope and an endpoint whose events change; and Connections on a phone. Its own account, so it runs on its own.
 * Nothing leaves this machine: the customer's system is a small server this file starts on 127.0.0.1 (the API of this stack is
 * started with ACTIONS_ALLOW_PRIVATE and a made-up SECRETS_KEY by scripts/test-ui.mjs), the calls go to the practice line which
 * e2e/fake-voice.mjs answers (a person named "... Order" makes it run the assistant's actions, "... Question" ask the
 * documents), and the minutes are put in the run's own test database with docker, as 14 and 15 do.
 */

import { execFileSync } from 'node:child_process';
import type { Locator, Page } from '@playwright/test';
import { SHOP, TOKEN, hitsOf, startShop, stopShop } from './connections-shop';
import { API_URL, PASSWORD, expect, signIn, signUp, test, uniqueEmail } from './helpers';

test.describe.configure({ mode: 'serial' });

const acct = { name: 'Meera Nair', company: 'City Foods', email: uniqueEmail('connections'), password: PASSWORD };
const ASSISTANT = 'Maya';
const LIST = 'December customers';
const CAMPAIGN = 'Order checks';
const SECRET_NAME = 'Order system key';
const LOOK = 'Find order';
const CHANGE = 'Confirm order';
const DOC = 'Shop prices and hours';
const DOC_FILE = `${DOC}.txt`;
const QA_SET = 'Common questions';
const HOOK = 'http://localhost:4372/hrvoice';
const WHO = { order: 'Asha Order', question: 'Neha Question' };
const CSV = ['name,phone,appointment_time', `${WHO.order},+919810009001,Saturday at 11 am`, `${WHO.question},+919810009002,Saturday at 12 noon`].join('\n');

// More than 350 words, so a call looks things up in it instead of carrying it all (and "Answered from" has something to name).
const DOC_TEXT =
  'Prices. Sona Masoori rice costs 62 rupees a kilo. Toor dal costs 148 rupees a kilo. Groundnut oil costs 175 rupees a litre. ' +
  'The shop is open from 9 in the morning to 9 at night, every day. Orders above 500 rupees get free delivery within 8 kilometres. ' +
  'Returns. A sealed packet can be returned within 7 days with the bill. '.repeat(1) +
  'A packet that was opened cannot be taken back, except when it arrived damaged, and then it is replaced the same day. '.repeat(25);

let assistantPath = '';

test.beforeAll(startShop);
test.afterAll(stopShop);

async function back(page: Page) {
  await signIn(page, acct.email, acct.password);
  await page.waitForURL('**/jobs');
}

/** The run's own database, through docker: minutes to spend (valid from two days ago: the stack's clock stands at noon India time, which an afternoon run has not reached yet), any hour allowed, room for calls at once. Only this workspace is touched. */
function prepareWorkspace() {
  const db = process.env.UI_DB;
  if (!db) throw new Error('needs UI_DB (the name of the test database); run it with pnpm test:ui');
  const sql = `
    create temp table o as select organization_id as id from agents where name = '${ASSISTANT}' order by created_at desc limit 1;
    with e as (insert into credit_entitlements (organization_id, source, priority, milli_granted, valid_from, ref, catalog_version, note)
          select id, 'goodwill', 1, 2000000, now() - interval '2 days', 'ui-connections-' || id, 'ui', 'browser suite' from o returning id, organization_id)
    insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, source, ref)
      select organization_id, 'grant', id, 2000000, 'goodwill', 'ui-connections-grant-' || organization_id from e;
    update organizations set calling_start_hour = 0, calling_end_hour = 24 where id in (select id from o);
    insert into org_call_limits (organization_id, calls_per_day, max_concurrent) select id, 1000, 5 from o
      on conflict (organization_id) do update set calls_per_day = 1000, max_concurrent = 5;`;
  execFileSync('docker', ['exec', '-i', 'platform-postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db], { input: sql, stdio: ['pipe', 'ignore', 'pipe'] });
}

/** Calls, narrowed to the campaign (calls on the practice line are left out until a campaign or the box asks for them). */
async function openCalls(page: Page) {
  await page.goto('/calls');
  await page.getByText('More filters').click();
  await page.getByRole('combobox', { name: /Campaign/ }).selectOption({ label: CAMPAIGN });
  await expect(page.getByText(/^2 calls\b/)).toBeVisible();
}

const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const rowOf = (list: Locator, words: string | RegExp) => list.getByRole('listitem').filter({ hasText: words });
const secrets = (page: Page) => page.getByRole('region', { name: /^Passwords for your systems/ });
const actions = (page: Page) => page.getByRole('region', { name: /^Actions/ });
/** A step of an assistant's Set up, opened. */
async function step(page: Page, title: RegExp): Promise<Locator> {
  const card = page.getByRole('region', { name: title });
  const toggle = card.locator('h2').getByRole('button').first();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return card;
}

test('save a secret: its name shows afterwards, its value never does', async ({ page }) => {
  await signUp(page, acct);
  await page.goto('/settings/advanced');
  await expect(page.getByRole('heading', { level: 2, name: 'Passwords for your systems' })).toBeVisible();
  await expect(page.getByText('No passwords saved yet')).toBeVisible();

  await secrets(page).getByRole('button', { name: 'Save a secret' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Save a secret' });
  await dialog.getByRole('button', { name: 'Save secret' }).click();
  await expect(dialog.getByText('Give the secret a name, like “Order system key”.')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Name' }).fill(SECRET_NAME);
  await dialog.getByLabel('Value').fill(TOKEN);
  await dialog.getByRole('button', { name: 'Save secret' }).click();
  await expect(dialog).toBeHidden();

  const row = rowOf(secrets(page).getByRole('list'), SECRET_NAME);
  await expect(row).toContainText('Token');
  await expect(row).toContainText('Not used by an action yet');
  await expect(page.getByText(TOKEN)).toHaveCount(0);

  // Nothing the server sends back holds it, and the page after a reload does not either.
  const [answer] = await Promise.all([page.waitForResponse((r) => /\/backend\/secrets$/.test(r.url()) && r.request().method() === 'GET'), page.reload()]);
  const body = await answer.text();
  expect(body).toContain(SECRET_NAME);
  expect(body, 'the list of secrets holds the value').not.toContain(TOKEN);
  expect(await page.content(), 'the page holds the value').not.toContain(TOKEN);

  // Replacing it asks for a new value in an empty box: the old one cannot be read back.
  await secrets(page).getByRole('button', { name: `Replace ${SECRET_NAME}` }).click();
  const replace = page.getByRole('dialog', { name: `Replace “${SECRET_NAME}”` });
  await expect(replace.getByLabel('Value')).toHaveValue('');
  await replace.getByRole('button', { name: 'Cancel' }).click();
  await expect(replace).toBeHidden();
});

test('Connections holds only the systems you link: Actions and passwords are under For your programmer', async ({ page }) => {
  await back(page);
  await page.goto('/settings/connections');
  await expect(page.getByRole('heading', { level: 2, name: /^(Actions|Passwords for your systems)$/ })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'For your programmer' }).click();
  await expect(page.getByText('This page is for your programmer. You do not need it to use HRVoice.')).toBeVisible();
});

test('make a look-up action from the form and Test it', async ({ page }) => {
  await back(page);
  await page.goto('/settings/advanced');
  await expect(page.getByText('No actions yet')).toBeVisible();
  await actions(page).getByRole('button', { name: 'Add an action' }).first().click();
  const form = page.getByRole('dialog', { name: /^(Add an action|Edit “)/ });

  await form.getByRole('button', { name: 'Add action' }).click();
  await expect(form.getByText('Use English letters or numbers in the name, starting with a letter.')).toBeVisible();
  await form.getByRole('textbox', { name: 'Name' }).first().fill(LOOK);
  await expect(form.getByText('find_order')).toBeVisible();
  await form.getByRole('textbox', { name: 'When should the assistant use it' }).fill('Looks up an order by its number when the caller asks where it is.');
  await expect(form.getByRole('radio', { name: 'Look something up' })).toHaveAttribute('aria-checked', 'true');
  await form.getByRole('textbox', { name: 'Web address' }).fill(`${SHOP}/orders/{orderNumber}`);
  // The address names an input that is not there yet: one press adds it.
  await form.getByRole('button', { name: 'Add “orderNumber”' }).click();
  await expect(form.getByText('which is not one of the inputs yet')).toHaveCount(0);
  await form.getByRole('textbox', { name: 'What to ask for' }).fill('the order number');
  await form.getByRole('combobox', { name: 'Sign in with' }).selectOption({ label: SECRET_NAME });

  await form.getByRole('textbox', { name: 'Sample for “orderNumber”' }).fill('7001');
  await form.getByRole('button', { name: 'Save and test' }).click();
  await expect(form.getByText('It worked')).toBeVisible({ timeout: 30_000 });
  await expect(form.getByText('Code 200')).toBeVisible();
  await expect(form.getByText('out for delivery').first()).toBeVisible();
  await expect(form.getByText('What the assistant will see')).toBeVisible();
  // What was sent shows the secret as hidden, and the customer's system really got it.
  await form.getByText('More detail').click();
  await expect(form.getByText('[hidden]')).toBeVisible();
  expect(await form.textContent(), 'the secret is on the screen').not.toContain(TOKEN);
  const got = hitsOf('GET', '/orders/7001');
  expect(got, 'the test went to the customer\'s system once').toHaveLength(1);
  expect(got[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`);

  await form.locator('form').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(form).toBeHidden();
  const row = rowOf(actions(page).getByRole('list'), LOOK);
  await expect(row).toContainText('Look something up');
  await expect(row).toContainText('No assistant uses it yet');
  // The secret now says who uses it (after the page is read again: the list of secrets is not refreshed when an action is saved).
  await page.reload();
  await expect(rowOf(secrets(page).getByRole('list'), SECRET_NAME)).toContainText(`Used by ${LOOK}`);
});

test('make a change action; Test asks before anything is sent', async ({ page }) => {
  await back(page);
  await page.goto('/settings/advanced');
  await actions(page).getByRole('button', { name: 'Add an action' }).first().click();
  const form = page.getByRole('dialog', { name: /^(Add an action|Edit “)/ });
  await form.getByRole('textbox', { name: 'Name' }).first().fill(CHANGE);
  await form.getByRole('textbox', { name: 'When should the assistant use it' }).fill('Marks an order as confirmed when the caller says it is right.');
  await form.getByRole('radio', { name: 'Change something' }).click();
  await expect(form.getByText(/reads the details back and waits for a yes first/)).toBeVisible();
  await form.getByRole('textbox', { name: 'Web address' }).fill(`${SHOP}/orders/{orderNumber}/confirm`);
  await form.getByRole('button', { name: 'Add “orderNumber”' }).click();
  await form.getByRole('textbox', { name: 'What to ask for' }).fill('the order number');
  await form.getByRole('textbox', { name: 'Sample for “orderNumber”' }).fill('7001');

  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Send this change for real?' }));
  await form.getByRole('button', { name: 'Save and test' }).click();
  await expect(ask.getByText('Send this change for real?')).toBeVisible();
  // Nothing has gone to the customer's system, and saying no keeps it that way.
  expect(hitsOf('POST', '/orders/7001/confirm'), 'a change was sent before anyone said yes').toHaveLength(0);
  await ask.getByRole('button', { name: 'Don’t send' }).click();
  await expect(ask).toBeHidden();
  expect(hitsOf('POST', '/orders/7001/confirm')).toHaveLength(0);

  await form.getByRole('button', { name: /^(Save and test|Test)$/ }).click();
  await ask.getByRole('button', { name: 'Send the change' }).click();
  await expect(form.getByText('It worked')).toBeVisible({ timeout: 30_000 });
  expect(hitsOf('POST', '/orders/7001/confirm'), 'the change went once, after the yes').toHaveLength(1);

  await form.locator('form').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(form).toBeHidden();
  const list = actions(page).getByRole('list');
  await expect(rowOf(list, CHANGE)).toContainText('Change something');
  await expect(rowOf(list, LOOK)).toContainText('Look something up');
  // Plain words outside For your programmer.
  await page.goto('/settings/connections');
  expect(await page.getByRole('main').innerText()).not.toMatch(/\bagents?\b|endpoint|payload/i);
});

test('paste a document and ask it a question', async ({ page }) => {
  await back(page);
  await page.goto('/settings/documents');
  await expect(page.getByRole('heading', { name: 'Add your first document' })).toBeVisible();
  await page.getByRole('radio', { name: 'Paste text' }).check();
  await page.getByRole('textbox', { name: 'Name' }).fill(DOC);
  await page.getByRole('textbox', { name: 'Text' }).fill(DOC_TEXT);
  await page.getByRole('button', { name: 'Add text' }).click();
  const docs = page.getByRole('list', { name: 'Documents' });
  await expect(rowOf(docs, DOC_FILE)).toContainText('Ready', { timeout: 60_000 });

  const asking = page.getByRole('region', { name: 'Test it: ask a question' });
  await asking.getByRole('textbox', { name: 'Question' }).fill('What does rice cost?');
  await asking.getByRole('button', { name: 'Ask' }).click();
  await expect(asking.getByText('Best matches for “What does rice cost?”')).toBeVisible();
  const best = asking.getByRole('listitem').first();
  await expect(best).toContainText(DOC_FILE);
  await expect(best).toContainText('62 rupees a kilo');
  await expect(best).toContainText('Document');
  await expect(best).toContainText(/match, \d+ out of 100/);

  // A question the documents do not cover says so instead of guessing.
  await asking.getByRole('textbox', { name: 'Question' }).fill('Do you sell bicycles?');
  await asking.getByRole('button', { name: 'Ask' }).click();
  await expect(asking.getByText('Nothing found for that question.')).toBeVisible();
});

test('choose the document and both actions for an assistant, and publish', async ({ page }) => {
  await back(page);
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Assistants' }).click();
  await page.waitForURL('**/assistants');
  await page.getByRole('button', { name: /Remind people of appointments/ }).click();
  const dialog = page.getByRole('dialog', { name: /Remind people of appointments/ });
  await dialog.getByRole('textbox', { name: 'Name' }).fill(ASSISTANT);
  await dialog.getByRole('button', { name: 'Create assistant' }).click();
  await page.waitForURL(/\/assistants\/[^/]+\/setup/, { timeout: 30_000 });
  assistantPath = new URL(page.url()).pathname.replace(/\/setup$/, '');

  const knowledge = await step(page, /Files it can read/);
  await expect(knowledge.getByText('No documents yet. It answers only from what you wrote in the other parts.')).toBeVisible();
  await knowledge.getByRole('combobox', { name: 'Add a group of documents' }).selectOption({ label: 'Company documents' });
  await knowledge.getByRole('button', { name: 'Add', exact: true }).click();
  const chosen = knowledge.getByRole('list', { name: 'Groups of documents, in order' });
  await expect(chosen).toContainText('Company documents');
  await expect(chosen).toContainText('Ready');
  // The same question, asked of just this assistant's documents.
  await knowledge.getByRole('textbox', { name: 'Question' }).fill('What does rice cost?');
  await knowledge.getByRole('button', { name: 'Ask' }).click();
  await expect(knowledge.getByRole('listitem').filter({ hasText: '62 rupees a kilo' }).first()).toBeVisible();

  const can = await step(page, /Check or change something in your own system/);
  await expect(can.getByText('Nothing added. It can still answer and take messages.')).toBeVisible();
  for (const name of [LOOK, CHANGE]) {
    await can.getByRole('combobox', { name: 'Add one that is set up' }).selectOption({ label: name });
    await can.getByRole('button', { name: 'Add', exact: true }).click();
  }
  const mine = can.getByRole('list', { name: 'Actions this assistant may use' });
  await expect(mine.getByRole('listitem')).toHaveCount(2);
  await expect(rowOf(mine, CHANGE)).toContainText('Reads the details back and waits for a yes first.');
  await expect(can.getByText('A practice call can change your records')).toBeVisible();

  await page.getByRole('button', { name: /^Make it live/ }).first().click();
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  if (await ask.first().isVisible().catch(() => false)) await ask.first().getByRole('button', { name: /Make it live/ }).click();
  await expect(page.getByText(/It is live/).first()).toBeVisible({ timeout: 30_000 });
  prepareWorkspace();

  // Each action now says who uses it.
  await page.goto('/settings/advanced');
  await expect(rowOf(actions(page).getByRole('list'), LOOK)).toContainText(`Used by ${ASSISTANT}`);
  await expect(rowOf(actions(page).getByRole('list'), CHANGE)).toContainText(`Used by ${ASSISTANT}`);
});

test('call two people named Order and Question in a small campaign', async ({ page }) => {
  await back(page);
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Contacts' }).click();
  await page.waitForURL('**/contacts');
  await page.getByRole('button', { name: 'Lists and fields' }).click();
  const lists = page.getByRole('dialog');
  await lists.getByRole('textbox', { name: 'New list name' }).fill(LIST);
  await lists.getByRole('button', { name: 'Add list' }).click();
  await expect(lists.getByText(LIST)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(lists).toBeHidden();

  await page.getByRole('button', { name: 'Upload a spreadsheet' }).first().click();
  const upload = page.getByRole('dialog', { name: 'Upload a spreadsheet' });
  await upload.locator('input[type=file]').setInputFiles({ name: 'december.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await expect(upload.getByText(/2 rows in december\.csv/)).toBeVisible();
  const appointment = upload.getByRole('combobox', { name: 'What appointment_time is' });
  const field = appointment.locator('option', { hasText: /Appointment day and time/ });
  await appointment.selectOption({ value: (await field.getAttribute('value'))! });
  await upload.getByRole('button', { name: 'Preview' }).click();
  await expect(upload.getByText(/2 new people ready/)).toBeVisible();
  await upload.getByRole('checkbox', { name: /They are my customers or applied to us/ }).check();
  await upload.getByRole('combobox', { name: /Add them to a list/ }).selectOption({ label: LIST });
  await upload.getByRole('button', { name: 'Add 2 people' }).click();
  await expect(upload.getByText(/Added 2 people/)).toBeVisible({ timeout: 30_000 });
  await upload.getByRole('button', { name: 'Close', exact: true }).last().click();

  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Campaigns' }).click();
  await page.waitForURL('**/campaigns');
  await page.getByRole('button', { name: 'Create a campaign' }).first().click();
  const make = page.getByRole('dialog', { name: 'Create a campaign' });
  await make.getByRole('textbox', { name: 'Name' }).fill(CAMPAIGN);
  await expect(make.getByRole('combobox', { name: 'Assistant' })).toHaveValue(/.+/);
  await make.getByRole('checkbox', { name: new RegExp(LIST) }).check();
  await make.getByRole('button', { name: 'Create campaign' }).click();
  await page.waitForURL(/\/campaigns\/[^/]+\/setup/, { timeout: 30_000 });
  await expect(page.getByText('2 of 2 will be called', { exact: true })).toBeVisible();

  await expect(page.getByText('You can start.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start now' }).click();
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(ask.getByText('Call 2 people now?')).toBeVisible();
  await ask.getByRole('button', { name: 'Start practice' }).click();
  await page.waitForURL('**/progress');
  await expect(page.getByText('100% done')).toBeVisible({ timeout: 90_000 });
  const finished = page.locator('dt', { hasText: /^Finished$/ }).first().locator('xpath=following-sibling::dd[1]');
  await expect(finished).toHaveText('2');
});

test('the calls: the look-up and the change are done, the customer\'s system got one change, and the answer names the document', async ({ page, allow }) => {
  // The practice line keeps no recording, so the player asks and is told there is none.
  allow(404, /^(GET|HEAD) \/backend\/calls\/[^/]+\/recording$/);
  await back(page);
  await openCalls(page);
  await page.getByRole('link', { name: new RegExp(WHO.order) }).first().click();
  const sheet = page.getByRole('dialog', { name: WHO.order });
  const did = sheet.locator('section').filter({ hasText: 'What the assistant did' });
  await expect(rowOf(did, LOOK)).toContainText('Done');
  await expect(rowOf(did, CHANGE)).toContainText('Done');
  await expect(did).not.toContainText(/Did not work|Not allowed|Not confirmed|Too slow/);
  // Nothing says a change may not have gone through.
  await expect(sheet.getByText(/may not have gone through/)).toHaveCount(0);

  // The customer's system: the look-up carried the secret, and the change came exactly once, with a key that stops it being repeated.
  const looked = hitsOf('GET', '/orders/1042');
  expect(looked.length, 'the look-up reached the customer\'s system').toBeGreaterThanOrEqual(1);
  for (const h of looked) expect(h.headers.authorization).toBe(`Bearer ${TOKEN}`);
  const changed = hitsOf('POST', '/orders/1042/confirm');
  expect(changed, 'the change went exactly once').toHaveLength(1);
  expect(String(changed[0]!.headers['idempotency-key'] ?? ''), 'the change carries an Idempotency-Key').toMatch(/\S{8,}/);
  expect(await sheet.textContent(), 'the secret is on the call').not.toContain(TOKEN);

  await openCalls(page);
  await page.getByRole('link', { name: new RegExp(WHO.question) }).first().click();
  const second = page.getByRole('dialog', { name: WHO.question });
  const from = second.locator('section').filter({ hasText: 'Answered from' });
  await expect(from).toContainText(DOC_FILE);
  await expect(rowOf(second.locator('section').filter({ hasText: 'What the assistant did' }), 'Looked in your documents')).toContainText('Done');
  // Nobody else's change was made by this call.
  expect(hitsOf('POST', '/orders/1042/confirm'), 'the second call changed something').toHaveLength(1);
});

test('a questions-and-answers set is searched first, even when it is last in the list', async ({ page }) => {
  await back(page);
  await page.goto('/settings/documents');
  await page.getByRole('radio', { name: 'Add questions and answers' }).click();
  await page.getByRole('textbox', { name: 'Name of the list' }).fill(QA_SET);
  await page.getByRole('button', { name: 'Make the set' }).click();
  const set = page.getByRole('region', { name: QA_SET });
  const question = 'Do you give a discount on rice for restaurants?';
  const answer = 'Yes. Restaurants get 5 rupees off a kilo of rice on orders of 50 kilos or more.';
  await set.getByRole('textbox', { name: 'Question' }).fill(question);
  await set.getByRole('textbox', { name: 'Answer' }).fill(answer);
  await set.getByRole('button', { name: 'Add question' }).click();
  await expect(set.getByText(question, { exact: true })).toBeVisible();
  await expect(set.getByText('1 of 500 question', { exact: false })).toBeVisible();

  await page.goto(`${assistantPath}/setup`);
  const knowledge = await step(page, /Files it can read/);
  await knowledge.getByRole('combobox', { name: 'Add a group of documents' }).selectOption({ label: QA_SET });
  await knowledge.getByRole('button', { name: 'Add', exact: true }).click();
  const order = knowledge.getByRole('list', { name: 'Groups of documents, in order' }).getByRole('listitem');
  await expect(order).toHaveCount(2);
  await expect(order.nth(0)).toContainText('Company documents');
  await expect(order.nth(1)).toContainText(QA_SET);

  // The saved answer is read in by the worker: ask until it is there. It comes first although its set is second.
  await expect(async () => {
    await knowledge.getByRole('textbox', { name: 'Question' }).fill(question);
    await knowledge.getByRole('button', { name: 'Ask' }).click();
    const top = knowledge.getByText(`Best matches for “${question}”`).locator('xpath=following-sibling::ol[1]/li[1]');
    await expect(top).toContainText('Saved answer', { timeout: 3_000 });
    await expect(top).toContainText('5 rupees off a kilo');
  }).toPass({ timeout: 60_000, intervals: [2_000] });
});

test('Developers: make a key with the people scope, and change the events of an endpoint', async ({ page, request }) => {
  await back(page);
  await page.goto('/settings/advanced');
  const keys = page.getByRole('region', { name: /^API keys/ });
  await keys.getByRole('button', { name: 'Create key' }).first().click();
  const make = page.getByRole('dialog', { name: 'Create an API key' });
  await make.getByRole('textbox', { name: 'Name' }).fill('People only');
  for (const box of await make.getByRole('checkbox').all()) await box.uncheck();
  await make.getByRole('checkbox', { name: 'People', exact: true }).check();
  await make.getByRole('button', { name: 'Create key' }).click();
  const shown = page.getByRole('dialog', { name: /^Your new (practice|test) key$/ });
  const key = await shown.getByRole('textbox', { name: 'API key' }).inputValue();
  expect(key).toMatch(/^nx_test_[0-9A-Za-z]{32}$/);
  await shown.getByRole('button', { name: 'I’ve saved it' }).click();
  await expect(rowOf(keys.getByRole('list'), 'People only')).toContainText('People');
  await expect(page.getByText(key)).toHaveCount(0);

  // The key does what it says and nothing more: people yes, campaigns no.
  const as = { headers: { authorization: `Bearer ${key}` } };
  expect((await request.get(`${API_URL}/v1/contacts`, as)).status()).toBe(200);
  expect((await request.get(`${API_URL}/v1/campaigns`, as)).status()).toBe(403);

  const hooks = page.getByRole('region', { name: /^Webhooks/ });
  await hooks.getByRole('button', { name: 'Add endpoint' }).first().click();
  const add = page.getByRole('dialog', { name: 'Add a webhook endpoint' });
  await add.getByRole('textbox', { name: 'URL' }).fill(HOOK);
  await add.getByRole('button', { name: 'Add endpoint' }).click();
  await page.getByRole('dialog', { name: 'Endpoint added' }).getByRole('button', { name: /saved|Done/i }).click();
  await expect(hooks.getByText(HOOK)).toBeVisible();

  const open = async () => {
    await hooks.getByRole('button', { name: `Change the events sent to ${HOOK}` }).click();
    return page.getByRole('dialog', { name: 'Change what it hears about' });
  };
  const change = await open();
  await expect(change.getByRole('checkbox', { name: /action\.failed/ })).not.toBeChecked();
  await change.getByRole('checkbox', { name: /action\.failed/ }).check();
  await change.getByRole('checkbox', { name: /action\.completed/ }).check();
  await change.getByRole('checkbox', { name: /call\.failed/ }).uncheck();
  await change.getByRole('button', { name: 'Save events' }).click();
  await expect(page.getByText('Saved. It keeps its signing secret.')).toBeVisible();
  await expect(change).toBeHidden();

  // After a reload the server still has them.
  await page.reload();
  const again = await open();
  await expect(again.getByRole('checkbox', { name: /action\.failed/ })).toBeChecked();
  await expect(again.getByRole('checkbox', { name: /action\.completed/ })).toBeChecked();
  await expect(again.getByRole('checkbox', { name: /call\.failed/ })).not.toBeChecked();
  await again.getByRole('button', { name: 'Cancel' }).click();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('For your programmer does not scroll sideways and Add an action can be reached', async ({ page }) => {
    await back(page);
    await page.goto('/settings/advanced');
    await expect(page.getByRole('heading', { level: 2, name: /^Actions\b/ })).toBeVisible();
    await expect(rowOf(actions(page).getByRole('list'), LOOK)).toBeVisible();
    expect(await noSideways(page), 'For your programmer scrolls sideways').toBe(true);

    const add = actions(page).getByRole('button', { name: 'Add an action' }).first();
    await add.scrollIntoViewIfNeeded();
    const box = (await add.boundingBox())!;
    expect(box.x >= 0 && box.x + box.width <= 390, 'Add an action is inside the screen').toBe(true);
    expect(box.height, 'big enough to press').toBeGreaterThanOrEqual(36);
    const save = secrets(page).getByRole('button', { name: 'Save a secret' }).first();
    await save.scrollIntoViewIfNeeded();
    const s = (await save.boundingBox())!;
    expect(s.x >= 0 && s.x + s.width <= 390, 'Save a secret is inside the screen').toBe(true);

    await add.click();
    const form = page.getByRole('dialog', { name: 'Add an action' });
    await expect(form).toBeVisible();
    const fit = (await form.boundingBox())!;
    expect(fit.x >= 0 && fit.x + fit.width <= 390, 'the form fits the screen').toBe(true);
    expect(await noSideways(page), 'the form makes the page scroll sideways').toBe(true);
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();
  });
});
