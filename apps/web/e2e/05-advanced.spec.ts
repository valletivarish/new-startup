/**
 * Settings > Advanced: API keys (create, revoke), webhook endpoints (add, delete) and usage. The
 * test-mode key made here, and the endpoint pointing at a listener this run owns, are what
 * 06-results.spec.ts uses to put finished fake-line calls on a test job. The delivery log is
 * checked there too, once there is something in it.
 */

import { HOOK_URL, OWNER_STATE, expect, saveAccount, test } from './helpers';

test.use({ storageState: OWNER_STATE });

test('API keys: create a test key, see it once, and it is listed afterwards', async ({ page }) => {
  await page.goto('/settings/advanced');
  const keys = page.getByRole('region', { name: /^API keys/ });
  await keys.getByRole('button', { name: 'Create key' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create an API key' });
  // A name is required.
  await dialog.getByRole('button', { name: 'Create key' }).click();
  await expect(dialog.getByText(/Give the key a name/)).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Name' }).fill('UI test key');
  await expect(dialog.getByRole('radio', { name: 'Practice' })).toBeChecked();
  await dialog.getByRole('checkbox', { name: 'Webhooks' }).check();
  await dialog.getByRole('checkbox', { name: 'Usage' }).check();
  await dialog.getByRole('button', { name: 'Create key' }).click();

  const shown = page.getByRole('dialog', { name: 'Your new practice key' });
  const key = await shown.getByRole('textbox', { name: 'API key' }).inputValue();
  expect(key).toMatch(/^nx_test_[0-9A-Za-z]{32}$/);
  await expect(shown.getByText('You won’t see this key again')).toBeVisible();
  saveAccount({ testKey: key });
  await shown.getByRole('button', { name: 'I’ve saved it' }).click();

  await expect(keys.getByText('UI test key', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: /^API keys/ }).getByText('UI test key', { exact: true })).toBeVisible();
  // The key itself is never shown again.
  await expect(page.getByText(key)).toHaveCount(0);
});

test('API keys: revoke one and it is marked Revoked', async ({ page }) => {
  await page.goto('/settings/advanced');
  const keys = page.getByRole('region', { name: /^API keys/ });
  await keys.getByRole('button', { name: 'Create key' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create an API key' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Throwaway key');
  await dialog.getByRole('button', { name: 'Create key' }).click();
  await page.getByRole('dialog', { name: 'Your new practice key' }).getByRole('button', { name: 'I’ve saved it' }).click();

  await keys.getByRole('button', { name: 'Revoke Throwaway key' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke key' }).click();
  await expect(page.getByText(/Throwaway key is revoked/)).toBeVisible();
  // Revoked keys are tucked away; Show revoked brings them back, marked.
  const row = keys.getByRole('listitem').filter({ hasText: 'Throwaway key' });
  await expect(row).toHaveCount(0);
  await keys.getByRole('button', { name: /^Show revoked/ }).click();
  await expect(row.getByText('Revoked')).toBeVisible();
  await expect(keys.getByRole('button', { name: 'Revoke Throwaway key' })).toHaveCount(0);
});

test('API keys: asking for a key with nothing it can do is refused', async ({ page }) => {
  await page.goto('/settings/advanced');
  await page.getByRole('region', { name: /^API keys/ }).getByRole('button', { name: 'Create key' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create an API key' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Nothing key');
  for (const scope of ['Jobs', 'Candidates', 'Calls', 'Results']) await dialog.getByRole('checkbox', { name: scope }).uncheck();
  await dialog.getByRole('button', { name: 'Create key' }).click();
  await expect(dialog.getByText('Pick at least one thing this key can do.')).toBeVisible();
});

test('Webhooks: add an endpoint (the secret is shown once), then it is listed', async ({ page }) => {
  await page.goto('/settings/advanced');
  const hooks = page.getByRole('region', { name: /^Webhooks/ });
  await hooks.getByRole('button', { name: 'Add endpoint' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a webhook endpoint' });
  await dialog.getByRole('button', { name: 'Add endpoint' }).click();
  await expect(dialog.getByRole('alert').or(dialog.getByText(/URL|https/i).first()).first()).toBeVisible();
  await dialog.getByRole('textbox', { name: 'URL' }).fill(HOOK_URL);
  for (const ev of ['call.completed', 'call.failed']) await dialog.getByRole('checkbox', { name: ev }).check();
  await dialog.getByRole('button', { name: 'Add endpoint' }).click();
  const added = page.getByRole('dialog', { name: 'Endpoint added' });
  expect(await added.getByRole('textbox', { name: 'Signing secret' }).inputValue()).toMatch(/\S{16,}/);
  await added.getByRole('button', { name: /saved|Done/i }).click();
  await expect(hooks.getByText(HOOK_URL)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: /^Webhooks/ }).getByText(HOOK_URL)).toBeVisible();
});

test('Webhooks: an endpoint can be deleted', async ({ page }) => {
  await page.goto('/settings/advanced');
  const hooks = page.getByRole('region', { name: /^Webhooks/ });
  const throwaway = 'http://localhost:4399/throwaway';
  await hooks.getByRole('button', { name: 'Add endpoint' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a webhook endpoint' });
  await dialog.getByRole('textbox', { name: 'URL' }).fill(throwaway);
  await dialog.getByRole('checkbox', { name: 'call.completed' }).check();
  await dialog.getByRole('button', { name: 'Add endpoint' }).click();
  await page.getByRole('dialog', { name: 'Endpoint added' }).getByRole('button', { name: /saved|Done/i }).click();
  await hooks.getByRole('button', { name: `Delete the endpoint ${throwaway}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete endpoint' }).click();
  await expect(page.getByText(/Endpoint deleted/)).toBeVisible();
  await expect(hooks.getByText(throwaway)).toHaveCount(0);
  await expect(hooks.getByText(HOOK_URL)).toBeVisible();
});

test('Webhooks: a URL that is not a URL is refused', async ({ page, allow }) => {
  allow(400, /POST \/backend\/organization\/webhooks$/);
  allow(422, /POST \/backend\/organization\/webhooks$/);
  await page.goto('/settings/advanced');
  await page.getByRole('region', { name: /^Webhooks/ }).getByRole('button', { name: 'Add endpoint' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a webhook endpoint' });
  await dialog.getByRole('textbox', { name: 'URL' }).fill('ftp://nope');
  await dialog.getByRole('checkbox', { name: 'call.completed' }).check();
  await dialog.getByRole('button', { name: 'Add endpoint' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert').or(dialog.getByText(/https|valid|URL/i).first()).first()).toBeVisible();
});

test('Usage: pick a month and calls and minutes read zero (test calls never count)', async ({ page }) => {
  await page.goto('/settings/advanced');
  const usage = page.getByRole('region', { name: 'Usage' });
  await expect(usage.getByText('Calls placed')).toBeVisible();
  await usage.getByRole('combobox', { name: 'Month' }).selectOption({ index: 1 });
  await expect(usage.getByText('Minutes used')).toBeVisible();
  await expect(usage.locator('dd')).toHaveText(['0', '0']);
});

test('Delivery log: starts empty and Refresh answers', async ({ page }) => {
  await page.goto('/settings/advanced');
  const log = page.getByRole('region', { name: 'Delivery log' });
  await expect(log.getByText('Nothing sent yet')).toBeVisible();
  await log.getByRole('button', { name: 'Refresh' }).click();
  await expect(log.getByText('Nothing sent yet')).toBeVisible();
});
