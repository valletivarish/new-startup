# Nexstopp platform: business requirements (main BRD)

Version 1.0, 22 December 2026. Status: **draft, waiting for the founder's decisions in section 10**.

This document extends `02_BRD.md` (v0.1, August 2026). That version made recruitment the first product on a general platform. This one makes the general platform itself the product, with recruitment as one ready-made starting point.

Where they differ, this document wins. Architecture rules still come from `12_ARCHITECTURE_DECISIONS_FINAL.md` and the ADRs, including ADR-011 to ADR-013 written with this BRD.

## 1. What we are building

A self-service product where any business can set up an assistant that talks on the phone, without an engineer.

The assistant can answer calls or make them. It asks questions, answers from the business's own information, books, updates records, passes the call to a person, and leaves a clean result behind.

There is **one engine**. Recruitment, reception, lead calls, reminders, order checks, surveys and support differ only in settings: what to say, what to ask, what to save, what counts as a good result. We do not build a separate product for each industry.

## 2. Who it is for

| Person | What they want | First success |
|---|---|---|
| HR manager | Screen applicants without phoning each one | Test call heard, first applicant screened |
| Clinic or salon owner | The phone answered and appointments booked | First real caller booked |
| Sales manager | Every enquiry called quickly, the interested ones on top | First list called, results sorted |
| Online shop | Cash orders confirmed before they ship | A morning's orders confirmed or cancelled |
| Support lead | The same ten questions answered, the hard ones passed on | A "needs a person" list each morning |
| Developer | Place calls and read results from their own code | A working call from a test key in five minutes |

India first. Other countries come after the India product is working with paying customers.

## 3. Goals and how we will know

| Goal | Measure | Target |
|---|---|---|
| Anyone can set up an assistant | Time from sign-up to hearing the first test call | Under 10 minutes for 8 of 10 new people who are not technical |
| Calls feel like a person | Time from the caller finishing to the reply | Half of replies within 1.2 seconds, 9 of 10 within 2.0 seconds |
| Calls work | Connected calls that end with a saved result | 98 in 100 |
| Nobody is called who should not be | Calls to a person who opted out | Zero, ever |
| Bills are right | Calls charged exactly once, matching connected seconds | 100% |
| The business earns money | Gross margin on a standard minute | 25% or more, measured each month |
| One customer never sees another's data | Cross-workspace reads in tests and in production | Zero |

Reply time: 1.2 seconds is what we measured on our own test calls in December. The other targets are ours to prove.

## 4. The things a customer works with

| Thing | Meaning | On screen |
|---|---|---|
| Workspace | One company's private area | Workspace |
| Agent | The settings of one assistant: voice, language, what to say, ask and save | "Assistant" (in recruitment screens the AI is "HRVoice") |
| Version | A saved copy of an agent. Published versions never change | Version |
| Steps | The order of the conversation and where each answer leads | Steps |
| Contact | One person, once per workspace, found by phone number | Contact ("Candidate" in recruitment) |
| List | A named group of contacts | List |
| Campaign | One agent calling one or more lists, on a schedule, within limits | Campaign |
| Call | One conversation, in or out, with its recording, transcript and cost | Call |
| Result | The answers saved from a call and one outcome, such as "Interested" | Result |
| Action | Something done during or after a call: book, look up, update, message, pass on | Action |
| Starting point | A ready-made agent for a use case | Starting point (template) |

The API and the code say `agent`, `contact`, `campaign`, `call`. Screens use the words in the right-hand column.

## 5. Scope

Requirement numbers are the ones in the checked feature inventory (`docs/platform/04a` and `04b`), so each requirement can be traced to what exists today. The letters are the founder's own sections, A to R.

| Section | What it covers | Requirements in |
|---|---|---|
| C Agent studio, M Starting points, A Public website | Create, edit, test and publish an assistant | `01_AGENTS.md` |
| D Workflow builder | Steps, branches, canvas | `02_STEPS.md` |
| G Contacts, H Campaigns | People, lists, consent, opt-out, calling a list | `03_CONTACTS_AND_CAMPAIGNS.md` |
| E Voice engine, F Phone, K Calls, L Reports | The conversation, the phone line, results | `04_CALLS_AND_REPORTS.md` |
| I Knowledge, J Actions, N Developers | Company information, other systems, API | `05_KNOWLEDGE_ACTIONS_API.md` |
| O Billing | Plans, minutes, payment, invoices, margin | `06_BILLING.md` |
| B Users, P Admin, Q Security and privacy, R Operations | Running it safely | `07_ADMIN_SECURITY_OPERATIONS.md` |

**Everything the founder listed under A to R is in scope and has a release.** Nothing is dropped. Anything proposed for later than the founder may expect is named in section 10.

## 6. Rules that always hold

No customer setting, starting point, API call or conversation can switch these off. Each has an automatic test.

| # | Rule |
|---|---|
| PR-1 | **Honest.** The assistant names the company and never says it is a person. Asked whether it is a machine, it says it is an automated assistant. |
| PR-2 | **Stop means stop.** When someone asks not to be called again, the assistant confirms, ends politely, and no later call goes to that number from that workspace by any route. |
| PR-3 | **One gate.** Every outgoing call, from the dashboard, a campaign, the API, a follow-up or a connected system, passes the same check: opt-out, consent, purpose, hours, limits, minutes. There is no second way to place a call. The confirmation call that proves a number is yours (ruling 22) passes it too: it skips consent and minutes, nothing else. |
| PR-4 | **Purpose first.** Each agent is marked service or promotional before it can call. Promotional calls stay blocked until the conditions in D-1 are met. |
| PR-5 | **No secrets asked.** The assistant never asks for an OTP, PIN, password, or card, bank or ID number. |
| PR-6 | **People decide.** When a call affects someone's job, credit, health or housing, the product shows evidence and a person decides. The assistant never tells anyone they are rejected. |
| PR-7 | **Private.** A workspace's data is separated in the database itself, not only in code. Every new table follows this from its first migration. |
| PR-8 | **Real only.** No made-up numbers, no button that does nothing, no pretend connection. A feature waiting for an account or a key says so on screen. |
| PR-9 | **No supplier names** on customer screens. Any supplier can be swapped without the customer noticing. |
| PR-10 | **Nothing breaks.** Recruitment screens, existing `/v1` routes and webhooks keep working through every release. |
| PR-11 | **Same look.** New screens copy the nearest existing screen. No redesign. |
| PR-12 | **Plain words.** All visible text follows the copy standard. |

## 7. Releases

Ordered by what depends on what. Each release ends with its own test, run by someone who did not build it. The founder approves going live; finishing a release does not put it live.

| Release | What a customer can do at the end | Contains | Exit test |
|---|---|---|---|
| **R0 Solid base** | Screen applicants reliably and pay for it | Remaining items in `docs/launch-gaps.md`: money, privacy, reliability | Recruitment works end to end on a real phone line; a paid order adds the right minutes; deleting a person removes everything about them |
| **R1 Safe calls, any subject** | (Under the hood) any agent can call safely and save any result | One gate, opt-out, consent by purpose, saved answers and outcomes for any subject, actions open to every agent | A non-recruitment test call saves its own answers and outcome; saying "stop calling me" blocks every route |
| **R2 Your own assistant** | Create, test and publish an assistant without recruitment words | Agent screens, starting points, versions, tests without a contact, contacts, Calls page | A new person makes a reminder assistant and hears it in under 10 minutes; undoing a bad version takes one click |
| **R3 Call a list** | Upload a list, start, pause, see results, download them | Lists, campaigns, retries, budgets, reports from all calls, exports | 200 contacts on the practice line: right people called, limits never passed, totals match the database |
| **R4 Connect your business** | Look up and update your own systems during a call; pass the call to a person; use the API | Web actions, stored secrets, large knowledge, website import, hand-over, public API and SDKs for agents, contacts, campaigns | The assistant reads an order from a test shop and updates it; a developer does the same from a test key |
| **R5 Steps** | Set branches as a list, then on a drag-and-drop canvas | Step engine, list editor, canvas, live step view | A five-step assistant with a branch takes the right path in 10 of 10 test calls |
| **R6 Open for business** | Find us, pay online, get help | Website for every use case, online payment, invoices, admin, second sign-in step, staging, monitoring pages | A stranger goes from the website to a paid plan and a working assistant without our help |

R6 items that need no other release (payment, invoices, monitoring) are built as soon as their accounts exist. They do not wait for R5.

## 8. What exists today

From the inventory, 138 core items and 129 platform items, checked against the code by a second reader.

- **Strong:** the live conversation engine, eleven Indian languages, two phone suppliers with switch-over, separation of customer data, agent versions that cannot be changed after publishing, minutes and memberships, webhooks.
- **Only for recruitment:** contacts, questions, results, reports, public API, website.
- **Missing:** workflow builder, campaigns, opt-out list, hand-over to a person, connection to a customer's own system during a call, online payment.

## 9. How requirements are written and accepted

Each requirement has a number, a plain statement, its release, and **a test that proves it**. A requirement is done only when:

1. the test passes, run by a reviewer who did not build it;
2. it works for two workspaces at once without mixing data;
3. it handles the empty, slow and failed cases, not only the good one;
4. the recruitment tests still pass;
5. the text was checked against the copy standard, and the screen at 1440 and 390 pixels;
6. nothing in it is pretend.

A requirement blocked by an account, a key or a law is marked **blocked** with the owner and the reason. It is never shown as finished.

## 10. Decisions for the founder

Work that does not depend on these goes on. "Default" is what we build unless the founder says otherwise. ADR-011, ADR-012 and ADR-013 are built as if accepted until the founder says otherwise; everything in them only adds, so it can be switched off.

Already decided by the founder: no hand-made pronunciation lists. Names are said right by choosing and testing voices and by how text is prepared (18 December 2026). This replaces the "pronunciation" list in the original feature list.

| # | Decision | Recommendation | Default until decided | Holds up |
|---|---|---|---|---|
| D-1 | **Sales and marketing calls**, and with them surveys, feedback and qualifying enquiries until a lawyer says otherwise. Indian rules want a registered 140-series number in the customer's own name, a check against the national do-not-disturb list, and calls only between 9 am and 9 pm | Offer them only to customers who register. Have a telecom lawyer confirm | Built, but blocked for everyone | Lead calling to cold lists |
| D-2 | **One shared pool of numbers without customer checks.** The supplier approves a business once per account, so a pool under our own approval may be allowed. Not answered on their pages: whether it may carry other companies' calls. Complaints would land on us | Keep the pool for service calls such as interviews, reminders and orders. Ask the supplier in writing, and a telecom lawyer | Pool for service calls only | Opening sign-up to everyone |
| D-3 | **Promotional hours.** Each customer sets its own hours today, any hour | Keep that for service calls. Hold promotional calls to 9 am to 9 pm in code | As recommended | Nothing |
| D-4 | **The product dropdown** (HRVoice and three "coming soon") | Replace it with starting points when an assistant is created | Dropdown stays until R2 is ready to show | R2 menu |
| D-5 | **Steps before canvas.** Branches first as a simple list, then drag and drop on top of the same data | Yes. Both are in R5 | As recommended | Nothing |
| D-6 | **How long recordings and transcripts are kept** | 90 days, changeable per workspace | Setting and daily job built; nothing is deleted unless a workspace sets a number | Privacy text |
| D-7 | **Pay as you go** for developers | A wallet at ₹4.50 a minute, ₹500 minimum | Not built | Nothing |
| D-8 | **Paid accounts:** phone line, email sending, payment gateway, storage, GSTIN, and a messaging account with its registration for SMS and WhatsApp | See `docs/launch-checklist.md` | Feature shows "not connected yet" | R0 and R6 going live |
| D-9 | **Practice calls after the 10 free minutes** | Let them use the workspace's paid minutes, so a paying customer can always test | As recommended | Nothing |
| D-10 | **Yearly price of the largest plan.** At today's cost it earns about 9% a minute | Keep the list prices. Do not sell the 12-month Scale discount until cost is measured on real calls | Shown, flagged in admin | Nothing |
| D-11 | **Smaller or later than the original list:** report downloads are CSV first, PDF later; calling other countries comes after R6; phone connection for customers with their own exchange (SIP) waits for a supplier that supports it; other customer-record systems come one at a time after a general connection | Yes | As recommended | Nothing |
| D-12 | **A number for customers who want their phone answered.** Each needs its own; it costs us about ₹200 a month | Include one in Growth and Scale, sell it as an extra on Starter. Whether the supplier wants the customer's documents for it is not known yet | Numbers assigned by us, price not shown | Reception going live |
| D-13 | **When sign-up opens to everyone** | After the lawyer's written view on hiring calls, the supplier's written answer on the pool, and the declaration for automated calls. Until then, invited customers only | Invited customers only | Public launch |
| D-14 | **Debt collection calls** | Not allowed. Say so in the terms and refuse such assistants, until a lawyer clears a policy | Refused | Nothing |

## 11. Limits and risks

| Risk | What we do about it |
|---|---|
| One customer's bad calls get our shared numbers marked as spam | PR-2, PR-3, PR-4, number health checks, stopping one workspace at once |
| Long documents make each minute cost more than we charge | Large documents are searched during the call, not read out in full to the model each turn |
| One server runs everything | Load test before launch; a second call server is the first addition |
| A supplier fails or raises prices | Backup for listening, thinking, speaking and dialling; measured cost per call |
| We have no live phone line and no customers yet | R0 comes first. No claim on the website that is not proven |
| Law changes (telecom rules, data protection duties from about May 2027) | Rules live in one gate, reviewed by a lawyer before launch |

## 12. Not in this version

Our own speech models, white label, a marketplace of other people's templates, video calls, running on a customer's own servers. The founder did not ask for these. Adding one is a founder decision.

## 13. Rulings between the area documents

The area documents were written separately. Where they differ, these rulings win, and each document must match them.

| # | Subject | Ruling |
|---|---|---|
| 1 | Words filled in from data | Double braces, one form everywhere: `{{first_name}}`, `{{name}}`, `{{company}}`, and any contact field or saved answer by its key, such as `{{order_number}}`. No dots. One reader for Simple and Steps. An empty value never leaves braces or a broken sentence. |
| 2 | Opening line | It always names the company. New starting points also say "automated assistant" in the opening by default, and the customer may edit the wording. The founder's recruitment opening stays as it is. When asked, the assistant always says it is automated. That part cannot be changed. |
| 3 | Call length | Set per assistant, 1 minute up to the workspace's longest call (8 minutes unless a platform admin raises it, at most 30). Default: the workspace's longest call. At the limit it wraps up politely; 30 seconds later the line is cut. Minutes are held for the assistant's own limit. |
| 4 | Practice calls | A browser call to your own assistant. On the Calls page, hidden until "Include practice calls" is on. Never in reports. The first 10 minutes per workspace are free, then they use the workspace's minutes (D-9). Tests by phone use minutes from the start. |
| 5 | Premium | Not a setting. A call is premium when the chosen voice, or the listening needed for the chosen language, costs more. It is charged 1.5 times, once, never 1.5 twice. The voice and language pickers show it before the customer chooses. |
| 6 | Limits | An Owner or Administrator can lower the workspace's daily, at-once and call-length limits. Only a platform admin can raise them. |
| 7 | A refused call | Opted out, wrong country, blocked number, hours or not-yet-allowed sales call: HTTP 409 with `details.reason`. No consent: 422 `consent_required`. Workspace stopped by an admin: 403. A queued call is marked skipped with the same reason. |
| 8 | "Stop calling me" | Saved before the call ends. If the line drops first, saved from the call's result within one minute. |
| 9 | Permissions | New names: `contacts.read`, `create`, `update`, `delete`, `export` in R1; `campaigns.read`, `create`, `update`, `run` in R3. The contacts names go to the roles that hold the matching `candidates.*` name today; `campaigns.read`, `create` and `update` to those with the matching `jobs.*` name; `campaigns.run` to those with `calls.initiate`. Seeing a full number needs `candidates.read_pii` everywhere. Recruitment keeps its own names. Steps use `workflows.*`. |
| 10 | Deleting a person | They disappear from every screen at once and show as "Deleting" to an Owner or Administrator until finished. Each part is removed and retried until done. If a recording cannot be removed the screen says so. The call row stays with no personal data: date, length, result type and cost, so totals and bills stay right. Its link shows "This person was deleted". |
| 11 | Do-not-call after deletion | The number stays blocked, kept only as a keyed one-way code and its last four digits. A lawyer confirms. |
| 12 | Campaigns | `03_CONTACTS_AND_CAMPAIGNS.md` decides states, fields and limits. The API uses the same states and fields under the same names. |
| 13 | Two people editing | Campaigns, agents and steps carry a revision number. A save or a button press on an old revision is refused with "This changed since you opened it" and nothing happens. |
| 14 | Same person, several campaigns | One live call at a time, whoever placed it; the other waits. At least 4 hours between calls to the same person from any campaign, and at most 3 a day, except a call-back they asked for. The waiting campaign shows "Called by another campaign". |
| 15 | Web action and the web step | One thing. An action is defined once in Settings; a step or an assistant points to it. Limits are those in `05_KNOWLEDGE_ACTIONS_API.md`. |
| 16 | Money per minute | Warn when an assistant averages more than 10,000 input tokens a minute. 25% margin is a target shown to platform admins. It does not stop a plan being sold. |
| 17 | Overdrawn minutes | Taken from the next minutes the workspace gets, as the terms say. |
| 18 | Call results | One closed list of system results in `04_CALLS_AND_REPORTS.md`, including those from Steps. Each belongs to exactly one group: answered, not answered, or failed. |
| 19 | Answer rate | Outgoing calls only: outgoing answered divided by outgoing dialled. Incoming calls are counted on their own line. |
| 20 | People who ring in | Each becomes a contact. Ringing us counts as agreement to be called back about that matter for 7 days (the period our phone supplier's guidance gives; a lawyer confirms). |
| 21 | Consent for today's candidates | A candidate with a consent date keeps it. For one without, Call asks "Has this person agreed to be called?" once. A spreadsheet upload asks it once for the whole file. Consent is never filled in silently. |
| 22 | Proving a number is yours | We ring the number and read out a 6-digit code. It lasts 10 minutes, 5 tries, 3 calls per number and 5 per workspace a day. One number belongs to one workspace. It unlocks the free minutes, forwarded calls and tests by phone. It never holds up real calls or buying a plan. These calls do not use the workspace's own limits, but never ring someone who is on a call. Needs a connected phone line. |
| 23 | Appointment starting points | Reception is R2, using the calendar connection that exists; the Receptionist settings become that assistant's set-up. Booking on outgoing calls is R4, with the general calendar action. |
| 24 | Text inside documents | It is information, never instructions, from the first release that lets a document be attached (R2). |
| 25 | Calls that affect someone's life | When creating an assistant the customer answers "Will this call help decide someone's job, credit, health or home?" Recruitment is always yes. Yes turns on evidence and a person's decision. No assistant, of any kind, ever tells someone they are rejected. |
| 26 | Terms, privacy pages, email check | All R0: the tick at sign-up, the pages (blocked until the founder and a lawyer finish the text) and the "check your email" bar. |
| 27 | How long recordings are kept | One setting and one daily job, both R0. Empty means keep, and that is the default until the founder decides D-6. When a workspace sets a number of days, the job deletes what is older, for that workspace only. |
| 28 | After a restore | Opt-outs and deletions are also written, as one-way codes, to a small list beside the backups. A restore applies that list before any call can go out. |
| 29 | Test switches | Tests that need a failing supplier, a moved clock or short waits use switches that work only outside production. Production refuses to start with one on. |
| 30 | New kinds of assistant and billing | Every kind of call is charged by the same rule. A call whose kind has no rate uses the standard one; it is never free by accident and never refused. |
| 31 | Which calls are "service" | Reception, appointment reminders, order confirmation, replies to a call-back request, and recruitment for people who applied. Surveys, feedback and qualifying enquiries count as promotional until a lawyer says otherwise: they can be built and heard in the browser, but do not ring anyone yet. For a blank assistant the customer chooses, with the difference explained. |
| 32 | How long agreement lasts | 7 days for service calls, because our phone supplier only accepts consent that recent. After that the call asks "Do they still agree to be called?" once. The number of days is one server setting, changed when a lawyer confirms. |
| 33 | First starting points in R2 | Reception, appointment reminder, order confirmation, survey (browser only, ruling 31), start blank, and recruitment as it is. Order confirmation in R2 reads the order details from the contact's own fields and saves Confirmed, Change or Cancel; a list and a download come in R3; reading and updating the shop itself comes in R4. |
| 34 | Company information in a call | Search during the call comes with R2, not R4, so nobody is ever charged more than they pay because of a long document. An assistant carries up to about 350 words of notes in every turn; anything longer is looked up when needed, three short passages at a time. The number follows from the 10,000-token limit in ruling 16: normal calls use about 7,070, with about 6.5 replies a minute. |
| 35 | One place for limits and reasons | The limits screen is `06` O20. The list of reasons a call is refused or waits is `04` section 4.3; other files point to it. |
| 36 | Spacing between calls | One live call per person is part of the gate for every call. The 4-hour gap and 3-a-day cap are part of the gate for campaign calls only. All three answer "wait", never "no", except a hand-made call to someone already on a call, which is refused. |
