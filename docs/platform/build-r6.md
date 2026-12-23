# Build plan: R6 "Open for business: find us, pay online, get help"

23 Dec 2026. Requirements: `BRD's/14_PLATFORM/06_BILLING.md` (O5 to O7, O9 to O12, O14, O15), `07_ADMIN_SECURITY_OPERATIONS.md` (B7, B9, P1 to P9, P11, P13, P14, Q1, section 4.4), `01_AGENTS.md` (A2 to A7, A11). Builders code against those rows; this file fixes the choices, who builds what, and how it is checked.

Built in a separate copy (`scratchpad/r6/tree`), because R5 is still changing the main one. Brought in after R5. Its migrations are numbered 0075 to 0077 and must be applied after R5's.

## What is true at the end

A stranger reads what a call costs, signs up, pays by UPI or card, gets the minutes and the invoice without us, and can protect the account with a second step. Our own staff see every company, what it paid and what it cost us, without seeing what anyone said on a call.

## Choices made here

| Choice | Why |
|---|---|
| Razorpay first, behind the payment port that exists, using its hosted payment page (Payment Links): the server makes a link, the buyer pays on Razorpay's page, Razorpay tells our webhook | No card field and no outside script on our site. The port already returns a "send the buyer here" address. Cashfree can be a second adapter |
| Online payment is off until the keys are set. Without them Billing works as today: details by email, marked paid by hand | No account exists yet (launch checklist 4 and 5). Nothing pretends to be connected |
| The webhook only trusts the signature, then reads the order from our own table and compares the amount. It ends in the same `fulfil` the admin uses | One way to mark an order paid, so it can happen once |
| Grace (O10): there is no automatic renewal in this version, so a "failed payment" is a renewal order whose online payment failed or ran out around the end of the membership. The membership's last minutes stay usable for 3 days after its end, with an email each day, then calls wait with "payment needed". A first purchase that fails gets the email and a retry, nothing else | Rows O10 and section 7 of 06 together |
| Invoice stays a page that prints on one A4 sheet. No PDF file | The browser prints and saves it as PDF. Less to break |
| Prices: a new price list is a new row with a start date, checked by the same rules as the one in the code (floor included). A running membership keeps the list it was bought on | O1: prices change only by a new version |
| Admin roles: Full (the emails in `PLATFORM_ADMIN_EMAILS`), Read-only, Support, Billing, kept in our own table | The setting stays the way in when the table is empty |
| Second step: Better Auth's own two-factor part (authenticator app and one-time recovery codes). Every `/admin` page and route needs it in production; elsewhere only when `ADMIN_SECOND_STEP=true` | Not our own cryptography. Tests and local work go on without a phone in hand |
| Looking inside a workspace: the owner says yes in the app, for 24 hours, read only. It works through the same permission check as every other page, as a read-only level that ends by itself | No second way around the rules |
| Use-case pages are switched on one by one in one list. A page that is off answers 404 and is not in the sitemap | The home page still says "Coming soon" for three products; the founder decides when that changes |
| No sample recording on a page until there is a real one with the premium voices. Until then the page offers the live demo | A2: real recordings only |

## Who builds what

| Builder | Rows | Owns | Migration |
|---|---|---|---|
| money | O5, O6 (state on every order, email with the link, one A4 page), O7, O9 (failed payment), O10, O11 online, O12 | `apps/api/src/credits/**`, the payment webhook route, `components/settings/billing*`, the invoice page | 0075 |
| admin | P1 to P9, P11, P13, P14, O14, O15 | new `apps/api/src/admin/**`, `costs/**`, `apps/web/app/admin/**`, new `components/admin/**` | 0076 |
| account | Q1, B7, B9 | `apps/api/src/auth/**`, a profile route, `app/settings/account`, the sign-in page's second step | 0077 |
| website | A3 to A7, A11 | new pages `use-cases/[name]`, `pricing`, `docs`, `contact`, `trust`; footer links; the FAQ's words | none |

New screens copy the nearest existing one. Words follow `.claude/skills/website-copy/SKILL.md`.

## How it is checked

1. Money: a stand-in payment company on this machine signs its messages the documented way. Paid once however often it is told; wrong signature, wrong amount, someone else's order, paid after cancel, told before the buyer comes back, told twice at once. History's running balance equals minutes left on 500 random histories. Every number on `/pricing` equals the price list.
2. Admin: each overview number equals a direct count in the database. Each role tries each route. No answer from an admin route contains a full phone number, a transcript, a summary or an answer (searched in the raw reply).
3. Account: wrong codes, a used recovery code, a stolen password with the second step on, signing out one device, two tabs.
4. Website: 1440 and 390, every link and button, every claim traced to a line in the code or the requirements.
5. Reviewers built none of it. Up to 4 rounds.

## Blocked

| Row | Waits for |
|---|---|
| O5, O10, O11 with real money | Razorpay account and keys; GSTIN (sales are closed in production without it) |
| O6 sign-off | GSTIN; accountant on layout, tax rate, service code |
| A7 real address and email | Company details from the founder |
| A2 recordings | ElevenLabs credit (2 January) |
| R2, R13 staging copy | Founder's yes to its monthly cost |
| Q21 outside security test | Founder's yes to its cost |
