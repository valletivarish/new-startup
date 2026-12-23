# Plans, minutes, payment and invoices: requirements

Version 1.0, 22 December 2026, part of the main BRD (`00_PLATFORM_BRD.md`). Covers inventory section O (billing). Row numbers are the inventory numbers; rows O17 to O20 are new.

## 1. What this gives the customer

- A customer buys a plan once, up front, and gets a set number of call minutes every 30 days.
- They see what they paid, how many minutes are left, when those minutes end, and what each call used.
- They are charged only for time a person was on the line. Calls nobody answers are free.
- They get a proper GST invoice for every payment.
- If minutes run out, calls wait instead of failing silently, and the customer is told.
- We watch our margin on every minute. Until the founder decides otherwise, every plan in the catalog is sold as it is; a plan under our 25% margin goal is shown in red to staff and the founder is emailed (O15). Nothing is blocked.

## 2. How it works for them

**Buying a plan** (Settings, Billing)
1. Open Billing. See minutes left, the plans, and the price for 1, 3, 6 or 12 months, with GST shown.
2. Pick a plan and a length. Enter company name, GSTIN (optional) and state. Tick the terms box.
3. Press "Pay". Today we email payment details and an admin marks it paid. After R6 the online payment page opens instead.
4. When payment is confirmed the minutes appear, calls held for lack of minutes go out, and the invoice is emailed.

**Using minutes**
1. Each real phone call is charged when it ends: connected seconds, rounded up to the second.
2. Billing lists the last 20 calls with seconds and minutes used. Free calls say why. If a call used more than was left, the extra shows as minutes owed and comes off the next minutes the workspace gets.
3. When less than 20% of the last batch of minutes is left, an email says so. At zero, a second email says calls are waiting.

**Changing a plan**
1. Upgrade: pick a bigger plan. Pay the difference for the cycles left. The bigger plan starts at the next cycle.
2. Pause: pick the last day. The pause starts tonight. Minutes and dates move by the days paused.
3. Cancel: the membership runs to its end date and is not renewed. Nothing is refunded. "Undo cancel" is available until it ends.

## 3. Requirements

Today: Built / Part built / Missing / Blocked: who, why. "Test" steps use the browser and the practice line.

### O. Billing

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| O1 | The Billing page shows every plan the catalog offers, with price per cycle, minutes, price per minute before GST, and the total with 18% GST for 1, 3, 6 and 12 months. Prices come only from the catalog. Prices change only by adding a new catalog version. | R0 | Built. Blocked: founder confirms prices and the 10,000 pack; accountant confirms the GST rate and SAC code | 1. Open Billing. 2. Starter 1 month shows Rs 2,000 + Rs 360 GST = Rs 2,360, 500 minutes, Rs 4.00 a minute. 3. Starter 12 months shows Rs 22,320 taxable (Rs 1,860 a cycle), Rs 3.72 a minute. 4. Scale 10,000 is not shown while the big-pack flag is off. |
| O2 | A call is charged by connected seconds. Every assistant call, whatever its starting point (hiring, reception, Reminder, Survey, Start blank), is charged this way; a call kind with no rate uses the standard rate and is never left uncharged or refused (ruling 30). Rounding is up to the whole second. 10 seconds or less is free. A premium call counts 1.5 times, once per call (section 4, item 5). A call that did not connect (no answer, busy, voicemail, line failed, our fault) is free. A person who answered and asked to be called later is charged for the time. Practice calls (ruling 4, D-9): the first 10 minutes (600 seconds) of browser practice per workspace, ever, are free; after that a browser practice call is charged from the workspace's minutes like any call, and is refused when none are left. A practice call by phone is charged from its first second. A typed chat and the sample job are never charged. | R0 for hiring and reception. Charging for every other starting point ships with R2: no non-hiring assistant can place a real call until its kind is charged. Charging practice calls after the free 10 minutes ships with R2 (01 C20, C21) | Part built. Only the hiring and reception kinds have a rate today; Reminder, Survey and Start blank (R2) place calls with no rate until this is done. Browser tests are refused after 600 seconds, ever; that becomes charging. This replaces the old "test calls are never charged" wording, including old test 5 | 1. Real 61 s call: Billing shows 1.0 minute (1,017 thousandths of a minute) used. 2. Call of 10 s: 0 used, marked "short". 3. Call not answered: 0 used, reason shown. 4. Same 61 s call on a premium voice: 1.5 minutes (1,525 thousandths). 5. New workspace, browser practice call of 120 s: 0 used, row says "Free practice", 480 free seconds left. 6. Workspace that has used 590 free seconds: a 60 s browser practice call charges only the last 50 s, 0.833 minutes (833 thousandths). 7. Workspace that has used all 600 free seconds: a 61 s browser practice call uses 1.0 minute (1,017 thousandths). 8. Same workspace with 0 minutes left: the browser practice call is refused with "Your free practice minutes are used. Add minutes to keep practising." A typed chat still works. 9. Practice call by phone of 61 s on a new workspace: 1.0 minute used from the first second. 10. Real 61 s call from a Survey assistant and from a Reminder assistant: each bills 1.0 minute, one row each. 11. A call from a starting point with no rate: charged by seconds at the standard rate, never left unbilled. |
| O3 | Every ended real call is charged exactly once. If the call's own figure or the phone carrier's figure arrives later and differs, the charge is corrected by one adjustment row, and the carrier's figure wins. A sweep finds ended calls with no charge and charges them. | R0 | Part built: the charge is made when the call ends, but nothing sweeps for a call that was never charged | 1. On a test workspace, end a 120 s call with the charge step switched off. 2. Run the sweep. Exactly one debit of 2.0 minutes exists. 3. Run it again: still one. 4. Send a carrier figure of 118 s: one adjustment of -0.033, total 1.967. |
| O4 | Minutes sit in sources, each with its own life. Spend order: free trial, then goodwill, then plan minutes, then extra minutes; within one source the batch that ends first goes first. Unused plan minutes end with the cycle and are not carried over. Overdraft (ruling 17): minutes a call used beyond what was left are owed, and are taken from the next minutes the workspace gets (section 4). | R0 | Part built. Today the overdraft is forgiven at cycle end; that changes to the ruling. The terms already say it is taken from the next minutes, so the terms text stays | 1. Give a workspace 10 trial minutes and a 500-minute plan. Make a 3-minute call: trial shows 7, plan still 500. 2. Make the plan end: its unused minutes drop to 0 on the end date (midnight India time). 3. Overdraw a cycle by 3 minutes and roll to the next cycle: the next cycle grants 500, Billing shows 497 left, and history has one row "Minutes owed, taken" of -3.0. 4. Overdraw by 3 minutes when no minutes are live and none are coming: Billing shows 0 left and "You owe 3.0 minutes. They come off your next minutes." New calls wait. A platform admin gives 10 goodwill minutes: Billing shows 7 left and nothing owed. |
| O5 | The customer pays online from the Billing page by UPI or card. A signed webhook from the payment company confirms the payment. The amount paid must equal the order total. A repeated or forged webhook changes nothing. The order, minutes and invoice appear without an admin. | R6 | Part built: payment sits behind one interface, only manual payment exists. Blocked: founder opens the payment account (D-8) | In test mode: 1. Pay Rs 2,360 for Starter. Minutes and invoice appear within one minute. 2. Replay the same webhook: nothing added. 3. Send a webhook with a wrong signature: refused, nothing added. 4. Send a webhook for Rs 1: order stays unpaid. |
| O6 | Every paid order produces a numbered GST invoice, shown on a printable page and emailed to the buyer. It shows seller and buyer GSTIN, SAC code, place of supply, and either CGST + SGST (buyer in the seller's state) or IGST. Numbers run without gaps within the financial year (April to March). | R6 | Part built: invoice data and list exist; no printable page, no email; buyer state not asked on every order; seller GSTIN empty. Blocked: founder gets GSTIN; accountant signs off the layout | 1. Pay a test order for a buyer in Telangana: invoice shows CGST 9% + SGST 9%. 2. Pay another for a buyer in Karnataka: IGST 18%. 3. Numbers are consecutive, like HRV/2026-27/0001 then 0002. 4. Print preview fits one A4 page. 5. The email arrives with the link. |
| O7 | Billing history lists every minute movement: each grant, each charge, each adjustment and each expiry, with date, source and running balance. The running total equals minutes left. | R6 (the team may pull it into R0, see notes) | Part built: orders, invoices and the last 20 calls are shown; grants, expiries and adjustments are not | 1. On a workspace with a trial grant, one call and one expiry, open history. 2. Every row is listed, newest first. 3. The last running balance equals the minutes shown at the top of Billing. |
| O8 | Each workspace has limits: calls a day (50), calls at once (3), calls a month (none), and the longest call. The longest call is 8 minutes (480 seconds, today's value) unless a platform admin raises it, at most 30 minutes (1,800 seconds). Each assistant sets its own call length from 1 minute up to the workspace's longest call; the default is the workspace's longest call. At its limit the assistant wraps up politely and the line is cut 30 seconds later. Minutes are held for the assistant's own limit (01 C13 and ruling 3 hold this rule; this row repeats only its numbers). Owner and Administrator can lower the daily, at-once and longest-call limits; only a platform admin can raise them (O20). A call over a limit is refused with a plain reason and never dialled. | R0 for the workspace limits. Per-assistant length with R2 (01 C13) | Part built: the check and the insert can race, and there are two ideas of "day". Only the workspace's 480 seconds exists; at 480 s the call ends at once with no wrap-up | 1. Set concurrent limit 3. Request 10 calls at once on the practice line. Exactly 3 are placed. 2. Assistant set to 3 minutes: it wraps up at 3:00 and the line is cut at 3:30, measured from the call record. 3. While that call runs it holds 3.0 minutes (4.5 for a premium call) and no more. 4. Workspace longest call lowered to 2 minutes, assistant set to 5: the call wraps up at 2:00 and is cut at 2:30. 5. Set calls a day to 5: the sixth is refused with a message. 6. A platform admin sets the longest call to 30 minutes: accepted. 31 minutes: refused. |
| O9 | The customer gets an email when the minutes of the last batch fall below 20% (once per batch), when minutes reach zero (once per batch), and 7 and 1 days before the membership ends (unless cancelled or renewed). A failed payment alert comes with O10. An in-app banner shows the same states. | R0 (low and ended); failed payment with R6 | Part built: no "ended at expiry" email, no banner, no failed-payment alert | 1. On a 2,000-minute cycle use minutes until 399 are left: one "running low" email. 2. Use more: no second one. 3. Reach 0: one "out of minutes" email and a banner on Billing. 4. Set the end date 7 days away: one reminder; 1 day away: one more. |
| O10 | When an online renewal or payment fails, the customer gets an email at once, a 3-day grace period with calls working, a reminder each day, and then calling pauses. Paying restores calling. Retry is offered from Billing. | R6 | Missing. Blocked: needs O5 | 1. In test mode make a payment fail. Email arrives within a minute. 2. Calls still go out for 3 days. 3. On day 4 a call request is refused with "payment needed". 4. Pay: the next call goes out. |
| O11 | The customer can upgrade to a bigger plan during a membership. They pay the difference between cycle prices for each cycle left. The bigger plan starts at the next cycle. It is refused on the last cycle, for a smaller plan, or when a plan change is already waiting. | R6 | Built, paid by hand today. Needs O5 for online payment | 1. Starter, 3-month term, in cycle 1. Upgrade to Growth: quote is (Rs 7,200 - Rs 2,000) x 2 cycles = Rs 10,400 + GST. 2. After payment, current cycle stays 500 minutes; next cycle grants 2,000. 3. In the last cycle: refused with "Renew on the bigger plan instead". |
| O12 | The customer can move to a smaller plan. The current cycle does not change. The smaller plan starts at the next cycle, after a confirmation that says what they lose. No refund. | R6 | Missing | 1. On Growth choose Starter and confirm. 2. This cycle still shows 2,000 minutes. 3. Next cycle grants 500. 4. The next invoice and the Billing page show Starter. |
| O13 | We record what each call cost us by part (phone line, listening, thinking, speaking) at the rate of the supplier that did the work. A call that used the backup supplier is priced at the backup's rate. | R0 | Part built, in final check (supplier switch-over finished today; backup use was priced as the main supplier) | 1. Place a call that fails over to the backup voice. 2. The admin cost page shows the backup's rate for that call. 3. A normal call shows the main rate. 4. Total of the four parts equals the call's cost. |
| O14 | An admin sees revenue per workspace and per month: paid invoices, before GST, and minutes used. | R6 | Missing | 1. Pay two test orders (Rs 2,000 and Rs 7,200 before GST) in one month. 2. Admin revenue for the month shows Rs 9,200. 3. A refund-free month with no orders shows Rs 0, not a blank. |
| O15 | An admin sees margin per workspace, per plan and per voice: revenue per used minute minus our cost per minute, as an amount and a percentage. A row under 25% (the main BRD goal) is flagged red and an alert email goes to the founder once a month. | R6 | Missing. Needs O13 and O14 | 1. Use test data: price Rs 4.00, cost Rs 2.80 a minute: margin shows Rs 1.00 (25%) after card fees and Rs 0.10 overhead. 2. Price Rs 3.50, cost Rs 2.80: row flagged under 25%. 3. A workspace with mostly premium calls shows its own, lower or higher, figure. |
| O16 | Pause, cancel and refund rules work as in section 4. An admin can reverse a wrong minute grant with a reason; the reversal is in the activity log. An admin can cancel an unpaid order. Orders unpaid for 14 days expire. | R0 | Built for pause, resume, cancel, undo cancel. Missing: reverse a grant, cancel an order, order expiry | 1. Pause to a date 5 days away on a 3-month term (10 days allowed): the cycle end and the membership end both move 5 days later. 2. Cancel: membership still works until its end date; no refund anywhere. 3. Admin grants 500 minutes by mistake, then reverses: balance returns, log shows both with the reason. 4. An order left 14 days shows "expired". |
| O17 (new) | Memberships can be bought only when we can issue a valid invoice. While the seller GSTIN is empty and the system is in production, checkout is refused, and Billing shows "Ask us to start your membership". | R0 | Missing: checkout works today with no GSTIN (launch gap `sales-before-gstin-not-blocked`). Blocked: founder gets GSTIN | 1. In production mode with no GSTIN, call checkout: refused with a plain message; Billing shows the contact action. 2. Set a valid GSTIN: checkout works. |
| O18 (new) | A new workspace gets 15 free minutes once, when its Owner has confirmed a mobile number with the confirmation call (01 C23, ruling 22). The first call that is charged adds 15 more, once per workspace. Free minutes last 30 days. The phone that counts is the Owner's confirmed mobile; one number belongs to one workspace. Until it is confirmed: neither 15-minute grant is made, and phone practice calls and forwarded calls are refused with "Confirm your mobile number first." Buying a plan and calls paid for with plan minutes are not held up by it. Until the calling line exists (main BRD D-8) the confirmation shows "Not connected yet" and the free minutes stay off. | R0 | Part built: the first-call grant exists; the sign-up grant is switched off in production (`app.module.ts`, launch gap `no-free-minutes-in-production`). Blocked: C23 needs a live calling number (D-8) | 1. In production mode, sign up and do not confirm a phone: no free minutes, Billing says "Confirm your mobile number to get your 15 free minutes". 2. Confirm the Owner's number by the call: 15 minutes appear, once. 3. Confirm again, or confirm the same number in a second workspace: refused by C23, no second grant. 4. Make a charged call of 20 s: 15 more appear. A second call adds none. 5. After 30 days the unused free minutes are gone. 6. With no calling line connected: the confirmation says "Not connected yet" and no free minutes are given. |
| O19 (new) | Only the Owner can buy, upgrade, pause, resume or cancel. Others with usage access can read Billing. | R0 | Part built: these actions check `organization.update`, which Administrators also hold, although the role text says Administrators cannot change billing | 1. Sign in as Administrator and press Pay: refused with "Only the owner can change billing". 2. As Owner: works. 3. As Analyst, Billing opens read-only. |
| O20 (new) | Lower-only limits for customers. The Owner or an Administrator can lower the workspace's calls a day, calls at once and longest call, from Billing, under Limits. They can never raise them: only a platform admin can, and only a platform admin changes the monthly limit and the 30-minute ceiling. A lowered limit applies from the next call; calls already running are not cut. Lowest values (proposed): 1 a day, 1 at once, 60 seconds. To go back up, the customer asks us. Each change is written to the activity log with who, old and new value (`limits.changed`). Uses `usage.manage_limits`. 03 4.2, 04 4.6 and 07 4.2 quote this row. | R2 | Missing. `usage.manage_limits` exists but no route or screen uses it, so the screen and the route are new work | 1. As Owner lower calls a day from 50 to 20: Billing shows 20; the 21st call is refused with "20 calls today is the limit."; the log has old 50, new 20. 2. As Administrator lower calls at once from 3 to 1: works. 3. As Owner set calls a day to 80: refused with "Only our team can raise this limit. Contact us." 4. As Agent Manager or Analyst: Limits is read-only. 5. As platform admin raise calls a day from 20 to 100: works and is logged. 6. Lower the longest call to 2 minutes while a 4-minute call is live: that call is not cut; the next call wraps up at 2:00. |

## 4. Rules and limits

**Units.** One minute of credit is 1,000 thousandths. Money is stored in paise (whole numbers). Dates run in India time; a cycle, a membership and a pause end at midnight IST.

**Catalog `2026-12-15.memberships`.**

| Item | Value |
|---|---|
| Cycle | 30 days |
| Starter | 500 minutes, Rs 2,000 a cycle (Rs 4.00 a minute) |
| Growth | 2,000 minutes, Rs 7,200 (Rs 3.60) |
| Scale | 5,000 minutes, Rs 17,500 (Rs 3.50) |
| Scale 10,000 | 10,000 minutes, Rs 35,000 (Rs 3.50); shown only when `CREDITS_BIG_PACK_ENABLED` is on (off) |
| Terms | 1 month: 0% off, 0 pause days. 3: 0%, 10. 6: 5%, 20. 12: 7%, 45 |
| Extra minutes | Rs 4.00 a minute before GST; whole minutes; smallest order Rs 1,000 (250 minutes); largest 1,000,000 minutes; needs a running membership |
| GST | 18%, added on top, rounded to the nearest paisa |
| Floor | No plan and term may sell a minute below Rs 3.25. The catalog refuses to load if one does |
| Free trial | 15 minutes once the Owner has confirmed a mobile number (O18) plus 15 after the first charged call; 30 days |
| Longest call | 8 minutes (480 s) unless a platform admin raises it, at most 30 minutes (1,800 s). Each assistant sets 1 minute up to this; default is this. Wrap-up at the limit, line cut 30 s later (01 C13) |
| Free browser practice | 600 seconds per workspace, ever. After that browser practice calls are charged. Phone practice calls are charged from the start (O2) |
| Goodwill minutes | Given by a platform admin, 3 to 300 character reason, 1 to 100,000 minutes; last 90 days |

**Price of a term.** Cycle price = monthly price x (100% - term discount), rounded to the paisa. Total before GST = cycle price x number of months. Total = that + GST. Example: Scale for 12 months = Rs 16,275 a cycle, Rs 195,300 before GST, Rs 3.255 a minute, which is above the floor.

**What is charged.**
1. Seconds from the phone carrier if we have them, else from the call engine.
2. Charged only when the call connected and it was a real phone call or a practice call that is charged (O2). Typed chats and the sample job are never charged. The first 600 seconds of browser practice per workspace, ever, are free; in a call that crosses that mark only the seconds after it are charged.
3. Seconds are rounded up to a whole second. At 10 seconds or less the call is free.
4. Minutes = seconds x 1,000 / 60, rounded to the nearest thousandth. Premium: x 1.5 (item 5).
5. Premium, defined here once (ruling 5). A call is premium when its voice is one of the voices marked "Premium" in the voice picker (four today), or when its language needs the premium listening (Malayalam today). The two lists change only by editing this item. A premium call is charged 1.5 times, once per call: a premium voice in a premium language is still 1.5, never 2.25. It is decided when the call is placed and kept on the call. The pickers show the 1.5 note before the customer chooses (01 C8, C9, C10). 04 4.2 quotes this item.
6. One charge per call. A later, different figure writes one adjustment for the difference. Too much charged is given back to the source it came from.
7. Billing shows minutes to one decimal place.

**Which minutes go first.** Trial (priority 0), goodwill (1), plan cycle (2), extra (3). Within a source, the batch ending soonest. Plan minutes end with the cycle. Extra minutes end with the cycle they were bought in. Trial lasts 30 days. Goodwill lasts 90.

**Starting a call.** Allowed only while minutes left minus minutes held is above zero. Each call that will be charged and is still running holds its assistant's own call-length limit (01 C13; 8 minutes by default, so 8.0 minutes, or 12.0 for premium). Minutes owed (see Overdraft) count against what is left. The 30 seconds of wrap-up past the limit are charged and, if nothing covers them, become minutes owed. If not allowed, the call waits and goes out when minutes arrive (payment, goodwill, or a pause ending). While the membership is paused no call starts.

**Overdraft** (ruling 17). A call can use more than what was left when it started. The part nothing covers is owed. It is not forgiven: it comes off the next minutes the workspace gets, whether from a new cycle, a payment, extra minutes, free minutes or goodwill, before any of those can be spent. Billing shows minutes left (never below 0) and, beside it, "You owe 3.0 minutes. They come off your next minutes." History has one row when the debt is made and one when it is taken. If no next grant is coming (no plan, or the membership ended), the debt stays and new calls wait until the workspace gets minutes; nothing is charged in money. A debt never lapses on its own; a platform admin can remove one as a correction, with a reason (O16). One call cannot owe more than its limit plus the 30-second wrap-up, because minutes are held at the start. Open question 1 asks if debts should ever lapse.

**Refunds.** Memberships are not refunded. Cancel never shortens or refunds. A billing error is put right with minutes (goodwill), not money. If we must return money, it is done outside the app by the founder and noted on the order.

**Pause.** Starts at the end of the day it is set. Last day must be tomorrow or later. Whole days only. Cannot exceed the term's allowance. One at a time. While paused the clock stops: the cycle end, membership end and the cycle's minutes all move by the days paused. Resuming early gives back unused days.

**Upgrade.** Only to a bigger plan, once per cycle, not in the last cycle. Price = (new cycle price - current cycle price) x cycles left, at the member's own term discount. The bigger plan's minutes start at the next cycle. No downgrade yet (O12).

**Renewal.** A renewal bought before the end waits and starts the moment the current one ends. Only one waiting renewal. Reminders at 7 and 1 days.

**Invoice.** Number = series (HRV), financial year, four digits, no gaps. SAC 998599 (accountant to confirm). Seller state Telangana. Buyer state missing counts as IGST. GSTIN format: 15 characters.

**Measured cost and the minimum margin rule.**

| Setup | Cost a minute | Starter Rs 4.00 | Growth Rs 3.60 | Scale Rs 3.50 | Scale, 12 months Rs 3.26 |
|---|---|---|---|---|---|
| Today (Gemini 3.5 Flash, Gemini voice) | Rs 2.80 | Rs 1.00 (25%) | Rs 0.61 (17%) | Rs 0.51 (15%) | Rs 0.28 (9%) |
| Today, premium voice (charged 1.5 times) | Rs 3.77 | Rs 1.98 (33%) | not worked out | not worked out | Rs 0.90 (18%) |
| Flash-Lite, Gemini voice | Rs 1.88 | Rs 1.93 (48%) | Rs 1.54 (43%) | Rs 1.44 (41%) | Rs 1.20 (37%) |
| About 13,000 tokens of documents pasted every turn | Rs 11.71 | -Rs 7.91 | -Rs 8.30 | -Rs 8.40 | -Rs 8.63 |

Margin a minute = price x (1 - 0.0236 card fee) - cost - Rs 0.10 for unanswered calls and overhead. The cost figure is measured on our own test calls: 7,070 input and 96 output tokens per connected minute, no caching, English, 1.5 to 5.5 minutes. It is not yet measured on real customers. Re-measure on the first 100 real calls.

**The rule.** Target gross margin on a standard minute is 25% or more, measured each month (main BRD section 3). This is a goal and a warning, not a block on sale. Until the founder decides (open question 2), the whole catalog is sold as it is (O1). A plan and term whose margin at the latest measured cost is under 25% is flagged red for staff and the founder is emailed once a month (O15); nothing stops a customer buying it. At the measured cost only Starter at list price meets the goal: Starter 25%, Growth 17%, Scale 15%, Scale for 12 months 9%. The Rs 3.25 floor is a price check, not a margin check: at Rs 2.80 cost it gives about 8%. See open question 2.

**Who may do what** (permission names from `packages/permissions/src/permissions.ts`).

| Action | Permission | Roles that hold it |
|---|---|---|
| See minutes, plans, calls, invoices | `usage.read` | Owner, Administrator, Agent Manager, Recruiter / Operator, Analyst (not Knowledge Manager, not Viewer), per `roles.ts` |
| Buy, upgrade, pause, resume, cancel | Today `organization.update`. Required: `billing.manage` | Owner only |
| Lower call limits (daily, at once, longest call) | `usage.manage_limits` (O20; no route uses it today) | Owner, Administrator |
| Mark an order paid, give or reverse minutes, raise a workspace's limits or set its monthly limit, see revenue and margin | Platform admin (a Nexstopp staff email, outside workspace roles) | Staff only |

Today `billing.read` exists but no billing route uses it. This document keeps `usage.read` for reading.

**Saved in the activity log** (who, when, workspace, details): `billing.order_created` (order, kind, total), `billing.order_paid` (order, invoice number, admin or webhook), `billing.membership_upgraded`, `billing.membership_paused`, `billing.membership_resumed`, `billing.membership_cancelled`, `billing.membership_cancel_undone`, `billing.goodwill_minutes` (minutes, reason). To add: `billing.minutes_reversed` (O16), `billing.order_cancelled`, `limits.changed` (O20; old and new value), `billing.payment_failed` (O10).

## 5. When things are empty, slow or fail

| Situation | What the person sees |
|---|---|
| New workspace, no plan | "You have 15 free minutes. Choose a plan when you need more." Plans are shown. |
| No minutes left | Banner: "You are out of minutes. Calls are waiting. Add minutes to send them." Waiting calls go out after payment. |
| Membership paused | "Your membership is paused until 14 January. Calls start again then, or resume now." |
| Minutes owed | "You owe 3.0 minutes. They come off your next minutes." (O4) |
| Free practice minutes used | "Your free practice minutes are used. Practice calls now use your minutes." With none left: "Add minutes to keep practising." |
| Mobile number not confirmed | "Confirm your mobile number to get your 15 free minutes." Before the calling line exists: "Not connected yet." |
| Customer tries to raise a limit | "Only our team can raise this limit. Contact us." (O20) |
| Order awaiting payment (manual) | "We have sent payment details to your email. Minutes appear once we confirm." Unpaid orders are listed, with Cancel. |
| Payment gateway slow or down | "We could not reach the payment page. You have not been charged. Try again in a few minutes." No order is marked paid. |
| Payment fails | Email and banner, 3 days of grace, then calls pause (O10). |
| Selling is closed (no GSTIN) | "To start a membership, ask us." with a contact button. |
| Call charge delayed | The call shows "Counting minutes" until charged; the sweep (O3) charges it at its next run. |
| Invoice email not delivered | The invoice is always available on Billing. |
| Quote is refused | The reason in plain words, for example "You have 3 pause days left." |

## 6. Privacy and safety for this area

- A workspace sees only its own minutes, orders, invoices and calls. Billing tables are protected in the database itself (PR-7).
- Card and bank details are never stored by us. They go only to the payment company. The webhook is verified by signature before anything changes.
- Invoices hold company name, GSTIN and state. They are kept as the tax law requires and are not deleted when a person is erased.
- Amounts and minutes are never shown with a supplier name (PR-9). Cost, revenue and margin are visible to platform admins only, never to customers.
- Money-changing actions (pay, upgrade, cancel, grant, reverse) are written to the activity log, with who did them.
- A payment, a grant and a charge each happen once: a retry, a double click or a repeated webhook adds nothing.

## 7. Not in this version, and open questions

Not in this version: automatic renewal, pay as you go wallet (D-7, owner: founder), coupons, usage-based charges for text messages, part refunds, currencies other than rupees.

| # | Question | Owner |
|---|---|---|
| 1 | Overdraft is decided (ruling 17): owed minutes come off the next minutes the workspace gets. Still open: should a debt ever lapse (default: never, until the next grant) | Founder |
| 2 | Margin rule: at the measured Rs 2.80 cost, Growth, Scale and long terms earn 9% to 17%, under the 25% goal. Default until decided: sell the catalog as it is, show red and email only (O15). Options: raise prices, cut cost (shorter prompts, caching, Flash-Lite), or accept lower margin. The Rs 3.25 floor needs to move or be paired with a cost check. To be listed in main BRD section 10 with these numbers: Starter 25%, Growth 17%, Scale 15%, Scale 12 months 9% | Founder |
| 3 | GST rate (18%), SAC code (998599), invoice number format, and whether buyer state changes the split | Accountant |
| 4 | Decided: changes to call limits are written to the activity log (O20, `limits.changed`) | Engineering |
| 5 | Whether the 10,000-minute plan opens, and when (needs our own phone line) | Founder |
| 6 | Whether pay as you go for developers is wanted (D-7) | Founder |
| 7 | Do we offer no refund at all, even for a plan bought by mistake on day one? A written policy is needed before selling | Founder, lawyer |
| 8 | Trial abuse rule is decided: one Owner mobile, confirmed by the call in 01 C23 (ruling 22), one number per workspace. Open: the daily and per-person caps there | Founder |
