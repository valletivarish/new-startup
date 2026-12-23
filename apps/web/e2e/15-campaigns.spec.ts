/**
 * Campaigns, start to finish, as the owner of a new workspace: publish an assistant, add a list of 4 people by upload (3 with an
 * appointment time), make a campaign from the menu, read "3 of 4 will be called" and the missing detail, Start, watch Progress reach
 * the end by itself with counts that add up to 4, read each person's result in the assistant's words, check that Reports,
 * Calls and the campaign all count the same calls, download the results, then pause and cancel a second campaign, read its History,
 * and check the campaign page on a phone. Its own account, so it runs on its own.
 * Nothing rings: the calls go to the practice line, which this stack answers with e2e/fake-voice.mjs, and the minutes are put in
 * the run's own test database with docker (as 14 does), because a new workspace has none to spend here.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { PASSWORD, expect, signIn, signUp, test, uniqueEmail } from './helpers';

test.describe.configure({ mode: 'serial' });

const acct = { name: 'Meera Nair', company: 'City Foods', email: uniqueEmail('campaigns'), password: PASSWORD };
const ASSISTANT = 'Priya';
const LIST = 'December customers';
const FIRST = 'December reminders';
const SECOND = 'Evening reminders';
const WHO = { ready: ['Asha Rao', 'Vikram Shah', 'Joseph Mathew'], left: 'Farhan Khan' };
const CSV = [
  'name,phone,appointment_time',
  `${WHO.ready[0]},+919810007001,Saturday at 11 am`,
  `${WHO.ready[1]},+919810007002,Saturday at 12 noon`,
  `${WHO.ready[2]},+919810007003,Sunday at 10 am`,
  `${WHO.left},+919810007004,`,
].join('\n');
const SIX = ['Waiting', 'On a call now', 'Will try again', 'Finished', 'Did not connect', 'Not called'] as const;

let firstPath = '';
let secondPath = '';
let calls = -1;

async function back(page: Page) {
  await signIn(page, acct.email, acct.password);
  await page.waitForURL('**/jobs');
}

/** The run's own database, through docker: minutes to spend, any hour allowed, room for calls at once. Only this workspace is touched. */
function prepareWorkspace() {
  const db = process.env.UI_DB;
  if (!db) throw new Error('needs UI_DB (the name of the test database); run it with pnpm test:ui');
  const sql = `
    create temp table o as select organization_id as id from agents where name = '${ASSISTANT}' order by created_at desc limit 1;
    with e as (insert into credit_entitlements (organization_id, source, priority, milli_granted, valid_from, ref, catalog_version, note)
          select id, 'goodwill', 1, 2000000, now(), 'ui-campaigns-' || id, 'ui', 'browser suite' from o returning id, organization_id)
    insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, source, ref)
      select organization_id, 'grant', id, 2000000, 'goodwill', 'ui-campaigns-grant-' || organization_id from e;
    update organizations set calling_start_hour = 0, calling_end_hour = 24 where id in (select id from o);
    insert into org_call_limits (organization_id, calls_per_day, max_concurrent) select id, 1000, 5 from o
      on conflict (organization_id) do update set calls_per_day = 1000, max_concurrent = 5;`;
  execFileSync('docker', ['exec', '-i', 'platform-postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db], { input: sql, stdio: ['pipe', 'ignore', 'pipe'] });
}

/** Opens Campaigns from the menu and makes a campaign for the list. Returns its Set up path. */
async function makeCampaign(page: Page, name: string): Promise<string> {
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Campaigns' }).click();
  await page.waitForURL('**/campaigns');
  await page.getByRole('button', { name: 'Create a campaign' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Create a campaign' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
  await expect(dialog.getByRole('combobox', { name: 'Assistant' })).toHaveValue(/.+/); // the only assistant is chosen for them
  await dialog.getByRole('checkbox', { name: new RegExp(LIST) }).check();
  await dialog.getByRole('button', { name: 'Create campaign' }).click();
  await page.waitForURL(/\/campaigns\/[^/]+\/setup/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return new URL(page.url()).pathname.replace(/\/setup$/, '');
}

/** The six counts of Progress as numbers, by their label. */
async function six(page: Page): Promise<Record<(typeof SIX)[number], number>> {
  const out = {} as Record<(typeof SIX)[number], number>;
  // The six counts are folded under "The full count".
  const fold = page.locator('summary', { hasText: 'The full count' });
  if (!(await fold.evaluate((el) => (el.parentElement as HTMLDetailsElement).open))) await fold.click();
  for (const label of SIX) {
    const text = await page.locator('dt', { hasText: new RegExp(`^${label}$`) }).first().locator('xpath=following-sibling::dd[1]').innerText();
    out[label] = Number(text.replace(/,/g, ''));
  }
  return out;
}

/** The row of a list (People, History) that has these words in it. */
const rowOf = (list: Locator, words: string | RegExp) => list.getByRole('listitem').filter({ hasText: words });

const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('sign up, make "Remind people of appointments" and make it live', async ({ page }) => {
  await signUp(page, acct);
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Assistants' }).click();
  await page.waitForURL('**/assistants');
  await page.getByRole('button', { name: /Remind people of appointments/ }).click();
  const dialog = page.getByRole('dialog', { name: /Remind people of appointments/ });
  await dialog.getByRole('textbox', { name: 'Name' }).fill(ASSISTANT);
  await dialog.getByRole('button', { name: 'Create assistant' }).click();
  await page.waitForURL(/\/assistants\/[^/]+\/setup/, { timeout: 30_000 });
  await page.getByRole('button', { name: /^Make it live/ }).first().click();
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  if (await ask.first().isVisible().catch(() => false)) await ask.first().getByRole('button', { name: /Make it live/ }).click();
  await expect(page.getByText(/It is live/).first()).toBeVisible();
  prepareWorkspace();
});

test('upload a list of 4 people, 3 with an appointment time', async ({ page }) => {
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
  const dialog = page.getByRole('dialog', { name: 'Upload a spreadsheet' });
  await dialog.locator('input[type=file]').setInputFiles({ name: 'december.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await expect(dialog.getByText(/4 rows in december\.csv/)).toBeVisible();
  // The column with the appointment goes to the assistant's own field, so each person keeps theirs.
  const appointment = dialog.getByRole('combobox', { name: 'What appointment_time is' });
  const field = appointment.locator('option', { hasText: /Appointment day and time/ });
  await appointment.selectOption({ value: (await field.getAttribute('value'))! });
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog.getByText(/4 new people ready/)).toBeVisible();
  await dialog.getByRole('checkbox', { name: /They are my customers or applied to us/ }).check();
  await dialog.getByRole('combobox', { name: /Add them to a list/ }).selectOption({ label: LIST });
  await dialog.getByRole('button', { name: 'Add 4 people' }).click();
  await expect(dialog.getByText(/Added 4 people/)).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  for (const n of [...WHO.ready, WHO.left]) await expect(page.getByRole('link', { name: new RegExp(n) }).first()).toBeVisible();
});

test('create a campaign from the menu: Set up says 3 of 4 will be called and names the detail that is missing', async ({ page }) => {
  await back(page);
  firstPath = await makeCampaign(page, FIRST);
  await expect(page.getByText('Nobody is called until you start it.').first()).toBeVisible();

  await expect(page.getByText('3 of 4 will be called', { exact: true })).toBeVisible();
  // The five reasons add up: the one left out is told apart, with its count.
  const missing = page.getByRole('button', { name: /No appointment day and time saved/ });
  await expect(missing).toContainText('1');
  await missing.click();
  await expect(page.getByText(WHO.left, { exact: true })).toBeVisible();
  for (const n of WHO.ready) await expect(page.getByText(n, { exact: true })).toHaveCount(0);

  // The card for what the assistant needs says which detail it is.
  await page.getByRole('button', { name: /What the assistant needs/ }).click();
  await expect(page.getByText(/Appointment time comes from each person’s saved details\. Anyone missing it is left out/)).toBeVisible();

  // The checks pass, and say the calls go to the practice line.
  await expect(page.getByText('You can start.', { exact: true })).toBeVisible();
  await expect(page.getByText('Practice: no real phone rings.').first()).toBeVisible();
});

test('Start: Progress reaches the end by itself and the counts add up to 4', async ({ page }) => {
  await back(page);
  await page.goto(`${firstPath}/setup`);
  await page.getByRole('button', { name: 'Start now' }).click();
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(ask.getByText('Call 3 people now?')).toBeVisible();
  await expect(ask.getByText(/3 of 4 will be called\. 1 have no appointment day and time saved\./)).toBeVisible();
  await ask.getByRole('button', { name: 'Start practice' }).click();
  await page.waitForURL('**/progress');

  // Nobody presses anything now: the page asks again every few seconds until the campaign finishes.
  // ("Finished" is also the name of one of the counts, so it is the percentage that says it is over.)
  await expect(page.getByText('100% done')).toBeVisible({ timeout: 80_000 });
  const n = await six(page);
  expect(n['Waiting']).toBe(0);
  expect(n['On a call now']).toBe(0);
  expect(n['Not called']).toBe(1);
  expect(Object.values(n).reduce((a, b) => a + b, 0), 'the six counts add up to the people').toBe(4);
  await expect(page.getByText('4 people in all')).toBeVisible();
  expect(n['Finished'] + n['Did not connect'] + n['Will try again'], 'everyone but the one left out was called').toBe(3);
  // The same numbers after a reload: they come from the server, not from this screen.
  await page.reload();
  await expect(page.getByText('100% done')).toBeVisible();
  expect(await six(page)).toEqual(n);
});

test('People shows each person\'s result in the assistant\'s words', async ({ page }) => {
  await back(page);
  await page.goto(`${firstPath}/people`);
  const list = page.getByRole('list', { name: 'People in this campaign' });
  await expect(list.getByRole('listitem')).toHaveCount(4);
  for (const name of WHO.ready) {
    const row = rowOf(list, name);
    await expect(row).toContainText('Finished');
    // The assistant's own results for this kind of call: not a code like "reschedule".
    await expect(row.getByRole('link', { name: /^(Confirmed|Wants to reschedule|Cancelled)$/ })).toBeVisible();
  }
  const left = rowOf(list, WHO.left);
  await expect(left).toContainText('Not called');
  await expect(left).toContainText('No appointment day and time saved');
  await expect(left.getByRole('link', { name: /Confirmed|Wants to reschedule|Cancelled/ })).toHaveCount(0);
});

test('ticking people in Contacts offers "Call these people", which opens Create a campaign with them already on a list', async ({ page }) => {
  await back(page);
  await page.goto('/contacts');
  await page.getByRole('checkbox', { name: `Select ${WHO.ready[0]}`, exact: true }).check();
  await page.getByRole('button', { name: 'Call these people' }).click();
  await page.waitForURL(/\/campaigns\?new=/);
  const dialog = page.getByRole('dialog', { name: 'Create a campaign' });
  await expect(dialog.getByText('Call the 1 person you picked.')).toBeVisible();
  // The list made for the pick is not offered as a list to tick.
  await expect(dialog.getByRole('checkbox', { name: /People chosen/ })).toHaveCount(0);
});

test('Reports, Calls and the campaign count the same calls, practice calls included', async ({ page }) => {
  await back(page);
  // The campaign's own numbers.
  await page.goto(`${firstPath}/results`);
  const mine = page.locator('dt', { hasText: /^Calls$/ }).first().locator('xpath=following-sibling::dd[1]');
  await expect(mine).toHaveText(/^[1-9]\d*$/);
  calls = Number(await mine.innerText());
  expect(calls, 'one call for each of the 3 people called').toBe(3);

  // Reports > All calls, narrowed to the campaign. After the calling hours the stack dates the calls to the next noon, so the range runs to the day after tomorrow.
  const day = (n: number) => new Date(Date.now() + 330 * 60_000 + n * 86_400_000).toISOString().slice(0, 10);
  await page.goto(`/reports?period=custom&from=${day(-30)}&to=${day(2)}`);
  await expect(page.getByRole('radio', { name: 'All calls' }).or(page.getByRole('button', { name: 'All calls' })).first()).toBeVisible();
  await page.getByLabel('Campaign').selectOption({ label: FIRST });
  const total = page.getByRole('link', { name: /calls?\. Open them on Calls\./ });
  await expect(total).toHaveAttribute('aria-label', `${calls} calls. Open them on Calls.`);
  // The workspace has made no other calls, so the unfiltered report says the same.
  await page.getByLabel('Campaign').selectOption({ label: 'All campaigns' });
  await expect(total).toHaveAttribute('aria-label', `${calls} calls. Open them on Calls.`);

  // That number opens Calls with the campaign chosen, and Calls counts the same.
  await page.getByLabel('Campaign').selectOption({ label: FIRST });
  await total.click();
  await page.waitForURL(/\/calls\?.*campaignId=/);
  await expect(page.getByText(new RegExp(`^${calls} calls\\b`))).toBeVisible();
  await expect(page.getByRole('list', { name: 'Calls' }).getByRole('listitem')).toHaveCount(calls);
  // And straight from Calls, choosing the campaign.
  await page.goto('/calls');
  await page.getByText('More filters').click();
  await page.getByRole('combobox', { name: /Campaign/ }).selectOption({ label: FIRST });
  await expect(page.getByText(new RegExp(`^${calls} calls\\b`))).toBeVisible();
});

test('Download results gives a file with a row for each call', async ({ page }) => {
  await back(page);
  await page.goto(`${firstPath}/results`);
  const wait = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Download results' }).click();
  const file = await wait;
  const path = await file.path();
  const lines = fs.readFileSync(path, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  expect(lines.length - 1, 'rows after the heading line').toBe(calls);
  for (const n of WHO.ready) expect(lines.join('\n')).toContain(n);
  await expect(page.getByText(new RegExp(`${calls} rows?`))).toBeVisible();
});

test('a second campaign: make it and start it', async ({ page }) => {
  await back(page);
  secondPath = await makeCampaign(page, SECOND);
  await page.getByRole('button', { name: 'Start now' }).click();
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await ask.getByRole('button', { name: 'Start practice' }).click();
  await page.waitForURL('**/progress');
  await expect(page.getByText('Running', { exact: true }).first()).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the campaign page does not scroll sideways and Pause can be reached and pressed', async ({ page }) => {
    await back(page);
    for (const tab of ['progress', 'people', 'setup', 'history']) {
      await page.goto(`${firstPath}/${tab}`);
      await expect(page.getByRole('heading', { level: 1, name: FIRST })).toBeVisible();
      expect(await noSideways(page), `${tab} of a finished campaign scrolls sideways`).toBe(true);
    }
    await page.goto(`${secondPath}/progress`);
    await expect(page.getByRole('heading', { level: 1, name: SECOND })).toBeVisible();
    expect(await noSideways(page), 'a running campaign scrolls sideways').toBe(true);
    const pause = page.getByRole('button', { name: 'Pause' });
    await pause.scrollIntoViewIfNeeded();
    const box = (await pause.boundingBox())!;
    expect(box.x >= 0 && box.x + box.width <= 390, 'Pause is inside the screen').toBe(true);
    expect(box.height, 'big enough to press').toBeGreaterThanOrEqual(36);
    await pause.click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Pause campaign' }).click();
    await expect(page.getByText('Paused', { exact: true }).first()).toBeVisible();
    expect(await noSideways(page), 'a paused campaign scrolls sideways').toBe(true);
    await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  });
});

test('cancel the paused campaign; History lists the steps; Campaigns shows both', async ({ page }) => {
  await back(page);
  await page.goto(`${secondPath}/progress`);
  await expect(page.getByText('Paused', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Cancel campaign' }).click();
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(ask.getByText('Cancel this campaign?')).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel campaign' }).click();
  await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible();
  // Nothing more to press once it is cancelled, except a copy and the file.
  await expect(page.getByRole('button', { name: /^(Pause|Resume|Start now)$/ })).toHaveCount(0);

  await page.getByRole('link', { name: 'History' }).click();
  await page.waitForURL('**/history');
  const history = page.getByRole('list', { name: 'History' });
  const text = await history.innerText();
  // Oldest first, as it happened: started, paused, cancelled.
  const order = [/start/i, /paus/i, /cancel/i].map((re) => text.search(re));
  expect(order.every((i) => i >= 0), `History names every step: ${text}`).toBe(true);
  expect(order, 'in the order they happened').toEqual([...order].sort((a, b) => a - b));
  await expect(history).toContainText('Meera Nair');
  await expect(history).toContainText('Running → Paused');
  await expect(history).toContainText('Paused → Cancelled');

  await page.goto('/campaigns');
  const rows = page.getByRole('list', { name: 'Campaigns' });
  await expect(rowOf(rows, FIRST)).toContainText('Finished');
  await expect(rowOf(rows, FIRST)).toContainText('3 of 3 called');
  await expect(rowOf(rows, SECOND)).toContainText('Cancelled');
});
