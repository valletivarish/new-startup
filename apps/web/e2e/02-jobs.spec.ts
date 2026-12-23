/** Jobs page: the Sample job, its test call, creating a job. */

import { OWNER_STATE, createJob, expect, saveAccount, test } from './helpers';

test.use({ storageState: OWNER_STATE });

test('Jobs shows the Sample job, the setup steps and one Create job button', async ({ page }) => {
  await page.goto('/jobs');
  await expect(page.getByRole('heading', { level: 1, name: /Jobs you.re hiring for/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toBeVisible();
  // A new company is asked what to do first; the answer opens the steps.
  await page.getByRole('button', { name: /Call people who applied for a job/ }).click();
  await expect(page.getByRole('region', { name: 'Get ready for your first screening call' })).toBeVisible();
  // One way to create a job: the setup step's link, not a second button in the header.
  await expect(page.getByRole('link', { name: /Create job/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Create job' })).toHaveCount(0);
});

test('the menu names its two groups and says Candidates, not People', async ({ page }) => {
  await page.goto('/jobs');
  const side = page.getByRole('complementary', { name: 'Sidebar' });
  await expect(side.getByText('Hiring', { exact: true })).toBeVisible();
  await expect(side.getByText('Calls', { exact: true }).first()).toBeVisible();
  await expect(side.getByRole('link', { name: 'Candidates' })).toBeVisible();
  await expect(side.getByRole('link', { name: 'People' })).toHaveCount(0);
});

test('the Sample job opens on its one sample person', async ({ page }) => {
  await page.goto('/jobs');
  await page.getByRole('link', { name: 'Hear a practice call' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sample: Software engineer' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Asha Rao/ })).toBeVisible();
});

// One test-call card, on our own engine. This browser has a fake microphone, so a refusal is made by the page:
// the browser answers "not allowed", as it does when the person clicks Block. It must read in plain words and
// leave no reply-time line behind.
test('the person sheet has one test-call card, and a refused microphone reads in plain words', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await page.goto('/jobs');
  await page.getByRole('link', { name: 'Hear a practice call' }).click();
  await page.getByRole('button', { name: /Asha Rao/ }).click();
  const dialog = page.getByRole('dialog', { name: /Asha Rao/ });
  await expect(dialog.getByRole('region', { name: 'Practice call' })).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Start practice call' })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Start practice call' }).click();
  await expect(dialog.getByText('The microphone is blocked.')).toBeVisible();
  await expect(dialog.getByText(/Reply time/)).toHaveCount(0);
});

test('create a job: it opens on Set up and appears on Jobs', async ({ page }) => {
  const title = `Warehouse supervisor ${Date.now().toString(36)}`;
  const jobPath = await createJob(page, title);
  saveAccount({ jobPath, jobTitle: title });
  await expect(page.getByText('Not open yet').first()).toBeVisible();
  await page.goto('/jobs');
  await expect(page.getByRole('link', { name: title })).toBeVisible();
});

test('a job needs a title', async ({ page }) => {
  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Create job' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Create job' }).click();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/jobs$/);
});
