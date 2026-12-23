# 07 Customer journeys, navigation and words

Author: UI/UX designer. Date: 22 Dec 2026. Reads docs/platform/04a and 04b, and the app as it is in `apps/web`. Nothing was run; screens are judged from code. The look stays as it is: every new screen below copies a named existing one.

## The short version

- Today only a hiring manager can get from first visit to a repeatable result. The other five hit a wall in one of two places: the first page they see talks about job applicants, and the app has nowhere to make anything except a "Job".
- The one change that unlocks most journeys is to make the **agent** a thing the customer sees and owns (04a C0). Everything in this file assumes that. The Job pages become the first kind of agent page, not a separate product.
- A new person gets to a first test call in under 10 minutes with five steps: pick a starting point, say what it should do, pick a voice, hear it, add people.
- Branching starts as a plain "If they say X, then Y" list. A canvas comes later and is optional.
- 17 dead ends are listed at the end. Four are trust problems (opt-out, do-not-disturb) that must be fixed before a sales manager is let in.

Status words used in the tables:

| Word | Meaning |
|---|---|
| Exists | Screen works today for this person |
| Reword | Screen exists, its words or labels say hiring |
| Copy | New screen, built by copying the named one |
| No screen | Needs a new screen and has no close sibling; flagged |

---

## 1. Six journeys

Each journey is: who, what they want, the steps, and the "repeatable result" (the moment they can run it again without us).

### 1.1 HR manager (as today)

Wants: screen applicants without phoning each one. Repeatable result: a second job set up in minutes; results waiting each morning.

| # | Step | Screen today | Reuses | Status |
|---|---|---|---|---|
| 1 | Reads the page, signs up | `/` landing, `/login` register mode | Landing, AuthShell | Exists |
| 2 | Names the workspace | `components/layout/no-workspace.tsx` | same | Exists |
| 3 | Sees three steps | Jobs page, `GettingStarted` | `home/first-run.tsx` | Exists |
| 4 | Creates a job | `CreateJobDialog` on `/jobs` | same | Exists |
| 5 | Writes questions and requirements | `/jobs/[id]/setup` | `job-setup-view`, `RequirementsEditor`, `VoicePicker`, knowledge upload | Exists |
| 6 | Hears a test call in the browser | person row on People, `browser-call-panel` ("Talk to it yourself") | same | Exists, but needs a person first |
| 7 | Adds people | People tab, add menu (one, resume, spreadsheet, link, careers page, Zoho, API) | `features/sources` | Exists |
| 8 | Real calls need a calling number | `/settings/calling` | `CallingNumber` | Exists; Call buttons show "no line" until done |
| 9 | Reads answers, sorts Meets all / Needs a look / Doesn't meet | Review tab | `ReviewPanel`, fit chips | Exists |
| 10 | Decides, then does it again for the next job | Move forward / not moving forward; Create a job | stages in `use-case-definitions.ts` | Exists |

Gaps on this path: step 6 cannot be done before step 7 (04a A9, C20); the job needs a calling number before step 9 has anything real (launch gap "no-line").

### 1.2 Clinic owner who wants a receptionist

Wants: the phone answered, appointments booked, a message when it cannot help. Repeatable result: the first real caller is booked into the calendar without the owner touching anything.

| # | Step | Screen today | Reuses | Status |
|---|---|---|---|---|
| 1 | Reads a page about clinics | none: public site has only `/`, `/developers`, legal | Landing sections | **No screen** (A3). Copy `components/landing` |
| 2 | Signs up, names the clinic | `/login`, `no-workspace` | same | Exists |
| 3 | Picks "Answer my phone" as the starting point | none | Copy `CreateJobDialog` as a template picker | **Copy** |
| 4 | Writes opening hours, services, what to say | `settings/receptionist` text fields | `ReceptionistSection`, `SettingsCard` | Exists but unreachable (no menu entry) |
| 5 | Connects Google Calendar | `ReceptionistSection` connect, `connectMessage` | same | Exists, unreachable |
| 6 | Hears it in the browser | none for the receptionist | Copy `browser-call-panel` onto the agent page | **Copy** |
| 7 | Forwards the clinic number | `IncomingCalls` with forwarding codes, on `/settings/calling` | same | Exists. **Open:** forwarding needs a Nexstopp number of the customer's own; who buys it, what it costs (Rs 200 a month, 06) and whether it needs the customer's business documents is README decision 19 |
| 8 | Checks what happened | none: no list of incoming calls or bookings | Copy People list and `person-sheet` as a Calls list | **No screen** |
| 9 | Gets messages by email | email only (04b J6) | notifications | Exists, no screen |

Repeatable result needs 3, 6 and 8. Steps 4, 5 and 7 are built but live in three different Settings pages.

### 1.3 Sales manager with a list of enquiries

Wants: call every enquiry within the hour, sort the interested ones. Repeatable result: upload next week's list, get a ranked sheet back.

| # | Step | Screen today | Reuses | Status |
|---|---|---|---|---|
| 1 | Lands, signs up | landing is hiring | | **No screen** for sales (A3) |
| 2 | Picks "Call my leads" | none | template picker (see 1.2 step 3) | **Copy** |
| 3 | Writes the pitch, the qualifying questions, what counts as interested | job setup: questions and requirements | `RequirementsEditor`, relabelled | Reword |
| 4 | Uploads the list | spreadsheet import | `panels/import-csv.tsx`, `phone-import.ts` | Exists, hiring words |
| 5 | Confirms consent and calling hours | `CallingHours`, per-contact consent | `calling-hours.tsx` | Exists; **opt-out and do-not-disturb do nothing** (04a G11, 04b Q12) |
| 6 | Starts the run | Start calling on People tab | `job-board-view` next action | Reword; no named campaign (04a H) |
| 7 | Calls again to the ones who did not pick up | `CallAgain` setting (in progress) | `call-again.tsx` | In progress |
| 8 | Reads who is interested | Review tab lanes | `ReviewPanel` | Reword |
| 9 | Takes the results into their own tool | CSV export | none | **No screen** (K13); only webhook or API today |
| 10 | Uploads next week's list to the same agent | People import | same | Dead end: a contact is unique per job and phone, so a repeat number clashes (04a G0) |

Hard gate: this journey must not open until opt-out and a real do-not-disturb check exist. Telephony rules (doc 02) also say promotional calls need 140-series numbers, which conflicts with the shared no-KYC pool. Founder decision needed first.

### 1.4 Online shop confirming orders

Wants: ring every cash-on-delivery buyer, confirm address and order, flag cancellations. Repeatable result: each morning's orders are confirmed by noon.

| # | Step | Screen today | Reuses | Status |
|---|---|---|---|---|
| 1-2 | Sign up, pick "Confirm orders" | as 1.3 | template picker | **Copy** |
| 3 | Says what to confirm: items, amount, address; allowed answers: confirm, change address, cancel | none | questions editor plus an "answer must be one of" option | **Copy** `RequirementsEditor` |
| 4 | Uploads orders with their own columns (order number, items, amount) | import accepts name and phone only | `import-csv` | **No screen** for extra columns (04a C12) |
| 5 | Agent says the order details | none: values cannot be spoken yet | | Missing in engine (C12, J9) |
| 6 | Reads confirm / change / cancel per order | results table | Review list | **Copy** with an outcome column |
| 7 | Sends results to the shop's system | webhook `call.completed`, n8n, Power Automate | `settings/advanced` | Exists, no outcome field yet |

No end-to-end path today. The lowest-effort honest version is steps 3-6 on a CSV and a results export, and it needs in-call variables first.

### 1.5 Support lead

Wants: stop answering the same ten questions by phone, and hear about the cases a person must handle. Repeatable result: yesterday's calls summarised with a short "needs a person" list.

| # | Step | Screen today | Reuses | Status |
|---|---|---|---|---|
| 1-2 | Sign up, pick "Answer customer calls" | | template picker | **Copy** |
| 3 | Adds help articles, price lists, policies | `/settings/documents` | `knowledge-documents.tsx` | Exists; also per job in setup |
| 4 | Says when to pass to a person | none | "When to hand over" list in the agent page | **Copy** `RequirementsEditor` |
| 5 | Forwards the support number | `IncomingCalls` | same | Exists |
| 6 | Live hand-over to a person | none (04a E13, F6) | | **No screen**, no engine. Fallback: take a message |
| 7 | Daily list of calls that need a person | `NeedsYou` on Jobs, Review lane | `home/needs-you.tsx` | **Copy** |
| 8 | Reads what customers asked most | Reports | `reports/page.tsx` | **Reword** and extend; today it counts stages |

### 1.6 Developer using the API

Wants: place calls and read results from their own code. Repeatable result: a script or webhook that runs without them.

| # | Step | Screen today | Reuses | Status |
|---|---|---|---|---|
| 1 | Reads the docs | `/developers` (OpenAPI reference, SDKs, MCP) | same | Exists, jobs and candidates only |
| 2 | Signs up | `/login` | same | Exists |
| 3 | Makes a test key (`nx_test_`, fake line) | `/settings/advanced` ("Developers") | `components/settings/developers.tsx` | Exists |
| 4 | Creates an agent by API | none: `/v1` has job and candidate routes only | | **No screen**, no route |
| 5 | Starts a call, receives `call.completed` | `/v1` routes, webhook list and delivery log | same | Exists |
| 6 | Goes live: live key, calling number, minutes | `settings/billing`, `settings/calling` | same | Exists; payment is manual (04b O) |

The developer should be able to build the agent in the app and drive it by API, so step 4 only needs "call agent X" and "contact" routes, not agent editing.

---

## 2. Navigation for one platform

Today (from `nav.ts`): a product dropdown at the top, then Jobs, People, Reports, Settings. The three other products lead to `/products/[id]` and a "coming soon" page.

### Proposed sidebar

| Item | Replaces | Reuses | Note |
|---|---|---|---|
| Home | Jobs page as home | `jobs/page.tsx`: `NeedsYou`, `LiveCalls`, `GettingStarted`, calling-day strip | Same content, agent-wide |
| Agents | Jobs | `JobList`, `CreateJobDialog` | Hiring jobs appear here as agents of kind "Hiring", still called "jobs" inside |
| Contacts | People | `people-view.tsx` | The "job" filter becomes "agent" |
| Calls | nothing (`calls` is already in `APP_ROOTS` but has no page) | Copy `people-view` | One list of every call, in and out |
| Reports | Reports | `reports/page.tsx` | Add an agent filter beside the month and job selects |
| Settings | Settings | `sections.ts` | Add **Receptionist** or fold it into the agent |

### Product dropdown

- Recommendation: retire it. One platform has no products to switch between; the template is chosen when an agent is made. The three "coming soon" stubs are a dead end today.
- Keep the **workspace** switcher (account menu, `organizationsQueryKey`).
- Conflict to settle: the saved founder decision was "top dropdown switches products; later onboarding pick and admin enable/disable". If the founder wants it kept, show it only when the workspace has more than one product enabled, and make it a filter on Agents, never a different app.

### Jobs, People, Reports

- **Jobs**: stays as a word only inside the Hiring template, through `UseCaseDefinition.labels` (workItem Job, contact Candidate). That mechanism already exists; add one definition per template.
- **Agent page**: copy `JobTabs`. Hiring keeps Set up / People / Review. Others get Set up / Test / Contacts / Results. Same component, tab list per template. Old `/jobs/...` URLs redirect (`lib/redirects.ts` is the place).
- **People** becomes Contacts. A person can appear under several agents, so the list needs a column "Agent" and the sheet needs "Calls" (`person-sheet.tsx`).
- **Reports** stops counting the latest 50 calls in the browser (04b L1). Needs the server-side change before it can serve non-hiring agents.
- Permission names stay (`jobs.create`, `candidates.read`): rename in the UI only.

---

## 3. Building an agent in under ten minutes (non-technical)

One page, one column, same layout as `/jobs/[id]/setup`. Five steps with a visible "step 2 of 5". Copy the readiness line ("Next: ...") from `features/readiness` so the person always sees the one thing to do.

| Step | What they do | Reused screen | Target time |
|---|---|---|---|
| 1 Pick a start | Cards: answer my phone, call my leads, confirm orders, answer customer calls, screen job applicants, start blank | Copy `CreateJobDialog` plus `EmptyState` cards | 1 min |
| 2 Say what it should do | One box: "In your own words, what should the call do?" Then a short list of questions it must ask and things it must tell them. Starter text comes from the card | `RequirementsEditor`, `assistJobDescription` ("Sparkles" helper) | 3 min |
| 3 Pick a voice | Language, voice, speaking style, with a play button | `VoicePicker`, `default-voice.tsx` | 1 min |
| 4 Hear it | "Talk to it yourself" in the browser, then read the transcript | `browser-call-panel`, must stop needing a candidate (A9) | 2 min |
| 5 Add people or connect the phone | Spreadsheet or "forward my number" | `features/sources`, `IncomingCalls` | 3 min |

Rules for this page:

- Each template ships a finished example, so step 2 is editing, never writing from nothing.
- The person can leave step 5 and still keep a working test agent; real calls wait for a calling number.
- "Go live" is a button that checks hours, number, minutes left and consent, and names whichever one is missing (reuse `jobReadiness` and `callGate`).
- No flow diagram on this page.

## 4. How a more advanced person gets branching

1. Setup page gets a two-way switch, `Segmented`: **Simple** | **Steps**.
2. **Steps** is a vertical list, one row per step: what to say or ask, what to save, and "If the answer is ... then go to ...". This is the Question, Response, Condition and End nodes of 04a D2-D4, D10 shown as rows, in the style of the requirements list.
3. Each row can add: save an answer under a name, call a web address, look something up in company documents, hand over to a person, book a slot.
4. Plain checks before publishing: every path ends, no unused answer name (D12). Shown with the existing `Alert`.
5. Test panel from step 4 above shows which step the call is on and the saved answers as they appear (D13).
6. A drag-and-drop canvas (D1) is a later view of the same list; on a phone the list is the only view.
7. Dependency: none of this works until the flow is stored and run by the engine (D0) and in-call tools reach beyond the receptionist (04a/04b J1).

## 5. Words to use instead of jargon

Follows `.claude/skills/website-copy/SKILL.md`. HR-facing screens keep "HRVoice" for the AI and never say "agent". The wider platform needs a word for the thing the customer builds; recommend one and use it everywhere.

| Avoid | Use | Why |
|---|---|---|
| Agent (to HR) | HRVoice | Standing rule. On the platform: "assistant" for the thing they build |
| Workflow, flow, node | Steps | Plain |
| Orchestration, intelligence layer | (say what happens) | Skill rule 4 |
| Template | Starting point | |
| Variable, dynamic variable | Detail from your list, e.g. customer name | |
| Extraction | Answers it saves | |
| Webhook | Send results to your system | Keep "webhook" only on the developer page |
| API key, scope | API key (developers only); "Access" elsewhere | |
| Intent, utterance | What the caller wants | |
| Knowledge base | Your documents | `settings/documents` already uses "Company documents" |
| Handoff, transfer | Pass to a person | |
| Campaign | A run of calls | Only offer the word if one is a real object |
| Latency, TTS, STT | "How fast it answers", "voice" | Admin only |
| Inbound, outbound | Calls you get, calls you make | |
| Contacts/CRM | People you call | |
| Churn, DND | Do-not-call list | |
| Test mode | Practice | Developer page keeps `nx_test_` |

Buttons: say what happens ("Hear a test call", "Upload a spreadsheet", "Forward my number"), not "Get started" or "Continue".

---

## 6. Where today's journey dead-ends

Order: biggest first. Source is code read on 22 Dec unless stated.

| # | Dead end | Who hits it | Evidence | Fix |
|---|---|---|---|---|
| 1 | Receptionist settings page has no menu entry or link | Clinic owner | `app/settings/receptionist/page.tsx` is referenced by nothing else; not in `sections.ts` (launch-gaps `receptionist-unreachable`) | Add to the agent page or the Settings menu |
| 2 | Landing and title talk only about job applicants; no use-case pages | All but HR | `app/page.tsx` title; sitemap has 5 routes (04a A3) | Use-case pages copying `components/landing` |
| 3 | The only thing a new user can create is a "Job" | All but HR | `CreateJobDialog`, `GettingStarted` steps ("Create a job") | Template picker |
| 4 | Agent screens are for platform admins only | All | `nav.ts` `adminLinks` with `platform.admin` | Customer agent page |
| 5 | Product dropdown opens "coming soon" pages with a single button back | Anyone who clicks | `app/products/[id]/page.tsx` | Retire (see section 2) |
| 6 | `/calls` is a known app route with no page | Receptionist, support | `APP_ROOTS` in `nav.ts`; no `app/calls` | Calls list |
| 7 | No screen shows incoming calls, bookings or messages | Clinic, support | grep: "receptionist" appears only in settings code and `lib/api.ts` | Calls list |
| 8 | Test call needs a candidate, and so a job | Everyone testing | `browser-call-panel` inside a person row (04a A9, C20) | Test on the agent page |
| 9 | Sample job is a hiring demo | Non-HR new user | `features/sample` | Sample per template, or none |
| 10 | Real calls blocked until a calling number exists; the first-run step links to Settings | Everyone live | `callGate` "no-line"; `GettingStarted` | Put "connect a number" in step 5 of the builder |
| 11 | A person cannot be called again on the same agent under the same number | Sales, shop | unique per job and phone (04a G0) | Contact model fix |
| 12 | No extra columns on import, no spoken details | Shop | `import-csv` accepts name and phone (04a C12) | Contact fields |
| 13 | No opt-out and no real do-not-disturb; dashboard Call skips consent | Sales (and trust for all) | `integrations/dnd.ts` no-op; launch-gaps | Fix before sales opens |
| 14 | No live hand-over to a person | Support, clinic | none in `apps/voice` (04a E13) | Fallback "take a message" until built |
| 15 | Reports count latest 50 calls, no export, hiring only | Everyone | `reports/page.tsx` (04b L1, K13) | Server-side reports, CSV |
| 16 | API has no agent route; webhook only three events, all job-shaped | Developer | `v1-*.ts`, `events.ts` | Agent and contact routes |
| 17 | Payment is manual; only an admin marks an order paid | Everyone going live | `credits/payments.ts` (04b O) | Gateway |

Smaller: "Ask a workspace admin to do this" is the only message when permission is missing and it does not say who the admin is (`first-run.tsx`); Reports and People say "Candidates" for non-hiring contacts; the careers page panel and Zoho are hiring only.

## 7. Decisions needed from the founder

1. Retire the product dropdown, or keep it as a filter?
2. Is "Calls" one list for in and out, or two? (Recommended: one.)
3. Which two non-hiring templates open first? Recommended: Answer my phone (code is furthest on) and Call my leads (only after opt-out and do-not-disturb).
4. The single word for what customers build outside HR ("assistant" suggested).

## Not checked

- Screens were read in code, not run in a browser; layout and phone widths were not reviewed.
- Whether a sample job is created automatically for new workspaces.
- Whether `/calls` is linked from anywhere else (searched `apps/web` only).
