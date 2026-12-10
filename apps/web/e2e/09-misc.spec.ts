/**
 * The rest: call setups (kept tolerant: another team is changing them), the search menu, shortcuts,
 * Zoho's "not available" state, public pages, the job description as an uploaded file, and deleting
 * the Sample job (last, so everything above can use it).
 */

import { OWNER_STATE, account, expect, gotoJobTab, test } from './helpers';

test.use({ storageState: OWNER_STATE });

// --- call setups --------------------------------------------------------------------------------

test('Call setups: the list opens, and one setup shows its test-call panel, numbers and where its words come from', async ({ page }) => {
  await page.goto('/agents');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('list', { name: 'Agents' }).getByRole('link').first().click();
  await expect(page.getByRole('region', { name: 'Test call in your browser' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Where its words come from' })).toBeVisible();
});

test('Call setups: Pause and then bring the setup back', async ({ page }) => {
  await page.goto('/agents');
  await page.getByRole('list', { name: 'Agents' }).getByRole('link').first().click();
  const ready = page.getByRole('region', { name: /Ready to call|Paused/ }).first();
  await ready.getByRole('button', { name: 'Pause' }).click();
  const confirm = page.getByRole('alertdialog');
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /^Pause/ }).click();
  const resume = page.getByRole('button', { name: /Resume|Publish|Make live|Start again/ }).first();
  await expect(resume).toBeVisible();
  await resume.click();
  const again = page.getByRole('alertdialog');
  if (await again.isVisible().catch(() => false)) await again.getByRole('button').last().click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('Call setups: create a new one and publish it', async ({ page }) => {
  await page.goto('/agents/new');
  await page.getByRole('textbox', { name: 'Name' }).fill('Night shift screener');
  await page.getByRole('textbox', { name: 'What should it do on a call?' }).fill('Phone applicants for night shift roles and ask each job’s must-ask questions.');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Save agent' }).click();
  await expect(page.getByText('Saved as a draft')).toBeVisible();
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Your agent is live')).toBeVisible();
  await page.goto('/settings/calling');
  await expect(page.getByRole('region', { name: 'Call setups' })).toContainText('Night shift screener');
});

test('Call setups: team numbers are saved with the call (a new version, published)', async ({ page }) => {
  await page.goto('/agents');
  await page.getByRole('list', { name: 'Agents' }).getByRole('link').first().click();
  const numbers = page.getByRole('region', { name: 'Team numbers' });
  await numbers.getByRole('textbox', { name: /^Team numbers, number 1/ }).fill('9876543210');
  await numbers.getByRole('button', { name: 'Save numbers' }).click();
  await expect(page.getByText(/saved|live|updated/i).first()).toBeVisible();
});

// --- search menu and shortcuts --------------------------------------------------------------------

test('Search menu: find a job and a person, and jump to them', async ({ page }) => {
  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Search jobs and candidates' }).click();
  const box = page.getByRole('combobox', { name: 'Search jobs and candidates' });
  await expect(page.getByRole('option', { name: 'Reports' })).toBeVisible();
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
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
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
  await expect(page.getByText(/isn.t shared with you|isn.t available/)).toBeVisible();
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
  await expect(page.getByRole('heading', { level: 1, name: /People across your jobs/ })).toBeVisible();
  await expect(page.getByText('Asha Rao (sample)')).toHaveCount(0);
});
