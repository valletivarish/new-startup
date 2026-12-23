/**
 * The live demo on the home page: one press, nothing to fill in. The server and the voice are played here, so every way a
 * call can go is tried and no paid voice is used.
 */

import { expect, test, type Page } from '@playwright/test';

const ID = 'demo-00000000-0000-4000-8000-000000000000';
const JOB = {
  company: 'City Foods',
  title: 'Store Manager',
  city: 'Kochi',
  facts: [
    { label: 'Pay', text: '35,000 to 45,000 rupees a month' },
    { label: 'Hours', text: 'Six days a week, 10 to 7' },
    { label: 'Team', text: 'Nine people' },
  ],
};
const READY = {
  state: 'ready',
  job: JOB,
  summary: 'They have run a store for four years.',
  fit: { overall: 'meets_all', items: [{ requirement: 'must_have_1', label: 'At least 3 years running a store', verdict: 'met', evidence: 'Four years.', atSeconds: 12 }], flags: [] },
  answers: [{ question: 'How long have you managed a store?', answer: 'Four years' }],
  turns: [{ role: 'assistant', message: 'How long have you managed a store?', at: 9 }, { role: 'person', message: 'Four years.', at: 12 }],
};
const SPEECH = Buffer.alloc(8000 * 2 * 0.4, 7).toString('base64');

/** `during`: what the page reads while the call runs; `after`: once it has ended; `line`: what the voice's side does instead of speaking. */
async function demo(page: Page, o: { status?: object; start?: { status: number; body: object }; during?: object; after?: object; line?: 'silent' | 'drops' } = {}) {
  const starts: string[] = [];
  let ended = false;
  await page.route('**/backend/public/demo', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: o.status ?? { open: true, message: null } });
    starts.push(route.request().postData() ?? '');
    return route.fulfill(o.start ? { status: o.start.status, json: o.start.body } : { json: { id: ID, streamUrl: 'ws://demo.test/voice' } });
  });
  await page.route(`**/backend/public/demo/${ID}`, (route) => route.fulfill({ json: (ended ? o.after : o.during) ?? (ended ? READY : { state: 'talking', job: JOB }) }));
  await page.routeWebSocket('ws://demo.test/voice', (ws) => {
    ws.onMessage((m) => {
      const { event } = JSON.parse(String(m)) as { event: string };
      if (event === 'start' && o.line === 'drops') void ws.close();
      if (event === 'start' && !o.line) ws.send(JSON.stringify({ event: 'media', media: { payload: SPEECH } }));
      if (event === 'stop') ended = true;
    });
  });
  await page.goto('/?noloader#try');
  const box = page.locator('#try');
  await expect(box.locator('.trycall h3')).toBeVisible({ timeout: 60_000 });
  return { box, starts, talk: box.getByRole('button', { name: 'Talk to HRVoice now' }) };
}

test('one press, no form: the call, the job it made up, and what the hiring team gets', async ({ page }) => {
  const { box, starts, talk } = await demo(page);
  await expect(box.locator('input, select, textarea')).toHaveCount(0);
  await talk.focus();
  await page.keyboard.press('Enter');
  await expect(box.getByRole('heading', { name: 'Store Manager, Kochi' })).toBeVisible();
  await expect(box.getByRole('button', { name: 'End the call' })).toBeFocused();
  await expect(box.getByText('City Foods hiring team')).toBeVisible();
  await expect(box.getByText('35,000 to 45,000 rupees a month')).toBeVisible();
  expect(starts).toEqual(['{}']);

  await box.getByRole('button', { name: 'End the call' }).click();
  const heading = box.getByRole('heading', { name: 'What your hiring team would get' });
  await expect(heading).toBeFocused();
  await expect(box.getByText('Meets all', { exact: true })).toBeVisible();
  await expect(box.getByText('They have run a store for four years.')).toBeVisible();
  await expect(box.getByRole('link', { name: 'Create account' })).toBeVisible();

  await box.getByRole('button', { name: 'Take another call' }).click();
  await expect(box.getByRole('button', { name: 'End the call' })).toBeVisible();
  expect(starts).toHaveLength(2);
});

test('a call that ends before the introduction says so and can be tried again', async ({ page }) => {
  const { box, talk } = await demo(page, { during: { state: 'talking', job: null }, after: { ...READY, job: null, fit: null, answers: [] } });
  await talk.click();
  await expect(box.getByRole('heading', { name: 'Tell it about yourself' })).toBeVisible();
  await box.getByRole('button', { name: 'End the call' }).click();
  await expect(box.getByText('The call ended before you said what you do.')).toBeVisible();
  await expect(talk).toBeEnabled();
});

test('a voice that broke is said in words', async ({ page }) => {
  const { box, talk } = await demo(page, { after: { state: 'failed', job: null } });
  await talk.click();
  await box.getByRole('button', { name: 'End the call' }).click();
  await expect(box.getByText('The demo stopped before it finished.')).toBeVisible();
});

test('while it rings the visitor can cancel, and start again', async ({ page }) => {
  const { box, talk } = await demo(page, { line: 'silent' });
  await talk.click();
  await expect(box.getByRole('heading', { name: 'Connecting your call' })).toBeVisible();
  await box.getByRole('button', { name: 'Cancel' }).click();
  await expect(talk).toBeVisible();
  await page.waitForTimeout(1500); // what still comes back for the cancelled try changes nothing
  await expect(talk).toBeVisible();
  await expect(box.getByRole('alert')).toHaveCount(0);
});

test('a line that drops before the call begins is not called a finished call', async ({ page }) => {
  const { box, talk } = await demo(page, { line: 'drops', during: { state: 'talking', job: null } });
  await talk.click();
  await expect(box.getByText('The demo stopped before it finished.')).toBeVisible({ timeout: 30_000 });
});

test('too many tries: the server says how long to wait', async ({ page }) => {
  const { box, talk } = await demo(page, { start: { status: 429, body: { code: 'rate_limited', message: 'You’ve used your demo calls for this hour. Try again in 40 minutes.' } } });
  await talk.click();
  await expect(box.getByText('Try again in 40 minutes.')).toBeVisible();
});

test('closed: the sample call is offered in its place', async ({ page }) => {
  const { box, talk } = await demo(page, { status: { open: false, message: 'The live demo is closed right now.' } });
  await expect(box.getByRole('heading', { name: 'Not open right now' })).toBeVisible();
  await expect(box.getByText('The live demo is closed right now.')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Play the sample call' })).toBeVisible();
  await expect(talk).toHaveCount(0);
});

test('a refused microphone uses up no try', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
  });
  const { box, starts, talk } = await demo(page);
  await talk.click();
  await expect(box.getByText('The microphone is blocked.')).toBeVisible();
  expect(starts).toEqual([]);
});

test('a browser that cannot carry the sound says so and uses up no try', async ({ page }) => {
  await page.addInitScript(() => {
    window.AudioContext = class {
      constructor() {
        throw new DOMException('8000 Hz', 'NotSupportedError');
      }
    } as unknown as typeof AudioContext;
  });
  const { box, starts, talk } = await demo(page);
  await talk.click();
  await expect(box.getByText('This browser can’t carry the call.')).toBeVisible();
  expect(starts).toEqual([]);
});
