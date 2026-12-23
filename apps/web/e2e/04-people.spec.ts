/**
 * Add people (one by one, CSV, ask-the-candidate link), the People tab (find, filter, open a person),
 * decisions (one and bulk) and the cross-job People page. Everything here is on a live job whose
 * people have never been called; the call results are covered in 06-results.spec.ts.
 */

import fs from 'node:fs';
import { API_URL, OWNER_STATE, account, addOnePerson, expect, gotoJobTab, jobBase, test } from './helpers';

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
  // A message appears and the form stays: nobody is added.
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
  await dialog.getByRole('button', { name: /^Add \d+ candidates?$/ }).click();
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
  await dialog.getByRole('button', { name: /^Add \d+ candidates?$/ }).click();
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
  await candidate.getByRole('checkbox', { name: /I agree to a screening call from/ }).check();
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
  await expect(sheet.getByRole('tab', { name: 'Call them' })).toHaveAttribute('aria-selected', 'true');
  await sheet.getByRole('tab', { name: 'Their details' }).click();
  await expect(sheet.getByRole('heading', { name: 'Mobile number' })).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'Decision' })).toBeVisible();
  await sheet.getByRole('tab', { name: 'What they said' }).click();
  await expect(sheet.getByRole('tabpanel', { name: 'What they said' })).toBeVisible();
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
  await sheet.getByRole('tab', { name: 'Their details' }).click();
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
  await sheet.getByRole('tab', { name: 'Their details' }).click();
  await sheet.getByRole('textbox', { name: 'Note for your team (optional)' }).fill('Strong on WMS');
  await sheet.getByRole('button', { name: 'Put on hold' }).click();
  await expect(sheet.getByText('On hold').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Shortlist' }).click();
  await expect(sheet.getByText('Shortlisted').first()).toBeVisible();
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

test('with people ticked, Call these people says real calls are off and places no call', async ({ page, seen, request }) => {
  const health = (await (await request.get(`${API_URL}/health`)).json()) as { readiness?: { outboundConfigured?: boolean } };
  test.skip(health.readiness?.outboundConfigured === true, 'A phone line is connected on this stack');
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('checkbox', { name: 'Select Ravi Kumar' }).check();
  const bar = page.getByRole('region', { name: /you selected/ });
  await bar.getByRole('button', { name: 'Call these people' }).click();
  await expect(bar.getByText(/Real phone calls are not switched on for you yet/)).toBeVisible();
  expect(seen.filter((s) => s.method === 'POST' && /outbound-call$/.test(s.path))).toHaveLength(0);
});

test('?add=1 on the job opens the Add people menu at once', async ({ page }) => {
  await page.goto(`${jobBase(account().jobPath!)}/people?add=1`);
  await expect(page.getByRole('menuitem', { name: /Add one person/ })).toBeVisible();
});

test('Call now is switched off while real calls are not on for the workspace (and never dials from here)', async ({ page, seen, request }) => {
  const health = (await (await request.get(`${API_URL}/health`)).json()) as { readiness?: { outboundConfigured?: boolean } };
  test.skip(health.readiness?.outboundConfigured === true, 'A phone line is connected on this stack: not placing a real call from a test');
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Ravi Kumar' }).click();
  const sheet = page.getByRole('dialog', { name: 'Ravi Kumar' });
  await expect(sheet.getByText(/Real phone calls are not switched on for you yet/)).toBeVisible();
  // No grey Call now: the sentence says what is missing, and the practice call is the one that works.
  await expect(sheet.getByRole('button', { name: 'Call Ravi now' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Ask us to switch on real calls' })).toBeVisible();
  expect(seen.filter((s) => s.method === 'POST' && /outbound-call$/.test(s.path))).toHaveLength(0);
});

test('Ask us to switch on real calls sends one request, says it was received, also after a reload, and cannot be sent twice', async ({ page, seen, request }) => {
  const health = (await (await request.get(`${API_URL}/health`)).json()) as { readiness?: { outboundConfigured?: boolean } };
  test.skip(health.readiness?.outboundConfigured === true, 'A phone line is connected on this stack');
  await gotoJobTab(page, account().jobPath!, 'people');
  const posts = () => seen.filter((s) => s.method === 'POST' && /\/support\/tickets$/.test(s.path)).length;
  const ask = page.getByRole('button', { name: 'Ask us to switch on real calls' });
  const received = page.getByText('We have your request. We will email you.');
  await expect(ask.or(received)).toBeVisible();
  if (await ask.count()) {
    await ask.click();
    await expect(page.getByText('We have your request. We will email you.')).toBeVisible();
    await expect(ask).toHaveCount(0);
    expect(posts()).toBe(1);
  }
  await page.reload();
  await expect(page.getByText('We have your request. We will email you.')).toBeVisible();
  await expect(ask).toHaveCount(0);
  expect(posts()).toBeLessThanOrEqual(1);
});

test('Settings Calling does not say the number is connected while Call now is refused as not connected', async ({ page, request }) => {
  const health = (await (await request.get(`${API_URL}/health`)).json()) as { readiness?: { outboundConfigured?: boolean } };
  test.skip(health.readiness?.outboundConfigured === true, 'A phone line is connected on this stack');
  await page.goto('/settings/calling');
  const number = page.getByRole('region', { name: 'Real calls' });
  await expect(number).toBeVisible();
  await expect(number).not.toContainText('Your calling number is connected');
});

test('People page: everyone across jobs, search, job filter and status filter', async ({ page }) => {
  await page.goto('/people');
  await expect(page.getByRole('heading', { level: 1, name: /Candidates across your jobs/ })).toBeVisible();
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
  await expect(page).toHaveURL(/\/people\/[^/?]+$/);
  await expect(page.getByRole('dialog', { name: 'Ravi Kumar' })).toBeVisible();
});

test('Download results saves a spreadsheet of the job', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download results' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^results-.*\.csv$/);
});

// Reaching "stopped calling" takes several unanswered calls on a real line, which this stack has none of: the
// server's answer for the list and the person is the real one with the "not reached" state switched on.
test('a person HRVoice has stopped calling says so in the list and on their page', async ({ page }) => {
  await page.route(/\/backend\/jobs\/[^/]+\/candidates(\/[^/]+)?(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET' || /\/stage-history|\/results/.test(route.request().url())) return route.fallback();
    const res = await route.fetch();
    const body = (await res.json()) as { candidates?: object[] } & Record<string, unknown>;
    const mark = (c: object) => ({ ...c, callStatus: 'failed', failureReason: 'no_answer', notReached: true });
    await route.fulfill({ response: res, json: body.candidates ? { ...body, candidates: body.candidates.map(mark) } : mark(body) });
  });
  await gotoJobTab(page, account().jobPath!, 'people');
  const row = page.getByRole('list', { name: /^Candidates on / }).getByRole('listitem').filter({ hasText: 'Ravi Kumar' });
  await expect(row).toContainText('Couldn’t reach them. Stopped calling');
  await page.getByRole('button', { name: 'Ravi Kumar' }).click();
  const sheet = page.getByRole('dialog', { name: 'Ravi Kumar' });
  await sheet.getByRole('tab', { name: 'Call them' }).click();
  await expect(sheet.getByText('HRVoice couldn’t reach them and has stopped calling.')).toBeVisible();
});

test('Export saves one person’s file with their details and calls', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await page.getByRole('button', { name: 'Ravi Kumar' }).click();
  const sheet = page.getByRole('dialog', { name: 'Ravi Kumar' });
  await sheet.getByRole('tab', { name: 'Their details' }).click();
  // Export sits beside Delete.
  await expect(sheet.getByRole('button', { name: 'Delete this person' })).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe('Ravi-Kumar-export.json');
  const file = JSON.parse(fs.readFileSync((await download.path())!, 'utf8')) as { exportedAt: string; candidate: { fullName: string }; calls: unknown[] };
  expect(file.candidate.fullName).toBe('Ravi Kumar');
  expect(Array.isArray(file.calls)).toBe(true);
  expect(Date.parse(file.exportedAt)).not.toBeNaN();
});

test('Delete this person asks first, then removes them', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'people');
  await addOnePerson(page, 'Delete Me', '9810000099');
  await page.getByRole('button', { name: 'Delete Me' }).click();
  const sheet = page.getByRole('dialog', { name: 'Delete Me' });
  await sheet.getByRole('tab', { name: 'Their details' }).click();
  await sheet.getByRole('button', { name: 'Delete this person' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete Delete Me?' });
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden(); // Escape goes to the box on top, also while it is still closing
  await expect(sheet).toBeVisible();
  // Cancel must not have deleted: after closing the sheet the person is still in the list.
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Delete Me' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete Me' }).click();
  await sheet.getByRole('tab', { name: 'Their details' }).click();
  await sheet.getByRole('button', { name: 'Delete this person' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete this person' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Delete Me' })).toHaveCount(0);
});
