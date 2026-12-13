/**
 * Job > Set up: description, must-ask questions, requirements, status, careers-page form.
 * The Gemini-backed helpers (Draft from notes, Suggest, Fill from description) are tried too, but
 * they only have to answer cleanly: the model's wording is not asserted.
 */

import { OWNER_STATE, account, expect, gotoJobTab, test } from './helpers';

test.use({ storageState: OWNER_STATE });

const DESCRIPTION =
  'We run a 40,000 sq ft warehouse in Pune and need a supervisor for the day shift. You will lead a team of 12, ' +
  'plan pick and pack, keep safety checks current and report to the operations head. About 3 years of warehouse ' +
  'experience is expected. Salary is 4 to 6 lakh a year. Hybrid is not possible: the role is on-site, six days a week. ' +
  'Notice period up to 30 days.';

test('description: paste, save, and it is still there after a reload', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'setup');
  const box = page.getByRole('textbox', { name: 'Job description' });
  await box.fill(DESCRIPTION);
  await page.getByRole('button', { name: 'Save description' }).click();
  await expect(page.getByText(/Description saved/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Job description' })).toHaveValue(/40,000 sq ft warehouse/);
});

test('must-ask questions: add two, save, change the call language, reload keeps them', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'setup');
  const questions = page.getByRole('region', { name: 'Must-ask questions' });
  await questions.getByRole('button', { name: 'Add question' }).click();
  await questions.getByRole('textbox', { name: 'Question 1' }).fill('Are you comfortable working six days a week?');
  await questions.getByRole('button', { name: 'Add question' }).click();
  await questions.getByRole('textbox', { name: 'Question 2' }).fill('How soon could you join?');
  await questions.getByRole('combobox', { name: 'Call language' }).selectOption({ label: 'Hindi' });
  await questions.getByRole('button', { name: 'Save questions' }).click();
  await expect(page.getByText(/saved/i).first()).toBeVisible();
  await page.reload();
  const again = page.getByRole('region', { name: 'Must-ask questions' });
  await expect(again.getByRole('textbox', { name: 'Question 1' })).toHaveValue('Are you comfortable working six days a week?');
  await expect(again.getByRole('textbox', { name: 'Question 2' })).toHaveValue('How soon could you join?');
  await expect(again.getByRole('combobox', { name: 'Call language' })).toHaveValue('hi');
});

test('requirements: fill in the sheet, save, reload keeps it', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'setup');
  const req = page.getByRole('region', { name: 'Requirements' });
  await req.getByRole('textbox', { name: 'From' }).fill('4');
  await req.getByRole('textbox', { name: 'Up to' }).fill('6');
  await req.getByRole('textbox', { name: 'Longest notice period you can wait (days)' }).fill('30');
  await req.getByRole('combobox', { name: 'Work mode' }).selectOption({ label: 'On-site' });
  await req.getByRole('textbox', { name: 'City' }).fill('Pune');
  await req.getByRole('button', { name: 'Add a must-have' }).click();
  await req.getByRole('textbox', { name: /Must-have/i }).last().fill('3+ years running a warehouse');
  await req.getByRole('button', { name: 'Save requirements' }).click();
  await expect(page.getByText(/Requirements saved|saved/i).first()).toBeVisible();
  await page.reload();
  const again = page.getByRole('region', { name: 'Requirements' });
  await expect(again.getByRole('textbox', { name: 'City' })).toHaveValue('Pune');
  await expect(again.getByRole('textbox', { name: 'From' })).toHaveValue('4');
  await expect(again.getByRole('combobox', { name: 'Work mode' })).toHaveValue('on_site');
});

test('requirements reject a budget whose top is below its bottom, before anything is sent', async ({ page, seen }) => {
  await gotoJobTab(page, account().jobPath!, 'setup');
  const req = page.getByRole('region', { name: 'Requirements' });
  await req.getByRole('textbox', { name: 'From' }).fill('9');
  await req.getByRole('textbox', { name: 'Up to' }).fill('3');
  await req.getByRole('button', { name: 'Save requirements' }).click();
  await expect(req.getByText('Fix the highlighted fields, then save.')).toBeVisible();
  expect(seen.filter((s) => s.method === 'PUT' && s.path.endsWith('/requirements'))).toHaveLength(0);
});

// --- Gemini-backed helpers: must answer cleanly (a result, or a plain-words failure) ---------------

test('Fill from description answers: the sheet fills (then saves) or it says why not', async ({ page, allow }) => {
  allow(502, /POST \/backend\/jobs\/[^/]+\/requirements\/draft$/);
  allow(503, /POST \/backend\/jobs\/[^/]+\/requirements\/draft$/);
  test.setTimeout(150_000);
  await gotoJobTab(page, account().jobPath!, 'setup');
  const req = page.getByRole('region', { name: 'Requirements' });
  await req.getByRole('button', { name: 'Fill from description' }).click();
  const filled = req.getByText('Not saved yet');
  const refused = page.getByText(/couldn.t (read|fill|draft)|try again|isn.t available/i);
  await expect(filled.or(refused).first()).toBeVisible({ timeout: 90_000 });
  if (await filled.isVisible()) {
    await req.getByRole('button', { name: 'Save requirements' }).click();
    await expect(req.getByText('Not saved yet')).toBeHidden();
  }
});

test('Suggest from the description answers: questions appear or it says why not', async ({ page, allow }) => {
  allow(502, /POST \/backend\/jobs\/[^/]+\/jd\/assist$/);
  allow(503, /POST \/backend\/jobs\/[^/]+\/jd\/assist$/);
  test.setTimeout(150_000);
  await gotoJobTab(page, account().jobPath!, 'setup');
  const questions = page.getByRole('region', { name: 'Must-ask questions' });
  await questions.getByRole('button', { name: 'Suggest from the description' }).click();
  await expect(page.getByText(/Questions suggested|couldn.t|try again|isn.t available/i).first()).toBeVisible({ timeout: 90_000 });
});

// --- job status ---------------------------------------------------------------------------------

test('Make active, then Close job, then reopen: the status follows', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'setup');
  const side = () => page.getByRole('complementary', { name: 'Before you call' });
  await side().getByRole('button', { name: 'Make active' }).click();
  await expect(side().getByText('Active').first()).toBeVisible();
  await page.reload();
  await expect(side().getByText('Active').first()).toBeVisible();
  await side().getByRole('button', { name: 'Close job' }).click();
  const confirm = page.getByRole('alertdialog');
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /^close/i }).click();
  await expect(side().getByText('Closed').first()).toBeVisible();
  await side().getByRole('button', { name: /Reopen|Make active/ }).click();
  await expect(side().getByText('Active').first()).toBeVisible();
});

// --- careers-page form ---------------------------------------------------------------------------

test('careers page: make the form, change the websites, turn it off', async ({ page }) => {
  await gotoJobTab(page, account().jobPath!, 'setup');
  const panel = () => page.getByRole('region', { name: 'Put this job on your careers page' });
  const sites = () => panel().getByRole('textbox', { name: 'Your careers page website' });
  await expect(panel().getByText('Off', { exact: true })).toBeVisible();
  await sites().fill('acme-careers.test');
  await panel().getByRole('button', { name: 'Get the code for your website' }).click();
  await expect(panel().getByText('On your site', { exact: true })).toBeVisible();
  await expect(panel().getByText(/data-key="hrv_/)).toBeVisible();

  await sites().fill('acme-careers.test\nwww.acme-careers.test');
  await panel().getByRole('button', { name: 'Save websites' }).click();
  await expect(page.getByText(/Websites saved/)).toBeVisible();
  await page.reload();
  await expect(sites()).toHaveValue(/www\.acme-careers\.test/);

  await panel().getByRole('button', { name: 'Turn off the form' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Turn off' }).click();
  await expect(panel().getByText('Off', { exact: true })).toBeVisible();
  await expect(panel().getByRole('button', { name: 'Get the code for your website' })).toBeVisible();
});

test('careers page: a website that is not a website is refused in plain words', async ({ page, allow }) => {
  allow(400, /POST \/backend\/jobs\/[^/]+\/careers-page$/);
  allow(422, /POST \/backend\/jobs\/[^/]+\/careers-page$/);
  await gotoJobTab(page, account().jobPath!, 'setup');
  const panel = page.getByRole('region', { name: 'Put this job on your careers page' });
  await panel.getByRole('textbox', { name: 'Your careers page website' }).fill('not a site !!');
  await panel.getByRole('button', { name: 'Get the code for your website' }).click();
  await expect(panel.getByText('Off', { exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'Your careers page website' })).toHaveAttribute('aria-invalid', 'true');
});
