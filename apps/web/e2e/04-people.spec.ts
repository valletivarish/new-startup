/**
 * Add people (one by one, CSV, ask-the-candidate link), the People tab (find, filter, open a person),
 * decisions (one and bulk) and the cross-job People page. Everything here is on a live job whose
 * people have never been called; the call results are covered in 06-results.spec.ts.
 */

import { API_URL, OWNER_STATE, account, addOnePerson, expect, gotoJobTab, shot, test } from './helpers';

test.use({ storageState: OWNER_STATE });

const csvRows = (prefix: string, n: number, startAt: number) =>
  Array.from({ length: n }, (_, i) => `${prefix} ${String.fromCharCode(65 + i)},+91,98200${String(startAt + i).padStart(5, '0')},${prefix.toLowerCase().replace(/\W+/g, '')}${i}@example.test`);

test('add one person: the form takes a name and mobile, and the row appears', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await addOnePerson(page, 'Ravi Kumar', '9810000001');
  await expect(page.getByText('Added Ravi Kumar')).toBeVisible();
  const row = page.getByRole('list', { name: /^Candidates on / }).getByRole('listitem').filter({ hasText: 'Ravi Kumar' });
  await expect(row).toContainText('+91 98100 00001');
  await expect(row).toContainText('Not called yet');
});

test('add one person: a mobile number that is not one is refused, and nobody is added', async ({ page, allow }) => {
  test.fail(true, 'FINDINGS #2: the form accepts "12345" as a mobile number and adds the person');
  allow(400, /POST \/backend\/candidates$/);
  allow(422, /POST \/backend\/candidates$/);
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Add people' }).first().click();
  await page.getByRole('menuitem', { name: /Add one person/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a candidate' });
  await dialog.getByRole('textbox', { name: 'Full name' }).fill('Bad Number');
  await dialog.getByRole('textbox', { name: 'Mobile number' }).fill('12345');
  await dialog.getByRole('button', { name: 'Add candidate' }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: shot('04-invalid-mobile-accepted') });
  // Either a message appears and the form stays, or (the bug) the person is added.
  await expect(dialog.getByRole('alert').or(dialog.getByText(/valid|10 digits|check the number|isn.t a/i)).first()).toBeVisible();
  await expect(page.getByText('Added Bad Number')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Bad Number' })).toHaveCount(0);
});

test('add two more people one by one', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await addOnePerson(page, 'Meena Iyer', '9810000002');
  await expect(page.getByRole('button', { name: 'Meena Iyer' })).toBeVisible();
  await addOnePerson(page, 'Sanjay Rao', '9810000003');
  await expect(page.getByRole('button', { name: 'Sanjay Rao' })).toBeVisible();
});

test('CSV upload: paste rows, check them (a bad row is flagged), add the good ones', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Add people' }).first().click();
  await page.getByRole('menuitem', { name: /Upload a spreadsheet/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Upload a spreadsheet' });
  const csv = ['Full name,Country code,Phone,Email', ...csvRows('Csv Person', 8, 100), 'Broken Row,+91,12,broken@example.test'].join('\n');
  await dialog.getByRole('textbox', { name: 'Or paste rows' }).fill(csv);
  await dialog.getByRole('button', { name: 'Preview rows' }).click();
  await expect(dialog.getByText(/8/).first()).toBeVisible();
  await expect(dialog.getByText(/Broken Row|skipped|can.t be added|not a valid|invalid/i).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Add candidates' }).click();
  // The dialog stays open for the row that still needs a fix.
  await expect(dialog.getByText('Added 8 candidates')).toBeVisible();
  await expect(dialog.getByText('Phone looks invalid')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Csv Person A' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Broken Row' })).toHaveCount(0);
});

test('CSV upload: a file chosen from disk works the same way', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Add people' }).first().click();
  await page.getByRole('menuitem', { name: /Upload a spreadsheet/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Upload a spreadsheet' });
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'people.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['Full name,Country code,Phone', ...csvRows('File Person', 2, 500).map((r) => r.split(',').slice(0, 3).join(','))].join('\n')),
  });
  await dialog.getByRole('button', { name: 'Preview rows' }).click();
  await dialog.getByRole('button', { name: 'Add candidates' }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'File Person A' })).toBeVisible();
});

test('ask-the-candidate link: make it, the candidate opens it signed out and picks a time, they show up here', async ({ page, fresh, allow }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Add people' }).first().click();
  await page.getByRole('menuitem', { name: /Send a link to the candidate/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Send a link to the candidate' });
  await dialog.getByRole('textbox', { name: 'Their name (optional)' }).fill('Link Person');
  await dialog.getByRole('button', { name: 'Make a link' }).click();
  const url = await dialog.getByRole('textbox', { name: /Link for/ }).inputValue();
  expect(url).toMatch(/\/c\//);

  // The candidate's side: no account, no session. The link points at the web app's own address.
  const { page: candidate } = await fresh();
  allow(401, /.*/);
  await candidate.goto(new URL(url).pathname);
  await expect(candidate.getByRole('heading', { level: 1 })).toContainText(account().jobTitle!);
  await candidate.getByRole('textbox', { name: 'Phone number' }).fill('9876500077');
  // "Pick a time", tomorrow: nothing is dialled today.
  await candidate.getByRole('radio', { name: 'Pick a time' }).check();
  const tomorrow = new Date(Date.now() + 26 * 3600_000);
  const local = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}T11:00`;
  await candidate.getByLabel('Date and time').fill(local);
  await candidate.getByRole('checkbox', { name: /I agree to receive a screening call/ }).check();
  await candidate.getByRole('button', { name: 'Schedule my call' }).click();
  await expect(candidate.getByRole('heading', { name: /all set/i })).toBeVisible();

  // The link works once.
  allow(404, /GET \/backend\/public\/candidate-links\//);
  allow(410, /GET \/backend\/public\/candidate-links\//);
  await candidate.reload();
  await expect(candidate.getByRole('heading', { level: 1 })).toContainText(/doesn.t work|all set/i);

  await dialog.getByRole('button', { name: /Close|Done/ }).first().click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Link Person' })).toBeVisible();
  void API_URL;
});

test('find and filter: the find box and call filter appear with more than eight people', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  const find = page.getByRole('searchbox', { name: /Find .* by name or mobile/ }).or(page.getByPlaceholder('Name or mobile'));
  await expect(find.first()).toBeVisible();
  await find.first().fill('Csv Person B');
  await expect(page.getByRole('button', { name: 'Csv Person B' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ravi Kumar' })).toHaveCount(0);
  await find.first().fill('9810000003');
  await expect(page.getByRole('button', { name: 'Sanjay Rao' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Csv Person B' })).toHaveCount(0);
  await find.first().fill('');
  await page.getByRole('combobox', { name: 'Filter by call' }).selectOption('completed');
  await expect(page.getByText(/No one|No candidates|nothing|isn.t anyone/i).first()).toBeVisible();
  await page.getByRole('combobox', { name: 'Filter by call' }).selectOption('not_called');
  await expect(page.getByRole('button', { name: 'Ravi Kumar' })).toBeVisible();
});

test('open a person: tabs, details, neighbours with J and K, and the link survives a reload', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Ravi Kumar' }).click();
  const sheet = page.getByRole('dialog', { name: 'Ravi Kumar' });
  await expect(sheet.getByRole('tab', { name: 'Call' })).toHaveAttribute('aria-selected', 'true');
  await sheet.getByRole('tab', { name: 'Details' }).click();
  await expect(sheet.getByRole('heading', { name: 'Mobile number' })).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'Decision' })).toBeVisible();
  await sheet.getByRole('tab', { name: 'Results' }).click();
  await expect(sheet.getByRole('tabpanel', { name: 'Results' })).toBeVisible();
  const url = page.url();
  expect(url).toContain('?c=');
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Ravi Kumar' })).toBeVisible();
  await page.getByRole('button', { name: 'Next candidate (J)' }).click();
  await expect(page.getByRole('dialog')).not.toHaveAccessibleName('Ravi Kumar');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('change a mobile number from Details', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Sanjay Rao' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sanjay Rao' });
  await sheet.getByRole('tab', { name: 'Details' }).click();
  await sheet.getByRole('textbox', { name: 'Mobile number for Sanjay Rao' }).fill('9810000033');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/saved|updated/i).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('list', { name: /^Candidates on / }).getByRole('listitem').filter({ hasText: 'Sanjay Rao' })).toContainText('98100 00033');
});

test('decide on one person: hold, then move forward, then clear; the history keeps a record', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Meena Iyer' }).click();
  const sheet = page.getByRole('dialog', { name: 'Meena Iyer' });
  await sheet.getByRole('tab', { name: 'Details' }).click();
  await sheet.getByRole('textbox', { name: 'Reason for your next decision (optional)' }).fill('Strong on WMS');
  await sheet.getByRole('button', { name: 'Put on hold' }).click();
  await expect(sheet.getByText('On hold').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Move forward' }).click();
  await expect(sheet.getByText('Moved forward').first()).toBeVisible();
  await expect(sheet.getByText('Strong on WMS').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Clear decision' }).click();
  await expect(sheet.getByText('No decision yet', { exact: true })).toBeVisible();
});

test('bulk decisions: select two, put them on hold, then clear them', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('checkbox', { name: 'Select Ravi Kumar' }).check();
  await page.getByRole('checkbox', { name: 'Select Sanjay Rao' }).check();
  const bar = page.getByRole('region', { name: /you selected/ });
  await expect(bar.getByText('2 selected')).toBeVisible();
  await bar.getByRole('textbox', { name: 'Reason for this change (optional)' }).fill('Hold both for now');
  await bar.getByRole('button', { name: 'Put on hold' }).click();
  await expect(bar).toBeHidden();
  const list = page.getByRole('list', { name: /^Candidates on / });
  await expect(list.getByRole('listitem').filter({ hasText: 'Ravi Kumar' })).toContainText('On hold');
  await expect(list.getByRole('listitem').filter({ hasText: 'Sanjay Rao' })).toContainText('On hold');
  await page.reload();
  await expect(list.getByRole('listitem').filter({ hasText: 'Ravi Kumar' })).toContainText('On hold');

  await page.getByRole('checkbox', { name: 'Select Ravi Kumar' }).check();
  await page.getByRole('checkbox', { name: 'Select Sanjay Rao' }).check();
  await page.getByRole('region', { name: /you selected/ }).getByRole('button', { name: 'Clear decision' }).click();
  await expect(list.getByRole('listitem').filter({ hasText: 'Ravi Kumar' })).toContainText('Not called yet');
});

test('Call now is refused cleanly when no phone line is connected (and never dials from here)', async ({ page, allow, request }) => {
  const health = (await (await request.get(`${API_URL}/health`)).json()) as { readiness?: { outboundConfigured?: boolean } };
  test.skip(health.readiness?.outboundConfigured === true, 'A phone line is connected on this stack: not placing a real call from a test');
  allow(409, /POST \/backend\/jobs\/[^/]+\/candidates\/[^/]+\/outbound-call$/);
  allow(403, /POST \/backend\/jobs\/[^/]+\/candidates\/[^/]+\/outbound-call$/);
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Ravi Kumar' }).click();
  const sheet = page.getByRole('dialog', { name: 'Ravi Kumar' });
  await sheet.getByRole('button', { name: 'Call Ravi now' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Call now' }).click();
  await expect(sheet.getByText('The call didn’t start')).toBeVisible();
});

test('Settings Calling does not say the number is connected while Call now is refused as not connected', async ({ page, request }) => {
  test.fail(true, 'FINDINGS #3: GET /telephony/status says connected (the stub adapter always does), Call now answers 409 "not connected"');
  const health = (await (await request.get(`${API_URL}/health`)).json()) as { readiness?: { outboundConfigured?: boolean } };
  test.skip(health.readiness?.outboundConfigured === true, 'A phone line is connected on this stack');
  await page.goto('/settings/calling');
  const number = page.getByRole('region', { name: 'Calling number' });
  await expect(number).toBeVisible();
  await page.screenshot({ path: shot('04-calling-says-connected') });
  await expect(number).not.toContainText('Your calling number is connected');
});

test('People page: everyone across jobs, search, job filter and status filter', async ({ page }) => {
  await page.goto('/people');
  await expect(page.getByRole('heading', { level: 1, name: /People across your jobs/ })).toBeVisible();
  const list = page.getByRole('list', { name: 'Candidates' });
  await expect(list.getByRole('listitem').filter({ hasText: 'Asha Rao (sample)' })).toBeVisible();
  const search = page.getByRole('searchbox', { name: 'Search candidates by name or mobile' });
  await search.fill('Meena');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('Meena Iyer');
  await search.fill('9810000033');
  await expect(list).toContainText('Sanjay Rao');
  await search.fill('zzzz-nobody');
  await expect(list.getByRole('listitem')).toHaveCount(0);
  await search.fill('');
  await page.getByRole('combobox', { name: 'Show candidates from' }).selectOption({ label: account().jobTitle! });
  await expect(list).not.toContainText('Asha Rao (sample)');
  await page.getByRole('radio', { name: /^Not called yet/ }).check();
  await expect(list).toContainText('Ravi Kumar');
  await list.getByRole('link', { name: 'Ravi Kumar' }).click();
  await expect(page).toHaveURL(/\/people\?c=/);
  await expect(page.getByRole('dialog', { name: 'Ravi Kumar' })).toBeVisible();
});
