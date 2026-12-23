# Nexstopp platform plan (22 Dec 2026)

> **How this folder relates to the BRDs (22 Dec 2026).** These are the research files. What we build is decided in `BRD's/14_PLATFORM/00_PLATFORM_BRD.md` and its area documents; where they differ, the BRD wins. Its releases map to the phases here: **R0** = P0 and P1, **R1** = P2, **R2** = P3, **R3** = P4, **R4** = P5, **R5** = the workflow builder (planned, not parked as in decision 16), **R6** = P6. Week estimates in `08-roadmap.md` are for one human engineer and do not describe the current build.

Start here. Seven research files, one roadmap, one risk file. Revised the same day after an outside review: see section 7 for what was corrected and where I disagree.

## 1. Vision

Nexstopp is a self-service voice platform for businesses in India first and then other countries. Anyone creates, tests, publishes and runs a phone agent without code; developers get an API, SDKs, MCP, n8n and Power Automate. Recruitment screening (HRVoice) is the first template among many: answering the phone, qualifying enquiries, support, reminders, appointments, surveys, order confirmation and custom workflows. They all run on one engine and one configurable workflow, never one hard-coded product per industry.

## 2. Index

| File | What it answers |
|---|---|
| `01a-competitors-global.md` | Vapi, Retell, Bland, Synthflow and others: price, features, complaints |
| `01b-competitors-india.md` | Bolna, Ringg, Sarvam, CallKaro and others |
| `02-telephony-and-rules.md` | Carriers, TRAI and DND rules, number series, DPDP, each use case's class |
| `03-voice-suppliers.md` | Speech, voice and model suppliers, cost, the route to under one second |
| `04a-features-core.md` | 138 rows, sections A to I: website, users, agents, flows, voice, phone, contacts, campaigns, knowledge |
| `04b-features-platform.md` | 129 rows, sections J to R: tools, calls, analytics, templates, API, billing, admin, security, operations |
| `05-architecture.md` | How to grow without a rebuild; ten steps |
| `06-costs-and-pricing.md` | What a minute costs, margin by plan, fixes |
| `07-customer-journeys.md` | Six customer journeys, new sidebar, ten-minute agent, dead ends |
| **`08-roadmap.md`** | **Phases P0, P1a, P1b, P2 to P7; every row placed once; acceptance checks; the telecom gate; the DPDP checkpoint; what to leave for later** |
| **`09-risks-and-blockers.md`** | **Risks, and what only you or an outside party can clear** |
| `../launch-gaps.md` | The audit of 22 Dec: 103 open items, all placed in the roadmap appendix |

## 3. How we win

We do not win on price: Sarvam is Rs 3.00 to 3.50 (telephony extra) and Bolna from Rs 3.68 against our Rs 4.00 before GST (**Rs 4.72 with GST**; premium voice uses 1.5 minutes per minute, so Rs 6.00, or Rs 7.08 with GST). We aim to be the platform a small Indian business can actually use and trust. Each row says what is proven today and what is not. Prices of rivals were re-read on 22 Dec 2026 (06 section 9); where a row says "we found none" it means the 01a and 01b research found none, not that none exists.

| Edge | What we found (01a, 01b, 02) | Today | Still to prove |
|---|---|---|---|
| India rules built in: opt-out, do-not-disturb, hours, consent, purpose class | 01a found no global platform (Vapi, Retell, Bland and others) that ships TRAI, DND or DLT handling; for Retell "not found" in any source opened. Indian rivals' DND and DLT handling was **not checked** (01b). Retell's pricing page names only US numbers; a Retell staff reply (via 01a) says US and Canada | **We have less than this claims today:** no opt-out store in use, a no-op DND check. Tables are drafted (0054) | Built in P2; the lawyer must confirm the classes; check Indian rivals before using this in a pitch |
| No code, for non-technical owners | Vapi and LiveKit assume engineers (01a). Indian rivals' ease of use: not checked | Hiring screen only | The ten-minute test with outsiders (P3) |
| One clear price in rupees | Global bills stack model, speech, voice and phone: Rs 7.6 to 12.9 a minute before phone (Vapi, Retell, Bland, 06 section 9, re-read). **Our list excludes GST (Rs 4.13 to 4.72 with GST) and premium voice uses 1.5 minutes per minute**, so "all in" means all in before tax | Plans exist; margin positive on Flash on the measured load | Margin on long calls and large prompts (06 section 7) |
| Indian languages and phone-line quality | 11 languages built; our own per-call delay and cost are measured | Built | Independent Hindi phone-audio proof (03) |
| Developer surface | API, SDKs, MCP, n8n, Power Automate exist already | Built for hiring objects | Generic routes (P5) |
| Honest by design | Calls never claim to be human; every call is logged with cost and delay | Built | n/a |
| Receptionist with calendar | Code is furthest on (07) | Built; not reachable from the menu | Reachable and tested (P3b); needs the inbound-number decision |

**Dropped as an edge until built and checked:** a free browser test call before paying. The anonymous demo (A9) is not built, and whether any rival lets a visitor try with no account was not checked. A test inside a free account is not an edge: rivals give free credit after sign-up (01b).

We are behind on: a live phone line, paying customers, certifications, a payment gateway, our own speech models, and reliability gaps (01b). Rivals are not a reason to stop. They are a reason to finish P0 and P1a first.

## 4. Decisions for you

Short answers are enough. Each row gives real options with what each costs; "I recommend" is my pick. Costs are estimates unless marked.

| # | Decision | Options and their cost | I recommend |
|---|---|---|---|
| 1 | How customers build an agent | **A** Form plus an "If they say X then Y" list now, builder later. **B** Visual flow builder first: XL, 15 to 25 days of one engineer and about 3 to 5 weeks more before 3a. **C** Prompt box only: cheapest, hard for non-technical owners | **A** (05 D1) |
| 2 | Calling hours. **This overrides your standing rule "any hour allowed".** It is not a free yes | **A** 9 am to 9 pm IST hard cap on promotional calls only; other calls keep each customer's hours. **B** Same cap on all outbound calls: simplest to defend, but ends night reminders and 24-hour customers. **C** Keep any hour: night promotional calls put the pool at risk (02). Until the lawyer confirms which templates are promotional, qualification, surveys, feedback and custom agents count as promotional and are capped | **A**, after the lawyer confirms the classes (B10) |
| 3 | Who may use the shared number pool | **A** Only calls the lawyer confirms as service or transactional (support, reminders, bookings, order confirmation, and recruitment once the lawyer says so). Promotional calls use the customer's own 140 number later. **B** Everything on the pool: if one customer's spam gets the pool barred, every customer loses calls (one secondary source says a first violation bars outgoing services for 15 days). **C** Own number and documents for every customer: no contagion, but KYC friction and about Rs 200 a month a number | **A**. Correction: Plivo's page says KYC is once per account, so the pool may be allowed under our KYC; the stronger reason for A is the sender-liability risk, which rests on **one secondary source (Mantis AI)** that the lawyer must confirm |
| 4 | Do-not-call scope | **A** Per workspace, plus a platform block list we manage for abuse and complaints about our numbers (ADR-011, BRD 07). **B** One global hashed list across customers: a person who refuses one company would silently miss another company's interview or service call, and holding one person's number for all companies raises a data-protection purpose question. Both: whether a hashed number may be kept after someone asks to be deleted goes to the lawyer (BRD 07 item 2) | **A**. This replaces my earlier "global list" recommendation |
| 5 | Review before volume | **A** A person reads each new workspace's first agent and any sales or collections agent (about 10 to 15 minutes each, est.; applies from P3, and to the first job in P2). **B** Automated publish scan only: abuse reaches the pool before we see it. **C** Review risky categories only | **A** for the first six months, then **C** |
| 6 | Product dropdown vs new sidebar (Home, Agents, Contacts, Calls, Reports, Settings) | **A** Keep the dropdown until Agents ships in P3a, then retire. **B** Retire now: reverses your earlier dropdown decision with nothing to replace it. **C** Keep for good: contradicts "one engine" | **A** |
| 7 | One Calls list or two | **A** One list for in and out. **B** Two lists: more screens to build and keep | **A** |
| 8 | First templates after hiring | **A** "Answer my phone", then appointment reminders (transactional). **B** "Qualify enquiries" second: it counts as promotional until the lawyer rules, so it cannot use the pool; only on a customer's own 140 number. "Call my leads" (cold) waits (decision 20) | **A** |
| 9 | One word for what customers build | **A** "Assistant" (plain; HR copy keeps "HRVoice"). **B** "Agent": what rivals say, but the copy rules ban it in HR-facing text | **A** |
| 10 | Default call model | **A** Keep Gemini 3.5 Flash: Rs 2.80 a minute measured, margin 25, 17, 15 percent (9 percent on 12-month Scale). **B** Move to Flash-Lite after an optional A/B: Rs 1.88, about 20 points more margin, but Hindi quality and tool use are untested and you prefer Flash's sound. **C** Flash with a cached prompt: about Rs 2.03 if hits reach 80 percent (not measured) | **A**; run the B test as an option (P0 S3). This replaces my earlier "move to Flash-Lite" |
| 11 | Pay-as-you-go wallet for developers | **A** Rs 4.50 a minute, Rs 500 minimum top-up, 12-month validity, in P5: earns Rs 1.49 a minute (33 percent) on Flash. **B** No wallet: developers go to Bolna (from Rs 3.68) or Sarvam (Rs 3.50, telephony extra). **C** Rs 4.00 wallet: Rs 1.01 (25 percent) | **A** |
| 12 | Long calls | **A** Summarise old turns before long calls are sold (built in P2) and keep the 8-minute default cap. **B** Charge 1.25x minutes after the tenth minute. **C** Do nothing: an 8-minute call may cost up to Rs 5 a minute on Flash against Rs 3.50 to 4.00 sold (06 section 7) | **A**, **B** only if A is not enough |
| 13 | Pricing across templates and knowledge size | **A** Keep list prices (Rs 4.00, 3.60, 3.50), the Rs 3.25 floor and one rate for every template, **and cap pasted knowledge** at a size that keeps cost under about Rs 2.17 a minute (about 14,000 input tokens a minute on Flash) until knowledge search ships (P5). **B** Surcharge large-knowledge agents: at Rs 11.71 a minute it needs about 3x minutes, which is confusing. **C** No cap: a knowledge-heavy agent loses about Rs 8 a minute | **A** |
| 14 | Recording notice | **A** Say it in the call's opening line (about 3 seconds; effect on answer rate not measured). **B** Consent page only: cheaper, but the lawyer must say it is enough. **C** Both | Ask the lawyer in P1a; **A** until then |
| 15 | Retention for recordings and transcripts | **A** 90 days (BRD default D-6) for recordings, longer for transcripts if the lawyer allows. **B** 12 months. **C** Forever: the audit flags it | Lawyer-led; **A** as the starting point |
| 16 | P7 list (flow builder, SIP, other countries, native CRM, extra ATS, cold sales) | **A** Parked. **B** Pull the builder forward: about 3 to 5 weeks of one engineer | **A** |
| 17 | Old ElevenLabs conversational-agent code (about 2,100 lines) | **A** Freeze now, remove after P3. **B** Remove now: a few days, small risk. **C** Keep: dead code grows | **A** |
| 18 | Order and staffing | **A** P0, then P1a (privacy) first, then P1b and P2 together if there are two engineers; 3a and 3b before 3c. **B** Campaigns first: reworks the data later. **C** One engineer, strictly serial: about 102 to 186 weeks for P0 to P6. **Tell me how many engineers and hours you have** | **A** |
| 19 | **New: inbound numbers** ("Answer my phone" needs a Nexstopp number per customer) | **A** Charge Rs 299 a month per number (our cost Rs 200, est.). **B** One number included in Growth and Scale; Starter pays the add-on (my pick: a number costs Rs 200, which is 60 percent of a Starter customer's Rs 503 monthly contribution). **C** Include on every plan: lose about Rs 200 a Starter customer a month. **D** One shared inbound number with forwarding codes: untested, whether the carrier passes enough to tell customers apart is not found. **KYC:** your no-KYC decision covered only the outbound pool. Whether an inbound number needs the customer's documents is a Plivo question (B9); the fallback is per-customer sub-accounts with business documents. Own 140 numbers always need the customer's KYC and DLT | **B**, and make B9 a gate for 3b |
| 20 | **New: sales leads and collections** | **A** Cold or old-list sales calling is **out of the first release**: it needs the customer's own 140 number, DLT, a real do-not-disturb scrub, a lawyer and a 9 to 9 cap. **B** A bring-your-own-140-number path in P6 (XL, at least 4 to 6 weeks plus lawyer). **C** Sales on the pool: rejected, it risks everyone. **Collections:** **A** banned in the Terms and by first-agent review until a lawyer clears a policy; **B** allowed later: the rules were not researched | **A** for both. Support is message-only until the transfer spike (S6) passes |
| 21 | **New: when open sign-up starts** | **A** Closed beta until the telecom gate passes (lawyer's written opinion on hiring calls, A2P declaration filed or confirmed unnecessary, Plivo's written position on the pool, do-not-disturb approach). **B** Open sign-up as soon as P1b is built: paying customers could lose all their calls if the pool is barred | **A** |

## 5. How a future session resumes

1. Read this README, then `08-roadmap.md` section 1 and the phase you are in, then `09`. Read the other files only when a row points to them.
2. Check what changed: `git log --oneline` and `git status`; open `docs/launch-gaps.md` and see which boxes are ticked.
3. Never rely on this file for a fact that changes: prices, TRAI text and vendor limits are dated 22 Dec 2026 in files 01 to 03. Re-check before using them in a contract or the ledger.
4. A row or audit item is done only when its independent reviewer has passed it. The inventory files (04a, 04b) keep the status; update the Status column when something lands, and the phase appendix in `08` stays as the plan.
5. Rules that never change: edit nothing outside your task; no commit, deploy or paid action without the founder's approval; every visible word follows `.claude/skills/website-copy/SKILL.md`; calls never claim to be human; no vendor names for voice or phone in copy; no "illustrative" footnotes; the frontend look stays as it is.
6. In-flight work (call again, supplier failover, production setup) is owned by others; check their state before touching those rows.
7. Keep replies to the founder to two to four short lines because the founder reads on a phone.

## 6. Where we stand, honestly

- HRVoice is built and the call engine is strong and measured. Everything a customer configures is hiring-shaped.
- No customer has run a non-hiring use case. Nothing here is proven in the market.
- **Margin:** on the measured load (22 short English test calls) today's default model earns 25, 17 and 15 percent on the monthly plans and 9 percent on 12-month Scale. Pasted documents and long calls are the risks, not the model choice (06).
- **Time:** about 102 to 186 engineer-weeks for P0 to P6 at one engineer (XL rows counted as 15 to 25 days, 20 percent for review), serial. The data-protection date, 13 May 2027, is 142 days away, so the privacy block P1a goes first. Engineer count: not found. The speed check in P0 turns this into dates.
- **Telecom:** the pool, the A2P declaration and the class of hiring calls are unanswered. P1b is a closed beta until they are.
- **Parallel work in the tree** (contact tables, ADR-011 to 013, platform BRD) is proposed, not accepted; `05-architecture.md` section 1a says which document wins.

## 7. Open disagreements

An outside reviewer raised 15 problems on 22 Dec 2026. I checked each against the code, the files and the sources. All 15 were right in substance and are corrected in every place the wrong fact appeared. Where I did not follow the reviewer's fix to the letter, or found a limit, it is here.

| Problem | Where I differ or add a limit |
|---|---|
| 1 Margin story | Agree the loss claim was wrong for normal calls. I do **not** accept that the correction settles it: it rests on 22 test calls of 1.5 to 5.5 minutes in English with short job text. At the high estimate an 8-minute call on Flash costs up to Rs 5 a minute and loses money (06 section 7). I also recomputed the heaviest test call at Rs 3.91, not the Rs 4.00 in the correction block (output tokens were not given). Flash-Lite is an optional A/B, as asked |
| 2 Break-even rounding | Agree. Replaced by the measured counts rounded up: 31, 13, 6 (Flash) and 16, 5, 3 (Flash-Lite) at Rs 15,346; 80, 33, 16 at Rs 40,000. The reviewer's 21/8/4 and 55/19/9 applied to the old setup, which no longer stands |
| 3 Phase order | Agree. Instead of moving every contact-dependent row to P3, I moved the **Contact tables (G0, size L)** into P2 because 0054 and ADR-011 already draft them. Contact screens, lists and import stay in P3c. P3b needs the tables only. First-agent review moved to P3 |
| 4 Telecom answers late | Agree. P1b is a closed beta until the gate passes. I did not make B9 and B10 gates for P1a, which holds no calls. The standing rule "no sales before GSTIN" already keeps real revenue out until later |
| 5 Inbound numbers | Agree. Added decision 19 with options and a price line. I did not choose a price for you; Rs 299 is a proposal. Whether an inbound number needs customer documents is **not found**; it is a Plivo question |
| 6 Plivo KYC wording | Agree. I re-read the page (22 Dec 2026): KYC once per account; Platform Partners get a per-customer application. The page does not address reselling: marked "not found, ask Plivo". The sender-liability source (Mantis AI) is flagged at decision 3 |
| 7 Opt-out contradiction | Agree. ADR-011 wins: per workspace plus a platform block list. Decision 4 now has real options and the DPDP point. The hashed-number-after-erasure question stays with the lawyer |
| 8 Stale "exists today" | Agree. Added 05 section 1a. ADR-011, 012 and 013 are marked **PROPOSED**, so I treated them as the better-supported design, not as binding. Job-to-campaign backfill is removed |
| 9 Schedule and DPDP | Agree. XL is 15 to 25 days; the privacy block (P1a) is first with a 15 Apr 2027 checkpoint. One engineer reaches the checkpoint only if P1a goes first (7 to 13 weeks). Engineer count: not found, so I assumed one |
| 10 Sales leads | Agree. Decision 20. Collections is banned for now because I found no research on its rules; that is a gap, not a finding |
| 11 Legal exposure | Agree. Every template has a category, strictest by default. Qualification, surveys and feedback are off the pool until a lawyer rules; the 7-day consent rule is a launch condition for recruitment. Platform liability is still **not found** |
| 12 Hosting fact | Agree. Mumbai VM recorded as known (`docs/deploy.md`); the open question is Plivo's media path |
| 13 Decisions framing | Agree; every decision lists options and costs. Decisions 7 and 9 have thin alternatives by nature. Decision 13 uses a size cap on pasted knowledge rather than a surcharge, because a surcharge of about 3x minutes would confuse customers |
| 14 Exchange rate and rival prices | Agree. 03 is converted at 92.3. I re-opened 6 rival pages on 22 Dec (Vapi, Retell, Bland, Bolna, Ringg, Sarvam); ElevenLabs, Cartesia, Telnyx, Smallest and CallKaro were **not** re-opened and are marked |
| 15 "How we win" | Agree. Free browser test dropped as an edge; GST-inclusive prices quoted; the "none" claims reworded to what 01a and 01b found. Honest note: the "India rules built in" edge does not exist yet (P2) |

Also reviewed: the claim in 01a that Retell sells numbers only in the US and Canada. Retell's pricing page names only the US; Canada comes from a staff reply, so it is cited that way.
