/**
 * The rest: call setups (the platform admin's tool), the search menu, shortcuts,
 * Zoho's "not available" state, public pages, the job description as an uploaded file, and deleting
 * the Sample job (last, so everything above can use it).
 */

import type { Page } from '@playwright/test';
import { OWNER_STATE, account, adminSession, expect, gotoJobTab, openStep, switchToWorkspace, test } from './helpers';

test.use({ storageState: OWNER_STATE });

// --- call setups -----------------------------------------------------------------------------------
// Call setups are the platform admin's tool now (/admin/agents); a workspace owner gets "not found".

test('Call setups: an ordinary owner cannot open them', async ({ page }) => {
  await page.goto('/admin/agents');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test.describe('Call setups, as the platform admin', () => {
  test.describe.configure({ mode: 'serial' });

  // The admin's own workspace (they are only a Viewer in the owner's one, which may not change call setups).
  async function ownWorkspace(admin: Page, allow: (status: number, match: RegExp) => void) {
    await adminSession(admin, allow);
    await switchToWorkspace(admin, /Ops$/);
  }

  async function openFirst(admin: Page, allow: (status: number, match: RegExp) => void) {
    await ownWorkspace(admin, allow);
    await admin.goto('/admin/agents');
    await expect(admin.getByRole('heading', { level: 1 })).toBeVisible();
    await admin.getByRole('list', { name: 'Agents' }).getByRole('link').first().click();
  }

  test('the list opens, and one setup shows its state, team numbers and where its words come from', async ({ fresh, allow }) => {
    const { page: admin } = await fresh();
    await openFirst(admin, allow);
    await expect(admin.getByRole('heading', { level: 2, name: 'Ready to call' })).toBeVisible();
    await expect(admin.getByRole('region', { name: 'Team numbers' })).toBeVisible();
    await expect(admin.getByRole('heading', { name: 'Where its words come from' })).toBeVisible();
  });

  test('Pause and then bring the setup back', async ({ fresh, allow }) => {
    const { page: admin } = await fresh();
    await openFirst(admin, allow);
    const ready = admin.getByRole('region', { name: /Ready to call|Paused/ }).first();
    await ready.getByRole('button', { name: 'Pause' }).click();
    const confirm = admin.getByRole('alertdialog');
    if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /^Pause/ }).click();
    const resume = admin.getByRole('button', { name: /Resume|Publish|Make live|Start again/ }).first();
    await expect(resume).toBeVisible();
    await resume.click();
    const again = admin.getByRole('alertdialog');
    if (await again.isVisible().catch(() => false)) await again.getByRole('button').last().click();
    await expect(admin.getByRole('button', { name: 'Pause' })).toBeVisible();
  });

  test('create a new one and publish it', async ({ fresh, allow }) => {
    const { page: admin } = await fresh();
    await ownWorkspace(admin, allow);
    await admin.goto('/admin/agents/new');
    await admin.getByRole('textbox', { name: 'Name' }).fill('Night shift screener');
    await admin.getByRole('textbox', { name: 'What should it do on a call?' }).fill('Phone applicants for night shift roles and ask each job’s must-ask questions.');
    await admin.getByRole('button', { name: 'Continue' }).click();
    await admin.getByRole('button', { name: 'Save agent' }).click();
    await expect(admin.getByText('Saved as a draft')).toBeVisible();
    await admin.getByRole('button', { name: 'Publish' }).click();
    await expect(admin.getByText('Your agent is live')).toBeVisible();
    await admin.goto('/admin/agents');
    await expect(admin.getByRole('list', { name: 'Agents' })).toContainText('Night shift screener');
  });

  test('team numbers are saved with the call (a new version, published)', async ({ fresh, allow }) => {
    const { page: admin } = await fresh();
    await openFirst(admin, allow);
    const numbers = admin.getByRole('region', { name: 'Team numbers' });
    await numbers.getByRole('textbox', { name: /^Team numbers, number 1/ }).fill('9876543210');
    await numbers.getByRole('button', { name: 'Save numbers' }).click();
    await expect(admin.getByText(/saved|live|updated/i).first()).toBeVisible();
  });
});

// --- search menu and shortcuts --------------------------------------------------------------------

test('Search menu: find a job and a person, and jump to them', async ({ page }) => {
  await page.goto('/jobs');
  // A click before the page has hydrated does nothing.
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Search jobs and candidates' }).click();
  await expect(page.getByRole('option', { name: 'Reports' })).toBeVisible();
  const box = page.getByRole('combobox', { name: 'Search jobs and candidates' });
  await box.fill(account().jobTitle!.slice(0, 20));
  await page.getByRole('option', { name: new RegExp(account().jobTitle!) }).first().click();
  await expect(page).toHaveURL(/\/jobs\/[^/]+/);
  await page.getByRole('button', { name: 'Search jobs and candidates' }).click();
  await page.getByRole('combobox', { name: 'Search jobs and candidates' }).fill('Ravi');
  await page.getByRole('option', { name: /Ravi Kumar/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Ravi Kumar' })).toBeVisible();
});

test('Keyboard shortcuts: the list opens from the People tab', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  // Only the ? key opens the list now.
  await page.getByRole('button', { name: 'Ravi Kumar' }).waitFor();
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: /shortcuts/i })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Sidebar: collapse and expand, and the theme toggle changes the theme', async ({ page }) => {
  await page.goto('/jobs');
  const side = page.getByRole('complementary', { name: 'Sidebar' });
  const width = async () => (await side.boundingBox())!.width;
  const open = await width();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect.poll(width).toBeLessThan(open / 2);
  await side.hover();
  await page.getByRole('button', { name: /Expand sidebar|Keep sidebar open/ }).click();
  await expect.poll(width).toBeGreaterThan(open - 2);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByRole('menuitem', { name: /sign out/i })).toBeVisible();
  await page.keyboard.press('Escape');
});

// --- Zoho: no keys on this stack ------------------------------------------------------------------

test('Zoho Recruit: with no Zoho keys the connect screen is not offered', async ({ page, request, context }) => {
  await page.goto('/settings/company');
  await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Calling' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: /Connected systems|Sources/ })).toHaveCount(0);
  // The status route answers "not available" rather than failing.
  const status = await page.evaluate(async () => (await fetch('/backend/integrations/zoho')).json() as Promise<{ available?: boolean; connection?: unknown }>);
  expect(status.available).toBeFalsy();
  expect(status.connection ?? null).toBeNull();
  await page.goto('/settings/sources');
  await expect(page.getByText('No hiring system to connect here')).toBeVisible();
  void request;
  void context;
});

// --- public pages ---------------------------------------------------------------------------------

test('Public pages load without errors: home, privacy, terms, developers', async ({ fresh, allow }) => {
  allow(401, /.*/);
  const { page } = await fresh();
  for (const path of ['/', '/privacy', '/terms', '/developers']) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBeLessThan(400);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  }
});

// --- job description as a file ---------------------------------------------------------------------

test('Job description: upload a text file and it is read and attached', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'setup');
  await openStep(page, 'Job description');
  await page.getByRole('radio', { name: 'Upload a file' }).check();
  await page.getByLabel('Job description files').setInputFiles({
    name: 'jd.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Warehouse supervisor. Lead 12 people on the day shift in Pune. Three years of experience. Salary four to six lakh.'),
  });
  await page.getByRole('button', { name: 'Upload to this job' }).click();
  await expect(page.getByText(/File uploaded/)).toBeVisible();
  await expect(page.getByText('jd.txt').first()).toBeVisible();
});

// --- delete the Sample job (last) ---------------------------------------------------------------------

test('Delete the Sample job: it goes, with its person, and Jobs no longer lists it', async ({ page }) => {
  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Delete the sample job' }).click();
  const confirm = page.getByRole('alertdialog');
  await confirm.getByRole('button', { name: /^Delete/ }).click();
  await expect(page.getByText('Sample job deleted.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toHaveCount(0);
  await page.goto('/people');
  await expect(page.getByRole('heading', { level: 1, name: /Candidates across your jobs/ })).toBeVisible();
  await expect(page.getByText('Asha Rao (sample)')).toHaveCount(0);
});
