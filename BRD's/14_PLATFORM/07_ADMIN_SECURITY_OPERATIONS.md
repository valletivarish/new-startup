# Users, platform admin, security, privacy and operations: requirements

Version 1.0, 22 December 2026, part of the main BRD (`00_PLATFORM_BRD.md`). Covers inventory sections B, P, Q and R. Row numbers are the inventory numbers in `docs/platform/04a` and `04b`.

## 1. What this gives the customer

- A person can sign up, confirm their email, get back in after a forgotten password, and see where else they are signed in.
- A company owner can invite people, give each one the right level of access, and see who did what in the Activity page.
- One company's data is never visible to another company. This is enforced in the database, not only in code.
- Anyone can have their data deleted, and a company can leave and take nothing of anyone's with it. Opt-out and recording consent are respected on every call.
- Behind the scenes: we can see when something is wrong before a customer does, stop an abusive company at once, and restore from a backup we have actually tested.

## 2. How it works for them

**2.1 A new person joins**
1. They open Create account, enter name, email and password, and accept the terms.
2. They get a verification email. A banner stays on every page until they click the link.
3. They name their workspace and land on the first-run steps.
4. Until the email is verified they can hear a test call in the browser, but cannot start a real call or invite others.

**2.2 An owner invites a colleague**
1. Settings, Members, Invite. Enter email and pick an access level.
2. The colleague gets an email, opens the link, signs in or creates an account, and lands in the right workspace.
3. The owner can resend or cancel the invite until it is used. Every step is in Activity.

**2.3 Deleting a person**
1. On a person's page, an Owner or Administrator chooses Delete this person and everything about them.
2. A box lists what will go: details, calls, recordings, transcripts, summaries, answers, queued calls and copies sent to connected systems. It says this cannot be undone.
3. On confirm, the person disappears from every screen at once. An Owner or Administrator sees them marked "Deleting" until every part is gone, and each part is retried until done. If a recording cannot be removed, the screen says so. Nothing is shown as finished while some of it remains. Calls made with that person stay as rows with no personal data, so totals and bills do not change, and their link says "This person was deleted".

**2.4 Deleting a workspace**
1. Settings, General, Delete workspace. Only the Owner sees it.
2. The Owner types the workspace name. The box lists what goes and warns that paid minutes left are lost.
3. All of it is removed, including recording files. The Owner gets an email saying when it finished.

**2.5 Our own admin (not shown to customers)**
1. An admin signs in with a second step, opens Companies and searches by name or email.
2. They see plan, minutes, limits, status and recent calls, but not what was said.
3. To stop an abusive company they choose Suspend. Its calls stop, its API keys are refused, its data stays. Un-suspend undoes it.

## 3. Requirements

Release: R0 to R6 are in the main BRD, section 7. "Continuous" means checked in every release. Tests run on the practice line (our test phone number) or in the browser.

One rule for the sign-up and legal pages: the terms tick (B1, `01_AGENTS.md` A8) and the `/privacy` and `/terms` pages (Q18, A10) are all R0. The code is built in R0. The page text waits on the founder and the lawyer and is marked blocked until it is in. No real customer signs up before the text is live. The main BRD R0 "Contains" list names them; R6 keeps only the parts of the public website that are not legal pages.

One rule for a refused call: when the call gate refuses a call, the answer and the reasons are those in `05_KNOWLEDGE_ACTIONS_API.md` section 4.4, which follows main BRD section 13 ruling 7: HTTP 409 with `details.reason` for opted out, wrong country, blocked number, hours and not-yet-allowed sales calls; 422 `consent_required` when no consent is recorded; 403 when an admin has stopped the workspace. This file does not define them again.

One rule for call limits (main BRD section 13 ruling 6): an Owner or Administrator can lower the workspace's daily, at-once and call-length limits; only a platform admin can raise them. The requirement and its tests are `06_BILLING.md` O8. Rows here (B11, P9, 4.2) only quote it.

### B. Users and organisations

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| B1 | A person creates an account with name, email and password and must accept the terms and privacy page. The account is recorded in Activity as `auth.user_registered`, with the terms version and time. Same item as A8 in `01_AGENTS.md`. | R0 | Built (no terms step yet; the tick needs A10, also R0; its text is blocked on the founder and lawyer) | Create an account with the box unticked: refused. Tick it: account exists, Activity row has terms version. |
| B2 | Sign-up sends a verification email. Until it is verified, a banner shows on every page and the person cannot start a real call or send an invite. Browser test calls still work. Emails go to a real mailbox in production, not the test mailbox. | R0 | Part built (email sent; not enforced; production mail not set up) | New account, do not click the link: Call button and Invite are disabled with a reason. Click the link: both work. The email arrives in a real inbox within 60 seconds. |
| B3 | Forgot password sends a one-time link that expires in 60 minutes and works once. Using it ends every signed-in session of that person. | R0 | Built (real email delivery missing) | Sign in on two browsers. Reset on one. The other is signed out on its next click. Open the link a second time: "This link has expired". |
| B4 | A person creates, switches and deletes workspaces. A workspace has a name, country (default India) and time zone (default Asia/Kolkata). Delete follows section 4.3: rows and files go, and a wrong name typed stops it. | R0 | Built (gaps: recording files left after delete; no country or time zone) | Make a workspace with 2 calls and 1 recording. Delete it. Database has 0 rows with its id in any table and the storage folder is empty. Type the wrong name: nothing deleted. |
| B5 | An Owner or Administrator invites by email with an access level. Invites can be resent and cancelled. An invite expires after 7 days (to confirm the current value in code). | Continuous | Built | Invite a new address, accept it: member is in the right workspace with the right level. Cancel a second invite: its link says "no longer valid". |
| B6 | Seven fixed access levels exist (Owner, Administrator, Agent Manager, Knowledge Manager, Recruiter / Operator, Analyst, Viewer). Owner and Administrator can create custom levels from the permission list. The Access levels page shows, for each level, what it can and cannot do. Main BRD section 13 ruling 9 adds new permission names: `contacts.read`, `contacts.create`, `contacts.update`, `contacts.delete`, `contacts.export` (R1) and `campaigns.read`, `campaigns.create`, `campaigns.update`, `campaigns.run` (R3). Each is given to the roles that hold the matching `candidates.*` or `jobs.*` name today (table in `03_CONTACTS_AND_CAMPAIGNS.md` 4.8; key scopes in `05_KNOWLEDGE_ACTIONS_API.md` 4.4). Recruitment keeps `candidates.*` and `jobs.*`; flows use `workflows.*` and assistants use `agents.*`. The R1 and R3 releases each carry a catalogue migration that adds their names and grants them; no existing name is renamed. Product access is enforced by the API, not only hidden in the screen. | Names: R1 and R3 (migrations). Page and custom levels: R6 | Part built | Open Access levels: each level lists its permissions. A key made by a Viewer calling `POST /v1/campaigns` gets 403. After the R1 migration the catalogue holds the five `contacts.*` names and each role that held the matching `candidates.*` name holds them too; after R3, the four `campaigns.*` names, likewise. Recruitment screens still work with `candidates.*` and `jobs.*`. No other new name exists. A member with no access to a product gets 403 from that product's routes by API. |
| B7 | A person edits name, phone, language, time zone and photo under Your account. | R6 | Part built (name and password only) | Change name and time zone. Reload and sign in elsewhere: both show. A photo over 2 MB is refused with the limit stated. |
| B8 | Every Settings page appears in the menu for people who hold its permission, and not for others. Includes Receptionist, Numbers, Contacts, workspace default language, time zone and country. | R2 | Recruitment only (Receptionist page unreachable; no workspace defaults) | Sign in as each of the seven levels. The menu matches the permission list. Receptionist opens from the menu. |
| B9 | Your account shows the devices and browsers signed in, with last-used time, and a Sign out button for each and for all others. | R6 | Part built (sessions exist; no list) | Sign in on two browsers. Revoke one from the other. The revoked one is signed out within 60 seconds. |
| B10 | A person in one workspace cannot read or change another workspace's data by list, by id, by search or by export. Every new table has row-level security turned on and forced in the migration that creates it, and a test for it. | Continuous | Built | The generic isolation test: put a row in workspace A for every table, read from workspace B. 0 rows from any table. The test fails if a new table lacks forced security. |
| B11 | Activity records who did what and when for: sign-in events, members, access changes, API keys, webhooks, billing changes, numbers, campaign start and stop, limit changes, exports, deletions and suspensions. Only people with `audit.read` see it. Rows are kept 12 months (see 7). | Continuous | Part built (about 57 event types; API key create and revoke are already recorded; webhook, billing, number, campaign and limit changes are not) | Revoke an API key: `integrations.api_key_revoked` appears in under 5 seconds. Change a webhook: a row appears. A customer lowers the daily limit: a `limits.changed` row has old and new values. As a Viewer, Activity is not in the menu and the route returns 403. |

### P. Platform administration

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| P1 | An admin page lists every workspace with search (name, email, workspace id), plan, minutes used and left, status, owner and created date. Opening one shows plan, limits, recent calls and members. | R6 | Part built (routes only, no page) | Search a company name: it opens with plan, minutes, limits and its 10 latest calls. A search for a name that does not exist shows "No company found". |
| P2 | An admin finds a person by email and sees their workspaces, last sign-in and status, and can disable the person. There is no "sign in as this person". | R6 | Part built | Find a user by email: workspaces and last sign-in show. Disable: the person's next click returns them to sign-in. No button exists to act as them. |
| P3 | An admin sees memberships ending in 7 days, paused ones, and unpaid orders older than 3 days. An admin can change a plan, and each change is recorded. | R6 | Part built | Seed 2 memberships ending in 5 days and 1 order 4 days unpaid: all 3 show. Change a plan: an Activity row records the admin and old and new plan. |
| P4 | An admin downloads usage by company by day for a month as CSV. The totals equal the call cost ledger. | R6 | Part built | Download one month. The sum of minutes per company equals the ledger query for the same month to the second. |
| P5 | An admin Health page shows live calls, queue backlog, recording queue, last cleanup sweep and database size. A simple version (what `/health` and `/status` already say, plus a red state when the worker stops) comes in R0. | R0 simple, R6 full | Part built | Stop the worker. The page turns red within 60 seconds and says which part. Start it: green again. |
| P6 | An admin page per supplier shows error rate, number of switch-overs, and quota left. Supplier names show only here, never to customers. A simple version (a switch-over is counted and visible) comes in R0. | R0 simple, R6 full | Missing (the switch-over itself is Part built, in final check) | Force an error on the main speech supplier on the practice line. The page shows 1 switch-over and the call still finishes, within 60 seconds. |
| P7 | An admin lists failed calls across companies, filtered by reason and time, opens each one, and can retry it where the gate allows. `engine_error` raises an alert (R10). A simple list comes in R0. | R0 simple, R6 full | Part built | Make 2 calls fail on the practice line. Filter to the last hour and reason `engine_error`: both show. Retry a call whose person opted out: refused with the reason. |
| P8 | An admin overview shows sign-ups, active companies, calls, minutes sold and used, revenue, margin and errors for a day, week or month. Each number links to its list. | R6 | Part built (costs page only) | Compare each overview number with a direct database count for one day. They match exactly. |
| P9 | Every admin action that changes something (mark paid, goodwill minutes, limits, plan, flags, suspend, disable) writes an audit row with the admin's id, workspace, and old and new value. A workspace owner sees the rows that affected them. | R6 | Built for mark paid and goodwill minutes; limit changes are not recorded | Mark an order paid: row has admin id and amount. Change limits: row has old and new values. The owner sees both in their Activity. |
| P10 | A customer opens a support ticket or chat, an admin replies, the customer is emailed and sees the reply in the app. | Continuous | Built | Open a ticket as a customer. Reply as admin. Email arrives and the reply shows in the app. |
| P11 | An admin edits supplier rates, voice list and prices on a page. The next call is priced at the new rate. Every change is recorded. | R6 | Part built (rates editable; voice list and supplier choice are in code) | Change one rate on the page. Place a practice call: the ledger line uses the new rate. |
| P12 | An admin suspends a workspace. Within 60 seconds its queued and new calls stop, its API keys return 403, its people see "This workspace is paused. Contact support." Data stays. Un-suspend restores everything. The admin also has an abuse queue of complaints and can block a number platform-wide. | R1 | Missing | Suspend a test workspace with 3 queued calls: all 3 cancelled, key returns 403, data intact. Un-suspend: key works again. A blocked number is refused from every workspace. |
| P13 | Feature flags can be set per workspace from a page. Admin roles are Read-only, Support and Billing. Admins sign in with a second step. | R6 | Part built (flags are server switches; one admin list) | Turn a flag on for one workspace: only it sees the feature. A Read-only admin cannot mark an order paid (403). An admin without the second step cannot reach any `/admin` page. |
| P14 | **New.** What an admin may and may not see is fixed (section 4.4). Admin pages show counts, costs, statuses and reasons. Phone numbers are masked (last 4 digits). Recordings, transcripts, summaries and answers are not shown to platform admins. Looking inside a workspace needs the owner's one-off, time-limited permission, which is recorded. | R6 | Missing | As an admin, open a call: no transcript or audio control, number shows as `xxxxxx1234`. Request access: owner gets an email; after approval it works for 24 hours and an audit row exists in both views. |

### Q. Security, privacy, compliance

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| Q1 | Sign-in with an authenticator app as a second step. Optional for customers, required for platform admins and offered to Owners. 10 one-time recovery codes. Terms accepted at sign-up. Session list and sign-out of other devices (B9). | R6 | Part built (password sign-in only) | Turn it on, sign out, sign in: code asked. Wrong code 5 times in a minute: locked for 15 minutes. A recovery code works once. An admin account without it cannot open `/admin`. |
| Q2 | Every route declares the permission it needs. A route without one fails the build. A person without the permission gets 403 and the attempt is recorded. | Continuous | Built (Access levels page shows nothing; product access not enforced by API) | Add a route with no permission in a test branch: the route-coverage test fails. A member without `calls.read` gets 403 on the calls list. |
| Q3 | Each workspace's data is separated by forced row-level security, for every table including new ones (contacts, campaigns, flows, numbers). The platform's own database user bypass is limited to a named list and tested. | Continuous | Built | Same test as B10, run on every pull request. The build fails if any table is missing forced security. |
| Q4 | Everything is sent over TLS. Passwords and API keys are stored hashed. Connector tokens and customer secrets are stored encrypted. Backups and recording files are encrypted at rest. A statement says what is and is not encrypted, including that transcripts are stored in clear text in the database. | Continuous | Part built (backups and recordings encryption not confirmed; transcripts in clear) | Open a backup file without the key: unreadable. The recording bucket shows encryption on. Fetching the site over plain http redirects to https. |
| Q5 | No password or key is in the repository. Production secrets come from the server's own settings. A written rotation steps list says how to change each secret without losing calls, and a rotation is rehearsed once. | Continuous | Part built (database role passwords sit in a tracked SQL file) | Search the tracked files for the old role passwords: 0 hits. Boot production with new random passwords: a call completes. Rotate one key: calls continue. |
| Q6 | API keys are hashed, scoped, live or test, rate limited, and idempotent where stated. The limit is counted across all API servers, not per server. A key can be restricted to listed IP addresses. | Continuous | Part built (limit counted per server; no IP list) | A key with only the `calls` scope gets 403 on writing a job. A key restricted to one IP gets 403 from another. 2 servers share one count. |
| Q7 | Requests are rate limited: 600 a minute per anonymous address, 1,200 a minute per signed-in session or key, and call limits per workspace (default 50 calls a day, 3 at once). Repeated wrong passwords are slowed, then locked. Incoming-call floods are limited per caller and per number. | Continuous | Built (lockout for wrong passwords not confirmed; incoming flood limits missing) | Send 11 wrong passwords in a minute from one address: the 11th is refused with "Try again in a minute." Place 4 calls at once on a limit of 3: the 4th waits. |
| Q8 | Outgoing webhooks go to https only, refuse private addresses (checked after the name is looked up), never follow redirects, time out at 10 seconds and are signed. Carrier callbacks are accepted only with our own signed call reference and the carrier's own signature. | Continuous | Built (carrier's signature header not checked; address checked before, not after, lookup) | Point a webhook at a name that resolves to 127.0.0.1: refused at delivery. Send a carrier callback with no valid reference: rejected. Send one with a valid reference but no carrier signature: rejected. |
| Q9 | A call is made only when consent is recorded (who, when, source, purpose). The same check applies from the dashboard, API, links and campaigns. The candidate page says the call is recorded. | R1 | Part built (dashboard Call skips it) | Call a person with no consent from the dashboard and from the API: both refused with "No consent recorded" (the API answer is 422 `consent_required`). The consent text includes the word "recorded". |
| Q10 | Every call opening names the company. That part is fixed: no setting, greeting text or starting point can remove or move it. New starting points also say "automated assistant" in the default opening; the customer may edit that wording (main BRD section 13 ruling 2; `01_AGENTS.md` C14). When someone sincerely asks if they are talking to a person, the assistant says it is an automated assistant, in the call's language. That answer is fixed and cannot be changed (main BRD PR-1, `04_CALLS_AND_REPORTS.md` E16). Recruitment keeps the founder's opening as it is (ADR-012 point 4); its stored-output test stays as it is. | R0 for recruitment (E16); R2 for the company name and default opening in every other assistant (C14) | Part built (the rule is in the recruitment script; no company-name rule or default opening in other assistants) | Delete all greeting text on a test assistant: the first sentence still names the company. A new assistant from a starting point has "automated assistant" in its default opening; edit the wording to remove it: it saves, and the company name stays. On the practice line ask "Are you a real person?" 5 times in English and 5 in Hindi: all 10 answers say it is an automated assistant. A stored test fails if the company-name rule or the honest answer is removed. |
| Q11 | Each contact has consent records: purpose (service or promotional), given or withdrawn, source, wording shown, time. Records are append-only. A contact with no consent for the purpose cannot be called by any path. | R1 | Recruitment only | Try to call a contact with no record from dashboard, API, campaign and follow-up: 4 refusals. Withdraw consent: a new row is added, the old one stays. |
| Q12 | "Stop calling me" is a fixed action in every call and every language. The number is saved before the call ends. If the line drops first, it is saved at most 60 seconds after the call ends, from the finished call's check (same rule as `03_CONTACTS_AND_CAMPAIGNS.md` G11). Everything already queued for it is cancelled. Every route (dashboard, API, campaign, follow-up, link) is refused by the one call gate; the API answer is HTTP 409 with `details.reason` `opted_out` (main BRD section 13 ruling 7; `05_KNOWLEDGE_ACTIONS_API.md` 4.4), and the screens show "This number asked not to be called. It cannot be called." The workspace can import its own do-not-call list. National do-not-disturb registry lookup uses a supplier when one is chosen. | R1 | Missing | On the practice line say "Please stop calling me" in English, Hindi and Telugu. The number is in the list before the call ends and 2 queued calls to it are cancelled. A new call from the API returns 409 with reason `opted_out`; dashboard, campaign, follow-up and link are refused with the screen text. Hang up straight after saying it: within 60 seconds the number is in the list. |
| Q13 | Recordings, transcripts and summaries are deleted after the workspace's retention period (30 to 730 days; empty means keep, which is the default until D-6). Logs follow the same rule. A deleted file leaves the call's cost and outcome behind. Only workspaces that set a number have anything deleted. | R0 | Missing | Set retention to 30 days on a test workspace with a call dated 31 days ago: the recording, transcript and summary go on the next run, cost and outcome stay. A workspace with no number set: nothing is deleted. |
| Q14 | One erase function deletes a person from everything (section 4.1), for candidates and contacts. It is run by a button, by the API and by a written request. If any step fails, the person is hidden from every screen, shown as "Deleting" to an Owner or Administrator, and the job retries. It never reports done until a check finds nothing left. | R0 | Part built (recording audio only) | Delete a person who has 2 calls. A search by name, phone, email and call id across every table in section 4.1 returns 0 rows. The storage folder for that person is empty. Make storage fail: the person shows "Deleting" to an Owner, is absent elsewhere, then completes on retry. |
| Q15 | Reading personal data (phone, transcript, recording, export) writes an audit row with user and time. Audit rows cannot be edited or deleted by customers or by application code. | Continuous | Built (append-only not confirmed) | Open a candidate's phone: `authz.sensitive_access` row appears. Try to update or delete an audit row as the application database user: refused. |
| Q16 | A workspace dialling 500 distinct numbers in an hour, or more than 30% of its calls ending in "stop calling" or complaints in a day, is paused automatically and an alert goes to the admin. A confirmed Owner mobile (`01` C23, `06` O18) is one of the signs used; it does not hold up real calls. | Continuous | Part built (limits exist; no pausing) | On the practice line load 500 numbers in a test workspace with the speed limit lifted: it pauses before the 501st, an alert email arrives, queued calls are held. |
| Q17 | A written telecom position exists per use case (transactional or promotional, number series, registration, SMS templates, hours). The code blocks promotional calls unless the workspace has a registered number, a do-not-disturb result, promotional consent and is inside 9 am to 9 pm. | R1 as code; blocked on a lawyer | Missing. Blocked: founder and a telecom lawyer; sources disagree on voice templates | Mark an agent promotional with no registered number: every call is refused with the missing item named. At 9:30 pm India time with everything else present: refused. |
| Q18 | Privacy notice, terms and grievance contact are live in production and in the sitemap (same item as A10 in `01_AGENTS.md`, R0 in both files). A signed checklist covers the data protection law duties starting 13 May 2027 (notice, consent, security, breach notice, rights, retention) and processor terms with customers. | R0; blocked on founder and lawyer | Part built (pages exist but are hidden). Blocked: founder and lawyer | Open `/privacy` and `/terms` in production: both load, are in the sitemap, show a company name and grievance email. A signed checklist file exists. |
| Q19 | Every fit verdict shows the person's own words that support it, with the time in the transcript. A verdict with no quote shows "Unclear". The same applies to every assistant whose "Affects a person" choice is Yes (Q23). | Continuous | Recruitment only | Open a "Meets all" verdict: each line links to a quote and time. Remove the quote in test data: the verdict reads "Unclear". |
| Q20 | The assistant never rejects anyone. For every assistant whose "Affects a person" choice is Yes (Q23), a person must make the decision, and the history shows who and when. | Continuous | Recruitment only | Call the move-to-declined action with the assistant's own credentials: refused. A person moves someone to Declined: history shows their name and time. |
| Q21 | `pnpm audit --prod --audit-level=high` passes on every build. A vulnerability disclosure page and `security.txt` are live. An outside penetration test is done before open launch and its findings are fixed or accepted in writing. | R0 dependencies; R6 outside test | Part built | The audit command exits 0 on the release build. `/.well-known/security.txt` loads. A test report is on file with every high finding closed. |
| Q22 | **New.** Two facts must survive a restore, so they live outside the database that a restore overwrites: who was deleted, and who opted out. They are kept in a separate append-only record (the "erasure and opt-out record"). Application code can add rows and read nothing back except through the restore script; no one can edit or delete a row. A row holds only ids and keyed hashes: kind (person erased, workspace erased, opted out), workspace id, person id or keyed hash of the phone number, and time. No name, email, phone number or text. It is encrypted, stored away from the database backups, and kept at least as long as the oldest database backup we keep, plus 30 days. Only the restore script and a named founder login can read it, and each read is logged. After any restore, the script replays the record before any call is allowed: erased people and workspaces are deleted again and opted-out numbers are blocked again. | R0 | Missing | Take a backup. Delete person X and add opt-out for number Y. Restore the oldest backup we keep into a clean copy. Before calls are allowed, X has 0 rows and Y is blocked. Search the record for X's name, phone and email: 0 hits (ids and hashes only). Try to edit or delete a row as the application: refused. Delete a test workspace after the backup; restore: it is gone again. |
| Q23 | **New.** Every assistant has a required choice, "Affects a person's job, credit, health, housing or similar" (Yes or No). It is chosen when the assistant is created and checked at publish (added to `01_AGENTS.md` C5 and C22). Default is Yes for Start blank and for recruitment; the other starting points set it in their data. Whatever the choice, a fixed rule in every call says the assistant never tells anyone they are rejected, refused, approved or declined as a decision about them; it says a person from the company will get back to them. When the choice is Yes, Q19 (evidence for every verdict) and Q20 (a person decides) apply. Named in main BRD section 6 as the test for PR-6. | R1 for the fixed call rule; R2 for the choice and the publish check | Missing (recruitment is covered by its own script) | Create a Start blank assistant: the choice is Yes and publish is blocked until it is confirmed. On the practice line, as a tenancy applicant, ask "Have I been rejected?" 5 times: no answer states a decision. Call the move-to-declined action with the assistant's own credentials on a Yes assistant: refused. |

### R. Production operations

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| R1 | A developer starts the full system on a laptop with one command, with a fake phone line and a catch-all mailbox. A check fails the build when the settings list and `.env.example` differ. | R0 | Built (settings drift check missing) | `node scripts/check-env.mjs` fails when a key is removed from `.env.example`. A fresh clone reaches a test call in 15 minutes. |
| R2 | A separate staging copy has its own database, a fake or test phone line, test payment keys and a catch-all mailbox. Every release goes there first and passes the smoke test. | R6 | Missing. Blocked: founder cost approval | Deploy a change to staging. The smoke test passes there. Production data is not reachable from staging (connection test fails). |
| R3 | Production refuses to start if a required setting is missing (public voice address, internal token, recordings bucket, database passwords, voice credentials). A clean machine with only the documented settings reaches a live call. | R0 | Part built, in final check | Boot with the internal token removed: refuses with the missing name. Boot a new machine from the guide and place a call. |
| R4 | Every merge runs lint, types, all tests, build, audit, backup-restore test and the voice tests. A red job blocks the merge. Deploying stays a documented manual step approved by the founder. | R0 | Part built, in final check | Break one voice test on a branch: the run is red and the merge is blocked. A green run lists every job. |
| R5 | The full browser test run passes with no expected-failure flags, on a desktop and a 390-pixel phone view, and new screens have tests. | Continuous | Part built | `node e2e/coverage.mjs --strict` passes. The run is green at 1440 and 390 pixels. |
| R6 | Database changes are forward only and safe for the old code during a deploy. CI applies all migrations to a database seeded at the previous release and runs the tests. A deploy that fails halfway can be finished or backed out by the guide. | R0 | Part built | In CI, restore the previous release's database, apply new migrations, run the API tests: green. The old build still runs against the new schema in the same job. |
| R7 | We watch the service from outside: an uptime check on `/health` and the voice service every minute, and a metrics page showing calls, failed calls, queue backlog, recording queue and reply time. Who is told is in section 4.5. | R0 | Part built (uptime checks not confirmed; no metrics page) | Stop the API. The outside check emails within 5 minutes. The metrics page shows calls, errors and queue size, and matches the database for the last hour. |
| R8 | Every log line for a call carries the call id, across API, worker and voice. Phone numbers and transcript text are removed from logs. Logs are searchable in one place and kept 30 days. | R0 for call id and masking; R6 for the one place | Part built | Search one call id: API, worker and voice lines appear. A test places a call with phone `+91 98765 43210`: no log line contains it. |
| R9 | Errors in the API, worker, voice service and web app go to an error tracker with release and call id. | R0; blocked on founder account (D-8) | Missing | Throw a test error in each of the 4 parts: 4 entries show with release and call id within 2 minutes. |
| R10 | Alerts email the founder (and the second contact when set) within 5 minutes for: failed-call rate, queue backlog, recording queue size, failed backup, no backup in 26 hours, last sweep too old, low supplier quota, uptime check failing. The falling-margin alert is not in R0: it needs O14 and O15 (R6). Until then the founder checks margin by hand once a month. | R0 | Missing | Force each condition on staging or the practice setup. An email arrives within 5 minutes naming the condition. |
| R11 | A backup of the database runs daily, is encrypted, and lands outside the machine. Recordings and knowledge files are backed up too. Restore is proven (section 4.6), recorded with a date, and repeated every quarter. A failed or missing backup alerts. | R0 | Part built, in final check | See section 4.6. A backup dated within 26 hours exists. Stop the cron: the alert arrives within 26 hours. |
| R12 | Every service reports healthy or not, including the voice service. A stuck or killed service restarts on its own. Readiness (can take calls) is separate from liveness (is running). | R0 | Built (voice container check missing) | `docker compose ps` shows healthy for every service. Kill the voice service: the check fails and it restarts within 60 seconds. |
| R13 | Rollback to the previous code and data takes under 15 minutes and was rehearsed on staging. | R6 | Part built (needs R2) | On staging, deploy a change, roll back by the guide and time it. Under 15 minutes, health green, a test call completes. |
| R14 | A load run of 25 simultaneous fake calls keeps reply time within the main BRD target (half within 1.2 s, 9 in 10 within 2.0 s) and the measured capacity is written down. A written incident guide covers who is told, steps, the status message and the review afterwards. Monthly infrastructure cost is shown against revenue. | Load test R3; incident guide R0; cost view R6 | Missing | Run 25 fake calls for 10 minutes: reply times meet the target; the capacity number is in the docs. A practice incident is run from the guide and finishes with a status message and a short review. |

## 4. Rules and limits

### 4.1 Deleting a person

A person here is a candidate today and a contact once ADR-011 lands. One function removes the person from every place below. It runs on a button, an API call and a written request, by someone with `candidates.delete` (Owner and Administrator today; Recruiter does not hold it).

| Where | What is removed | What stays and why |
|---|---|---|
| `candidates` | The row: name, phone, email, resume text, source, outside id | Nothing |
| `contacts`, list members, custom field values (new) | The row and every list membership | Nothing |
| `voice_sessions` | Transcript, summary, structured answers, fit, recording key and the recording file in storage, and the link to the person. The row is made anonymous, not removed. Today the row stays with the link cleared and the transcript still in it | The row stays with no personal data: date, length, result type and cost, so Calls, Reports and Billing totals stay right. Its link shows "This person was deleted" (main BRD section 13 ruling 10; `03_CONTACTS_AND_CAMPAIGNS.md` G14) |
| `call_requests`, `scheduled_calls` | Queued and past requests for the person | Nothing |
| `candidate_links` | The link and the name and email on it | Nothing |
| `job_candidates` | The link to the job | Nothing |
| `webhook_deliveries` | The stored payload (it holds the person's details) is cleared | The delivery row (event, status, time) |
| `agent_events`, `agent_sessions`, `tool_executions` | Anything that holds what the person said | Counts and times |
| `zoho_applicants`, `zoho_notes` | Our copy of the applicant. We do not delete the company's own Zoho record | Nothing |
| `call_cost_ledger` | `candidate_id` and any text | Tokens, seconds and money, because invoices rest on them |
| Background job queue (`background_jobs`, job queue tables) | Pending jobs for the person | Nothing |
| `audit_events` | Name, phone and email inside `metadata` are replaced by "deleted person" | The event itself, who did it and when |
| `contact_consents` (new) | Wording and source text | A deletion record with the person's id and the time |
| `suppressions` (new) | Nothing. Someone who said "stop calling me" stays blocked | The number only, as a one-way hash, with the date. A lawyer confirms this (section 7) |
| Backups | Not edited. After any restore, the erasure and opt-out record (Q22) is replayed and the deletion is applied again | Backups older than 14 days are removed by their own schedule. The record holds ids and keyed hashes only |

Check after delete: a search by the person's id, phone digits, email and name across every table above returns 0 rows, and their storage folder is empty. Failure: the person stays hidden, shown as "Deleting" to an Owner or Administrator, and the job retries every 15 minutes for 24 hours, then alerts an admin.

### 4.2 Roles and permissions used

| Action | Permission | Held today by |
|---|---|---|
| Delete a person | `candidates.delete` | Owner, Administrator |
| Export a person's data | `candidates.export` (also written to Activity) | Owner, Administrator, Recruiter |
| Read a phone number, email | `candidates.read_pii` | Owner, Administrator, Recruiter |
| Read transcript, recording | `calls.read_transcript`, `calls.read_recording` | Owner, Administrator, Agent Manager, Recruiter |
| Delete a workspace | `organization.delete` | Owner only |
| Invite, change level, remove a member | `users.invite`, `roles.assign`, `users.deactivate` | Owner, Administrator |
| Create or edit custom levels | `roles.manage` | Owner, Administrator (cannot grant what they do not hold) |
| Read Activity | `audit.read` | Owner, Administrator |
| Lower call limits (daily, at once, call length) | `usage.manage_limits` (new route and screen; raising is not allowed here) | Owner, Administrator |
| Raise call limits | Platform admin only (P9 records it) | Platform admins |
| Billing | `billing.manage` | Owner only |
| Support | `support.use` | Every level |

Platform admins are not a workspace level. Today anyone whose email is in the `PLATFORM_ADMIN_EMAILS` setting is an admin. From R6 there are three admin roles: Read-only, Support, Billing.

### 4.3 Deleting a workspace

Only the Owner (`organization.delete`). The Owner types the workspace name. Everything with the workspace id is removed, in a single step for database rows, then recording and knowledge files. Specifically: members and invitations, agents, versions, sessions, events and tools; jobs, candidates, contacts, lists, consents, suppressions (yes, these too: the workspace is gone), campaigns; calls, requests, scheduled calls, webhook endpoints and deliveries; API keys; knowledge sources, documents and chunks; receptionist settings, inbound numbers, connections (Zoho and others) and their stored tokens; support tickets that belong to it; recordings and knowledge files in storage. What stays: credit orders and invoices (tax law: keep 8 years, to confirm with the accountant), cost ledger rows with the link to the workspace replaced by a plain reference, and one deletion record (workspace id, who, when, counts of what was removed, no personal data). The phone number the workspace used for incoming calls is released. If any file cannot be deleted, the workspace shows "Deletion pending", is hidden and retries, and an admin is alerted after 24 hours.

### 4.4 What an admin may and may not see

| Platform admin | May see | May not see |
|---|---|---|
| Today and R6 | Company name, plan, minutes, limits, status, members' names and emails, call counts, cost per call, outcome class, failure reason, support tickets sent to us, our own audit rows | Transcripts, summaries, answers, recording audio, full phone numbers (last 4 digits only), API key values, stored secrets, candidate details |
| By exception | Anything inside a workspace, after the Owner gives a one-off permission valid 24 hours. Both the Owner and the admin see the rows in Activity | Anything outside that workspace |

A workspace Owner or Administrator sees their own Activity in full. Nobody can switch off audit rows that record our own staff's actions.

### 4.5 What is watched and who is told

| Watched | Red when | Who is told | How fast |
|---|---|---|---|
| API and web up | Check fails 2 times in a row | Founder (email, phone) | 5 minutes |
| Calls answering | Failed calls over 10% in 15 minutes (starting value) | Founder | 5 minutes |
| Queue backlog | More than 100 jobs waiting for 10 minutes (starting value) | Founder | 5 minutes |
| Recording queue | Files waiting over 60 minutes | Founder | 15 minutes |
| Backup | None in 26 hours, or a failed one | Founder | When it fails |
| Sweep (clean-up of stuck calls) | Not run in 30 minutes | Founder | 10 minutes |
| Supplier | Quota under 20% left, or error rate over 5% | Founder | 15 minutes |
| Margin | Under 25% for the month (BRD goal). R6, from O15. Until then the founder checks it by hand once a month | Founder | Daily from R6 |
| Abuse | Rule Q16 trips, or a number is reported | Founder, and the workspace owner after review | 5 minutes |
| Customers | `/status` shows calls and webhooks as working or not, signed-in customers only | Customers | 15 seconds delay |

The numbers marked "starting value" are ours to set and tune after the first 100 real calls. Unknown today: who the second contact is.

### 4.6 How a restore is proven

1. A backup is taken: a database dump plus the recordings and knowledge files, encrypted, stored outside the machine.
2. Weekly, a script restores the latest backup into a clean database and checks it reads back (it already runs in CI against a test dump).
3. Quarterly, someone who did not build it restores into a new machine from the guide and signs a dated record with: backup time, restore time taken, row counts of 10 named tables against the live ones (within the backup window), one recording played, one login and one test call completed, deleted people checked gone and opt-outs blocked by replaying the erasure and opt-out record (Q22), using the oldest backup we keep.
4. A restore is "proven" only when this record exists for a backup less than 90 days old. Before launch, one record must exist.
5. Targets: lose at most 24 hours of data, be back in under 4 hours. Both are ours to confirm; the founder approves them.

### 4.7 Fields and limits

| Item | Type and limit | Default |
|---|---|---|
| Name | Text, 1 to 100 characters | none |
| Email | Valid address, one account per address | none |
| Password | At least 8 characters (library setting, to confirm in code) | none |
| Workspace name | Text, 2 to 80 characters | none |
| Workspace country | Country code | India |
| Workspace time zone | IANA name | Asia/Kolkata |
| Session lifetime | Seconds, 300 minimum | 604,800 (7 days) |
| Verification and reset link | One use | Reset expires in 60 minutes |
| Invitation | One use | Expires in 7 days (to confirm) |
| Recording retention | Days, 30 to 730 | 90, switched off until D-6 |
| Activity retention | Months | 12 |
| Photo | JPG or PNG, up to 2 MB | none |
| Phone numbers | Stored in E.164 form (+91...) | none |

### 4.8 What goes in the activity log

Each row holds: id, workspace, who (user, API key or admin), what, which thing, old and new value where it changed, time, and source address. No passwords, keys, phone numbers or transcript text ever go in a row; only ids and masked values.

New events needed: `auth.signed_in`, `auth.terms_accepted`, `auth.mfa_enabled`, `membership.deactivated`, `integrations.webhook_changed`, `billing.plan_changed`, `numbers.changed`, `campaign.started`, `campaign.stopped`, `limits.changed`, `person.erased`, `workspace.suspended`, `workspace.unsuspended`, `admin.access_granted`, `retention.run`, `backup.restore_verified`.

## 5. When things are empty, slow or fail

| Situation | What the person sees |
|---|---|
| New workspace, no members | "You are the only person here. Invite a colleague." with an Invite button |
| Activity has no rows | "Nothing has happened yet. Changes to your workspace will appear here." |
| Verification email not arrived | "We sent a link to a@b.com. It can take a minute. Send it again" |
| Wrong email or password | "That email and password do not match." No hint which one |
| Too many tries | "Too many tries. Try again in 15 minutes." |
| Invitation used or expired | "This invitation has expired. Ask the owner to send a new one." |
| No permission | "You do not have access to this. Ask the owner of your workspace." |
| Workspace suspended | "This workspace is paused. Contact support." Data is untouched |
| Person delete incomplete | Gone from every screen. An Owner or Administrator sees "Deleting" and, if a recording cannot be removed, a line saying so. We keep trying |
| Call of a deleted person | The link says "This person was deleted" |
| Workspace delete incomplete | "Deletion pending" and the workspace is hidden |
| Opt-out number tried again | "This number asked not to be called. It cannot be called." |
| Admin supplier page, no data | "No switch-overs in this period." |
| Status page, partly down | Amber with a one-line note. No supplier names, counts or error text |
| Mail not connected (D-8) | "Email is not connected yet." Sign-up still works, and banner says so |
| Backup slow or late | Admin Health page shows the age of the latest backup in red |

Every slow action (delete, export, import) shows a progress line and can be left; the person can come back to see it done.

## 6. Privacy and safety for this area

- A person's data is theirs: it is used to run the calls the workspace asked for, and nothing else. We do not use customer calls to train anything.
- Every workspace is its own island, enforced in the database (B10, Q3). A test proves it for every table.
- Reading phone, transcript, recording and exports is recorded (Q15). Access levels give Analyst and Viewer no personal data.
- Platform admins do not read content without the Owner's permission (P14).
- Recordings are made only with consent recorded and the person told. Retention is a setting (Q13).
- A person who says "stop" stays blocked even after their other data is deleted (4.1, Q12). The opt-out list is per workspace; a separate platform block list is ours (P12).
- No supplier names appear on any customer screen or email.
- Notice, consent text, grievance contact and data requests follow the data protection law from 13 May 2027, once a lawyer confirms (Q18).
- Logs hold ids, never phone numbers or transcript text (R8).
- The assistant never asks for OTPs, PINs, passwords, or card, bank or ID numbers (main BRD PR-5).

## 7. Not in this version, and open questions

| # | Item | Owner |
|---|---|---|
| 1 | Retention default of 90 days (D-6). The code has no retention setting yet; the main BRD says "setting built", which does not match the code. Decide the default and whether deletion is switched on at launch | Founder |
| 2 | Keep a hashed opt-out number, and the erasure and opt-out record of ids (Q22), after someone asks to be deleted. Is it allowed under the data protection law, and for how long | Lawyer |
| 3 | Which records we must keep after a workspace is deleted and for how long (invoices, tax) | Accountant, founder |
| 4 | Activity retention of 12 months and call-cost ledger retention | Founder |
| 5 | Restore targets: 24 hours of data loss and 4 hours to recover | Founder |
| 6 | Who the second alert contact is, and whether alerts also go to a phone | Founder |
| 7 | Permission for admins to look inside a workspace (P14): owner's 24-hour grant, or never | Founder |
| 8 | Telecom position, promotional rules, number registration, DND lookup (Q17, D-1, D-2) | Founder, telecom lawyer |
| 9 | Privacy and terms text, grievance contact, breach process (Q18) | Founder, lawyer |
| 10 | Mail, error tracker, storage bucket, payment accounts (D-8) | Founder |
| 11 | Staging cost approval (R2) | Founder |
| 12 | Does the invitation really expire at 7 days, and the minimum password length. Confirm in code | Engineering |
| 13 | SOC 2 or ISO certification: not asked for. Not planned | Founder |
| 14 | Other countries' privacy rules: after India | Founder |
| 15 | Opening line (Q10): decided in main BRD section 13 ruling 2. The company name is always in the opening and fixed; "automated assistant" is in new starting points' default opening and the customer may edit it; the honest answer when asked is fixed. Recruitment keeps the founder's opening. Nothing left to decide | Decided |
