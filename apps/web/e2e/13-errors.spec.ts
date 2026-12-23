/**
 * A screen that throws while drawing: the shell stays, the page says "Something went wrong" with Try again and
 * Contact support, and the crash is reported to the server. The crash is forced by answering the Jobs home's list
 * of jobs with a body of the wrong shape, which the screen cannot draw.
 */

import { OWNER_STATE, expect, test } from './helpers';

test.use({ storageState: OWNER_STATE });

test('a screen that cannot be drawn shows Something went wrong inside the app, with Try again and Contact support, and reports it', async ({ page }) => {
  const jobsList = /\/backend\/jobs$/;
  await page.route(jobsList, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: 5 }) }));
  const reported = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/backend/client-errors'));
  await page.goto('/jobs');
  await expect(page.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeVisible();
  // The shell is still there: the sidebar works.
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Settings' })).toBeVisible();
  const body = (await reported).postDataJSON() as { message: string; path: string };
  expect(body.path).toBe('/jobs');
  expect(body.message).not.toBe('');
  await expect(page.getByRole('button', { name: 'Contact support' })).toBeVisible();

  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

  // With the data right again, the same page draws.
  await page.unroute(jobsList);
  await page.goto('/jobs');
  await expect(page.getByRole('heading', { level: 1, name: /Jobs you.re hiring for/ })).toBeVisible();
});
