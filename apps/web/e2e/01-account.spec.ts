/** Sign up, workspace, Sample job, sign out / in, password reset. Creates the account every later spec uses. */

import { OWNER_STATE, PASSWORD, answerSignUp, expect, emailLogMark, lastEmailTo, saveAccount, signIn, signOut, signUp, test, uniqueEmail } from './helpers';

test.describe.configure({ mode: 'serial' });

const acct = { name: 'Ada Tester', company: `Acme ${Date.now().toString(36)} Co`, email: uniqueEmail('owner'), password: PASSWORD };

test('sign up creates the account and the workspace, and the Sample job is there', async ({ page, context }) => {
  await signUp(page, acct);
  saveAccount({ ...acct });
  await expect(page.getByRole('heading', { level: 1, name: /Jobs you.re hiring for/ })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText(acct.company)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toBeVisible();
  // Only the sample job: one question leads the page, then the steps for the answer.
  await expect(page.getByRole('region', { name: 'What do you want to start with?' })).toBeVisible();
  await page.getByRole('button', { name: /Call people who applied for a job/ }).click();
  await expect(page.getByRole('region', { name: 'Get ready for your first screening call' })).toBeVisible();
  // The answer can be changed: another answer shows its own first step, then back to hiring.
  await page.getByRole('button', { name: 'Change what to do first' }).click();
  await page.getByRole('button', { name: /Answer my phone/ }).click();
  await expect(page.getByRole('heading', { name: 'Set up incoming calls' })).toBeVisible();
  await page.getByRole('button', { name: 'Change what to do first' }).click();
  await page.getByRole('button', { name: /Call people who applied for a job/ }).click();
  await expect(page.getByRole('region', { name: 'Get ready for your first screening call' })).toBeVisible();
  await context.storageState({ path: OWNER_STATE });
});

test('an account needs the Terms box ticked, and both texts open', async ({ fresh }) => {
  const { page } = await fresh();
  await answerSignUp(page, 'Terms Reader', 'City Foods', uniqueEmail('terms'));
  const box = page.getByRole('checkbox', { name: /I agree to the Terms/ });
  await expect(box).not.toBeChecked();
  const form = page.locator('form');
  await expect(form.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  await expect(form.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy');
  // The browser holds the form back until it is ticked.
  expect(await box.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
});

// The new account has not opened its email link yet: the app asks, and can send the link again.
test('a signed-in person with an unconfirmed email sees the bar, and can send the link again', async ({ fresh }) => {
  // Each test has its own browser: sign in as the account the first test made.
  const { page } = await fresh();
  await signIn(page, acct.email, acct.password);
  await page.waitForURL('**/jobs');
  const bar = page.getByRole('status').filter({ hasText: 'Confirm your email' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Send the link again' }).click();
  await expect(bar).toContainText('We sent a link to');
  // The close button sits beside the bar, not inside it.
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(bar).toHaveCount(0);
});

test('the bar is gone once the email is confirmed', async ({ fresh }) => {
  test.skip(!process.env.UI_WORKER_LOG, 'needs the worker log to read the confirmation link');
  const { page } = await fresh();
  await signIn(page, acct.email, acct.password);
  await page.waitForURL('**/jobs');
  const bar = page.getByRole('status').filter({ hasText: 'Confirm your email' });
  await expect(bar).toBeVisible();
  // Ask for a new mail after the mark, so no earlier or other account's link can be picked.
  const mark = emailLogMark();
  await bar.getByRole('button', { name: 'Send the link again' }).click();
  await expect.poll(() => lastEmailTo(acct.email, /Confirm your email/i, mark), { timeout: 20_000 }).not.toBeNull();
  const link = lastEmailTo(acct.email, /Confirm your email/i, mark)!.match(/https?:\/\/\S+/)![0];
  await page.goto(link);
  await page.waitForURL('**/jobs');
  await expect(page.getByRole('heading', { level: 1, name: /Jobs you.re hiring for/ })).toBeVisible();
  await expect(bar).toHaveCount(0);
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
  const mark = emailLogMark();
  await anon.goto('/login?mode=forgot');
  await anon.getByLabel('Email').fill(acct.email);
  await anon.getByRole('button', { name: 'Send reset link' }).click();
  await expect(anon.getByText('Check your email')).toBeVisible();

  // The mail goes to the worker's log (console transport). Without that log, stop at the request.
  test.skip(!process.env.UI_WORKER_LOG, 'needs the worker log to read the reset link');
  await expect.poll(() => lastEmailTo(acct.email, /Reset your/i, mark), { timeout: 20_000 }).not.toBeNull();
  const link = lastEmailTo(acct.email, /Reset your/i, mark)!.match(/https?:\/\/\S+/)![0];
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
  allow(409, /POST \/backend\/organizations\/ensure$/);
  allow(400, /POST \/backend\/organizations\/ensure$/);
  allow(422, /POST \/backend\/organizations\/ensure$/);
  const { page } = await fresh();
  await answerSignUp(page, 'Bea Second', acct.company, uniqueEmail('second'));
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('checkbox', { name: /I agree to the Terms/ }).check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: /Call my customers/ }).click();
  await Promise.race([page.waitForURL('**/jobs', { timeout: 15_000 }), page.getByText(/already in use/).waitFor({ timeout: 15_000 })]).catch(() => undefined);
  await expect(page).toHaveURL(/\/jobs/);
});
