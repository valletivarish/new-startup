/** Sign up, workspace, Sample job, sign out / in, password reset. Creates the account every later spec uses. */

import { OWNER_STATE, PASSWORD, expect, lastEmailTo, saveAccount, shot, signIn, signOut, signUp, test, uniqueEmail } from './helpers';

test.describe.configure({ mode: 'serial' });

const acct = { name: 'Ada Tester', company: `Acme ${Date.now().toString(36)} Co`, email: uniqueEmail('owner'), password: PASSWORD };

test('sign up creates the account and the workspace, and the Sample job is there', async ({ page, context }) => {
  await signUp(page, acct);
  saveAccount({ ...acct });
  await expect(page.getByRole('heading', { level: 1, name: /Jobs you.re hiring for/ })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText(acct.company)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible();
  await context.storageState({ path: OWNER_STATE });
});

test('sign out lands on the sign-in page and protected pages send you back to it', async ({ fresh, allow }) => {
  // A signed-out visit to a protected page asks who you are, is told 401, and goes to sign-in.
  allow(401, /GET \/backend\/auth\/me/);
  const { page } = await fresh();
  await signIn(page, acct.email, acct.password);
  await page.waitForURL('**/jobs');
  await signOut(page);
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/jobs');
  await expect(page).toHaveURL(/\/login/);
});

test('a wrong password is refused with a plain message; the right one signs in', async ({ page, allow, context }) => {
  allow(401, /POST \/api\/auth\/sign-in\/email/);
  await signIn(page, acct.email, 'not-the-password-1');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, acct.email, acct.password);
  await page.waitForURL('**/jobs');
  await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toBeVisible();
  await context.storageState({ path: OWNER_STATE });
});

test('password reset: ask for a link, follow it, set a new password, sign in with it', async ({ page, fresh, context }) => {
  const { page: anon } = await fresh();
  await anon.goto('/login?mode=forgot');
  await anon.getByLabel('Email').fill(acct.email);
  await anon.getByRole('button', { name: 'Send reset link' }).click();
  await expect(anon.getByText('Check your email')).toBeVisible();

  // The mail goes to the worker's log (console transport). Without that log, stop at the request.
  test.skip(!process.env.UI_WORKER_LOG, 'needs the worker log to read the reset link');
  await expect.poll(() => lastEmailTo(acct.email, /Reset your/i), { timeout: 20_000 }).not.toBeNull();
  const link = lastEmailTo(acct.email, /Reset your/i)!.match(/https?:\/\/\S+/)![0];
  await anon.goto(link);
  await expect(anon).toHaveURL(/\/reset-password/);
  const next = 'AnotherHorse-7staple';
  await anon.getByRole('textbox', { name: 'New password' }).fill(next);
  await anon.getByRole('textbox', { name: 'Confirm password' }).fill(next);
  await anon.getByRole('button', { name: 'Update password' }).click();
  await expect(anon.getByText('Password updated')).toBeVisible();

  await signIn(page, acct.email, next);
  await page.waitForURL('**/jobs');
  saveAccount({ password: next });
  acct.password = next;
  await context.storageState({ path: OWNER_STATE });
});

test('two companies can have the same name (the second sign-up still gets its workspace)', async ({ fresh, allow }) => {
  test.fail(true, 'FINDINGS #1: the second sign-up says Slug "..." is already in use and leaves an account with no workspace');
  allow(409, /POST \/backend\/organizations\/ensure$/);
  allow(400, /POST \/backend\/organizations\/ensure$/);
  allow(422, /POST \/backend\/organizations\/ensure$/);
  const { page } = await fresh();
  await page.goto('/login?mode=register');
  await page.getByLabel('Your name').fill('Bea Second');
  await page.getByLabel('Company name').fill(acct.company);
  await page.getByLabel('Email').fill(uniqueEmail('second'));
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await Promise.race([page.waitForURL('**/jobs', { timeout: 15_000 }), page.getByText(/already in use/).waitFor({ timeout: 15_000 })]).catch(() => undefined);
  await page.screenshot({ path: shot('01-duplicate-company-name') });
  await expect(page).toHaveURL(/\/jobs/);
});
