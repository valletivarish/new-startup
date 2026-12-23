/**
 * Assistants, start to finish, as the owner of a new workspace: make "Remind people of appointments", make it live, add a person,
 * the call panel's "We don’t have ..." line, the menu's Calls link, the phone's bottom tabs, and what a finished call's page says.
 * Its own account, so it runs on its own. Nothing rings and no voice call is placed: the finished call is a row put in the test
 * database, because this stack has no phone line.
 */

import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { API_URL, PASSWORD, expect, signIn, signUp, test, uniqueEmail } from './helpers';

test.describe.configure({ mode: 'serial' });

const acct = { name: 'Meera Nair', company: 'City Foods', email: uniqueEmail('assistants'), password: PASSWORD };
const ASSISTANT = 'Maya';
const PERSON = 'Sam Dsouza';
let assistantPath = '';

async function back(page: Page) {
  await signIn(page, acct.email, acct.password);
  await page.waitForURL('**/jobs');
}

/** Opens the person's side sheet from Contacts. */
async function openPerson(page: Page) {
  await page.goto('/contacts');
  await page.getByRole('link', { name: new RegExp(PERSON) }).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Call Sam')).toBeVisible();
  return sheet;
}

test('sign up, open Assistants from the menu, make "Remind people of appointments" and publish it', async ({ page }) => {
  await signUp(page, acct);
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Assistants' }).click();
  await page.waitForURL('**/assistants');
  await expect(page.getByRole('heading', { level: 1, name: 'Assistants' })).toBeVisible();

  await page.getByRole('button', { name: /Remind people of appointments/ }).click();
  const dialog = page.getByRole('dialog', { name: /Remind people of appointments/ });
  await dialog.getByRole('textbox', { name: 'Name' }).fill(ASSISTANT);
  await dialog.getByRole('button', { name: 'Create assistant' }).click();
  await page.waitForURL(/\/assistants\/[^/]+\/setup/, { timeout: 30_000 });
  assistantPath = new URL(page.url()).pathname.replace(/\/setup$/, '');
  await expect(page.getByRole('heading', { name: ASSISTANT }).first()).toBeVisible();

  await page.getByRole('button', { name: /^Make it live/ }).first().click();
  // Some versions ask first; confirm it if so.
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  if (await ask.first().isVisible().catch(() => false)) await ask.first().getByRole('button', { name: /Make it live/ }).click();
  await expect(page.getByText(/It is live/).first()).toBeVisible();

  await page.goto('/assistants');
  await expect(page.getByRole('list', { name: 'Assistants' }).or(page.getByRole('region', { name: 'Assistants' })).first()).toContainText(ASSISTANT);
  await expect(page.getByRole('list', { name: 'Assistants' }).getByText('Live', { exact: true })).toBeVisible();
});

test('the call panel says what the call will leave out, and the line goes once the appointment is saved', async ({ page }) => {
  await back(page);
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Contacts' }).click();
  await page.waitForURL('**/contacts');
  await page.getByRole('button', { name: /Add (a )?person/i }).first().click();
  const form = page.getByRole('dialog');
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill(PERSON);
  await form.getByRole('textbox', { name: /Mobile number/ }).fill('9810000777');
  await form.locator('button[type=submit]').click();
  await expect(form).toBeHidden();

  const sheet = await openPerson(page);
  await expect(sheet.getByRole('combobox', { name: 'Assistant to phone them' })).toContainText(ASSISTANT);
  await expect(sheet.getByText(`We don’t have appointment time for ${PERSON}, so the call won’t mention it. Add it with Change details.`)).toBeVisible();

  await sheet.getByRole('button', { name: 'Change details' }).click();
  const edit = page.getByRole('dialog', { name: 'Change details' });
  await edit.getByRole('textbox', { name: /Appointment day and time/ }).fill('2027-01-15 10:30');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(sheet.getByText('2027-01-15 10:30')).toBeVisible();
  await expect(sheet.getByText(/We don’t have appointment time/)).toHaveCount(0);
  // Still gone after a reload: it was saved, not just hidden.
  await page.reload();
  await expect(page.getByRole('dialog').getByText('Call Sam')).toBeVisible();
  await expect(page.getByRole('dialog').getByText(/We don’t have appointment time/)).toHaveCount(0);
});

test('a person added with the tick is OK to call, and the Insert row puts a detail into the greeting', async ({ page }) => {
  await back(page);
  await page.goto('/contacts');
  await page.getByRole('button', { name: /Add (a )?person/i }).first().click();
  const form = page.getByRole('dialog');
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Tara Menon');
  await form.getByRole('textbox', { name: /Mobile number/ }).fill('9810000778');
  await form.getByRole('checkbox', { name: /They are my customers or applied to us/ }).check();
  await form.locator('button[type=submit]').click();
  await expect(form).toBeHidden();
  await page.getByRole('link', { name: /Tara Menon/ }).first().click();
  await expect(page.getByRole('dialog').getByText('OK to call: Yes')).toBeVisible();

  await page.goto(`${assistantPath}/setup`);
  const greeting = page.getByRole('textbox', { name: 'Greeting' });
  await greeting.fill('Hello ');
  await page.getByRole('group', { name: 'Insert a detail' }).first().getByRole('button', { name: 'First name' }).click();
  await expect(greeting).toHaveValue(/Hello \{\{first_name\}\}/);
  await expect(page.getByText('The person hears:')).toBeVisible();
});

test('the menu\'s Calls link opens Calls (it once bounced to People)', async ({ page }) => {
  await back(page);
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Calls' }).click();
  await page.waitForURL('**/calls');
  await page.waitForTimeout(2000);
  expect(new URL(page.url()).pathname).toBe('/calls');
  await expect(page.getByRole('heading', { level: 1, name: 'Calls' })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the five bottom tabs and More are all there and none is cut off, and Contacts can be reached', async ({ page }) => {
    await back(page);
    await page.goto('/assistants');
    const tabs = page.getByRole('navigation', { name: 'Main' }).getByRole('link');
    await expect(tabs).toHaveText(['Jobs', 'Candidates', 'Assistants', 'Calls', 'Settings']);
    const cut = await tabs.evaluateAll((links) =>
      links.map((a) => {
        const r = a.getBoundingClientRect();
        const label = [...a.querySelectorAll('span')].pop() as HTMLElement;
        return { name: a.textContent, inside: r.left >= 0 && r.right <= window.innerWidth, clipped: label.scrollWidth > label.clientWidth + 1 };
      }),
    );
    expect(cut.filter((t) => !t.inside || t.clipped), 'tabs that run off the screen or lose letters').toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Contacts is under More, and one tap from the assistant's Contacts tab.
    await page.goto(`${assistantPath}/people`);
    await page.getByRole('link', { name: 'Open Contacts' }).click();
    await page.waitForURL('**/contacts');
    await expect(page.getByRole('heading', { level: 1, name: 'Contacts' })).toBeVisible();
    await expect(page.getByRole('link', { name: new RegExp(PERSON) }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test('a finished call names the assistant and the person on their lines, and a yes/no answer reads Yes or No', async ({ page, allow }) => {
  // The row has no recording file behind it, so the player's lookup finds nothing.
  allow(404, /\/backend\/calls\/[^/]+\/recording$/);
  // No helper reaches the database from here, so this puts one row in the run's own test database with docker.
  const db = process.env.UI_DB;
  test.skip(!db, 'needs UI_DB (the name of the test database); run it with pnpm test:ui');
  const sql = `
    with a as (
      select ag.id as agent_id, ag.organization_id as org,
             (select v.id from agent_versions v where v.agent_id = ag.id order by v.version desc limit 1) as ver
      from agents ag join organizations o on o.id = ag.organization_id
      where o.name = '${acct.company}' and ag.name = '${ASSISTANT}' limit 1),
    c as (select id from contacts where name = '${PERSON}' and organization_id = (select org from a) limit 1),
    s as (
      insert into agent_sessions (organization_id, agent_id, agent_version_id, status, channel, ended_at)
      select org, agent_id, ver, 'ended', 'phone', now() from a returning id)
    insert into voice_sessions (organization_id, session_id, status, duration_seconds, ended_at, contact_id, summary, structured_answers, provision_snapshot, transcript)
    select (select org from a), (select id from s), 'completed', 45, now(), (select id from c), 'Confirmed the appointment.',
      '{"will_attend": true, "needs_transport": false}'::jsonb, '{"direction":"outbound"}'::jsonb,
      '[{"role":"agent","message":"Hello, this is the City Foods assistant. Are you still coming tomorrow?","timeInCallSecs":1},
        {"role":"user","message":"Yes, I will be there at half past ten.","timeInCallSecs":6},
        {"role":"agent","message":"Lovely, see you then.","timeInCallSecs":9}]'::jsonb;`;
  try {
    execFileSync('docker', ['exec', '-i', 'platform-postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db!], { input: sql, stdio: ['pipe', 'ignore', 'pipe'] });
  } catch (e) {
    test.skip(true, `could not reach the test database through docker: ${String(e).slice(0, 120)}`);
  }

  await back(page);
  await page.goto('/calls');
  await page.getByRole('link', { name: new RegExp(PERSON) }).first().click();
  const sheet = page.getByRole('dialog', { name: PERSON });
  await expect(sheet.getByText('Confirmed the appointment.')).toBeVisible();

  const saved = sheet.getByRole('region', { name: 'What was saved' }).or(sheet.locator('section').filter({ hasText: 'What was saved' }));
  await expect(saved).toContainText(/Will attend\s*Yes/);
  await expect(saved).toContainText(/Needs transport\s*No/);
  await expect(saved).not.toContainText(/true|false/);

  await expect(sheet.getByText('What was said', { exact: true })).toBeVisible();
  // A line with its speaker's name and time (the smallest block around the words that has a time in it).
  const bubble = (words: string) =>
    sheet.getByText(words).evaluate((el) => {
      let node: HTMLElement | null = el as HTMLElement;
      while (node && !/\d:\d\d/.test(node.innerText)) node = node.parentElement;
      return node?.innerText ?? '';
    });
  // The assistant's words carry its own name, the person's words carry theirs.
  const hers = await bubble('Are you still coming tomorrow?');
  expect(hers).toContain(ASSISTANT);
  expect(hers).not.toContain(PERSON);
  const his = await bubble('I will be there at half past ten.');
  expect(his).toContain(PERSON);
  expect(his).not.toContain(ASSISTANT);
});

test('while real calls are off the contact box says so and offers practice with the assistant, not Call now', async ({ page, request }) => {
  const health = (await (await request.get(`${API_URL}/health`)).json()) as { readiness?: { outboundConfigured?: boolean } };
  test.skip(health.readiness?.outboundConfigured === true, 'A phone line is connected on this stack: not offering a real call from a test');
  await back(page);
  const sheet = await openPerson(page);
  await expect(sheet.getByText(/Real phone calls are not switched on for you yet/)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Call now' })).toHaveCount(0);
  await sheet.getByRole('link', { name: `Practise with ${ASSISTANT}` }).click();
  await page.waitForURL(/\/assistants\/[^/]+\/practice/);
});

test('Create a campaign says which assistant is paused and links to where it is switched back on', async ({ page }) => {
  await back(page);
  await page.goto(`${assistantPath}/setup`);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Pause it' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Paused\./ }).first()).toBeVisible();
  try {
    await page.goto('/campaigns');
    await page.getByRole('button', { name: 'Create a campaign' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Create a campaign' });
    await expect(dialog.getByText(`${ASSISTANT} is paused`)).toBeVisible();
    await expect(dialog.getByText('You need an assistant that calls people')).toHaveCount(0);
    await expect(dialog.getByRole('link', { name: `Switch ${ASSISTANT} back on` })).toHaveAttribute('href', /\/assistants\/[^/]+\/setup$/);
  } finally {
    await page.goto(`${assistantPath}/setup`);
    await page.getByRole('button', { name: 'Switch back on' }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Paused\./ })).toHaveCount(0);
  }
});
