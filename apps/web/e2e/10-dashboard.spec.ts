/**
 * The customisable home: pick a product; on the live board, drag widgets anywhere, resize them by
 * their edge, change each widget's own settings, remove and add them; reset. Self-contained (signs
 * up its own account), so it runs alone:
 *   UI_WEB_URL=http://localhost:3000 UI_API_URL=http://localhost:3001 npx playwright test -c e2e 10-dashboard
 * Edge cases: broken or hostile saved layouts and settings, a browser that refuses to store, every
 * widget removed, drags and resizes far off the board, keys at the ends, phone width, reloads and
 * a second tab.
 */

import path from 'node:path';
import { PASSWORD, STATE_DIR, createJob, expect, signUp, test, uniqueEmail } from './helpers';
import type { Page } from '@playwright/test';

const STATE = path.join(STATE_DIR, 'dashboard-owner.json');
// What a new home shows, the widgets it only offers under "Add widgets", and all of them (the board the tests work on).
const DEFAULT = ['calling-hours', 'live-calls', 'needs-you', 'jobs', 'today'];
const OPTIONAL = [
  ['calls-chart', 'Calls by day'],
  ['usage', 'Usage'],
  ['pipeline', 'Where each job stands'],
] as const;
const ALL = [...DEFAULT, ...OPTIONAL.map(([id]) => id)];
const TITLES = [
  'Calling hours today',
  'Calls happening now',
  'Needs you',
  'Jobs',
  'Today’s numbers',
  'Calls by day',
  'Usage',
  'Where each job stands',
];
const without = (id: string) => ALL.filter((x) => x !== id);
const DRAFT_JOB = 'Draft role for the board test';

const board = (page: Page) => page.locator('[data-section]').evaluateAll((els) => els.map((e) => e.getAttribute('data-section')));
const mover = (page: Page, title: string) => page.getByRole('button', { name: new RegExp(`^Move ${title},`) });
const resizer = (page: Page, title: string) => page.getByRole('button', { name: new RegExp(`^Resize ${title},`) });
const widget = (page: Page, id: string) => page.locator(`[data-section="${id}"]`);
const width = async (page: Page, id: string) => (await widget(page, id).boundingBox())!.width;

/** Opens customising and waits for its smooth scroll to the board to finish. */
async function customise(page: Page) {
  await page.getByRole('button', { name: 'Customise' }).click();
  await expect(page.getByRole('heading', { name: 'Customise your home' })).toBeVisible();
  let last = -1;
  await expect
    .poll(
      async () => {
        const y = await page.evaluate(() => window.scrollY);
        const still = y === last;
        last = y;
        return still;
      },
      { intervals: [150] },
    )
    .toBe(true);
}

/** Presses on a handle and drags it to a point (window coordinates), the way a person would. */
async function drag(page: Page, handle: ReturnType<typeof mover>, to: (box: { x: number; y: number; width: number; height: number }) => { x: number; y: number }) {
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  const end = to(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
}
const centre = async (page: Page, id: string) => {
  const b = (await widget(page, id).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
/** Overwrites every saved dashboard layout in this browser with `value`. */
const poison = (page: Page, value: string) =>
  page.evaluate((v) => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('hrvoice.dashboard.')) localStorage.setItem(k, v);
  }, value);

test.describe.configure({ mode: 'serial' });

test.describe('set-up', () => {
  test('a new account lands on HRVoice with the default widgets', async ({ page, context }) => {
    await signUp(page, { name: 'Dash Tester', company: `Dash ${Date.now().toString(36)}`, email: uniqueEmail('dash'), password: PASSWORD });
    await createJob(page, DRAFT_JOB); // a draft next to the active Sample job, for the Jobs widget's filter
    await page.goto('/jobs');
    await expect(page.getByRole('button', { name: /^HRVoice.*switch product/ })).toBeVisible();
    await expect.poll(() => board(page)).toEqual(DEFAULT);
    await context.storageState({ path: STATE });
  });
});

test.describe('customising', () => {
  test.use({ storageState: STATE });

  test.beforeEach(async ({ page }) => {
    await page.goto('/jobs');
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('hrvoice.dashboard.')) localStorage.removeItem(k);
    });
    await page.reload();
    await expect.poll(() => board(page)).toEqual(DEFAULT);
    // Put the other widgets on the board too, so every test has all eight to work with.
    await customise(page);
    for (const [, title] of OPTIONAL) await page.getByRole('button', { name: `Add ${title}` }).click();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect.poll(() => board(page)).toEqual(ALL);
  });

  test('customising keeps the real widgets on the board, and they can’t be clicked by mistake', async ({ page }) => {
    await customise(page);
    await expect(page.getByRole('heading', { name: 'Customise your home' })).toBeFocused();
    for (const t of TITLES) await expect(mover(page, t)).toBeVisible();
    // The live Jobs list is on the board while customising, but inert: its links don't open.
    const link = widget(page, 'jobs').getByText('Sample: Software engineer');
    await expect(link).toBeVisible();
    await link.click({ force: true });
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByText('Every widget is on your home.')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('heading', { name: 'Customise your home' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toBeVisible();
  });

  test('drag a widget onto another; the order sticks after a reload', async ({ page }) => {
    await customise(page);
    await mover(page, 'Jobs').scrollIntoViewIfNeeded();
    const target = await centre(page, 'calling-hours');
    await drag(page, mover(page, 'Jobs'), () => target);
    const moved = ['jobs', ...without('jobs')];
    await expect.poll(() => board(page)).toEqual(moved);
    await page.getByRole('button', { name: 'Done' }).click();
    await page.reload();
    await expect.poll(() => board(page)).toEqual(moved);
  });

  test('drag sideways between two widgets on one row', async ({ page }) => {
    await customise(page);
    await mover(page, 'Usage').scrollIntoViewIfNeeded();
    const target = await centre(page, 'usage');
    await drag(page, mover(page, 'Calls by day'), () => target);
    await expect.poll(() => board(page)).toEqual(['calling-hours', 'live-calls', 'needs-you', 'jobs', 'today', 'usage', 'calls-chart', 'pipeline']);
  });

  test('dragging far off the board stops at the first or last place', async ({ page }) => {
    await customise(page);
    await drag(page, mover(page, 'Needs you'), (b) => ({ x: b.x + 4000, y: b.y + 4000 }));
    await expect.poll(() => board(page)).toEqual([...without('needs-you'), 'needs-you']);
    await drag(page, mover(page, 'Needs you'), (b) => ({ x: b.x - 4000, y: b.y - 4000 }));
    await expect.poll(() => board(page)).toEqual(['needs-you', ...without('needs-you')]);
  });

  test('a click on a handle without moving changes nothing', async ({ page }) => {
    await customise(page);
    await mover(page, 'Usage').click();
    await resizer(page, 'Usage').click();
    await expect.poll(() => board(page)).toEqual(ALL);
    await expect(resizer(page, 'Usage')).toHaveAccessibleName(/2 of 4 columns/);
  });

  test('keyboard: arrows, Home and End move a widget, and nothing breaks at the ends', async ({ page }) => {
    await customise(page);
    await mover(page, 'Jobs').focus();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight'); // already last: stays
    await expect.poll(() => board(page)).toEqual([...without('jobs'), 'jobs']);
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowUp'); // already first: stays
    await expect.poll(() => board(page)).toEqual(['jobs', ...without('jobs')]);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => board(page)).toEqual(['calling-hours', 'jobs', 'live-calls', 'needs-you', 'today', 'calls-chart', 'usage', 'pipeline']);
    await expect(mover(page, 'Jobs')).toBeFocused();
  });

  test('resize by dragging the right edge, from 1 to 4 columns, and it sticks', async ({ page }) => {
    await customise(page);
    const two = await width(page, 'usage');
    // Far to the left: as narrow as it goes (1 column), never zero or negative.
    await drag(page, resizer(page, 'Usage'), (b) => ({ x: b.x - 3000, y: b.y }));
    await expect(resizer(page, 'Usage')).toHaveAccessibleName(/1 of 4 columns/);
    expect(await width(page, 'usage')).toBeLessThan(two * 0.6);
    // Far to the right: as wide as the board (4 columns), never wider.
    await drag(page, resizer(page, 'Usage'), (b) => ({ x: b.x + 3000, y: b.y }));
    await expect(resizer(page, 'Usage')).toHaveAccessibleName(/4 of 4 columns/);
    expect(await width(page, 'usage')).toBeGreaterThan(two * 1.8);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await page.reload();
    await customise(page);
    await expect(resizer(page, 'Usage')).toHaveAccessibleName(/4 of 4 columns/);
  });

  test('resize from the keyboard, and the ends hold', async ({ page }) => {
    await customise(page);
    await resizer(page, 'Calls by day').focus();
    await page.keyboard.press('ArrowRight');
    await expect(resizer(page, 'Calls by day')).toHaveAccessibleName(/3 of 4 columns/);
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');
    await expect(resizer(page, 'Calls by day')).toHaveAccessibleName(/4 of 4 columns/);
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowLeft');
    await expect(resizer(page, 'Calls by day')).toHaveAccessibleName(/1 of 4 columns/);
  });

  test('each widget’s own settings change what it shows, and stick', async ({ page }) => {
    await customise(page);
    const jobs = widget(page, 'jobs');
    await expect(jobs.getByText(DRAFT_JOB)).toBeVisible();
    await page.getByRole('button', { name: 'Settings for Jobs' }).click();
    const settings = page.getByRole('group', { name: 'Jobs settings' });
    await settings.getByLabel('Jobs shown').selectOption('open');
    await expect(jobs.getByText(DRAFT_JOB)).toHaveCount(0);
    await expect(jobs.getByText('Sample: Software engineer')).toBeVisible();
    await page.getByRole('button', { name: 'Settings for Jobs' }).click(); // closes
    await expect(settings).toHaveCount(0);
    await page.getByRole('button', { name: 'Done' }).click();
    await page.reload();
    await expect(widget(page, 'jobs').getByText(DRAFT_JOB)).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Sample: Software engineer' })).toBeVisible();

    // Widgets with nothing to set have no settings button; the others each have their own.
    await customise(page);
    for (const t of ['Calling hours today', 'Calls happening now', 'Needs you']) {
      await expect(page.getByRole('button', { name: `Settings for ${t}` })).toHaveCount(0);
    }
    for (const t of ['Jobs', 'Today’s numbers', 'Calls by day', 'Usage', 'Where each job stands']) {
      await expect(page.getByRole('button', { name: `Settings for ${t}` })).toHaveCount(1);
    }
    await page.getByRole('button', { name: 'Settings for Calls by day' }).click();
    await page.getByRole('group', { name: 'Calls by day settings' }).getByLabel('Days').selectOption('7');
    await page.getByRole('button', { name: 'Reset to default' }).click();
    await page.getByRole('button', { name: 'Settings for Jobs' }).click();
    await expect(page.getByRole('group', { name: 'Jobs settings' }).getByLabel('Jobs shown')).toHaveValue('all');
    await expect(widget(page, 'jobs').getByText(DRAFT_JOB)).toBeVisible();
  });

  test('a hand-edited setting the widget doesn’t offer falls back to its default', async ({ page }) => {
    await poison(page, JSON.stringify({ product: 'hrvoice', layouts: { hrvoice: { settings: { jobs: { which: 'everything', rows: '-3' } } } } }));
    await page.reload();
    await expect(widget(page, 'jobs').getByText(DRAFT_JOB)).toBeVisible();
    await expect(widget(page, 'jobs').getByText('Sample: Software engineer')).toBeVisible();
  });

  test('remove one, remove all, add back, then reset', async ({ page }) => {
    await customise(page);
    await page.getByRole('button', { name: 'Remove Jobs' }).click();
    await expect(page.getByRole('button', { name: 'Add Jobs' })).toBeVisible();
    for (const t of TITLES.filter((x) => x !== 'Jobs')) await page.getByRole('button', { name: `Remove ${t}` }).click();
    await expect(page.getByText('No widgets on your home. Add some from the list below.')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('Your home has no widgets')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Your home has no widgets')).toBeVisible();
    await page.getByRole('button', { name: 'Add widgets' }).click();
    await page.getByRole('button', { name: 'Add Needs you' }).click();
    await page.getByRole('button', { name: 'Add Jobs' }).click();
    await expect.poll(() => board(page)).toEqual(['needs-you', 'jobs']);
    await page.getByRole('button', { name: 'Reset to default' }).click();
    await expect.poll(() => board(page)).toEqual(DEFAULT);
    // The three that are not on a new home are still offered.
    await expect(page.getByRole('list', { name: 'Widgets you can add' }).getByRole('listitem')).toHaveCount(OPTIONAL.length);
  });

  test('moves count only widgets on the board, not removed ones', async ({ page }) => {
    await customise(page);
    await page.getByRole('button', { name: 'Remove Calls happening now' }).click();
    await mover(page, 'Needs you').focus();
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => board(page)).toEqual(['needs-you', 'calling-hours', 'jobs', 'today', 'calls-chart', 'usage', 'pipeline']);
  });

  test('broken, old or hostile saved layouts load as a working page', async ({ page }) => {
    const bad = [
      '{not json',
      'null',
      '[]',
      '"hrvoice"',
      JSON.stringify({ product: 'nope', layouts: 5 }),
      JSON.stringify({ product: '__proto__', layouts: { hrvoice: { order: 'jobs', hidden: {}, cols: [], settings: 'x' } } }),
      JSON.stringify({ product: 'hrvoice', layouts: { hrvoice: { order: ['jobs', 'jobs', 'gone', 7, null], hidden: ['gone', 'jobs', 'jobs'], cols: { usage: 99, jobs: -1, today: 2.5 } } } }),
      // Saved by the first two versions: one "activity" section, then half/full widths.
      JSON.stringify({ product: 'hrvoice', layouts: { hrvoice: { order: ['activity', 'jobs'], hidden: ['activity'] } } }),
      JSON.stringify({ product: 'hrvoice', layouts: { hrvoice: { sizes: { usage: 'full', jobs: 'half' } } } }),
      '{"product":"hrvoice","layouts":{"hrvoice":{"settings":{"__proto__":{"rows":"all"},"jobs":{"__proto__":{"which":"open"}}}}}}',
      JSON.stringify({ product: 'hrvoice', layouts: { hrvoice: { order: ['<img src=x onerror=alert(1)>'], hidden: [], cols: { '<b>': 4 } } } }),
    ];
    page.on('dialog', () => {
      throw new Error('a saved value ran as code');
    });
    for (const v of bad) {
      await poison(page, v);
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: /Jobs you.re hiring for/ })).toBeVisible();
      const now = await board(page);
      expect(new Set(now).size).toBe(now.length);
      expect(now.every((id) => ALL.includes(id!))).toBe(true);
      await customise(page);
      for (const id of now) {
        await expect(widget(page, id ?? "")).toBeVisible();
      }
      await page.getByRole('button', { name: 'Done' }).click();
    }
  });

  test('a browser that refuses to store says so and keeps working', async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = function (key: string) {
        if (key.startsWith('hrvoice.dashboard.')) throw new DOMException('full', 'QuotaExceededError');
      };
    });
    const saved = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => k.startsWith('hrvoice.dashboard.'))));
    // The beforeEach saved a layout; start from none so an empty store afterwards proves nothing was written.
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('hrvoice.dashboard.')) localStorage.removeItem(k);
    });
    await page.reload();
    await customise(page);
    await mover(page, 'Jobs').focus();
    await page.keyboard.press('Home');
    await expect.poll(() => board(page)).toEqual(['jobs', ...DEFAULT.filter((x) => x !== 'jobs')]);
    await expect(page.getByText('This layout isn’t saved')).toBeVisible();
    // Nothing new was written.
    expect(await saved()).toBe('[]');
  });

  test('the product menu offers HRVoice, the others say coming soon, and each has its own page', async ({ page }) => {
    const menu = page.getByRole('menu');
    // A click before the page has hydrated does nothing.
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: /switch product/ }).click();
    await expect(menu.getByRole('menuitem')).toHaveCount(4);
    for (const name of ['CustomerVoice', 'SalesVoice', 'ReceptionVoice']) {
      const item = menu.getByRole('menuitem', { name: new RegExp(name) });
      await expect(item).toBeDisabled();
      await expect(item).toContainText('Coming soon');
    }
    await page.keyboard.press('Escape');
    await page.goto('/products/salesvoice');
    await expect(page.getByRole('heading', { level: 1, name: 'SalesVoice' })).toBeVisible();
    await expect(page.getByText('SalesVoice is coming soon')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Customise' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Go to HRVoice' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /Jobs you.re hiring for/ })).toBeVisible();
    await expect.poll(() => board(page)).toEqual(ALL);
  });

  test('a change in one tab shows up in another', async ({ page, context }) => {
    const other = await context.newPage();
    await other.goto('/jobs');
    await expect.poll(() => board(other)).toEqual(ALL);
    await customise(page);
    await page.getByRole('button', { name: 'Remove Needs you' }).click();
    await expect(other.locator('[data-section="needs-you"]')).toHaveCount(0);
    await other.close();
  });

  test('phone width: product menu, one column, keyboard moves, settings, no sideways scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: /switch product/ }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await customise(page);
    // Widths don't apply on a phone: no resize handles, and every widget is the full width.
    await expect(page.getByRole('button', { name: /^Resize / })).toHaveCount(0);
    expect(Math.abs((await width(page, 'usage')) - (await width(page, 'jobs')))).toBeLessThan(2);
    await mover(page, 'Usage').focus();
    await page.keyboard.press('Home');
    await expect.poll(() => board(page)).toEqual(['usage', ...without('usage')]);
    await page.getByRole('button', { name: 'Settings for Jobs' }).click();
    await page.getByRole('group', { name: 'Jobs settings' }).getByLabel('How many').selectOption('5');
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  });
});
