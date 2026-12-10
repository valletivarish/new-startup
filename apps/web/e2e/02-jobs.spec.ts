/** Jobs page: the Sample job, its test call, creating a job. */

import { OWNER_STATE, createJob, expect, saveAccount, shot, test } from './helpers';

test.use({ storageState: OWNER_STATE });

test('Jobs shows the Sample job, Needs you and the Create job button', async ({ page }) => {
  await page.goto('/jobs');
  await expect(page.getByRole('heading', { level: 1, name: /Jobs you.re hiring for/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create job' }).first()).toBeVisible();
});

test('the Sample job opens on its one sample person', async ({ page }) => {
  await page.goto('/jobs');
  await page.getByRole('link', { name: 'Hear a test call' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sample: Software engineer' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Asha Rao/ })).toBeVisible();
});

// The browser test call runs on ElevenLabs' WebRTC, which this stack never has keys for (nothing
// real is called), so the call itself can't be automated. The button's API path is driven instead:
// it must answer cleanly and the screen must say the call stopped, not hang or crash.
test('Start test call on the Sample person calls the voice-session route and reports back', async ({ page, allow }) => {
  allow(403, /POST \/backend\/agents\/[^/]+\/voice-sessions$/);
  await page.goto('/jobs');
  await page.getByRole('link', { name: 'Hear a test call' }).click();
  await page.getByRole('button', { name: /Asha Rao/ }).click();
  const dialog = page.getByRole('dialog', { name: /Asha Rao/ });
  await dialog.getByRole('button', { name: 'Start test call' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Start test call' }).click();
  await expect(dialog.getByText('The test call stopped')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'New test call' })).toBeVisible();
});

test('a voice that is switched off is not reported as a permissions problem', async ({ page, allow }) => {
  test.fail(true, 'FINDINGS #6: the API says "Voice testing is disabled" (403) and the screen says "You don’t have access to this. Ask a workspace admin."');
  allow(403, /POST \/backend\/agents\/[^/]+\/voice-sessions$/);
  await page.goto('/jobs');
  await page.getByRole('link', { name: 'Hear a test call' }).click();
  await page.getByRole('button', { name: /Asha Rao/ }).click();
  const dialog = page.getByRole('dialog', { name: /Asha Rao/ });
  await dialog.getByRole('button', { name: 'Start test call' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Start test call' }).click();
  await expect(dialog.getByText('The test call stopped')).toBeVisible();
  await page.screenshot({ path: shot('02-voice-off-says-no-access') });
  await expect(dialog.getByText(/You don.t have access/)).toHaveCount(0);
});

test('create a job: it opens on Set up and appears on Jobs', async ({ page }) => {
  const title = `Warehouse supervisor ${Date.now().toString(36)}`;
  const jobPath = await createJob(page, title);
  saveAccount({ jobPath, jobTitle: title });
  await expect(page.getByText('Draft').first()).toBeVisible();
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
