/**
 * Shared pieces of the browser suite: the network watcher (every /backend and /api/auth response is
 * recorded; a test fails on any 5xx or any 4xx it did not allow), the account state the first spec
 * writes and later specs read, and small UI helpers written by role and visible text.
 */

import { test as base, expect, type BrowserContext, type Page, type Request } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

export { expect };

export const STATE_DIR = path.join(__dirname, '.state');
export const OWNER_STATE = path.join(STATE_DIR, 'owner-session.json');
const ACCOUNT_FILE = path.join(STATE_DIR, 'account.json');
const HITS_FILE = path.join(STATE_DIR, 'hits.jsonl');

/** Where this run's webhook endpoint points; 06 listens there. */
export const HOOK_PORT = 4351;
export const HOOK_URL = `http://localhost:${HOOK_PORT}/hrvoice`;

export const API_URL = process.env.UI_API_URL ?? 'http://localhost:3021';
export const ADMIN_EMAIL = process.env.UI_ADMIN_EMAIL ?? 'ui-admin@example.test';
export const WORKER_LOG = process.env.UI_WORKER_LOG ?? '';

export interface Account {
  name: string;
  email: string;
  password: string;
  company: string;
  /** Filled in as the specs go: the job the later specs work on. */
  jobPath?: string;
  jobTitle?: string;
  /** The test-mode API key made in Settings > Advanced (05). */
  testKey?: string;
  /** The teammate invited in 07. */
  mateEmail?: string;
  /** The first line of the support conversation started in 08. */
  supportSubject?: string;
}

export function saveAccount(patch: Partial<Account>): Account {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const next = { ...(readAccount() ?? {}), ...patch } as Account;
  fs.writeFileSync(ACCOUNT_FILE, JSON.stringify(next, null, 2));
  return next;
}
export function readAccount(): Account | null {
  try {
    return JSON.parse(fs.readFileSync(ACCOUNT_FILE, 'utf8')) as Account;
  } catch {
    return null;
  }
}
export function account(): Account {
  const a = readAccount();
  if (!a) throw new Error('No account yet: run the specs in order (01-account.spec.ts creates it).');
  return a;
}

export const PASSWORD = 'CorrectHorse-9battery';
export const uniqueEmail = (tag: string) => `${tag}+${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}@example.test`;

// --- network watcher ---------------------------------------------------------------

export interface Seen {
  method: string;
  path: string;
  status: number;
}
interface Allowance {
  status: number;
  match: RegExp;
}

const API_PATH = /^\/(backend|api\/auth)\//;

/** Uncaught exceptions in a page of any watched context (a React crash, a throw in an event handler). */
const pageErrors = new WeakMap<Seen[], string[]>();
/** API requests still waiting for their answer: the screen may move on before it (optimistic updates). */
const inflight = new WeakMap<Seen[], Set<Request>>();

function watch(context: BrowserContext, seen: Seen[]) {
  const errors = pageErrors.get(seen) ?? [];
  pageErrors.set(seen, errors);
  const pending = inflight.get(seen) ?? new Set<Request>();
  inflight.set(seen, pending);
  context.on('weberror', (e) => errors.push(String(e.error().message).slice(0, 300)));
  const isApi = (url: string) => {
    try {
      return API_PATH.test(new URL(url).pathname);
    } catch {
      return false;
    }
  };
  context.on('request', (req) => {
    if (isApi(req.url())) pending.add(req);
    if (process.env.UI_DEBUG_NET && req.method() !== 'GET') console.log('REQ', req.method(), req.url());
  });
  context.on('requestfailed', (req) => process.env.UI_DEBUG_NET && console.log('FAILED', req.method(), req.url(), req.failure()?.errorText));
  context.on('requestfinished', (req) => pending.delete(req));
  context.on('requestfailed', (req) => pending.delete(req));
  context.on('response', (res) => {
    if (!isApi(res.url())) return;
    seen.push({ method: res.request().method(), path: new URL(res.url()).pathname, status: res.status() });
  });
}

interface Fixtures {
  /** Every API response this test saw. */
  seen: Seen[];
  allowList: Allowance[];
  /** `allow(404, /^GET .*\/foo$/)`: this 4xx is what the test is checking. 5xx can never be allowed. */
  allow: (status: number, match: RegExp) => void;
  /** A signed-out browser context, watched like the default one. */
  fresh: () => Promise<{ context: BrowserContext; page: Page }>;
  netWatch: void;
}

// The first-visit tour would cover the page; every browser here has seen it.
function skipTour(context: BrowserContext) {
  return context.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      return key.startsWith('tour.done.') ? '1' : get.call(this, key);
    };
  });
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  seen: async ({}, use) => {
    await use([]);
  },
  // eslint-disable-next-line no-empty-pattern
  allowList: async ({}, use) => {
    await use([]);
  },
  allow: async ({ allowList }, use) => {
    await use((status, match) => allowList.push({ status, match }));
  },
  fresh: async ({ browser, seen }, use) => {
    const opened: BrowserContext[] = [];
    await use(async () => {
      const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      opened.push(context);
      watch(context, seen);
      await skipTour(context);
      return { context, page: await context.newPage() };
    });
    await Promise.all(opened.map((c) => c.close()));
  },
  netWatch: [
    async ({ context, seen, allowList }, use, testInfo) => {
      watch(context, seen);
      await skipTour(context);
      await use();
      // Let the last requests of the test land (a screen can update before the server has answered).
      const pending = inflight.get(seen);
      for (let i = 0; i < 50 && pending && pending.size > 0; i++) await new Promise((r) => setTimeout(r, 100));
      fs.mkdirSync(STATE_DIR, { recursive: true });
      for (const s of seen) fs.appendFileSync(HITS_FILE, JSON.stringify({ ...s, test: testInfo.title }) + '\n');
      // A test that already failed says why; don't bury it under a second message.
      if (testInfo.status !== testInfo.expectedStatus) return;
      const bad = seen.filter(
        (s) => s.status >= 500 || (s.status >= 400 && !allowList.some((a) => a.status === s.status && a.match.test(`${s.method} ${s.path}`))),
      );
      expect(
        bad.map((s) => `${s.status} ${s.method} ${s.path}`),
        'API calls that failed (5xx, or a 4xx this test did not expect)',
      ).toEqual([]);
      expect(pageErrors.get(seen) ?? [], 'uncaught errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});

// --- UI helpers --------------------------------------------------------------------

/** Sign-up asks one thing at a time: answers the first three questions and stops at the password. */
export async function answerSignUp(page: Page, name: string, company: string, email: string) {
  await page.goto('/login?mode=register');
  for (const [label, value] of [['Your name', name], ['Company name', company], ['Email', email]] as const) {
    await page.getByLabel(label).fill(value);
    await page.getByRole('button', { name: 'Continue' }).click();
  }
}

export async function signUp(page: Page, a: Pick<Account, 'name' | 'email' | 'password' | 'company'>) {
  await answerSignUp(page, a.name, a.company, a.email);
  await page.getByRole('textbox', { name: 'Password' }).fill(a.password);
  await page.getByRole('checkbox', { name: /I agree to the Terms/ }).check();
  await page.getByRole('button', { name: 'Create account' }).click();
  // Sign-up ends on "What do you want to start with?"; the same question waits on the first screen.
  await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 30_000 });
  await page.waitForURL('**/jobs', { timeout: 30_000 });
}

export async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('textbox', { name: 'Password' }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

export async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: /sign out/i }).click();
  await page.waitForURL(/\/login|\/$/);
}

/** Creates a job from the Jobs page and returns its path (/jobs/<id>/setup). */
export async function createJob(page: Page, title: string): Promise<string> {
  // The same link the setup steps use; it works whether or not the header shows its Create job button.
  await page.goto('/jobs?create=1');
  await page.getByRole('textbox', { name: 'Job title' }).fill(title);
  await page.getByRole('dialog').getByRole('button', { name: 'Create job' }).click();
  await page.waitForURL(/\/jobs\/[^/]+\/setup/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  return new URL(page.url()).pathname;
}

export const jobBase = (jobPath: string) => jobPath.replace(/\/(setup|people|review)$/, '');

/** Go to one of a job's tabs: 'setup' | 'people' | 'review'. */
export async function gotoJobTab(page: Page, jobPath: string, tab: 'setup' | 'people' | 'review') {
  await page.goto(`${jobBase(jobPath)}/${tab}`);
  await expect(page.getByRole('navigation', { name: 'Job sections' })).toBeVisible();
}

/** Opens a card on Set up (they start closed once a description is saved). Does nothing if it is open. */
export async function openStep(page: Page, name: string) {
  const toggle = page.getByRole('region', { name }).locator('h2').getByRole('button').first();
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Adds one person through Add people > Add one person. */
export async function addOnePerson(page: Page, name: string, mobile: string) {
  await page.getByRole('button', { name: 'Add people' }).first().click();
  await page.getByRole('menuitem', { name: /Add one person/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a candidate' });
  await dialog.getByRole('textbox', { name: 'Full name' }).fill(name);
  await dialog.getByRole('textbox', { name: 'Mobile number' }).fill(mobile);
  await dialog.getByRole('button', { name: 'Add candidate' }).click();
  await expect(dialog).toBeHidden();
}

/** Where the worker log ends now: pass it to lastEmailTo as `since`, taken before the step that sends the mail, so an older mail is never picked. */
export function emailLogMark(): number {
  return WORKER_LOG && fs.existsSync(WORKER_LOG) ? fs.statSync(WORKER_LOG).size : 0;
}

/** The body text of the most recent email the worker printed to its log (console transport) to this address, after byte `since`. */
export function lastEmailTo(email: string, subject: RegExp, since = 0): string | null {
  if (!WORKER_LOG || !fs.existsSync(WORKER_LOG)) return null;
  const lines = fs.readFileSync(WORKER_LOG).subarray(since).toString('utf8').split('\n').reverse();
  for (const line of lines) {
    if (!line.includes('console transport')) continue;
    try {
      const j = JSON.parse(line) as { subject: string; body: string; to: string };
      // The log hides the address when its redaction is on; the specs run one at a time, so the latest mail with this subject is theirs.
      if ((j.to === email || j.to === '[redacted]') && subject.test(j.subject)) return j.body;
    } catch {
      /* not a JSON line */
    }
  }
  return null;
}

export async function expectNoPageErrors(page: Page) {
  await expect(page.getByText(/something went wrong|application error/i)).toHaveCount(0);
}


/** Signs the platform admin in (creating the account the first time this stack sees it). */
export async function adminSession(page: Page, allow: (status: number, match: RegExp) => void) {
  allow(401, /POST \/api\/auth\/sign-in\/email$/);
  allow(422, /POST \/api\/auth\/sign-up\/email$/);
  await signIn(page, ADMIN_EMAIL, PASSWORD);
  const refused = page.getByRole('alert').filter({ hasText: /./ });
  const landed = await Promise.race([
    page.waitForURL(/\/jobs/, { timeout: 8_000 }).then(() => true),
    refused.first().waitFor({ timeout: 8_000 }).then(() => false),
  ]).catch(() => false);
  if (!landed) {
    await signUp(page, { name: 'Platform Admin', email: ADMIN_EMAIL, password: PASSWORD, company: `Platform ${Date.now().toString(36)} Ops` });
  }
}


/** Makes `company` the active workspace of a signed-in person who belongs to several. */
export async function switchToWorkspace(page: Page, company: string | RegExp) {
  await page.goto('/jobs');
  const side = page.getByRole('complementary', { name: 'Sidebar' });
  if (await side.getByText(company).isVisible().catch(() => false)) return;
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitemradio').filter({ hasText: company }).first().click();
  await expect(side.getByText(company)).toBeVisible();
}
