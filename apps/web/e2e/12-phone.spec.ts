/**
 * The main paths at phone width (the "phone" project, 390 wide): sign up, create a job, add a person, the test-call
 * card and Review. Its own account, so it runs on its own. Each screen must also fit the width: no sideways scrolling.
 */

import type { Page } from '@playwright/test';
import { PASSWORD, addOnePerson, createJob, expect, signIn, signUp, test, uniqueEmail } from './helpers';

test.describe.configure({ mode: 'serial' });

const acct = { name: 'Phil Phone', company: `Phone ${Date.now().toString(36)} Co`, email: uniqueEmail('phone'), password: PASSWORD };
const title = `Phone job ${Date.now().toString(36)}`;
let jobPath = '';

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function back(page: Page) {
  await signIn(page, acct.email, acct.password);
  await page.waitForURL('**/jobs');
}

test('sign up at phone width lands on Jobs', async ({ page }) => {
  expect(page.viewportSize()?.width).toBe(390);
  await signUp(page, acct);
  await expect(page.getByRole('heading', { level: 1, name: /Jobs you.re hiring for/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toBeVisible();
  expect(await fits(page)).toBe(true);
});

test('the phone menu reaches Campaigns, Contacts and Reports under More', async ({ page }) => {
  await back(page);
  const bar = page.getByRole('navigation', { name: 'Main' });
  await expect(bar.getByRole('link', { name: 'Campaigns' })).toHaveCount(0);
  await bar.getByRole('button', { name: 'More' }).click();
  for (const name of ['Campaigns', 'Contacts', 'Reports']) await expect(page.getByRole('menuitem', { name })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Contacts' }).click();
  await page.waitForURL('**/contacts');
});

test('create a job at phone width', async ({ page }) => {
  await back(page);
  jobPath = await createJob(page, title);
  await expect(page.getByRole('navigation', { name: 'Job sections' })).toBeVisible();
  expect(await fits(page)).toBe(true);
});

test('add a person at phone width', async ({ page }) => {
  await back(page);
  await page.goto(jobPath.replace(/\/setup$/, '/people'));
  await addOnePerson(page, 'Pia Phone', '9810000555');
  await expect(page.getByText('Added Pia Phone')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pia Phone' })).toBeVisible();
  expect(await fits(page)).toBe(true);
});

test('the test-call card fits the phone, and a refused microphone reads in plain words', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await back(page);
  await page.goto(jobPath.replace(/\/setup$/, '/people'));
  await page.getByRole('button', { name: 'Pia Phone' }).click();
  const sheet = page.getByRole('dialog', { name: 'Pia Phone' });
  await expect(sheet.getByRole('region', { name: 'Practice call' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Start practice call' }).click();
  await expect(sheet.getByText('The microphone is blocked.')).toBeVisible();
  expect(await fits(page)).toBe(true);
});

test('Review at phone width says there is nothing to review yet, and the way to People', async ({ page }) => {
  await back(page);
  await page.getByRole('link', { name: 'Sample: Software engineer' }).click();
  await page.getByRole('navigation', { name: 'Job sections' }).getByRole('link', { name: /^Review/ }).click();
  await expect(page.getByRole('heading', { name: 'No answers yet' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to candidates' }).click();
  await expect(page).toHaveURL(/\/people$/);
  await expect(page.getByRole('button', { name: /Asha Rao/ })).toBeVisible();
  expect(await fits(page)).toBe(true);
});
