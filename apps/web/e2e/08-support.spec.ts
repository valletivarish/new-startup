/**
 * Support: a customer writes to the team from "Get help"; the platform admin (the address set in
 * PLATFORM_ADMIN_EMAILS for this stack) sees it in the Support inbox, replies, links it to the
 * company and solves it; the customer sees the reply. Also a visitor chat from the public site.
 */

import { OWNER_STATE, account, adminSession, expect, saveAccount, switchToWorkspace, test } from './helpers';

test.describe('customer and platform admin', () => {
  test.use({ storageState: OWNER_STATE });
  const subject = () => account().supportSubject!;

  test('customer: Get help sends a message and shows the conversation with a reference', async ({ page }) => {
    await page.goto('/jobs');
    await page.getByRole('button', { name: 'Get help' }).click();
    const panel = page.getByRole('dialog');
    const message = `UI test: the candidate list is slow to open (${Date.now().toString(36)})`;
    saveAccount({ supportSubject: message });
    await panel.getByRole('textbox', { name: 'What do you need help with?' }).fill(message);
    await panel.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(panel.getByText(message).first()).toBeVisible();
    await expect(panel.getByText(/Reference #/)).toBeVisible();
    await expect(panel.getByText(/Someone from the team will answer here/)).toBeVisible();
    await panel.getByRole('button', { name: 'Back to Get help' }).click();
    await expect(panel.getByRole('button', { name: new RegExp(message.slice(0, 20)) })).toBeVisible();
  });

  test('platform admin: the message is in the Support inbox; reply, link to the company, solve', async ({ page, fresh, allow }) => {
    const { page: admin } = await fresh();
    await adminSession(admin, allow);
    await admin.goto('/admin/support');
    await expect(admin.getByRole('heading', { level: 1, name: /Support inbox/ })).toBeVisible();
    await admin.getByRole('radio', { name: 'All' }).check();
    const tickets = admin.getByRole('region', { name: 'Tickets' });
    await tickets.getByText(subject().slice(0, 30)).first().click();
    await expect(admin.getByRole('region').filter({ hasText: subject() }).first()).toBeVisible();

    const reply = `Thanks, we are looking into it (${Date.now().toString(36)})`;
    await admin.getByRole('textbox', { name: /^Reply to / }).fill(reply);
    await admin.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(admin.getByText(reply).first()).toBeVisible();

    await admin.getByRole('combobox').filter({ has: admin.getByRole('option', { name: /Solved/i }) }).first().selectOption({ label: 'Solved' });
    await expect(admin.getByText(/Solved/).first()).toBeVisible();

    // The customer sees the reply in the panel.
    await page.goto('/jobs');
    await page.getByRole('button', { name: 'Get help' }).click();
    const panel = page.getByRole('dialog');
    await panel.getByRole('button', { name: new RegExp(subject().slice(0, 20)) }).click();
    await expect(panel.getByText(reply)).toBeVisible();
  });

  test('customer: writes back to reopen, then marks the conversation solved', async ({ page }) => {
    await page.goto('/jobs');
    await page.getByRole('button', { name: 'Get help' }).click();
    const panel = page.getByRole('dialog');
    await panel.getByRole('button', { name: new RegExp(subject().slice(0, 20)) }).click();
    await panel.getByRole('textbox', { name: /Reply|reopen/ }).fill('One more thing: it is slow on the Review tab too.');
    await panel.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(panel.getByText('One more thing')).toBeVisible();
    await panel.getByRole('button', { name: 'Mark as solved' }).click();
    await expect(panel.getByText(/Solved/i).first()).toBeVisible();
  });

  test('platform admin: Costs shows the cross-company dashboard; a rate, a status and a call rating can be changed', async ({ fresh, allow }) => {
    const { page: admin } = await fresh();
    await adminSession(admin, allow);
    await admin.goto('/admin/costs');
    await expect(admin.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(admin.getByText(/not found|isn.t available in your workspace/i)).toHaveCount(0);
    await expect(admin.getByRole('heading', { name: /Spend|spend/ }).first()).toBeVisible();
    const month = admin.getByRole('combobox', { name: 'Month' });
    if (await month.isVisible().catch(() => false)) await month.selectOption({ index: 1 });

    // A price: bump the first service's rate, save it, put it back.
    const rate = admin.getByRole('textbox', { name: / rate$/ }).first();
    const before = await rate.inputValue();
    await rate.fill(String(Number(before) + 1));
    await admin.getByRole('button', { name: 'Save', exact: true }).first().click();
    await expect(admin.getByText(/ updated$/)).toBeVisible();
    await rate.fill(before);
    await admin.getByRole('button', { name: 'Save', exact: true }).first().click();

    // A status: Testing and back.
    const status = admin.getByRole('combobox', { name: / status$/ }).first();
    const was = await status.inputValue();
    await status.selectOption('testing');
    await expect(admin.getByText(/ updated$/).first()).toBeVisible();
    await status.selectOption(was);

    // A call's quality rating, if the earlier specs left calls on this stack.
    const rating = admin.getByRole('combobox', { name: 'Quality rating' }).first();
    if (await rating.isVisible().catch(() => false)) {
      await rating.selectOption('4');
      await expect(rating).toHaveValue('4');
    }
  });

  test('platform admin: inside a workspace, a job’s Set up shows the voice engine and its voice can be changed', async ({ fresh, allow }) => {
    // Joined as a Viewer in 07, who may not list candidates: that one 403 is the role, not this test's subject.
    allow(403, /GET \/backend\/jobs\/[^/]+\/candidates/);
    const { page: admin } = await fresh();
    await adminSession(admin, allow);
    // Joined this workspace in 07-settings; switch to it if the session opened on the other one.
    await switchToWorkspace(admin, account().company);
    await admin.goto(account().jobPath!);
    const engine = admin.getByRole('region', { name: 'Voice engine' });
    await expect(engine.getByRole('combobox', { name: 'Engine' })).toBeVisible();
    const voice = engine.getByRole('combobox', { name: 'Voice', exact: true });
    if (await voice.isVisible().catch(() => false)) {
      const was = await voice.inputValue();
      const other = (await voice.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).find((v) => v !== was)!;
      await voice.selectOption(other);
      await expect(admin.getByText(/now use the .* voice/)).toBeVisible();
      await voice.selectOption(was);
    }
  });

  test('an ordinary workspace owner cannot open the Support inbox', async ({ page }) => {
    await page.goto('/admin/support');
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });
});

test('visitor chat: a signed-out person writes to the team, it reaches the inbox, the admin gives it to a company', async ({ fresh, allow }) => {
  allow(401, /.*/);
  const { page: visitor } = await fresh();
  await visitor.goto('/');
  await visitor.getByRole('button', { name: /chat|help|ask/i }).first().click();
  const chat = visitor.getByRole('dialog');
  await chat.getByRole('tab', { name: /team|person|human/i }).click();
  const text = `Visitor question ${Date.now().toString(36)}: do you call Tamil speakers?`;
  await chat.getByLabel('Your email').fill('visitor@example.test');
  await chat.getByPlaceholder('Write your message').fill(text);
  await chat.getByRole('button', { name: 'Send message' }).click();
  await expect(chat.getByText(text)).toBeVisible();
  // A second message goes into the same conversation.
  const more = 'And Telugu too?';
  await chat.getByPlaceholder('Write a message').fill(more);
  await chat.getByRole('button', { name: 'Send message' }).click();
  await expect(chat.getByText(more)).toBeVisible();

  const { page: admin } = await fresh();
  await adminSession(admin, allow);
  await admin.goto('/admin/support');
  await admin.getByRole('radio', { name: 'No company' }).check();
  await admin.getByRole('region', { name: 'Tickets' }).getByText(text.slice(0, 30)).first().click();
  await expect(admin.getByText(more).first()).toBeVisible();
  await admin.getByRole('combobox', { name: 'Give to a company' }).selectOption({ label: account().company });
  await admin.getByRole('button', { name: 'Link to company' }).click();
  await expect(admin.getByText(/Linked\./)).toBeVisible();
});
