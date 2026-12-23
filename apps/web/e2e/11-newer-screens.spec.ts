/**
 * The newer Settings screens and the browser test call: Billing, Do not call, Call recordings,
 * Confirm your number, Incoming calls. This stack has no payment taken, no phone line and no calendar, so each
 * screen is driven as far as that allows (nothing here orders, pays or rings) and its "not on yet" state is asserted.
 */

import { OWNER_STATE, account, expect, test } from './helpers';

test.use({ storageState: OWNER_STATE });

test('Billing: free minutes, the price of a plan before buying, and an order that cannot be placed by mistake', async ({ page }) => {
  await page.goto('/settings/billing');
  const minutes = page.getByRole('region', { name: 'Minutes left' });
  await expect(minutes).toContainText('15 minutes');
  await expect(minutes).toContainText('Free trial minutes');
  await minutes.getByText('How minutes are counted').click();
  await expect(minutes.getByText(/charged by the second/)).toBeVisible();

  const buy = page.getByRole('region', { name: 'Choose a membership' });
  await buy.getByRole('radio', { name: /Starter/ }).check({ force: true });
  await buy.getByRole('radio', { name: '1 month' }).check();
  await expect(buy.getByText('Starter for 1 month:')).toContainText('₹2,000 + GST ₹360 = ₹2,360');
  // Nothing is ordered until the terms are ticked and a state is chosen; this test never places the order.
  const order = buy.getByRole('button', { name: /^Buy Starter for/ });
  await expect(order).toBeDisabled();
  await buy.getByRole('checkbox').check();
  await expect(order).toBeDisabled();
  await buy.getByRole('combobox', { name: 'Your state' }).selectOption({ index: 1 });
  await expect(order).toBeEnabled();

  await expect(page.getByRole('region', { name: 'Recent calls' })).toContainText('No phone calls yet.');
  await expect(page.getByRole('region', { name: 'Invoices' })).toContainText('No invoices yet.');
});

test('Do not call: a number that is not a number is refused, and one already listed is not added twice', async ({ page, allow }) => {
  allow(400, /POST \/backend\/suppressions$/);
  allow(409, /POST \/backend\/suppressions$/);
  allow(422, /POST \/backend\/suppressions$/);
  await page.goto('/settings/do-not-call');
  const add = async (number: string) => {
    await page.getByRole('button', { name: 'Add a number' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add a number' });
    await dialog.getByRole('textbox', { name: 'Mobile number' }).fill(number);
    await dialog.getByRole('button', { name: 'Add number' }).click();
    return dialog;
  };
  const bad = await add('123');
  await expect(bad.getByRole('alert')).toBeVisible();
  await bad.getByRole('button', { name: 'Cancel' }).click();

  const number = `98${String(Date.now()).slice(-8)}`;
  await (await add(number)).waitFor({ state: 'hidden' });
  const shown = `${number.slice(0, 5)} ${number.slice(5)}`;
  await expect(page.getByRole('list').filter({ hasText: shown })).toContainText('Added by your team');
  // The same number again: still one row.
  await add(number);
  await page.keyboard.press('Escape');
  await page.getByRole('searchbox', { name: 'Search by number' }).fill(number.slice(-5));
  await expect(page.getByRole('list').filter({ hasText: shown }).getByRole('listitem')).toHaveCount(1);
});

test('Do not call: someone in Contacts who asked us to stop is listed here too', async ({ page }) => {
  await page.goto('/settings/do-not-call');
  const name = `Stopped ${Date.now()}`;
  const phone = `97${String(Date.now()).slice(-8)}`;
  await page.evaluate(
    async ({ name, phone }) => {
      const send = (path: string, body: unknown) =>
        fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
      const made = await send('/backend/contacts', { name, phone });
      await send(`/backend/contacts/${made.id}/consent`, { purpose: 'service', granted: false });
    },
    { name, phone },
  );
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Asked us to stop, in Contacts' })).toBeVisible();
  await expect(page.getByRole('link', { name })).toBeVisible();
});

test('Call recordings: choosing a shorter time asks first, and the choice is kept', async ({ page }) => {
  await page.goto('/settings/calling');
  await expect(page.getByRole('heading', { name: 'Call recordings' })).toBeVisible();
  const keep = page.getByRole('combobox', { name: 'Keep them' });
  await expect(keep).toHaveValue('');
  await keep.selectOption({ label: 'For 90 days' });
  const ask = page.getByRole('alertdialog', { name: /Keep recordings for 90 days\?/ });
  await expect(ask).toContainText('can’t be undone');
  // Not now: nothing changes.
  await ask.getByRole('button', { name: /Cancel|Keep/ }).first().click();
  await expect(keep).toHaveValue('');

  await keep.selectOption({ label: 'For 90 days' });
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete older ones' }).click();
  await expect(page.getByText('Saved. Recordings and written copies are kept for 90 days.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Keep them' })).toHaveValue('90');

  // Back to keeping them: longer, so nothing to ask.
  await page.getByRole('combobox', { name: 'Keep them' }).selectOption({ label: 'Until you delete them' });
  await expect(page.getByText('Saved. Recordings and written copies are kept until you delete them.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Keep them' })).toHaveValue('');
});

test('Confirm your mobile number: without a phone line the box is not there, and nothing offers what cannot work', async ({ page }) => {
  await page.goto('/settings/calling');
  await expect(page.getByRole('heading', { level: 2, name: 'Real calls' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: 'Confirm your mobile number' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ring me with a code' })).toHaveCount(0);
});

test('Incoming calls: switch it on, say what callers should know, and it is still there after a reload', async ({ page }) => {
  await page.goto('/settings/receptionist');
  const form = page.getByRole('form', { name: 'Incoming calls' });
  await expect(form).toBeVisible();
  await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
  await form.getByRole('checkbox', { name: 'Let HRVoice answer my phone' }).check();
  await form.getByRole('textbox', { name: 'Opening hours, prices and other things callers ask' }).fill('No appointments on 25 December. The consultation fee is 500 rupees.');
  await form.getByText('Appointments (optional)').click();
  await form.getByRole('checkbox', { name: 'Sat' }).uncheck();
  await form.getByRole('textbox', { name: 'Email each call to' }).fill('front-desk@example.test');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/^Saved\. HRVoice (answers your calls|will answer once real calls are switched on)/)).toBeVisible();
  await page.reload();
  const again = page.getByRole('form', { name: 'Incoming calls' });
  await expect(again.getByRole('checkbox', { name: 'Let HRVoice answer my phone' })).toBeChecked();
  await expect(again.getByRole('textbox', { name: 'Opening hours, prices and other things callers ask' })).toHaveValue(/consultation fee is 500 rupees/);
  await again.getByText('Appointments (optional)').click();
  await expect(again.getByRole('checkbox', { name: 'Sat' })).not.toBeChecked();
  await expect(again.getByRole('textbox', { name: 'Email each call to' })).toHaveValue('front-desk@example.test');
  // No calendar on this stack: the card says so instead of offering a button that cannot work.
  await expect(page.getByRole('heading', { name: 'Your calendar (optional)' })).toBeVisible();
  await expect(page.getByText('Connecting a calendar isn’t available yet.')).toBeVisible();
});

test('Reports: one summary per month, no cap on the calls counted, and every real job listed', async ({ page, seen }) => {
  await page.goto('/reports?view=hiring');
  await expect(page.getByRole('heading', { level: 1, name: /Reports on your calls/ })).toBeVisible();
  // The page picks the month in India time (lib/usage.ts monthPeriod).
  const month = new Date().toLocaleString('en-GB', { month: 'long', timeZone: 'Asia/Kolkata' });
  await expect(page.getByRole('region', { name: `Calls in ${month}` })).toBeVisible();
  // The old page counted the latest 50 calls and said so.
  await expect(page.getByText(/latest \d+ calls/i)).toHaveCount(0);
  const byJob = page.getByRole('region', { name: 'By job' });
  await expect(byJob).toContainText(account().jobTitle!);
  // The sample job is a demo: never counted.
  await expect(byJob).not.toContainText('Sample: Software engineer');
  await page.getByRole('radio', { name: 'Last month' }).check();
  await expect(page.getByRole('region', { name: /^Calls in / })).not.toContainText(month);
  await page.getByRole('radio', { name: 'This month' }).check();
  const reads = seen.filter((s) => s.path === '/backend/hiring/reports');
  expect(reads.length).toBeGreaterThanOrEqual(2);
  // One request for the month, not one per job or per page of calls.
  expect(seen.some((s) => /\/backend\/(voice-sessions|agents\/sessions)/.test(s.path))).toBe(false);
});

// The test call in the browser, start to finish. It runs the real voice loop (speech, model), so the stack must
// have provider keys; it is the one test here that needs them. HRVoice speaks first, then the call is ended and
// the card shows what was written up.
test('Test call in your browser: it starts, HRVoice speaks, it ends, and the result shows', async ({ page }) => {
  test.skip(!process.env.UI_PROVIDERS, 'needs the real voice loop: run with UI_PROVIDERS=1 (spends provider quota)');
  test.setTimeout(240_000);
  await page.goto('/jobs');
  await page.getByRole('link', { name: 'Hear a test call' }).click();
  await page.getByRole('button', { name: /Asha Rao/ }).click();
  const dialog = page.getByRole('dialog', { name: /Asha Rao/ });
  const card = dialog.getByRole('region', { name: 'Test call in your browser' });
  await card.getByRole('button', { name: 'Start test call' }).click();
  await expect(card.getByRole('button', { name: 'End test call' })).toBeVisible({ timeout: 30_000 });
  await expect(card.getByText('HRVoice is speaking')).toBeVisible({ timeout: 60_000 });
  await card.getByRole('button', { name: 'End test call' }).click();
  await expect(card.getByText('The call ended. Writing up what was said…')).toBeVisible();
  await expect(card.getByRole('region', { name: 'Transcript' })).toBeVisible({ timeout: 90_000 });
  await expect(card.getByRole('button', { name: 'New test call' })).toBeVisible();
});
