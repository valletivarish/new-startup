# 09 Risks and blockers

Written 22 Dec 2026 by Head of Product and Engineering Manager. Revised the same day after an outside review (margin, phase order, telecom gate, DPDP date, opt-out scope). Facts come from docs 01 to 07 and `docs/launch-gaps.md`; sources are in those files. Likelihood and damage are my judgement (High, Medium, Low), not measured.

## 1. Blockers only you or an outside party can clear

Engineering cannot move these. The "needed by" column is the first phase that stops without it (`08-roadmap.md`).

| # | Blocker | Who | Where to do it | Needed by |
|---|---|---|---|---|
| B1 | **GST registration number (GSTIN)** for the seller, and your CA's answer on GST on foreign vendor bills | You, CA | GST portal, gst.gov.in; your CA | P1. Standing rule: no sales before GSTIN |
| B2 | **Payment gateway account** (Razorpay assumed in 06: 2% plus 18% GST on the fee, about 2.36%) with live keys | You | Razorpay dashboard, razorpay.com | P1 |
| B3 | **Mail provider** so email is delivered, not caught by Mailpit; sending domain set up | You | Your chosen email provider (not decided); DNS at your domain registrar | P1 |
| B4 | **Company facts for Terms and Privacy**: company name, address, grievance officer, and the 7 founder notes | You | Send the facts to the team; they go into `apps/web/components/site/contact.ts` and the legal pages | P1 |
| B5 | **Lawyer review**: Terms, Privacy, retention, recording notice, DPDP duties from about 13 May 2027, and whether a hashed opt-out number may be kept after erasure | You, lawyer | An Indian data-protection lawyer (not chosen) | P1a; **checkpoint 15 Apr 2027** |
| B6 | **Backup bucket and its cost approved** | You | Your cloud account | P0 |
| B7 | **Error tracking and uptime monitoring accounts**, and where alerts should reach your phone | You | Chosen service (not decided) | P1 |
| B8 | **Staging environment cost approved** | You | Your cloud account | P1 (load test in P2 needs it) |
| B9 | **Carrier account, numbers and written answers from Plivo**: whether the shared pool under our own KYC may carry other companies' calls (their page says KYC is once per account); whether reselling forces the Platform Partner structure; ring-time billing; concurrency above 50; call transfer; that media ends in India for our calls; **numbers for inbound customers (README decision 19)** | You, Plivo account manager | Plivo console, console.plivo.com and your account manager | **Gate for P1b open sign-up (pool answers) and for 3b (inbound numbers)**. Questions go out in P0 |
| B10 | **Telecom lawyer**: written opinion on hiring calls; which templates count as promotional (qualification, surveys, feedback are treated as promotional until then); A2P declaration for AI calls (Third Amendment, possibly already in force); DLT; whether a pool is allowed; platform liability | You, lawyer | An Indian telecom lawyer (not chosen) | **Gate for P1b open sign-up.** Without it P1b is a closed beta |
| B11 | **Model provider quota**: Gemini at 10 requests a minute is too low for launch; also your approval to test Flash-Lite and Haiku 5.5 | You | Google Cloud console, quotas page | P0 |
| B12 | **Voice and Google listening credentials** on the voice container in production | You | Google Cloud console | P0 |
| B13 | **A real do-not-disturb lookup**, or the lawyer's written view that it does not apply to hiring calls. Which lookup is allowed, its price and account: not found in 02 | You, lawyer, carrier | Ask Plivo and the lawyer (B9, B10) | Gate for P1b open sign-up (hiring decision); P2 for the lookup |
| B14 | **Decide the open questions in the README section 4** (retention periods, recording announcement, hours, pool scope, opt-out scope, inbound numbers, sales leads, collections, wallet, dropdown) | You | The README, section 4 | P1a to P3 |
| B15 | **Real call recordings for demos**, from consenting people | You | Record with consent; approve each | P6 |
| B16 | **SMS and WhatsApp business accounts** and, for SMS, DLT registration | You | Provider accounts (not chosen); operator DLT portals (not checked) | P6 |
| B17 | **Engineering capacity**: how many engineers, how many hours | You | Tell me; sets every date | P0 |
| B18 | **Voice choice by ear** in Hindi, Tamil, Telugu (03 action 5) | You | Listen to the samples the team prepares (03 action 5) | P0 |

## 2. Risks

| # | Risk | Likelihood | Damage | What we do | Owner |
|---|---|---|---|---|---|
| R1 | **One customer's bad calls get the shared number pool barred**, so every customer loses calls. TRAI acts against the number holder (02; **sanction details are from one secondary source, Mantis AI**) | Medium | Very high | Pool only for calls the lawyer confirms as service or transactional; purpose class on every call (strictest by default); per-workspace opt-out plus a platform block list; complaint and answer-rate watch per customer with auto-pause; first-agent review (P3); promotional calls only on the customer's own 140 number (P2, P4) | Telecom specialist, Eng Manager |
| R2 | **The pool may not be allowed by Plivo.** Plivo's page says KYC is once per account, not per number, so a pool under our own KYC may be fine; open: the business-use-only wording and whether reselling forces the Platform Partner structure (02). Inbound numbers per customer may need documents (README decision 19) | Medium | High | Written questions to Plivo (P0); lawyer opinion; **P1b stays a closed beta until the answers are in**; fall back to per-customer sub-accounts with business documents | You, Telecom specialist |
| R3 | **TRAI Third Amendment already in force**: undeclared AI calls count as spam. Text and dates unread (scanned PDF) | Medium | High | Lawyer confirms; **declaration filed or confirmed unnecessary before P1b opens sign-up**, not after | Telecom specialist, lawyer |
| R4 | **Margin turns negative on a large prompt or a long call.** On the measured 7,070 tokens a minute today's default (Gemini 3.5 Flash) costs about Rs 2.80 a minute and the plans earn 25, 17, 15 percent (9 percent for 12-month Scale), so the earlier claim that every plan loses money was wrong for normal calls. It does lose money with **documents pasted into the prompt (Rs 11.71 a minute)** and possibly on calls near the 8-minute cap (up to Rs 5 a minute at the high estimate, 06 section 7) | Medium | High | Search large knowledge during the call instead of pasting it (BRD KI-6); summarise old turns (E7); cap pasted knowledge until search exists; S1 on 6 to 8 minute calls; margin alert in admin (O15) | Eng Manager |
| R5 | **The measurement is thin.** 7,070 tokens a minute comes from 22 short English test calls on one job with short text; cache hits are unknown; real callers, Hindi and long calls may differ | Medium | Medium | Re-measure on the first 100 real calls and on 6 to 8 minute calls (S1) before changing prices or the model | Eng Manager |
| R6 | **Cost ledger and margin screen are wrong today** (Gemini 16 to 24 times too low, Exotel rate used for Plivo, USD/INR 88 against about 92.3) so the margin screen reads about Rs 1.1 a minute too high on Flash | High | Medium | S4 in P0 | Eng Manager |
| R7 | **Vendor price changes**: Gemini TTS rises 1 Jan 2027; Gemini 3.6 Flash price rises after 31 Dec 2026 (03) | High | Medium | Ledger per model with dates; monthly price check; margin alert in admin (P1 O15) | Eng Manager |
| R8 | **Price war from Indian rivals**: Sarvam Rs 3 to 3.50, Bolna from about Rs 3.68, our Rs 4 (01b) | Medium | Medium | Do not compete on rate. Hold the Rs 3.25 floor; compete on no-code, India rules built in, free test call, one all-in price | Product |
| R9 | **Latency stays above one second** and calls feel slow | Medium | High | Time each stage (meter exists, enable_metrics on); Deepgram India; smaller model; cache | Eng Manager |
| R10 | **Hindi and other Indian languages on phone audio** are worse than the demo (no independent 8 kHz proof) | Medium | High | Replay 50 recorded calls through candidate speech providers and score against hand transcripts (03 action 6); per-language provider choice | Eng Manager |
| R11 | **Capacity unknown**: one voice process capped at 25 calls, DB pool 10, rate limits and booking locks in process memory; a second API replica breaks them | Medium | High | Load test (P2); shared store for limits (N9, P1); second voice server is the first scale step (05 section 12) | Eng Manager |
| R12 | **Migration breaks HRVoice or `/v1` customers** | Low to medium | Very high | Additive migrations, backfill, dual write, flags, golden test on the compiled hiring prompt, `/v1` contract test | Eng Manager, reviewer |
| R13 | **Supplier outage** in speech, listening or model | Medium | High | Failover is in progress by others; P0 tests prove it | Eng Manager |
| R14 | **Scam or abusive customers** use the platform (collections threats, impersonation, spam) | Medium | Very high | First-agent review; abuse limits; purpose class; terms with the right to pause; call and consent logs (P2: P12, Q16) | Compliance reviewer |
| R15 | **Custom HTTP tools open a security hole**: calls to internal addresses, stolen credentials, prompt injection steering a tool | Medium | Very high | Deny private ranges, credential vault, per-tool allow-lists and timeouts, tool cancel, security review before P5 ships | Security reviewer |
| R16 | **Non-technical customers cannot build an agent** and drop out | Medium | High | Templates first, form not canvas, 10-minute test with outsiders in P3; free test call | Product |
| R17 | **Scope: ten templates thinly built** instead of two done well | High | High | Two templates at a time, each with a recorded sample call and checklist before the next; quality gate in each phase | Product |
| R18 | **Time is longer than planned**: about 102 to 186 engineer-weeks for P0 to P6 at one engineer (XL counted as 15 to 25 days). Engineer count is not found | High | High | Speed check in P0; re-plan; P1b and P2 in parallel only with a second engineer (about 1.6 times faster); P7 stays parked; founder-side blockers cleared early | Eng Manager, you |
| R19 | **Revenue waits on GSTIN and gateway** while engineering is ready | Medium | High | Start B1 and B2 now; no sales before GSTIN (standing rule) | You |
| R20 | **Data loss**: backups manual and untested; recordings on container disk if no bucket | Medium | Very high | R11 finished and a restore drill (P0 and P1) | Eng Manager |
| R21 | **DPDP deadline** (core duties from about 13 May 2027, 142 days away; a proposal to shorten it was not notified at 9 Dec 2026) | High that it applies | High | **P1a privacy block first (retention, erasure, export, consent, notice), checkpoint 15 Apr 2027**; it needs 7 to 13 weeks of one engineer, so it must start before the rest of P1b; lawyer check | Compliance reviewer |
| R22 | **AI screening of job applicants** is seen as consequential: unfair rejection | Medium | High | Evidence shown, human review, no auto-reject (Q19, Q20 kept in generic form) | Product, compliance |
| R23 | **Free minutes abused** (15 plus 15 free) | Medium | Low to medium | Test caps, phone verification, abuse limits, watch cost per sign-up (about Rs 87 plus Rs 24 on Flash, Rs 59 plus Rs 15 on Flash-Lite) | Eng Manager |
| R24 | **Platform liability** for customers' calls: no statute or ruling found (02) | Unknown | High | Terms: customer warrants consent and class; logs kept; lawyer | You, lawyer |
| R25 | **Competitor claims are partly marketing**; rivals may move into India rules or no-code; independent evidence is thin | Medium | Medium | Re-read rival pages each quarter; do not rest the plan on any one claim | Product |
| R26 | **Transfer to a human does not work** with our streaming setup on either carrier | Medium | Medium | S6 spike in P2 before the build in P6 | Eng Manager |
| R27 | **Single points of failure**: renewal sweep inside the API process; one VM; one engineer | Medium | Medium | Alert on the sweep (P1), second voice server, document everything in these files | Eng Manager |
| R28 | **Our own rule conflicts**: "any hour" calling against the 9 am to 9 pm promotional limit; no-KYC pool against Plivo's rules and against inbound numbers (which need a number per customer); product dropdown against the new sidebar | High | Medium | The decisions in the README | You |
| R29 | **Inbound numbers per customer** for "Answer my phone" are unpriced (Rs 200 a month is 60% of a Starter customer's contribution) and may need customer KYC, which the no-KYC pool decision never covered | High | Medium | README decision 19; B9 gate for 3b | You, Eng Manager |
| R30 | **Platform-wide opt-out question**: a global list was rejected in ADR-011; whether a hashed number may be kept after erasure is open (BRD 07) | Medium | Medium | Per-workspace list plus platform block list; lawyer answers the hashing question (B5) | Compliance reviewer |

## 3. What would make us stop or change course

- Plivo or the lawyer says a shared pool cannot carry customers' calls. Then numbers become per customer, with documents, and the price page changes.
- The meter on real calls and on 6 to 8 minute calls shows Flash costs much more than Rs 2.80. Then we cap call length, summarise earlier, switch to Flash-Lite after the A/B, or raise price (06 sections 7 and 10).
- Three outside testers cannot finish the ten-minute test in P3. Then we fix the form before building more templates.
- A phase's acceptance checks fail review twice. Then we stop adding scope and fix.

## 4. Not found

Number of engineers; production VM size (the zone is known: `asia-south1-a`); tokens a minute on real and long calls, and cache hits; per-stage latency; Plivo's answers on pool, reselling, media path and transfer; official TRAI text for the Third Amendment; the allowed do-not-disturb lookup and price; any ruling on a platform's liability; independent reviews of rivals.
