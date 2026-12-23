# 08 Roadmap: from HRVoice to a platform

> Releases R0 to R6 in `BRD's/14_PLATFORM/00_PLATFORM_BRD.md` replace the phase names below; the map is at the top of `README.md` here. The BRD wins.

Written 22 Dec 2026 by Head of Product and Engineering Manager. Built from docs 01 to 07 and `docs/launch-gaps.md`. Nothing here is committed spend or a promise of dates.

## 1. The short version

1. **Phases P0 to P6 are the plan; P7 is parked** and needs your approval (section 5).
2. **Order:** P0 first. Then **P1a (privacy and data-protection block)** straight away, because the data-protection duties start about 13 May 2027 (142 days from today). Then P1b (HRVoice ready to charge) and P2 (safe engine) side by side if there are two engineers, one after the other if there is one. P3 needs P2. P4 needs P3. P5 and P6 follow P4 and can overlap.
3. **P1 is a closed beta, not an open launch, until the telecom gate passes** (section 4, P1b): the lawyer's written opinion on hiring calls, the carrier's written position on the shared number pool, and the A2P declaration filed or confirmed unnecessary. Paying customers must not lose all their calls because the pool is barred.
4. **The one change everything waits on** is making Agent, Contact and Campaign real customer-owned things. The Contact tables are already drafted in the working tree (migration 0054, ADR-011); P2 wires them, so P2 no longer depends on P3. The customer-visible Agent (C0) is P3a.
5. **Time is the weak part.** With one engineer, P0 to P6 is about **102 to 186 weeks** (section 3). We do not know how many engineers there are; two engineers on the parallel path give about 1.6 times the speed, not 2. Treat all dates as plus or minus 50 percent until P0 has measured our real speed.
6. **What is unproven** is listed in section 6. The margin worry in the first draft was wrong: on the measured load the plans earn 9 to 25 percent today on Gemini 3.5 Flash. The open cost risks are pasted documents and long calls.

## 2. The phases at a glance

Weeks are for **one engineer who knows the code**, including 20 percent for review and rework (method in section 3).

| Phase | Name | A customer can then | Needs | Weeks (low to high) |
|---|---|---|---|---|
| P0 | Land and measure | Run HRVoice screening where calls retry, "call me later" works and a vendor failure never ends in silence | Nothing | 7 to 14* |
| P1a | Privacy and data-protection block | Have personal data exported, deleted and kept only as long as promised; accept Terms and Privacy | P0 can run beside it | 7 to 13 |
| P1b | HRVoice launch-ready (closed beta until the telecom gate) | Sign up, get free minutes, pay, get a GST invoice, run screening | P0, P1a; founder items; **telecom gate to open sign-up** | 12 to 23* |
| P2 | Safe engine for any call | Rely on one gate (do-not-call, consent, hours) on every call; any call returns a structured result | P0 (the Contact tables are drafted already) | 10 to 17 |
| P3 | Agents, then phone answering, then contacts | 3a build an agent from a template and test it in the browser; 3b answer their phone with it; 3c keep people in lists | P2 | 21 to 39 |
| P4 | Campaigns and results | Call a whole list, watch progress, see reports | P3 | 15 to 28 |
| P5 | Integrations and developers | Connect their own systems during a call; use the API and SDKs | P4 (parts need only P3) | 17 to 29 |
| P6 | More use cases and the public face | Use support (message-only first), reminders, order confirmation; qualification, surveys and feedback only if the lawyer allows them on the pool; see it on the website | P4, P5 (parts) | 14 to 23 |
| P7 | Later (founder to approve) | Nothing promised | Your approval and a trigger | 21 to 35 if all done |

\* A large part of P0 and P1b is waiting on you or an outside party, not on engineering. See `09-risks-and-blockers.md`.

**Checkpoints that are dates, not phases**

| Date | What must be true |
|---|---|
| **15 Apr 2027** | The P1a privacy block is built, tested and read by a lawyer, four weeks before the data-protection duties start (core duties from about 13 May 2027). One engineer starting it first needs 7 to 13 weeks, so it is reachable only if it goes ahead of the rest of P1b. |
| **13 May 2027** | Data-protection duties start (02 section 3.6). A shortening proposal was not notified at 9 Dec 2026; re-check. |
| Before P1b opens sign-up | Telecom gate passed (section 4). |

## 3. How the time was estimated (revised 22 Dec after review)

The first draft turned each size band into its ceiling days and then took 60 to 140 percent of that, which is arbitrary, and it counted an XL row as 10 days although XL means open-ended. The method now:

| Band | Days, low to high | Note |
|---|---|---|
| S (under half a day) | 0.25 to 0.5 | |
| M (under two days) | 1 to 2 | |
| L (under a week) | 3 to 5 | |
| **XL (more)** | **15 to 25** | Was 10. XL rows are C0, J1, N1, M4, M11, H0, D0, D1, F4, J4, M3. G0 is split: its tables are L and in P2 |
| Each open audit item (`launch-gaps.md`) | 0.5 to 1 | My assumption |
| Review and rework | add 20 percent | Independent review is part of the rule |

| Phase | Rows | Audit items | Days, low to high (with 20 percent) | Weeks |
|---|---|---|---|---|
| P0 | 37 | 28 | 36 to 72 | 7 to 14 |
| P1 (a and b together) | 54 | 44 | 93 to 177 | 19 to 35 |
| of which P1a privacy block | 15 rows (14 from P1, Q14 from P3), 12 audit items | | 35 to 63 | 7 to 13 |
| of which P1b | 39 rows, 32 audit items | | 58 to 114 | 12 to 23 |
| P2 | 16 (G0 added) | 13 | 49 to 86 | 10 to 17 |
| P3 | 54 (G0 and Q14 moved out) | 7 | 106 to 193 | 21 to 39 |
| P4 | 47 | 5 | 76 to 141 | 15 to 28 |
| P5 | 29 | 3 | 83 to 146 | 17 to 29 |
| P6 | 20 | 2 | 68 to 116 | 14 to 23 |
| P7 | 10 | 1 | 104 to 174 | 21 to 35 |
| **P0 to P6, one engineer, one after the other** | | | **about 510 to 930** | **about 102 to 186** |

- The first draft said 80 to 185 weeks; the low end rose because XL is now 15 to 25 days. I re-added the appendix and the sums match the table.
- **Engineer count assumed: one.** Not found: how many engineers we have. Two engineers working on P1b and P2 together gives about 1.6 times the speed (about 65 to 116 weeks for P0 to P6), not 2. Say the real number and P0's speed check turns this into dates.
- **DPDP checkpoint with one engineer:** do P1a first (7 to 13 weeks, so between 9 Feb and 24 Mar 2027 if started on 22 Dec). P0's in-flight items already have their owners and are not counted against this engineer's time in that window. If P1a is done after P0 and P1b, it lands at week 14 to 27 at best and misses 13 May at the high end.
- Sizes assume "one engineer who already knows the code" (04a). They do not include founder-side steps (lawyer, GSTIN, gateway), which are the longer pole for P1b.
- The architecture note (05, section 13) puts its steps 1 to 9 at about 48 days: the core path only, not the screens, reports and billing around it.

## 4. The phases

### P0. Land and measure

**Why first:** other people are finishing "call again", supplier failover and production setup in this working tree. We do not plan them again. P0 also reads the real numbers that the cost plan (06) rests on.

**In this phase**
- In flight, not re-planned: E14 supplier failure, F11 and H7 retries, K10 callbacks, R4 CI, R11 backups.
- Call engine safety from the audit (launch-gaps phases 1 to 2): silent vendor failure, retry, "call me later", lost queue jobs, model stalls, goodbye race, English fallback lines for nine languages, live-call cap, spool poison, call hard stop. Plus the eight production-setup items already ticked, to be verified once.
- **Telecom questions go out now (task S5, moved here from P2):** written questions to Plivo (shared pool under one KYC, reselling, business-use-only wording, ring-time billing, concurrency above 50, transfer, A2P declaration support, and whether media ends in India for our calls, tested with one real call) and the engagement of a telecom lawyer. The answers gate P1b (section 4). Waiting until P2 to ask would let paying customers in before the answers exist.
- Four measurements (not rows, tasks): **S1** read average input tokens and cache hits per call minute from the meter on 20 recent calls, **including calls of 6 to 8 minutes** (the first reading, 7,070 tokens a minute, came from 22 short test calls; 06 section 7 shows long calls are the open cost question); **S2** switch Deepgram to `api.in.deepgram.com` and time it (03, action 1); **S3** optional A/B of Flash-Lite, Flash and Haiku 5.5 on 20 scripts for Hindi quality, tool calls and first-token time (03, action 3); Flash stays the default unless it fails on sound or cost; **S4** fix the cost ledger rows (Gemini, Sarvam, Deepgram, ElevenLabs, Plivo rate, USD/INR) (06, section 8; row O13).
- Built rows we only keep working (full list in Appendix A): E1, E3, E4, E5, E8, E12, F2, F15, G3, I1, I2, I5, I10, K7, N2, N6, N8, Q2, Q3, Q7, Q8, Q15, R1, R12, M1, B5 (regression tests only).

**Ends with:** HRVoice screening that retries unanswered calls, takes "call me later", and never goes silent. We know our real cost and delay per call minute.

**Acceptance checks**
1. Force each vendor to fail (speech 401, listening raises, model raises a non-timeout error): within 10 seconds the caller hears a fallback or apology line, or the call ends as `engine_error` and Nest marks it failed.
2. A call that ends busy, no answer or voicemail queues a new call inside the company's hours, up to the job's maximum, then shows "gave up".
3. A caller who says "call me tomorrow at 5" produces a scheduled request clamped to calling hours.
4. 10 simultaneous fake calls: turn latency stays in target; call 26 is refused cleanly.
5. A table from S1 with real tokens per minute (short and 6 to 8 minute calls) and cache hit rate replaces the 3.5-minute test figure in 06.
6. Cost ledger tests: `priceCall` for a known call equals a hand calculation using today's vendor prices.
7. S2 before and after timing is in 03 with the final-transcript delay.

**Reviewed by:** an independent engineer who did not write the change (the launch-gaps rule), the Engineering Manager, and you listening to five recorded calls (two Hindi, one Tamil, two English).

### P1a. Privacy and data-protection block (first in P1)

**Why first:** the data-protection duties (notice, consent, retention, erasure, rights) start about 13 May 2027, 142 days away, and this is the part that cannot slip. The first draft left retention as "Missing, L" inside the biggest phase, which would have landed it after the deadline.

**In this block (15 rows, 12 audit items)**
- Rows: K15 and Q13 retention, I11 deletion, Q14 export and deletion (moved here from P3), K14 secure access, Q1 authentication, Q4 encryption, Q5 secrets, Q6 API protection, Q9 recording consent, Q10 AI disclosure, Q18 privacy rules, F9 recording with consent, A8 registration, A10 legal pages.
- Audit items: `no-retention-schedule`, `no-candidate-export-delete`, `candidate-export-incomplete`, `candidate-delete-leaves-transcripts`, `erase-failure-still-deletes-candidate`, `workspace-delete-orphans-recordings`, `voice-service-pii-and-logs`, `signup-no-terms-acceptance`, `signup-terms-and-verify`, `legal-pages-not-live`, `recording-announcement-decision`, `candidate-link-consent-text`.
- One erase function that clears both a candidate and its contact (ADR-011 consequence).
- Consent age: pool calls need explicit consent no older than 7 days (02 section 3.2); the call request checks only that consent exists today.

**Checkpoint:** built, tested and lawyer-read by **15 Apr 2027**.

**Acceptance checks**
1. Delete a candidate: audio, transcript, summary, answers and the linked contact fields are gone; an erase failure stops the delete.
2. Export a candidate: one file holds everything stored about them, including transcripts and the recording link.
3. A retention setting exists, defaults as the lawyer decides, and a sweep deletes expired recordings and transcripts (test with a short period).
4. Terms and Privacy acceptance is stored with time and version at sign-up; the pages return 200 with real company details.
5. A pool call to an applicant whose consent is 8 days old is refused or re-asks consent.

**Reviewed by:** a compliance reviewer with an Indian data-protection lawyer (B5), an independent engineer, and QA.

### P1b. HRVoice launch-ready (closed beta until the telecom gate)

**Why:** HRVoice is the only product with a real path to revenue. It runs beside P2 if there are two engineers.

**In this phase (rest of P1: 39 rows, 32 audit items)**
- Money (launch-gaps phases 3 to 4): signup minutes granted in production, settle sweeps, overdraft rule, GSTIN gate, payment gateway, invoices with GST, failed payments, downgrades, billing emails, revenue and margin screens (O1 to O7, O9 to O11, O14 to O16).
- Honest copy and reach: calling-number copy that matches the number-pool decision, receptionist settings reachable from the menu, standalone `/pricing` showing prices **with GST** beside the base price, contact page (A4, A7).
- Production operations: staging, error tracking, alerts, monitoring, rollback, dependency fixes (R2, R3, R6 to R10, R13, P5, N9).
- Admin: organisations, users, subscriptions, usage, audit, support, configuration, MFA for platform admins (P1 to P4, P9 to P11, P13).
- Founder-only items (not engineering): carrier account and numbers, Gemini quota, mail provider, GSTIN, gateway, legal facts, **lawyer and carrier answers**. See `09`.

**Telecom gate: P1b stays a closed beta (invited customers, no open sign-up) until all four are true**
1. A **written lawyer opinion** says outbound hiring calls to applicants who applied are service, or names the conditions (B10).
2. The **A2P declaration** for AI or automated calls is filed with the operator, or the lawyer confirms in writing it is not yet required (R3; 02 says possibly already in force).
3. **Plivo's written position** says the shared pool under our own account may carry other companies' non-promotional calls, and whether reselling needs the Platform Partner structure (B9, R2).
4. The **do-not-disturb approach** for hiring calls is decided (a lookup, or the lawyer's written view that it does not apply to service calls) (B13).

Until then: a closed beta with named customers, an explicit warning in the Terms, and the 7-day consent rule on. If the gate fails, numbers become per customer with business documents (09 R2) and the price page changes.

**Ends with:** an invited customer can sign up, accept Terms, receive free minutes, run a test call, run a screening campaign, buy a membership, receive a GST invoice, and delete a candidate's data. Open sign-up waits for the gate.

**Acceptance checks**
1. Fresh sign-up on staging: terms must be ticked, verification email arrives (not caught by Mailpit), 15 free minutes appear.
2. A test purchase through the gateway marks the order paid without an admin; invoice shows seller GSTIN, state and the correct GST split; a paid-late order still applies.
3. A call whose settle step fails is billed by the sweep within one cycle.
4. A deliberate error in the API and one in the voice service each reach error tracking and send an alert to your phone.
5. A backup restore drill on a fresh machine ends with working data.
6. `/pricing` numbers equal the catalog and show the GST-inclusive price (a test ties them); `/privacy` and `/terms` return 200.
7. Platform admin login needs a second factor.
8. **Gate check: the four telecom items above are on file (documents, not promises) before open sign-up is switched on.**

**Reviewed by:** the independent reviewer for each audit item, a compliance reviewer for Terms, Privacy, retention and invoices (a lawyer and your CA confirm the legal text and GST), a telecom lawyer for the gate, and QA on a phone-width screen.

### P2. Safe engine for any call

**Why:** today there is no opt-out, no suppression list, a do-not-disturb check that always says "unknown", and a dashboard Call button that skips consent. Opening any use case beyond hiring without these risks the shared number pool. This is also where tools reach every agent and extraction stops losing answers.

**What already exists (22 Dec, uncommitted):** the tables for contacts, consents, suppressions and a platform block list (migration 0054) and the gate's types. P2 **wires and tests them**; it does not design them again (05 section 1a, ADR-011, ADR-013).

**In this phase** (05, steps 1 to 4)
- **G0, the Contact tables made real (size L):** backfill contacts from candidates, dual write, Zoho and CSV import write contacts, isolation test on each new table. Screens, lists and import are P3c. The gate works **phone-keyed**: it needs the contact table, not a Contact screen.
- One `callGate` (ADR-013) that every call path passes through: platform block list, the workspace's opt-out list, consent for the purpose and its age, do-not-disturb, hours, limits, credits. Rows G10, G11, G12, G15, Q11, Q12, Q17.
- Abuse limits (P12: suspend a company, stop calls, velocity alerts; Q16 velocity part). **The first-agent human review (D5) moves to P3**, where customer-built agents exist; in P2 the same review applies to a new workspace's first job or call request.
- Prompt compiled as a pure function with golden tests; the fixed safety text (AI honesty, opt-out tool) moves into it. Built-in tools reach every agent, not only the receptionist (E11); this needs the existing hidden agent's configuration, not the customer-visible Agent (C0).
- Generic structured extraction on the queue so answers survive a restart (E10), working on the hidden agent's configuration. Customer screens for it are P3a.
- Long-call context summary (E7), noise handling (E6), model choice and cost shown per model (C10: the engine part; the customer's Standard/Premium choice is P3a).
- First load test (R14), run on staging.
- Task **S6**: a carrier transfer spike on a test number, so the later build (E13, F6) rests on a real result.

**Ends with:** every call (campaign, dashboard, API, follow-up, test) honours the do-not-call list and each call returns a structured result.

**Acceptance checks**
1. Five call paths (dashboard, `/v1`, Zoho, follow-up, test call) each refuse a suppressed number, a platform-blocked number, a do-not-disturb hit, an out-of-hours time and a missing consent, and write the reason. A test fails if a path reaches the carrier without the gate.
2. A person who says "stop calling" on a call is on that workspace's do-not-call list within seconds and the next call to them from that workspace is refused. A different workspace is not blocked (ADR-011).
3. The compiled hiring prompt is identical to today's, character for character.
4. Kill the API during extraction: the answers are still saved after restart.
5. A non-receptionist agent runs a tool during a staging call; a timed-out tool cannot write late.
6. Load test result is written down: calls per VM and the first failure point.
7. Dashboard Call button on a lead without consent is refused.
8. A second workspace cannot read `contacts`, `contact_consents` or `suppressions` (isolation test).

**Reviewed by:** a security and compliance reviewer, an independent engineer for the migration, and a telecom lawyer for the purpose classes (05 section 14, D2 and D3).

### P3. Agents, phone answering, contacts

**Why:** this is the step that turns the product from "a job screen" into "build your own agent". 05 steps 4 and 5, 07 sections 2 and 3.

**Order inside the phase (so something ships early).** The Contact tables come from P2, so 3b does not wait for 3c.
- **3a, Agents:** C0 (Agent as a customer object), the agent form (instructions, voice, language, questions, fields, greeting, ending, "if they say X then Y"), versions, draft and publish, browser test call with no contact needed, test phone call, validation, template chooser with Hiring and Receptionist as templates plus a Blank one (C1 to C22, D2 to D5, D10 to D12, M11). **Template category** is set on every template (05 section 3.4). **First-agent review (D5, Q16):** a person reads each new workspace's first agent, and any agent in a sales or collections category, before volume.
- **3b, Answer my phone:** inbound numbers, routing, number management, caller ID, calendar booking, receptionist as a template, appointment booking (F1, F3, F5, F12, J3, M5, M10). **Gate: README decision 19 (inbound numbers) and carrier answer B9 must be settled first.** Needs the P2 Contact tables (a caller is a contact with source "incoming call"), not the contact screens.
- **3c, Contacts:** lists, tags, custom fields, history, import, search, export, delete screens; roles and settings for them; row-level security on every new table (G1 to G9, G13, G14, B4, B6, B8, B10, B11, Q19, Q20). (G0 itself is P2; Q14 is P1a.)
- New sidebar from 07: Home, Agents, Contacts, Calls, Reports, Settings. The product dropdown decision is in the README.

**Fastest second use case:** P0, then P2, then 3a and 3b. It does **not** need 3c.

**Ends with (after 3b):** a clinic or shop owner picks "Answer my phone", fills a form, tests it by voice in the browser, gets a number, and the agent books appointments in their calendar. **After 3c:** the same person keeps people in lists that outlive one agent.

**Acceptance checks**
1. Three people who have never seen the product go from a new account to a first browser test call in under ten minutes with no help (07's target). Phone width.
2. A hiring job still produces the same prompt and results as before the change.
3. Uploading the same CSV to two agents works with no clash (3c).
4. Duplicate an agent; publish an edit; roll back to the earlier version.
5. A booking made by a test caller appears in the connected calendar and the caller gets a confirmation (3b), on a number assigned under the inbound-number decision.
6. A second workspace cannot read any new table (isolation tests, route-coverage test pass).
7. No hiring-only word ("candidate", "job") appears in the new screens for a non-hiring agent.
8. Every template shows its category; a custom agent defaults to promotional.

**Reviewed by:** QA with outside testers, an independent engineer for each migration, the security reviewer for isolation, and you for the copy (`website-copy` standard).

### P4. Campaigns and results

**In this phase** (05, step 7)
- Campaign as a real object and a dialer that drains a list under pacing: create, assign agent, pick lists, personalise, schedule, start, pause, resume, cancel, windows, time zones, concurrency, retries on the campaign, progress, failures, duplicate, budget limits, cost and time estimate before start (H0 to H6, H8 to H17).
- Results: call history, recordings, searchable transcripts, summaries, extracted data, outcomes, costs, failure reasons, human review, filters, exports (K1 to K6, K8, K9, K11 to K13, F8).
- Reports computed on the server, with agent and campaign performance, answer rates, latency, supplier reliability, usage cost, exports (L1 to L10, L12, P6 to P8).
- Per-plan concurrency limit and downgrades (O8, O12), number health and spam-label monitoring for the pool (F13, F16).

**Ends with:** a customer uploads a list, sees "about N minutes and Rs X", starts it, watches it, and downloads results.

**Acceptance checks**
1. A 500-contact dry run on the fake line respects pacing, hours, concurrency and the do-not-call list; pause stops new dials within one minute.
2. The budget cap stops a campaign at the limit.
3. Report counts equal database counts for the same period (not the latest 50 calls); the CSV matches the screen.
4. A run at the planned peak (from the P2 load test) keeps turn latency in target.
5. Retries follow the rules finished in P0 and stop at the maximum.

**Reviewed by:** an independent engineer, QA on a phone, you checking the reports against your own count of calls.

### P5. Integrations and developers

**In this phase** (05, steps 6 and 8)
- Customer-defined REST tools with a credential vault, test button, retries, logs; data lookups and record updates mid-call; email; webhook subscriptions for new events (J1, J2, J6, J9 to J14, F7).
- Knowledge that scales: website import, FAQs, search tool, sources, versions, retrieval testing, "I do not know" behaviour (I3, I4, I6 to I9, I12).
- Public API grown beside today's `/v1` (which never breaks), scopes, OpenAPI, SDK methods, sandbox, API analytics, idempotency, docs and a quick start (N1, N3, N4, N5, N7, N10 to N13, A5, D6, D7).
- Pay-as-you-go wallet for developers, if you approve (decision in the README).

**Ends with:** a developer reads the docs, creates an agent and a campaign through the API in 15 minutes; a customer's order system is read during a call.

**Acceptance checks**
1. A customer's test endpoint receives a tool call during a live call; the timeout and error paths speak a graceful line.
2. A tool aimed at an internal address (loopback, private ranges, cloud metadata) is refused.
3. A contract test pins today's `/v1` output; it passes unchanged.
4. A person outside the team finishes the quick start in 15 minutes with no help.
5. Knowledge search adds less than the target delay per turn (measure and write it in 05).
6. Webhook events carry the new fields additively; old consumers keep working.

**Reviewed by:** the security reviewer (SSRF, credentials, rate limits), an independent engineer, and one external developer.

### P6. More use cases and the public face

**In this phase**
- Templates on the shared engine, not separate products: support, reminders, order confirmation (M4, M6, M9) **and, only if the lawyer rules them service or the customer brings its own 140 number: customer qualification, surveys, feedback (M2, M7, M8)**. 02 and 05 treat those three as promotional until the lawyer says otherwise, so they are off the shared pool by default. With scheduling (J8), messaging heads-up and confirmations by SMS or WhatsApp (J7), conversion reporting (L11).
- **Support is message-only** (take a message, create a ticket) until the S6 transfer spike passes; live hand-off to a person is not promised before then (04a E13, F6 are Missing and untested).
- **Collections and debt-recovery calls are not offered.** The rules for them were not researched (02); the Terms forbid them and first-agent review blocks them until a lawyer clears a policy. See README decision 20.
- Human hand-off: transfer, fallback and the transfer node (E13, F6, D8, C16), built on the P2 spike. D9 booking node as a form block.
- Website for a platform: new landing, use-case pages with a real recording each, a public interactive demo with spend caps, FAQ, trust and data page (A1 to A3, A6, A9, A11).

**Ends with:** a business can choose any of the templates and the website shows each one working.

**Acceptance checks**
1. Each template completes a recorded sample call and passes its checklist (consent and class from 02, section 4). Qualification, surveys and feedback pass only on a customer's own 140 number or after a written lawyer ruling.
2. Transfer connects a test call to a real handset on the chosen carrier, and says what it is doing.
3. A visitor with no account talks for 2 minutes; a third attempt from one IP in an hour is refused; daily spend stops at the cap.
4. `/use-cases/appointments` returns 200 with a recording and a button that opens sign-up with that template chosen.
5. The first screen of `/` says what the platform does for any business; no hiring-only wording.

**Reviewed by:** you for every word and recording (founder copy standard), the Product lead for journeys, a telecom lawyer for the classes of surveys, feedback and qualification (this decides which templates open on the pool).

### P7. Later (needs your approval, section 5)

D0, D1, D13 to D15 (visual flow builder), F4 (SIP), F14 (other regions), J4 (native CRM connectors), J5 (extra ATS), M3 (cold sales calling) and the audit item `sales-product-not-offered`. Each has a trigger in section 5.

## 5. Proposed to leave out or do later: needs your approval

| Item | What we propose | Why | Trigger to bring it back |
|---|---|---|---|
| D0, D1, D13 to D15 (visual flow builder) | Not now. Prompt plus form, with an "If they say X then Y" list (05 D1, 07 section 4) | XL, and a form is faster for non-technical owners. Competitors have builders (04a reference table), so some buyers will ask | Three customers or lost deals cite it; then a read-and-edit view over the stored JSON (05 step 10) |
| M3 sales leads, cold or old lists | **Out of the first release, and put to you as README decision 20** | Promotional calls need the customer's own 140 number, DLT registration, a real do-not-disturb scrub and a 9 am to 9 pm cap (02). Pool numbers may be barred for everyone if one customer misbehaves | Plivo and a telecom lawyer confirm a workable route. Warm leads who enquired (M2) are in P6 |
| F4 SIP | Later | XL, needs a carrier that supports it | A customer with its own PBX asks |
| F14 other countries | Later; India first | Hours, consent and numbers differ by country (02 section 5). Retell has US and Canada, so that field is crowded | After India has paying customers |
| J4 native CRM, J5 extra ATS | Later; the generic tool (J1) plus n8n and Power Automate cover them first | XL and L per system | A named customer on a named system |
| C9 languages outside India | Later | L; voices and speech models unproven outside India | With F14 |
| Pay-as-you-go wallet | Do it in P5 if approved | 06 section 10 | Your decision (README) |
| Cutting the product dropdown | Do it at the end of P3 | 07 | Your decision (README) |
| ElevenLabs conversational-agent code (about 2,100 lines) | Freeze now, remove after P3 | No new feature uses it (05 D7) | n/a |

Nothing else is proposed to be dropped. If you want a second use case in front of customers sooner, the shortest path is P0, then P2, then 3a and 3b. It does not need 3c (05 D8, with the Contact tables moved into P2).

## 6. What is unproven

- **Margin:** on the measured load (7,070 tokens a minute, 22 short English test calls) a connected minute on today's Gemini 3.5 Flash costs about Rs 2.80 and the plans earn 25, 17, 15 percent (9 percent on a 12-month Scale), so we keep Flash. **Not yet measured:** calls of 6 to 8 minutes (an 8-minute call may cost up to Rs 5 a minute on Flash, 06 section 7), cache hits, real callers, Hindi. **Real risks:** documents pasted into the prompt (Rs 11.71 a minute) and long calls. Flash-Lite is an optional A/B.
- **Speed:** under one second a turn looks reachable (03) but no stage has been timed.
- **Hindi on phone audio** at 8 kHz has no independent proof for any speech provider (03).
- **Transfer** on Plivo or Exotel with our streaming setup has not been tested.
- **A shared pool under our own KYC:** Plivo's page says KYC is once per account, so it may be allowed, but business-use-only wording and reselling are unanswered (02). **A lawyer and Plivo must answer before P1b opens sign-up.** The A2P declaration may already be in force.
- **Platform sender liability** rests on one secondary source (02).
- **Capacity:** the production VM size is not in the repo; nothing has been load tested (05, 06).
- **Whether non-technical people can build an agent** in ten minutes is a target, not a result.
- **Competitor facts** are partly vendor claims or rival blogs (01a, 01b).
- **No customer has used a non-hiring use case.**

## 7. Rules for every phase

- Each step ships alone, keeps hiring working, sits behind a feature flag, and is undone by switching the flag off. Migrations only add (05, section 13).
- Every new screen copies the nearest existing one. No redesign.
- Every visible word follows the `website-copy` standard. No "agent" in HR-facing copy; no vendor names for voice or telephony.
- Calls never claim to be human. Each customer sets calling hours; promotional calls are capped at 9 am to 9 pm IST if you approve README decision 2.
- No commit, deploy or paid operation without your approval.
- Review is by someone who did not write the change. A box is ticked only after that review passes.

## 8. Where each audit item went

The 103 items of `docs/launch-gaps.md` are placed in the appendix under their phase. The sales-use-case items (phase 6 of that file) were split: engine and safety to P2, data and screens to P3 and P4, API to P5, the product stub to P7.

## Appendix A. Every inventory item, by phase

Each of the 267 rows of 04a and 04b appears once. Size is the band from 04a/04b (S under half a day, M under two days, L under a week, XL more, - = nothing to build). Status is today's.

### P0 Land and measure (37 rows, 28 audit items)

| # | Item | Today | Size |
|---|---|---|---|
| B5 | Invitations | Built | - |
| E1 | Natural two-way streaming talk | Built | - |
| E2 | Low latency | Part built | M |
| E3 | Interruption | Built | - |
| E4 | Silence | Built | S |
| E5 | Turn-taking | Built | - |
| E8 | Multilingual | Built | M |
| E12 | Ending | Built | S |
| E14 | Supplier failure | In progress | - |
| E15 | Latency and cost per call measured | Part built | M |
| F2 | Outbound calls | Built | S |
| F10 | Voicemail | Part built | S |
| F11 | Retries | In progress | - |
| F15 | Provider abstraction and recovery | Built | M |
| G3 | Validation | Built | S |
| H7 | Retries | In progress | - |
| I1 | Documents | Built | S |
| I2 | Text | Built | - |
| I5 | Indexing | Built | M |
| I10 | Tenant isolation | Built | S |
| K7 | Duration | Built | S |
| K10 | Callbacks | Part built | M |
| M1 | Recruitment | Built | - |
| N2 | API keys | Built | S |
| N6 | Signatures | Built | S |
| N8 | Retries | Built | S |
| O13 | Supplier cost per call | Built | M |
| Q2 | Authorisation | Built | M |
| Q3 | Tenant isolation | Built | S |
| Q7 | Rate limits | Built | S |
| Q8 | Webhook safety | Built | M |
| Q15 | Audit | Built | S |
| R1 | Development environment | Built | S |
| R4 | CI/CD | Part built | M |
| R5 | Tests | Part built | M |
| R11 | Backups | Part built | M |
| R12 | Health checks | Built | S |

Audit items (docs/launch-gaps.md): `backups-not-operational`, `call-hard-stop`, `call-request-stays-placed-after-call-ends`, `carrier-failure-not-retried`, `ci-gaps`, `end-call-does-not-hang-up`, `end-call-question-coverage-m14`, `env-and-compose-drift`, `goodbye-guard-race`, `language-fallback-english`, `llm-stall-nontimeout`, `lost-queue-job-no-sweep`, `no-callback-capture`, `no-fallback-voice-stt-llm`, `no-live-call-cap`, `no-retry-unanswered`, `recordings-not-durable-by-default`, `role-passwords-in-git`, `shared-http-session-leak`, `stuck-sessions-no-cleanup-side-effects`, `thinking-level-vs-model`, `vendor-failure-silent-b7`, `voice-compose-google-creds`, `voice-internal-token-optional`, `voice-no-concurrency-cap-or-ws-guard`, `voice-public-url-missing`, `voice-spool-poison`, `voice-tests-not-in-ci`

### P1 HRVoice launch-ready (54 rows, 44 audit items; the privacy block P1a is A8, A10, F9, I11, K14, K15, Q1, Q4, Q5, Q6, Q9, Q10, Q13, Q18 and Q14)

| # | Item | Today | Size |
|---|---|---|---|
| A4 | Pricing | Part built | S |
| A7 | Contact | Part built | S |
| A8 | Registration | Built | S |
| A10 | Legal pages | Part built | S |
| B1 | Registration | Built | S |
| B2 | Email verification | Part built | S |
| B3 | Password recovery | Built | S |
| B7 | Profiles | Part built | S |
| B9 | Sessions | Part built | S |
| F9 | Recording with consent | Part built | M |
| I11 | Deletion and retention | Part built | M |
| K14 | Secure access | Part built | M |
| K15 | Retention | Missing | L |
| N9 | Rate limits | Part built | M |
| O1 | Plans | Built | S |
| O2 | Usage pricing | Built | S |
| O3 | Metering | Part built | M |
| O4 | Credits | Built | S |
| O5 | Payment | Part built | L |
| O6 | Invoices | Part built | M |
| O7 | Billing history | Built | S |
| O9 | Alerts | Part built | S |
| O10 | Failed payments | Missing | M |
| O11 | Upgrades | Built | S |
| O14 | Revenue | Missing | M |
| O15 | Margin | Missing | M |
| O16 | Pause, cancel, refunds policy | Built | M |
| P1 | Organisations | Part built | M |
| P2 | Users | Part built | M |
| P3 | Subscriptions | Part built | M |
| P4 | Usage | Part built | M |
| P5 | System health | Part built | M |
| P9 | Audit | Built | M |
| P10 | Support | Built | S |
| P11 | Configuration | Part built | M |
| P13 | Feature flags and admin access | Part built | M |
| Q14 | Export and deletion (moved from P3) | Part built | L |
| Q1 | Authentication | Part built | L |
| Q4 | Encryption | Part built | M |
| Q5 | Secrets | Part built | M |
| Q6 | API protection | Part built | M |
| Q9 | Recording consent | Part built | M |
| Q10 | AI disclosure | Part built | S |
| Q13 | Retention | Missing | L |
| Q18 | Privacy rules | Part built | L |
| Q21 | Security testing and dependency checks | Part built | M |
| R2 | Staging environment | Missing | L |
| R3 | Production configuration | Part built | M |
| R6 | Migrations | Part built | M |
| R7 | Monitoring | Part built | M |
| R8 | Logs | Part built | M |
| R9 | Error tracking | Missing | M |
| R10 | Alerts | Missing | M |
| R13 | Rollback | Part built | M |

Audit items (docs/launch-gaps.md): `admin-cannot-correct-minutes`, `billing-buy-ungated`, `calling-number-copy-and-request`, `candidate-delete-leaves-transcripts`, `candidate-export-incomplete`, `candidate-link-consent-text`, `concurrency-race-and-platform-cap`, `e2e-stale-findings-and-gaps`, `email-goes-to-mailpit`, `erase-failure-still-deletes-candidate`, `founder-launch-accounts-missing-from-list`, `free-minutes-claim-vs-catalog`, `invoice-document-incomplete`, `kyc-own-number-copy`, `legal-pages-not-live`, `low-and-expiry-emails-weak`, `no-candidate-export-delete`, `no-error-boundary`, `no-free-minutes-in-production`, `no-monitoring-alerts`, `no-retention-schedule`, `observability-m19`, `overdraft-forgiven-on-lapse`, `payment-gateway-manual-only`, `payment-gateway-missing`, `plivo-no-signature-check`, `receptionist-unreachable`, `recording-announcement-decision`, `sales-before-gstin-not-blocked`, `sample-name-mismatch-not-found`, `settings-calling-number-copy`, `signup-minutes-never-granted-in-prod`, `signup-no-terms-acceptance`, `signup-terms-and-verify`, `stale-orders-no-cancel`, `stale-site-folders`, `sweep-single-point`, `test-call-allowance-soft`, `test-cap-weak`, `two-test-call-panels`, `unsettled-calls-never-reconciled`, `voice-service-pii-and-logs`, `vulnerable-dependencies`, `workspace-delete-orphans-recordings`

### P2 Safe engine for any call (16 rows, 13 audit items)

| # | Item | Today | Size |
|---|---|---|---|
| C10 | Model | Part built | M |
| E6 | Noise | Missing | M |
| E7 | Context | Part built | M |
| E10 | Structured extraction | hiring only | L |
| E11 | Tools | Part built | L |
| G0 | Contact tables made real (moved from P3; the screens stay in P3c) | Drafted in tree (0054) | L |
| G10 | Consent | Part built | M |
| G11 | Opt-out | Part built (drafted) | M |
| G12 | Suppression list | Part built (drafted) | M |
| G15 | National do-not-disturb scrub added | Missing | M |
| P12 | Abuse handling | Missing | L |
| Q11 | Contact consent | hiring only | L |
| Q12 | Opt-out / do-not-call | Missing | L |
| Q16 | Abuse prevention | Part built | L |
| Q17 | Telecom rules | Missing | L |
| R14 | Load tests, incident guide, infrastructure cost monitoring | Missing | L |

Audit items (docs/launch-gaps.md): `company-phone-unverified`, `dashboard-call-skips-consent-dnd`, `incoming-call-abuse`, `long-call-context-and-transfer`, `orchestrator-retry-and-tool-cancel`, `promotional-consent-missing`, `sales-consent-dnd-compliance`, `sales-dashboard-dial-skips-consent`, `sales-first-message-disclosure-and-optout`, `sales-guardrails-forbid-selling`, `sales-outcome-extraction`, `sales-prompt-hardcoded-hiring-api`, `sales-voice-engine-hardcoded-hiring`

### P3 Agents, phone answering, contacts (54 rows, 7 audit items; G0 and Q14 moved out)

| # | Item | Today | Size |
|---|---|---|---|
| B4 | Workspaces | Built | M |
| B6 | Roles | Part built | M |
| B8 | Settings | hiring only | M |
| B10 | Tenant isolation | Built | S |
| B11 | Audit history | Part built | S |
| C0 | Agent as a customer-facing object, separate from jobs adde | Missing | XL |
| C1 | Create agent | Part built | L |
| C2 | Edit agent | Part built | L |
| C3 | Duplicate agent | Missing | S |
| C4 | Archive agent | Part built | S |
| C5 | Templates | hiring only | L |
| C6 | Instructions | Part built | M |
| C7 | Personality | Part built | S |
| C8 | Voice | hiring only | S |
| C9 | Language | hiring only | M |
| C11 | Objectives | hiring only | M |
| C12 | Dynamic variables | Missing | M |
| C13 | Limits | Part built | S |
| C14 | Greeting | Part built | S |
| C15 | Closing | Part built | S |
| C17 | Versions | Part built | M |
| C18 | Draft and published | Part built | S |
| C19 | Test conversations | Part built | M |
| C20 | Browser voice test | hiring only | M |
| C21 | Test phone calls | hiring only | M |
| C22 | Validation | Part built | M |
| D2 | Question node | Part built | M |
| D3 | Response node | Part built | S |
| D4 | Condition node | Missing | M |
| D5 | Variable extraction node | hiring only | M |
| D10 | End node | Part built | S |
| D11 | Error paths | Missing | M |
| D12 | Validation | Missing | M |
| E9 | Pronunciation | Part built | M |
| F1 | Inbound calls | Part built | L |
| F3 | Number management and provisioning | Part built | L |
| F5 | Routing | Part built | M |
| F12 | Caller ID | Part built | M |
| G1 | Create contact | hiring only | M |
| G2 | CSV import | hiring only | M |
| G4 | Duplicates | Part built | M |
| G5 | Custom fields | Missing | M |
| G6 | Lists | Missing | M |
| G7 | Tags | Missing | S |
| G8 | Search | Part built | S |
| G9 | History | hiring only | M |
| G13 | Export | Part built | M |
| G14 | Delete | Part built | M |
| J3 | Calendar | Part built | L |
| M5 | Appointment booking | Part built | L |
| M10 | Receptionist | Part built | M |
| M11 | One engine for all, template chooser, custom workflows | Part built | XL |
| Q19 | Transparent evidence for consequential screening | hiring only | M |
| Q20 | Human review for consequential screening | hiring only | M |

Audit items (docs/launch-gaps.md): `access-levels-empty`, `product-access-ui-only`, `products-page-wrong-fallback`, `sales-agent-pack-and-agent-requirement`, `sales-copy-and-vocabulary-leaks`, `sales-reception-unreachable`, `sales-use-case-definition-and-stages`

### P4 Campaigns and results (47 rows, 5 audit items)

| # | Item | Today | Size |
|---|---|---|---|
| F8 | Status | Part built | S |
| F13 | Concurrency | Part built | M |
| F16 | Number health | Missing | M |
| H0 | Campaign dialer: drain a list under pacing added | Missing | XL |
| H1 | Create campaign | Missing | L |
| H2 | Assign agent | Part built | S |
| H3 | Pick lists | Missing | M |
| H4 | Personalise | Part built | M |
| H5 | Schedule | Part built | M |
| H6 | Start, pause, resume, cancel | Missing | M |
| H8 | Calling windows | Part built | S |
| H9 | Time zones | Missing | M |
| H10 | Concurrency | Part built | M |
| H11 | Progress | Part built | M |
| H12 | Failures | Part built | S |
| H13 | Analytics | Part built | M |
| H14 | Exports | Part built | M |
| H15 | Duplicate campaign | Missing | S |
| H16 | Budget limits | Part built | M |
| H17 | Cost and time estimate before start added | Missing | S |
| K1 | Call history | Part built | M |
| K2 | Recordings | hiring only | M |
| K3 | Searchable transcripts | Missing | M |
| K4 | Summaries | hiring only | M |
| K5 | Extracted data | hiring only | L |
| K6 | Outcomes | Part built | M |
| K8 | Costs per call | Part built | S |
| K9 | Failure reasons | Part built | S |
| K11 | Human review | hiring only | M |
| K12 | Filters | Part built | M |
| K13 | Exports | Part built | M |
| L1 | Call volumes | Part built | M |
| L2 | Answer rates | hiring only | S |
| L3 | Completion rates | Part built | S |
| L4 | Duration | Part built | S |
| L5 | Outcomes | hiring only | M |
| L6 | Campaign performance | Missing | L |
| L7 | Agent performance | Missing for customers | M |
| L8 | Latency | Part built | M |
| L9 | Supplier reliability | Missing | M |
| L10 | Usage cost | Part built | M |
| L12 | Date filters, exportable reports, all from real data | Part built | M |
| O8 | Limits | Part built | M |
| O12 | Downgrades | Missing | M |
| P6 | Supplier health | Missing | M |
| P7 | Failed calls | Part built | M |
| P8 | Dashboards | Part built | L |

Audit items (docs/launch-gaps.md): `no-bulk-call`, `reports-capped`, `sales-campaign-ui`, `sales-data-model-is-job-candidate`, `sales-no-campaign-dialer`

### P5 Integrations and developers (29 rows, 3 audit items)

| # | Item | Today | Size |
|---|---|---|---|
| A5 | Docs | Part built | L |
| D6 | API node | Missing | L |
| D7 | Knowledge node | Missing | M |
| F7 | Webhooks | Part built | M |
| I3 | Website import | Missing | L |
| I4 | FAQs | Part built | S |
| I6 | Retrieval | Part built | L |
| I7 | Sources | Part built | M |
| I8 | Versions | Part built | S |
| I9 | Retrieval testing | Missing | M |
| I12 | "I do not know" behaviour added | Part built | M |
| J1 | Custom REST tools | Missing | XL |
| J2 | Webhooks | hiring only | M |
| J6 | Email | Part built | M |
| J9 | Data lookups | Part built | L |
| J10 | Record updates | Part built | L |
| J11 | Credentials for integrations | Part built | L |
| J12 | Integration testing | Part built | M |
| J13 | Retries | Part built | M |
| J14 | Execution logs | Part built | M |
| N1 | Public API | hiring only | XL |
| N3 | Docs | Part built | M |
| N4 | Examples | Part built | M |
| N5 | Webhook subscriptions | Built | S |
| N7 | Delivery logs | Part built | M |
| N10 | API analytics | Missing | M |
| N11 | Sandbox | Part built | M |
| N12 | SDKs | hiring only | M |
| N13 | Idempotency and versioning | Part built | S |

Audit items (docs/launch-gaps.md): `chunker-and-gemini-json`, `knowledge-rag-and-guard-gaps`, `sales-api-and-webhook`

### P6 More use cases and the public face (20 rows, 2 audit items)

| # | Item | Today | Size |
|---|---|---|---|
| A1 | Landing page | hiring only | M |
| A2 | Demos | Part built | M |
| A3 | Use-case pages | Missing | L |
| A6 | FAQ | hiring only | S |
| A9 | Interactive voice demo | Missing | L |
| A11 | Trust and data page added | Missing | M |
| C16 | Fallback | Part built | M |
| D8 | Transfer node | Missing | L |
| D9 | Booking node | receptionist onlyion | M |
| E13 | Human escalation | Missing | L |
| F6 | Transfer | Missing | L |
| J7 | Messaging | Missing | L |
| J8 | Scheduling | Part built | L |
| L11 | Conversion | Missing | M |
| M2 | Customer qualification | Missing | L |
| M4 | Support | Missing | XL |
| M6 | Reminders | Missing | L |
| M7 | Surveys | Missing | L |
| M8 | Feedback | Missing | M |
| M9 | Order confirmation | Missing | L |

Audit items (docs/launch-gaps.md): `no-headsup-message`, `sales-guided-test-and-sample`

### P7 Later (founder to approve) (10 rows, 1 audit items)

| # | Item | Today | Size |
|---|---|---|---|
| D0 | Flow schema and call runtime added | Missing | XL |
| D1 | Drag-and-drop design | Missing | XL |
| D13 | Testing | Missing | L |
| D14 | Versions | Missing | M |
| D15 | Reusable templates | Missing | M |
| F4 | SIP | Missing | XL |
| F14 | Regions | Part built | L |
| J4 | CRM | hiring only | XL |
| J5 | ATS | hiring only | L |
| M3 | Sales leads | Missing | XL |

Audit items (docs/launch-gaps.md): `sales-product-not-offered`
