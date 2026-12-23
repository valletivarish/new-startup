/**
 * What a finished call looks like in the dashboard. The calls are real runs of the voice loop on the
 * fake phone line: a test-mode API key (made in the UI, 05) creates a test job, adds people and asks
 * for calls; the signed webhooks land on a listener this file owns. Nothing here can reach a phone.
 * Then the dashboard is driven as the owner: Jobs, Needs you, People, Review, a person's Results,
 * recording, review chat, Reports, Calls, and the webhook delivery log (look, resend).
 */

import { createServer, type Server } from 'node:http';
import { API_URL, HOOK_PORT, OWNER_STATE, account, expect, saveAccount, test, type Account } from './helpers';

test.use({ storageState: OWNER_STATE });
test.skip(!process.env.UI_PROVIDERS, 'needs the real voice loop: run with UI_PROVIDERS=1 (spends provider quota)');

interface Seed extends Account {
  seedJobId?: string;
  seedJobTitle?: string;
  seedPeople?: { id: string; name: string; callId?: string }[];
}
const seed = () => account() as Seed;

const hooks: { type: string; signature: string | undefined; body: string }[] = [];
let listener: Server | undefined;

test.beforeAll(async () => {
  listener = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      let type = '';
      try {
        type = (JSON.parse(body) as { type?: string }).type ?? '';
      } catch {
        /* not JSON */
      }
      hooks.push({ type, signature: req.headers['hrvoice-signature'] as string | undefined, body });
      res.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((ok) => listener!.listen(HOOK_PORT, ok));
});
test.afterAll(async () => {
  await new Promise((ok) => listener?.close(ok));
});

interface V1Body {
  id: string;
  status?: string;
  candidates?: { id: string; fullName: string }[];
  result?: { status?: string };
}

const v1 = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const res = await fetch(`${API_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: { authorization: `Bearer ${account().testKey}`, 'content-type': 'application/json' },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as V1Body | null };
};

test('seed: a test job with three people and two finished fake-line calls', async () => {
  test.setTimeout(300_000);
  expect(account().testKey, 'the test key from 05-advanced.spec.ts').toBeTruthy();
  const title = `Seeded test job ${Date.now().toString(36)}`;
  const job = await v1('/v1/jobs', {
    method: 'POST',
    body: {
      title,
      description: 'Warehouse supervisor in Pune. Salary 4 to 6 lakh a year. On-site, six days a week. Notice period up to 30 days.',
      mustAskQuestions: ['What is your notice period?', 'What is your expected CTC?'],
    },
  });
  expect(job.status).toBe(201);
  const people = await v1(`/v1/jobs/${job.body!.id}/candidates`, {
    method: 'POST',
    body: {
      candidates: [
        { fullName: 'Seed Asha', phone: '9820000001', consent: true },
        { fullName: 'Seed Bala', phone: '9820000002', consent: true },
        { fullName: 'Seed Chitra', phone: '9820000003', consent: true },
      ],
    },
  });
  expect(people.status).toBe(201);
  const list = (people.body!.candidates ?? []).map((c) => ({ id: c.id, name: c.fullName }));
  const withCalls: { id: string; name: string; callId?: string }[] = [];
  // One call at a time keeps the model's request rate low.
  for (const person of list.slice(0, 2)) {
    const call = await v1(`/v1/jobs/${job.body!.id}/candidates/${person.id}/calls`, { method: 'POST', body: {} });
    expect(call.status).toBe(202);
    const until = Date.now() + 150_000;
    for (;;) {
      const cur = await v1(`/v1/calls/${call.body!.id}`);
      if (cur.body?.result?.status === 'ended' || cur.body?.status === 'failed') break;
      expect(Date.now(), `call for ${person.name} to finish`).toBeLessThan(until);
      await new Promise((r) => setTimeout(r, 3000));
    }
    withCalls.push({ ...person, callId: call.body!.id });
  }
  withCalls.push(list[2]!);
  saveAccount({ seedJobId: job.body!.id, seedJobTitle: title, seedPeople: withCalls } as Partial<Seed>);
});

test('the signed webhooks arrived for both finished calls', async () => {
  await expect.poll(() => hooks.filter((h) => h.type === 'call.completed').length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
  for (const h of hooks) expect(h.signature, 'every delivery is signed').toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
});

test('Jobs lists the test job with its Test tag, and Needs you has the people to look at', async ({ page }) => {
  await page.goto('/jobs');
  const row = page.getByRole('list', { name: 'Jobs' }).getByRole('listitem').filter({ hasText: seed().seedJobTitle! });
  await expect(row).toBeVisible();
  await expect(row).toContainText('2 ready for review');
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs).toContainText(/Review 2 answers/);
});

test('the job’s People tab shows who was called, and a person’s Results show what they said', async ({ page }) => {
  await page.goto('/jobs');
  await page.getByRole('link', { name: seed().seedJobTitle! }).first().click();
  await page.getByRole('navigation', { name: 'Job sections' }).getByRole('link', { name: /^Candidates/ }).click();
  const list = page.getByRole('list', { name: /^Candidates on / });
  await expect(list.getByRole('listitem').filter({ hasText: 'Seed Asha' })).not.toContainText('Not called yet');
  await expect(list.getByRole('listitem').filter({ hasText: 'Seed Chitra' })).toContainText('Not called yet');
  await page.getByRole('button', { name: 'Seed Asha' }).click();
  const sheet = page.getByRole('dialog', { name: 'Seed Asha' });
  await sheet.getByRole('tab', { name: 'What they said' }).click();
  const results = sheet.getByRole('tabpanel', { name: 'What they said' });
  await expect(results).toContainText(/notice period/i);
  await expect(results).toContainText(/thirty|30|notice/i);
});

test('a person’s Results: summary, answers, transcript with play points, and the recording route answers', async ({ page }) => {
  await page.goto('/jobs');
  await page.getByRole('link', { name: seed().seedJobTitle! }).first().click();
  await page.getByRole('navigation', { name: 'Job sections' }).getByRole('link', { name: /^Candidates/ }).click();
  await page.getByRole('button', { name: 'Seed Bala' }).click();
  const sheet = page.getByRole('dialog', { name: 'Seed Bala' });
  await sheet.getByRole('tab', { name: 'What they said' }).click();
  const results = sheet.getByRole('tabpanel', { name: 'What they said' });
  await expect(results.getByRole('heading', { name: 'Summary' })).toBeVisible();
  await expect(results.getByRole('heading', { name: 'Answers' })).toBeVisible();
  await expect(results.getByText('What is your notice period?')).toBeVisible();
  await expect(results.getByRole('region', { name: /^What was said in the call with/ })).toBeVisible();
  await expect(results.getByRole('button', { name: /^Play from/ }).first()).toBeVisible();
  // The fake line records a stub (8 bytes), so the player may say it can't load it; the route itself must answer.
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const all = (await (await fetch('/backend/voice-sessions')).json()) as { sessions: { id: string; agentId?: string; status: string }[] };
        const s = all.sessions.find((x) => x.agentId && x.status === 'ended')!;
        return (await fetch(`/backend/agents/${s.agentId}/voice-sessions/${s.id}/recording`, { method: 'HEAD' })).status;
      }),
    )
    .toBe(200);
});

test('Ask about this call: the answer comes from the call, or a plain-words reason it cannot', async ({ page, allow }) => {
  test.setTimeout(150_000);
  allow(502, /review-chat/);
  allow(503, /review-chat/);
  allow(429, /review-chat/);
  await page.goto('/jobs');
  await page.getByRole('link', { name: seed().seedJobTitle! }).first().click();
  await page.getByRole('navigation', { name: 'Job sections' }).getByRole('link', { name: /^Candidates/ }).click();
  await page.getByRole('button', { name: 'Seed Bala' }).click();
  const sheet = page.getByRole('dialog', { name: 'Seed Bala' });
  await sheet.getByRole('tab', { name: 'What they said' }).click();
  const ask = sheet.getByRole('region', { name: 'Ask HRVoice about this call' });
  await ask.getByRole('textbox', { name: 'Your question about this call' }).fill('What did they say about notice period?');
  await ask.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(ask.getByText(/thirty|30 days|notice/i).or(ask.getByRole('alert')).first()).toBeVisible({ timeout: 100_000 });
});

test('Review lists answered calls nobody has decided on, and a decision there moves the person out of the queue', async ({ page }) => {
  await page.goto('/jobs');
  await page.getByRole('link', { name: seed().seedJobTitle! }).first().click();
  await page.getByRole('navigation', { name: 'Job sections' }).getByRole('link', { name: /^Review/ }).click();
  const list = page.getByRole('list', { name: /^Candidates on / });
  await expect(list.getByRole('listitem').filter({ hasText: 'Seed Asha' })).toBeVisible();
  await page.getByRole('button', { name: 'Seed Asha' }).click();
  const sheet = page.getByRole('dialog', { name: 'Seed Asha' });
  await sheet.getByRole('button', { name: 'Shortlist' }).click();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('list', { name: /^Candidates on / }).getByRole('listitem').filter({ hasText: 'Seed Asha' })).toHaveCount(0);
});

test('Reports counts the calls', async ({ page }) => {
  await page.goto('/reports?view=hiring');
  await expect(page.getByRole('heading', { level: 1, name: /Reports on your calls/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'By job' })).toContainText(seed().seedJobTitle!);
  await expect(page.getByText(/latest \d+ calls/i)).toHaveCount(0);
  await page.getByRole('radio', { name: 'Last month' }).check();
  await expect(page.getByRole('region', { name: /Calls in/ })).toBeVisible();
  await page.getByRole('radio', { name: 'This month' }).check();
  await page.getByRole('combobox', { name: 'Show one job' }).selectOption({ label: seed().seedJobTitle! });
  await expect(page.getByRole('region', { name: 'Where candidates are now' })).toBeVisible();
});

// /calls is gone: a person's call history is on their own page. The old address still lands on People, with a note.
test('the old Calls address lands on People, where each person’s calls are', async ({ page }) => {
  await page.goto('/calls');
  await expect(page).toHaveURL(/\/people/);
  await expect(page.getByRole('heading', { level: 1, name: /People across your jobs/ })).toBeVisible();
  await expect(page.getByText(/Calls is now|moved/i).first()).toBeVisible();
  await expect(page.getByText('Seed Asha').first()).toBeVisible();
});

test('Delivery log shows the webhook messages, and a finished one can be sent again', async ({ page }) => {
  await page.goto('/settings/advanced');
  const log = page.getByRole('region', { name: 'Delivery log' });
  await expect(log.getByText('call.completed').first()).toBeVisible();
  await expect(log.getByText('Delivered').first()).toBeVisible();
  const before = hooks.length;
  await log.getByRole('button', { name: /Send again|Resend/ }).first().click();
  await expect(page.getByText(/Sending it again/)).toBeVisible();
  await expect.poll(() => hooks.length, { timeout: 30_000 }).toBeGreaterThan(before);
});
