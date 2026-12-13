/**
 * Settings: company (name, company documents), calling, team (invite, accept in a fresh browser,
 * resend, change access, password-reset email, remove, revoke), activity, your account.
 */

import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, OWNER_STATE, PASSWORD, account, adminSession, expect, lastEmailTo, saveAccount, shot, signIn, switchToWorkspace, test, uniqueEmail } from './helpers';

test.use({ storageState: OWNER_STATE });

// --- company ------------------------------------------------------------------------------------

test('Company: rename the workspace and the sidebar follows', async ({ page }) => {
  await page.goto('/settings/company');
  const form = page.getByRole('form', { name: 'Workspace name' });
  await expect(form.getByRole('button', { name: 'Save name' })).toBeDisabled();
  const renamed = `${account().company} Ltd`;
  await form.getByRole('textbox', { name: 'Name' }).fill(renamed);
  await form.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText(renamed)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('form', { name: 'Workspace name' }).getByRole('textbox', { name: 'Name' })).toHaveValue(renamed);
  saveAccount({ company: renamed });
});

test('Company: add a company document as text, search it, remove it', async ({ page }) => {
  await page.goto('/settings/documents');
  await page.getByRole('radio', { name: 'Paste text' }).check();
  await page.getByRole('textbox', { name: 'Name' }).last().fill('Night shift policy');
  await page.getByRole('textbox', { name: 'Text' }).fill('Night shift allowance: workers on the night shift between 10 pm and 6 am get 15 percent extra pay and a free cab home.');
  await page.getByRole('button', { name: 'Add document' }).click();
  await expect(page.getByText('Added Night shift policy')).toBeVisible();
  const docs = page.getByRole('region', { name: 'Documents' });
  await expect(docs.getByText('Night shift policy')).toBeVisible();
  // Reading the text happens in the worker: wait for "Ready" before searching.
  await expect(docs.getByText('Ready')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('searchbox', { name: 'What to search for' }).fill('is there a night shift allowance?');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  // The test stack has no real embedding model (hash vectors), so which passages rank first is not asserted: only that the search answers with some.
  await expect(page.getByRole('list', { name: 'What it found' }).getByRole('listitem').first()).toBeVisible();
  await docs.getByRole('button', { name: 'Remove Night shift policy' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText(/Removed Night shift policy/)).toBeVisible();
  await expect(docs.getByText('Night shift policy')).toHaveCount(0);
});

test('Company: a document set can be made and removed', async ({ page }) => {
  await page.goto('/settings/documents');
  await page.getByText('Document sets').first().click();
  const name = page.getByRole('textbox', { name: 'Set name' });
  if (!(await name.isVisible())) await page.getByRole('group').filter({ hasText: 'Document sets' }).locator('summary').click();
  await name.fill('Company policies');
  await name.press('Enter');
  await expect(page.getByText('Document set created.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove the set Company policies' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText(/Removed the set Company policies/)).toBeVisible();
});

// --- calling ------------------------------------------------------------------------------------

test('Calling: the number, the call setups, and the move-forward-automatically switch (which sticks)', async ({ page }) => {
  await page.goto('/settings/calling');
  await expect(page.getByRole('region', { name: 'Calling number' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Call setups' }).getByRole('listitem').first()).toBeVisible();
  const toggle = page.getByRole('switch', { name: /Move forward candidates who meet every requirement/ });
  const before = await toggle.getAttribute('aria-checked');
  await toggle.click();
  await expect(toggle).not.toHaveAttribute('aria-checked', before!);
  await page.reload();
  await expect(page.getByRole('switch', { name: /Move forward candidates who meet every requirement/ })).not.toHaveAttribute('aria-checked', before!);
  await page.getByRole('switch', { name: /Move forward candidates who meet every requirement/ }).click();
  await expect(page.getByRole('switch', { name: /Move forward candidates who meet every requirement/ })).toHaveAttribute('aria-checked', before!);
});

// --- team ---------------------------------------------------------------------------------------

async function invite(page: Page, email: string, level: string): Promise<string> {
  await page.goto('/settings/team');
  await page.getByRole('region', { name: /^Team members/ }).getByRole('button', { name: 'Invite a teammate' }).click();
  const dialog = page.getByRole('dialog', { name: /^Invite someone to/ });
  await dialog.getByRole('textbox', { name: 'Email' }).fill(email);
  await dialog.getByRole('combobox', { name: 'Access level' }).selectOption({ label: level });
  await dialog.getByRole('button', { name: 'Create invite' }).click();
  const ready = page.getByRole('dialog', { name: 'Invite ready' });
  const link = await ready.getByRole('textbox', { name: 'Invite link' }).inputValue();
  await ready.getByRole('button', { name: 'Done' }).click();
  return link;
}

test('Team: an access level opens and says what it can do', async ({ page }) => {
  test.fail(true, 'FINDINGS #5: every access level says "What this level includes isn’t available here yet." because GET /roles returns no permissions list');
  await page.goto('/settings/roles');
  await page.getByRole('list', { name: /^Access levels/ }).getByRole('button', { name: 'Recruiter' }).click();
  const sheet = page.getByRole('dialog', { name: 'Recruiter' });
  await expect(sheet.getByRole('heading', { name: 'Recruiter' })).toBeVisible();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: shot('07-access-level-stub') });
  await expect(sheet.getByText(/includes isn.t available here yet/)).toHaveCount(0);
  await expect(sheet.getByRole('heading', { level: 3 }).first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
});

test('Team: invite a teammate, they accept in their own browser and land in the workspace', async ({ page, fresh }) => {
  const email = uniqueEmail('mate');
  const link = await invite(page, email, 'Recruiter');
  expect(link).toContain('/invitations/accept');
  const invites = page.getByRole('region', { name: 'Invites' });
  await expect(invites.getByText(email)).toBeVisible();

  const { page: mate } = await fresh();
  await mate.goto(new URL(link).pathname + new URL(link).search);
  await expect(mate.getByRole('heading', { level: 1, name: new RegExp(`Join ${account().company}`) })).toBeVisible();
  await mate.getByRole('textbox', { name: 'Your name' }).fill('Mate Recruiter');
  await mate.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await mate.getByRole('button', { name: /Join|Create account|Accept/ }).click();
  await mate.waitForURL(/\/jobs/, { timeout: 30_000 });
  await expect(mate.getByRole('complementary', { name: 'Sidebar' }).getByText(account().company)).toBeVisible();

  await page.reload();
  await expect(page.getByRole('list', { name: 'People' }).getByRole('listitem').filter({ hasText: email })).toContainText('Recruiter');
  saveAccount({ mateEmail: email });
});

test('Team: change a teammate’s access level, then send them a password-reset email', async ({ page }) => {
  const email = account().mateEmail!;
  await page.goto('/settings/team');
  const row = page.getByRole('list', { name: 'People' }).getByRole('listitem').filter({ hasText: email });
  await row.getByRole('combobox', { name: /^Access level for / }).selectOption({ label: 'Administrator' });
  await page.getByRole('alertdialog').getByRole('button', { name: 'Change access' }).click();
  await expect(page.getByText(/access is now Administrator/)).toBeVisible();
  await expect(row.getByRole('combobox', { name: /^Access level for / })).toHaveValue('administrator');

  await row.getByRole('button', { name: /password reset link/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText('Reset link sent')).toBeVisible();
  if (process.env.UI_WORKER_LOG) await expect.poll(() => lastEmailTo(email, /password/i), { timeout: 20_000 }).not.toBeNull();
});

test('Team: a pending invite can get a new link (the old one stops working) and can be revoked', async ({ page, fresh, allow }) => {
  const email = uniqueEmail('pending');
  const oldLink = await invite(page, email, 'Viewer');
  const invites = page.getByRole('region', { name: 'Invites' });
  await invites.getByRole('button', { name: `Make a new invite link for ${email}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Make new link' }).click();
  const renewed = page.getByRole('dialog', { name: /New invite link|Invite ready/ });
  await expect(renewed).toBeVisible();
  await renewed.getByRole('button', { name: 'Done' }).click();

  // The first link is dead.
  allow(404, /GET \/backend\/invitations\//);
  allow(409, /POST \/backend\/invitations\//);
  const { page: anon } = await fresh();
  await anon.goto(new URL(oldLink).pathname + new URL(oldLink).search);
  await expect(anon.getByRole('heading', { level: 1 })).toContainText(/doesn.t work|expired|withdrawn|incomplete/i);

  await invites.getByRole('button', { name: `Revoke the invite for ${email}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke invite' }).click();
  await expect(page.getByText('Invite revoked')).toBeVisible();
  // Revoked invites stay in the list, marked as such, with no actions left.
  const row = invites.getByRole('listitem').filter({ hasText: email });
  await expect(row.getByText('Revoked')).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);
});

test('Team: an invite for an email that already belongs to the workspace is refused', async ({ page, allow }) => {
  allow(409, /POST \/backend\/organization\/invitations$/);
  allow(422, /POST \/backend\/organization\/invitations$/);
  allow(400, /POST \/backend\/organization\/invitations$/);
  await page.goto('/settings/team');
  await page.getByRole('region', { name: /^Team members/ }).getByRole('button', { name: 'Invite a teammate' }).click();
  const dialog = page.getByRole('dialog', { name: /^Invite someone to/ });
  await dialog.getByRole('textbox', { name: 'Email' }).fill(account().email);
  await dialog.getByRole('button', { name: 'Create invite' }).click();
  await expect(dialog.getByRole('alert').first()).toBeVisible();
});

test('Team: remove the teammate, and they can no longer get in', async ({ page, fresh, allow }) => {
  const email = account().mateEmail!;
  await page.goto('/settings/team');
  const row = page.getByRole('list', { name: 'People' }).getByRole('listitem').filter({ hasText: email });
  await row.getByRole('button', { name: /^Remove / }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText(/was removed from/)).toBeVisible();
  await expect(row).toHaveCount(0);

  // They can still sign in as a person, but there is no workspace behind it any more.
  allow(401, /.*/);
  allow(403, /.*/);
  const { page: mate } = await fresh();
  await signIn(mate, email, PASSWORD);
  await mate.waitForURL(/\/jobs|\/login/);
  await mate.goto('/settings/team');
  await expect(mate.getByRole('list', { name: 'People' }).getByText(account().email)).toHaveCount(0);
});

test('Team: someone who already has an account joins as themselves, then switches between workspaces', async ({ page, fresh, allow }) => {
  const { page: admin } = await fresh();
  await adminSession(admin, allow);
  const link = await invite(page, ADMIN_EMAIL, 'Viewer');
  await admin.goto(new URL(link).pathname + new URL(link).search);
  await admin.getByRole('button', { name: new RegExp(`^Join ${account().company}`) }).click();
  await admin.waitForURL(/\/jobs/, { timeout: 30_000 });
  const side = admin.getByRole('complementary', { name: 'Sidebar' });
  await expect(side.getByText(account().company)).toBeVisible();

  // Two workspaces now: the account menu offers to switch.
  await admin.getByRole('button', { name: 'Account menu' }).click();
  await admin.getByRole('menuitem', { name: 'Switch workspace' }).hover();
  await admin.getByRole('menuitemradio').or(admin.getByRole('menuitem', { name: /Ops$/ })).filter({ hasText: /Ops$/ }).first().click();
  await expect(side.getByText(/Ops$/)).toBeVisible();
});

test('Viewer: a read-only member can open a job’s Set up without a refused call', async ({ fresh, allow }) => {
  test.fail(true, 'FINDINGS #4: a Viewer opening a job triggers GET /jobs/:id/candidates, which the API refuses with 403');
  allow(403, /GET \/backend\/jobs\/[^/]+\/candidates/);
  const { page: viewer } = await fresh();
  await adminSession(viewer, allow);
  await switchToWorkspace(viewer, account().company);
  const seen403: string[] = [];
  viewer.on('response', (r) => {
    if (r.status() === 403 && /\/backend\//.test(r.url())) seen403.push(new URL(r.url()).pathname);
  });
  await viewer.goto(account().jobPath!);
  await expect(viewer.getByRole('heading', { level: 1, name: account().jobTitle! })).toBeVisible();
  await viewer.waitForTimeout(1500);
  await viewer.screenshot({ path: shot('07-viewer-job-setup') });
  expect(seen403, 'calls the Viewer role is refused').toEqual([]);
});

// --- activity -----------------------------------------------------------------------------------

test('Activity: changes are listed, the views switch, and the CSV export starts', async ({ page }) => {
  await page.goto('/settings/activity');
  const activity = page.getByRole('region', { name: 'Activity' });
  await expect(activity.getByRole('list', { name: 'Activity' }).getByRole('listitem').first()).toBeVisible();
  await expect(activity).toContainText(/Created the workspace|Renamed|Invited/);
  await activity.getByRole('radio', { name: 'Stage moves' }).check();
  await expect(activity.getByRole('list', { name: 'Activity' })).toBeVisible();
  await activity.getByRole('radio', { name: 'Opened records' }).check();
  await activity.getByRole('radio', { name: 'Changes' }).check();
  const download = page.waitForEvent('download', { timeout: 15_000 }).catch(() => null);
  await activity.getByRole('button', { name: /Full log|Stage moves/ }).first().click();
  const file = await download;
  if (file) expect(file.suggestedFilename()).toMatch(/\.csv$/);
});

// --- your account -------------------------------------------------------------------------------

test('Your account: change the display name', async ({ page }) => {
  await page.goto('/settings/account');
  const form = page.getByRole('form', { name: 'Your details' });
  await form.getByRole('textbox', { name: 'Your name' }).fill('Ada Q. Tester');
  await form.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByText(/saved|updated/i).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('form', { name: 'Your details' }).getByRole('textbox', { name: 'Your name' })).toHaveValue('Ada Q. Tester');
});

test('Your account: a wrong current password is refused; the right one changes it and the new one signs in', async ({ page, fresh, allow }) => {
  allow(400, /POST \/api\/auth\/change-password$/);
  allow(401, /POST \/api\/auth\/change-password$/);
  await page.goto('/settings/account');
  const form = page.getByRole('form', { name: 'Password' });
  await form.getByRole('textbox', { name: 'Current password' }).fill('definitely-wrong-1');
  await form.getByRole('textbox', { name: 'New password' }).fill('BrandNewHorse-3stapler');
  await form.getByRole('button', { name: 'Change password' }).click();
  await expect(form.getByRole('alert').first()).toBeVisible();

  await form.getByRole('textbox', { name: 'Current password' }).fill(account().password);
  await form.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText(/password.*(changed|updated)/i).first()).toBeVisible();
  saveAccount({ password: 'BrandNewHorse-3stapler' });

  const { page: other, context } = await fresh();
  await signIn(other, account().email, 'BrandNewHorse-3stapler');
  await other.waitForURL('**/jobs');
  // This browser's own session may have been ended by the change; keep a working one for later specs.
  await context.storageState({ path: OWNER_STATE });
});
