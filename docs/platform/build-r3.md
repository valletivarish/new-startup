# Build plan: R3 "Call a whole list, and see what came of it"

23 Dec 2026. Starts when R2 has passed its browser review. Requirements: `BRD's/14_PLATFORM/` rows marked R3. This file only fixes who builds what, the tables and routes both sides code against, and how it is checked. If it differs from a BRD row, the BRD wins, and the builder says so in the report.

## What a customer can do at the end

Pick an assistant and a list, see how many people will be called and why the others will not, press Start, and watch it work through the list inside their hours, limits and minutes. Pause it, resume it, cancel it, try the unanswered ones again. Then read reports that count every call, and download them.

## Choices made here

| Choice | Why |
|---|---|
| A campaign places calls only by adding rows to `call_requests` | The queue, the gate (ADR-013), hours, limits, minutes and crash recovery exist and are tested. A second way to dial is a second way to get it wrong |
| People are copied into `campaign_people` at Start | The count the customer agreed to is the count that is called. Lists can change afterwards without surprises |
| The database is the only clock and the only counter | A restart carries on from the rows. No list of who is next is kept in memory |
| Screens ask again every 4 seconds while a campaign runs | "Within 5 seconds" (H11) without a new live channel |
| One set of counting rules, in SQL, shared by Calls, Reports and campaign pages | Three pages that count differently is how trust is lost |
| Promotional campaigns can be built and stay blocked | Decision D-1 is the founder's and a lawyer's |
| Campaign calls to real phones wait for a calling line | Until then a campaign says "Practice: calls go only to the practice line" (H18), and is tested on the fake phone line |

## Who builds what

Each builder owns its files. Shared files (`app.module.ts`, `tokens.more.ts`, `lib/api.ts`, `nav.ts`) get small additions only, re-read right before the edit.

| Builder | Rows | Files | Migration |
|---|---|---|---|
| (done first, by the lead) | tables, permissions | `packages/db/drizzle/0063_campaigns.sql`, `packages/db/src/schema/campaigns.ts`, `packages/permissions` | 0063 |
| campaigns | H1 to H6 (states and settings), H3, H15, H17, H18, H19, H21, G8 rule (a list in use cannot be deleted) | `apps/api/src/campaigns/{campaigns.service,preview,checks,estimate,campaigns.controller,states}.ts` | none |
| runner | H0, H4 (details in the call), H5 (scheduled start), H7 to H10, H12, H16, F12, F16, switches T1, T4, T7, T9 | `apps/api/src/campaigns/{runner,person-claim,retries}.ts`, small parts of `integrations/call-requests.service.ts`, `call-limits.ts`, `calls/agent-calls.service.ts`, `telephony/numbers.ts` | none unless it proves one is needed |
| reports | L1 to L7, L10 to L12, K3, K11, H11 and H13 numbers, M2, M3 | `apps/api/src/reports/**`, `calls/calls-list*`, `calls/reviews*`, `agents/configuration.ts` (goal), `agents/starting-points.ts` | 0064, done |
| exports | G13, K13, H14, L12 file | `apps/api/src/exports/**`, `privacy/**` reuse | 0064, done |
| screens A | Campaigns list, create and edit, preview, checks, progress, people, history | `apps/web/app/campaigns/**`, `apps/web/components/campaigns/**`, `nav.ts` | |
| screens B | Reports for every call, campaign report tab, Calls additions (search, review, needs a person, download), Contacts download, goal in Set up | `apps/web/app/reports/**`, `components/analytics/**`, `components/calls/**`, `components/contacts/**`, `components/assistants/**` | |

The four server builders run together. The two screen builders start when the routes exist.

## In place already (23 Dec)

Migrations 0063 (campaigns, campaign_lists, campaign_people, campaign_history, `campaign_id` on call_requests and voice_sessions, `campaigns_running()`, the four `campaigns.*` permissions) and 0064 (call_reviews, data_exports, contact_events), their drizzle schema, the permission lists and the permission matrix. They are applied on the local database. Nobody edits these two files. If a further change is truly needed: runner 0065, reports 0066, exports 0067, campaigns 0068.

## What the four server builders call of each other

Written here so all four can start together. Keep the names; add arguments only at the end.

| Function | File | Owner | Used by |
|---|---|---|---|
| `changeState(tx, { organizationId, campaignId, to, by: { userId } or 'system', revision?, reason? })` locks the row, compares the revision, applies 4.3, raises the revision, writes `campaign_history` and the activity log; returns `{ already: true }` or `{ campaign }`; throws 409 `stale_revision` | `campaigns/states.ts` | campaigns | runner |
| `previewPeople(tx, campaign, now)` gives `{ contactId, reason: code or null }[]` in calling order; every person of the chosen lists once per copy, so the reasons add up | `campaigns/preview.ts` | campaigns | runner (Start), exports |
| `runChecks(tx, campaign, now)` gives `{ ok, checks }` | `campaigns/checks.ts` | campaigns | runner |
| `reasonLabel(code)` plain words for every skip, failure and pause reason | `campaigns/labels.ts` | campaigns | all |
| `retryPeople(tx, campaign, reasons, by)` gives how many people got one more try | `campaigns/retries.ts` | runner | campaigns |
| `CampaignRunner { tick(now?), nudge(organizationId, campaignId) }`, created once in `app.module.ts` | `campaigns/runner.ts` | runner | campaigns (after Start, Resume, Retry, Cancel) |
| `waiting(tx, campaign, now)` gives `{ nextCallAt, waitingText, limitedByWorkspace }` from the runner's own rules | `campaigns/runner.ts` | runner | campaigns |
| `callCounts(tx, filter)` with `filter = { organizationId, from?, to?, tz?, agentId?, agentVersionId?, campaignId?, jobId? }` gives the numbers of `GET /reports/calls` | `reports/counts.ts` | reports | campaigns (`/campaigns/:id/report`), exports |
| `callsWhere(filter)` the one SQL condition the Calls list, its count and the download share | `calls/calls-list.ts` | reports | exports |

Also in R3, left over from R2:

| Item | Owner |
|---|---|
| Deleting a contact list that a campaign uses (Draft to Paused) is refused, naming the campaign | campaigns |
| Taking a number off the do-not-call list writes `contact_events` for each contact with that number, and the person's History shows it | exports |
| `GET /calls/choices`: every result the filter can offer, the assistants' own results included, with their labels | reports |

## How a campaign runs

1. **Start** (`POST /campaigns/:id/start`): one transaction locks the campaign row, checks the revision and the state, runs the checks (H18), works out the preview again (H3), compares it with the number the person confirmed, saves the published version and copies the people: "will be called" as `waiting` with a position, everyone else as `skipped` with the reason.
2. **Runner**: every 15 seconds in the API process, and at once after Start, Resume and the end of a campaign call. It asks `campaigns_running(now)` for ids, then per campaign takes a lock on its row (`for update skip locked`), so two processes never serve one campaign together.
   - Scheduled and due: run the checks. Pass: running. Fail: paused, `checks_failed`, email.
   - Past its end date: people left become `skipped` / `end_date`; finished.
   - Outside its days or hours, at its daily number, or no free slot: do nothing. The page works out why from the same rules.
   - Otherwise: free slots = own limit less its live and in-flight calls, and never more than the free workspace slots. Take that many people (`retry` that is due first, then `waiting` by position), mark them `calling`, insert the call requests, all in one transaction. The unique index on a person's open request makes a second insert impossible.
   - Nobody left waiting, calling or to retry: finished.
3. **Dial**: `place()` asks the gate as always, plus: the campaign is still running (else hold), the person is on no other call, at least 4 hours since the last campaign call and at most 3 campaign calls today (ruling 14). Each of these answers "wait until", never a refusal, and uses no try. The person claim is made under the same lock as the limits.
4. **End of the call**: the person becomes `done`, `retry` with a time, `no_connect` when tries are used up, or `skipped` (opted out). Waits are the ones single calls use (`follow-ups.ts`), exported and shared, not copied. A campaign call never also creates a single follow-up.
5. **Pauses by the system** (4.3): out of minutes, budget, assistant paused or archived, workspace blocked, line disconnected, 5 system errors in a row. One email to the person who started it.

## Routes

Signed-in, workspace-scoped, permission from BRD 03 section 4.8. Lists return `{ items, total, nextCursor }`. Every action that changes a campaign sends `revision`; a stale one gets 409 `stale_revision` with `details: { changedByName, changedAt }`. An action that asks for the state it is already in answers 200 `{ already: true }`.

| Route | Body | Answer |
|---|---|---|
| `GET /campaigns` query `state, cursor, limit` | | `{ items: [Campaign] , total, nextCursor }` |
| `POST /campaigns` | `{ name, agentId, listIds, leaveOutListIds?, details?, startsAt?, endsAt?, days?, startHour?, endHour?, callsAtOnce?, callsPerDay?, extraTries?, budgetMinutes?, callingNumberId? }` | Campaign |
| `GET /campaigns/:id` | | Campaign |
| `PATCH /campaigns/:id` | `{ revision, ...any setting }`; only what the state allows (4.3) | Campaign |
| `DELETE /campaigns/:id` | draft only | 204 |
| `GET /campaigns/:id/preview` | | `{ at, people, willCall, reasons: [{ code, label, count }] }`; counts add up to `people` |
| `GET /campaigns/:id/preview/people` query `reason, cursor`; `.csv` for the file | | people of one reason |
| `GET /campaigns/:id/checks` | | `{ ok, checks: [{ code, ok, message, fix: { label, href } or null }] }` |
| `GET /campaigns/:id/estimate` | | `{ people, minMinutes or null, maxMinutes, minRupees or null, maxRupees or null, hasHistory, minutesLeft, enoughMinutes }` |
| `POST /campaigns/:id/start` | `{ revision, willCall }` (the number they saw); `{ at }` to schedule | Campaign, or 409 `count_changed` with `details: { willCall }`, or 422 `checks_failed` with the checks |
| `POST /campaigns/:id/unschedule`, `/pause`, `/cancel` | `{ revision }` | Campaign |
| `POST /campaigns/:id/resume` | `{ revision, useLatestVersion?: true }` | Campaign |
| `POST /campaigns/:id/retry` | `{ revision, reasons: [code] }` | `{ campaign, people }` |
| `POST /campaigns/:id/duplicate` | | the new draft |
| `GET /campaigns/:id/people` query `state, reason, cursor` | | `{ contactId, name, phone (masked without read_pii), state, reason, reasonLabel, tries, nextAt, lastCallId, lastResult }` |
| `GET /campaigns/:id/history` | | `{ items: [{ at, who, event, field, oldValue, newValue, reason }] }` |
| `GET /campaigns/:id/report` | | the campaign's own numbers (H13, L6), from the same counting code as Reports |

`Campaign` = `{ id, name, state, pauseReason, pauseText, revision, assistant: { id, name, versionNumber, latestVersionNumber, status }, purpose, lists: [{ id, name, count }], leaveOut: [...], details, startsAt, endsAt, days, startHour, endHour, callsAtOnce, callsPerDay, extraTries, budgetMinutes, callingNumber, practice, createdAt, createdByName, startedAt, finishedAt, counts: { people, waiting, calling, retry, done, noConnect, skipped }, percentDone, minutesUsed, nextCallAt, waitingText, minutesLeftEstimate or null, limitedByWorkspace or null, editable: [setting names], actions: [action names] }`. The server decides `editable` and `actions` so the screens hold no rules.

**Reports and calls**

| Route | Answer |
|---|---|
| `GET /reports/calls` query `from, to, tz, assistantId, campaignId, jobId` | `{ calls, incoming, dialled, answered, answerRate, noAnswer, busy, voicemail, failed, completed, completionRate, averageSeconds, medianSeconds, shortestSeconds, longestSeconds, results: [{ code, label, count }], goal: { label, count, rate } or null, minutesCharged, rupees, byDay: [{ day, dialled, answered, incoming }] }` |
| `GET /reports/assistants` same query | one line per assistant with the same numbers |
| `GET /reports/assistants/:id/versions` query `a, b` | the same numbers for two versions |
| `GET /reports/calls.csv` | the numbers on the screen |
| `GET /calls` adds `q` (needs `calls.read_transcript`, otherwise answers no results), `campaignId`, `needsPerson=1`, `flagged=1`, `assigneeId` | |
| `PUT /calls/:id/review` | `{ flagged?, note?, assigneeUserId?, reviewed? }` (`calls.read`) |
| `POST /exports` | `{ kind: 'contacts' or 'calls' or 'campaign', filter or ids or listId or campaignId, transcripts?: true, recordings?: true }` gives `{ id, status }`; small ones are ready at once |
| `GET /exports/:id`, `GET /exports/:id/file` | status, rows, `expiresAt` (24 hours); the file, only for a person who may export |

**Goal**: `AgentConfiguration.goalOutcome`: one of the assistant's result codes, or null. Publish check: the code must exist.

## How it is checked

1. The fake phone line places the calls. Nothing rings and no voice supplier is used: the runner tests inject a dial that answers, rings out or fails as told.
2. Reviewers who built none of it: **runner** (100 people, 2 at once, restart in the middle, two campaigns sharing people, double presses, clock moves), **money, privacy and separation**, **screens** in a real browser at 1440 and 390 px in light and dark, opening every page with real rows in it. R2 showed that unit tests and code reading miss what a person sees in the first minute.
3. Findings go to a separate fixer, then the same reviewer checks again. Up to four rounds.
4. The recruitment tests and the stored-prompt test pass unchanged.
5. Exit test: a new workspace makes an assistant, uploads 200 people, and calls them on the practice line; every number on the campaign page equals a database count.

## Where it stands (23 Dec 2026, 9:45 am): built and checked, not committed, not live

| Part | State |
|---|---|
| Server | Campaigns, runner, reports, exports, migrations 0063 to 0065. Three rounds with two independent reviewers. API suite 1,877 passed |
| Screens | Campaigns, Reports, Calls, downloads. Four rounds with three independent reviewers in a real browser (48, 25, 14, then 11 findings); the last 11, and what the test writer noted, fixed by the lead. Every screen looked at by the lead at 1440 and 390. Web suite 692 passed |
| Exit test | 200 people: 287 calls, finished by itself, 15 of 15 numbers on Progress, Results, Reports, Calls and the download equal the database |
| Browser suite | 122 passed, 1 out-of-date wording fixed, then `14` and `15` passed 15 of 15. 11 tests need the real voice service (`UI_PROVIDERS=1`, spends quota) and were skipped |
| Budget rule | A campaign waits while the calls on the line hold the rest of its budget, and pauses only when the minutes used reach it (BRD 03 H16, 4.7) |
| Cost (minutes charged, rupees) | Only for `usage.read` or `billing.read`, everywhere, from `authz/cost.ts` |
| Left | One practice campaign on the real voice service (needs voice credit, 2 January). Real calls need a calling line |

**What the exit test found.** The queue started one call every two seconds for the whole platform (30 a minute, all companies together); it now takes five a second, and results and webhooks are worked through five at a time. Measured with five companies at once: 204 calls in one minute, shared evenly. A practice call whose result was lost held its place in a campaign for ever; the stuck-call sweep now ends it after 12 minutes, with or without a phone line connected.

**The review copy.** `scratchpad/r3stack.mjs` starts the app on ports 3031 and 3032 with its own database `platform_r3` and `apps/web/e2e/fake-voice.mjs` in place of the voice service, so campaigns run in seconds and cost nothing. `pnpm test:ui` uses the same stand-in unless `UI_PROVIDERS=1`. How the call ends comes from the last word of the person's name (Voicemail, Later, Stop, Quiet, Error).

## Not in R3

Web actions and passing a call to a person (R4), steps (R5), website pages (R6), recurring campaigns, adding people after Start, calls outside India. Real calls to a list wait for a calling line; promotional ones for D-1.
