# 02 Telephony providers and calling rules

Author: telecom specialist. Written 22 Dec 2026. Fact-checked 22 Dec 2026 against the cited pages; corrections are folded in and unproven items are marked. Every outside fact has its link; "read" = date I read it (all 22 Dec 2026). "Claim" = the company's own marketing. This is research, not legal advice. Items marked **LAWYER** need an Indian telecom lawyer before launch.

## 1. What matters most (read this first)

1. **A shared pool under Nexstopp's own KYC may be allowed; two questions are open.** Plivo's page (read 22 Dec 2026) says KYC is completed **once per account, not per number**, and every India number you rent maps to that approved application. Only **Platform Partners** complete a separate application per customer, each tied to that customer's sub-account and business document (GST, incorporation or Udyam certificate; PAN alone is not accepted). That customer application backs only that sub-account's numbers, and a number cannot move to another sub-account without being released and bought again ([Plivo KYC](https://www.plivo.com/docs/numbers/rent-india-numbers)). An earlier draft of this file said Plivo ties each number to one KYC record per customer; that overstated the page and is corrected. **Open, not found on the page, ask Plivo:** (a) KYC covers business calling only, so is a pool that carries other companies' calls still 'our business use'? (b) does reselling numbers or minutes to third parties force the Platform Partner structure? The page does not address reselling. The stronger reason to keep promotional calls off the pool is the sender-liability risk in point 2. **LAWYER + Plivo account manager.**
2. **One customer's spam can cut off everyone on the pool.** TRAI sanctions land on the sender. (This whole point rests on **one secondary source**, Mantis AI, not on TRAI text; the lawyer must confirm it before decisions 3 and 4 in the README are treated as settled.) Per one secondary source, a first violation bars all of the sender's outgoing services for 15 days and repeat violations mean disconnection for up to a year; the complaint trigger quoted is 5 complaints in 10 days (Feb 2025 rule, for unregistered senders), and the Sept 2026 amendment reportedly adds action on 3 complaints in 10 days when the number is also flagged by AI ([Mantis AI](https://mantisai.in/resources/trai-cold-calling-rules), read 22 Dec 2026, secondary; thresholds not checked against TRAI text). If Nexstopp is the sender on the pool, a bad customer takes down all customers.
3. **Promotional calls must use 140-series numbers.** Since the 12 Feb 2025 amendment, ordinary 10-digit numbers cannot be used for telemarketing ([PIB](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2102413&reg=48&lang=2), page returned 403 to me on 22 Dec 2026, so the 12 Feb 2025 date and the 10-digit ban are **unproven by the primary source**; they come from secondary summaries). TRAI's 10 Jul 2026 clarification says 140 is for promotional calls by any registered sector; 1600 is for service and transactional calls by RBI/SEBI/IRDAI/PFRDA-regulated entities and government ([TRAI PR 91/2026, not opened](https://trai.gov.in/sites/default/files/2026-07/PR_No91of2026.pdf), [SCC Online](https://www.scconline.com/blog/post/2026/07/18/trai-clarifies-1600-and-140-series-number-framework/)).
4. **Calling hours conflict with our current rule.** Promotional calls are limited to 9 am to 9 pm IST, whatever the consent ([Exotel docs](https://developer.exotel.com/docs/faqs/calling-hours)). Our standing decision is "any hour allowed". That must not apply to promotional calls. Carriers do not enforce hours for you; we must.
5. **Calls must be anchored in India.** Plivo fails calls (hangup code 4590, "India media anchoring violation") unless SIP and media terminate in India ([Plivo India SIP](https://www.plivo.com/docs/voice-agents/sip-trunking/deploy/calling-in-india), [Plivo India calling](https://www.plivo.com/docs/voice/concepts/india-calling), both read 22 Dec 2026). **Known:** our `apps/voice` engine runs on the single VM `hrvoice-vm` in zone `asia-south1-a` (Mumbai), per `docs/deploy.md` line 7 (an earlier draft here said unknown; corrected). **Still not proven:** that Plivo's media path ends in India for our calls. Test with one real call before launch (P0 task S5).
6. **New A2P rule (Third Amendment, notified 18 Sep 2026, PR 119/2026).** Anyone placing autodialed, robo, pre-recorded or AI-voice calls must declare this in advance to their operator, with the caller numbers; undeclared calls count as spam ([PIB summary via search](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2239885&reg=1&lang=1), [Mantis AI](https://mantisai.in/resources/trai-cold-calling-rules)). I could not read the official PDF (scanned image), and secondary sources disagree on start dates: some say stages at 30/60/90 days after the gazette (declaration about 17 Nov 2026, inferred), others say no date is stated. Treat the duty as **possibly already in force**. **LAWYER: confirm text and dates.**
7. **Our code has no real do-not-disturb check.** `apps/api/src/integrations/call-requests.service.ts` uses `createNoopDndChecker()` unless one is wired in. Already tracked in `docs/launch-gaps.md` (sales consent and DND blocker).
8. **DPDP core duties start about 13 May 2027** (see 3.6). Build consent, notice, retention and erasure now.

## 2. Provider comparison, India

Prices are indicative and mostly from secondary sources. "Not found" means I did not find it in public pages.

| Provider | India numbers and who can buy | Streaming for AI | Price | Concurrency | Shared pool for many customers |
|---|---|---|---|---|---|
| **Plivo** (preferred, integrated) | Fixed-line (022, 080...), and for business KYC also 140, 1600, 1601. Individuals: Aadhaar via DigiLocker, up to 5 fixed-line numbers, Rs 5,000/month usage cap, 5 concurrent calls. Business: GSTIN, Udyam or CIN, signatory Aadhaar, signed authority letter; usage cap Rs 5,00,000/month, 50+ concurrent. Business use only. India-registered only; India data region account ([KYC](https://www.plivo.com/docs/numbers/rent-india-numbers), [rules](https://www.plivo.com/docs/voice/concepts/india-calling)). No mobile or toll-free found. | Yes, two-way WebSocket; mu-law 8 kHz or PCM 8/16 kHz; one stream per call ([docs](https://docs.plivo.com/docs/voice-agents/audio-streaming/concepts/audio-streaming-guide)). | Rs 0.38/min domestic both ways, number Rs 200/month, answering-machine detection Rs 0, recording free 90 days, then Rs 0.034/min/month ([pricing](https://www.plivo.com/voice/pricing/in/), read 22 Dec 2026). | India Professional accounts default to 50 concurrent calls and 2 calls/second; Enterprise limits are set by contract, no public number ([limits](https://www.plivo.com/docs/voice/concepts/india-concurrency)). | **Possibly, under our own KYC** (one KYC per account, not per number). Platform Partners get a separate application per customer. Whether a pool for other companies' calls is allowed, and whether reselling forces the partner structure: **not found, ask Plivo**. |
| **Exotel** (integrated) | Mobile, landline, toll-free, 140/1600 via DLT. Needs approved business KYC: PAN, GST, address proof, signatory ID; 1-3 working days ([Exotel](https://exotel.com/blog/phone-numbers-options-india-mobile-landline-tollfree/), [guide, secondary](https://github.com/Sreeram4506/Voiceagent)). | Yes, AgentStream: two-way WebSocket on the Connect Voice AI path (the Stream applet is listen-only); whether it needs separate enablement: **not found** in the docs; audio format not on that page ([docs](https://developer.exotel.com/docs/agentstream/developer-guide)). | Not published. Secondary: about Rs 0.80-1.00/min outbound, Rs 0.30-0.50 inbound ([Exotel blog, claim](https://exotel.com/blog/migrate-twilio-to-exotel-voice-ai-india/)). Streaming price: not found. The figures are quoted in Exotel's blog from a third-party comparison (edesy.in), not an Exotel price list. | Not found. | Not found. Exotel says consent, content and suppression stay with the customer ([Exotel](https://exotel.com/blog/dlt-compliance-ai-voice-calling-india/)). |
| **Twilio** | Twilio's page says outbound calls to India can only be made from non-Indian numbers and Indian toll-free numbers can be reached from within India; it does not list Indian local or mobile numbers (domestic rows N/A), so availability is **unconfirmed** ([Twilio](https://www.twilio.com/en-us/guidelines/in/voice)). | Yes (Media Streams; not re-checked today). | About $0.0496/min to mobile, $0.0699 landline, plus $0.0044/min Media Streams, as of 17 Sep 2026 ([Convo360, secondary](https://convo360.ai/blog/twilio-pricing-india-ai-voice-calls/)). | Not found. | Not applicable. A foreign caller ID cannot be a 140 number. Poor fit for a product that must show an Indian number. |
| **Telnyx** | Local India mobile numbers, two-way voice, in Mumbai, Gurugram, Noida, Bangalore; KYC needed; release note dated 17 Sep 2026 ([Telnyx](https://telnyx.com/release-notes/india-mobile-numbers)). Documents: not found. | Not checked today. | Not found. | Not found. | Not found. Unknown whether it meets India media anchoring. |
| **Vonage** | India landline on request, 1-2 weeks, inbound only; toll-free 4-12 weeks ([Vonage](https://api.support.vonage.com/hc/en-us/articles/115011761808-Voice-Numbers-Features-Overview)). | Yes (not checked). | Not found. | Not found. | Not suitable for outbound from an Indian number. |
| **Tata Tele (TTBS)** | SIP trunk, Smartflo, hosted outbound dialer, 1600 series ([TTBS](https://www.tatatelebusiness.com/need/grow-your-business/)). Documents and 140 availability: not found. | No native AI-stream API found; partners connect via SIP. | Not found. | Partner claim: 20 to 1,500 concurrent calls on SIP. | Not found. |
| **Airtel (Airtel IQ / Business)** | Voice API and SIP trunks ([Airtel](https://www.airtel.in/business/b2b/voice-api)). No AI-agent product found. Operators ask for business KYC, DLT entity registration, static IP whitelist ([Vobiz, secondary](https://www.vobiz.ai/in/)). | SIP only, via a platform. | Not found. | Not found. | Not found. |
| **Jio Business** | SIP trunk, 10 to 10,000 sessions; a 1600-series trunk for BFSI ([Jio](https://www.jio.com/business/offer/sip-1600-series/)). No public programmable voice API found. | SIP only. | Fixed rental, unlimited domestic ([Jio](https://www.jio.com/business/article/what-is-sip-trunk-everything-you-need-to-know/)). Rate: not found. | Up to 10,000 sessions. | Not found. |
| **Others** (Vobiz, Knowlarity, Ozonetel, MyOperator) | Vobiz resells Airtel/Jio/Tata trunks with 140 and 1600 numbers (claim). Others not researched. | n/a | n/a | n/a | n/a |

**Transfer, voicemail and SIP.** Not verified in public docs today, except: Plivo answering-machine detection is listed at zero price; Plivo supports SIP trunking in India with the same Rs 0.38/min rate. Test transfer and voicemail detection on a real Plivo India number before promising either. Voicemail detection must also avoid silent or abandoned-call behaviour in the UK (see section 5).

**Recommendation.** Stay on Plivo India as primary (already integrated, public price, streaming, India region). Keep Exotel as the second supplier. Ask Plivo in writing: (a) can one Nexstopp KYC back numbers used for many customers' non-promotional calls, and does reselling force the Platform Partner structure; (b) how a customer's own 140 number is bought under the customer's KYC; (c) A2P declaration support; (d) raising concurrency above 50.

## 3. Rules in India (as of 22 Dec 2026)

### 3.1 The framework

- **TCCCPR 2018 and amendments.** Second Amendment, 12 Feb 2025: telemarketing only from designated series and headers, tougher complaint handling ([PIB](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2102413&reg=48&lang=2)). Complaint window 7 days from 13 Apr 2025 ([Mantis AI, citing Khaitan](https://mantisai.in/resources/trai-cold-calling-rules)).
- **Third Amendment**, announced 18 Sep 2026 (draft 13 Mar 2026, open house 3 Jun 2026): A2P definition and declaration, termination charge up to Rs 0.05/min on A2P calls outside designated series, enquiry-based commercial contact allowed for 7 days if the enquiry is kept on record, appeals, AI spam detection ([PIB search summary](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2239885&reg=1&lang=1), [TRAI PR 119/2026](https://www.trai.gov.in/sites/default/files/2026-09/PR_No119of2026.pdf), unreadable scan). Commencement dates: **not confirmed**.
- **Telecommunications Act 2023.** I did not find or read what it adds for calls. **LAWYER.**

### 3.2 Three kinds of call

| Kind | Meaning | Number | Needs |
|---|---|---|---|
| **Promotional** | Content mainly promotes a product or service. Judged by content, not intent ([Exotel](https://developer.exotel.com/docs/faqs/calling-hours)). | 140 series only | Registered sender and telemarketer, DLT, scrub against the DND register, consent, 9 am to 9 pm IST, opt-out honoured (no re-ask for 90 days, per [Mantis AI](https://mantisai.in/resources/trai-cold-calling-rules)). |
| **Service** | Relates to an existing customer relationship or an enquiry. | Fixed-line, 1601, or 1600 (regulated sectors) | Plivo says a call counts as service only with the customer's explicit consent, which lasts 7 days unless renewed or revoked ([Plivo](https://www.plivo.com/docs/voice/concepts/india-calling)). **Launch condition for recruitment on the pool:** the call must be placed within 7 days of the applicant's recorded consent, or consent is asked again. Our code today checks that consent exists, not how old it is (`call-requests.service.ts`). |
| **Transactional** | OTPs, order, payment, appointment alerts. | Fixed-line, 1601, 1600 | Service and transactional voice are not time-restricted per Exotel ([Exotel](https://developer.exotel.com/docs/faqs/calling-hours)). A reminder that also sells something may become promotional. |

DLT for voice: the calling business registers as principal entity; whoever dials for it needs the matching telemarketer role (voice calling function) ([Exotel](https://exotel.com/blog/dlt-compliance-ai-voice-calling-india/)). Exotel's DLT page lists PAN, GST or TAN, authority letter and signatory ID ([Exotel support](https://support.exotel.com/support/solutions/articles/3000101739-company-entity-registration-on-operator-s-website)). I found no description of voice content templates: **not found**, **LAWYER**.

### 3.3 Calling hours, DND, consent

- Promotional: 9 am to 9 pm IST. Exotel advises ending at least 15 minutes early (8:45 pm with no retries, earlier with retries) and suggests 10 am to 8 pm for B2C ([Exotel](https://developer.exotel.com/docs/faqs/calling-hours)). One site says 10 am; every other source says 9 ([SwitchStack, outlier](https://switchstack.io/legal-calling-hours)).
- DND: the customer's registry preference per sector blocks 140-series calls from that sector ([TRAI PR 91/2026 via SCC Online](https://www.scconline.com/blog/post/2026/07/18/trai-clarifies-1600-and-140-series-number-framework/)). We need a real DND/preference lookup through the operator or an approved scrubber. **Not found: which API we may use.**
- Plivo: 140 is for promotional calls to people who gave explicit consent only; cold calling is not allowed; both legs of every call must be in India ([Plivo](https://www.plivo.com/docs/voice/concepts/india-calling)).

### 3.4 Auto-dialer, AI and disclosure

- Under the Second Amendment, one advance written notice to the operator that you use autodialers or robocalls and why ([BotSense, secondary](https://botsense.io/blog/trai-ai-calling-rules-ucc-detection-signals/)). Third Amendment adds the A2P declaration (point 6 above).
- **AI disclosure:** no Indian rule found that forces an "I am an AI" line. This is absence only: Exotel's page does not mention AI disclosure, and I did not re-open BotSense. Our own rule (never claim to be human, say automated assistant if asked) stays. Cheap and lowers complaints; do not weaken it.
- Detection signals operators use look like our campaigns: high volume, many distinct numbers, short calls, few incoming calls ([BotSense](https://botsense.io/blog/trai-ai-calling-rules-ucc-detection-signals/)). Pace calls; do not blast.

### 3.5 Recording

India has no two-party-consent statute; a participant may record, and recordings are admissible with a Section 65B certificate ([Rest The Case](https://restthecase.com/knowledge-bank/is-call-recording-legal-in-india), secondary). Business recording still needs DPDP notice and consent. Our plan: say "this call is recorded" in the opening line or link it from the consent page (already in `docs/launch-gaps.md`). **LAWYER** to confirm wording.

### 3.6 DPDP Act 2023 and Rules 2025

| Date | What starts | Source |
|---|---|---|
| 13 Nov 2025 (one source: 14) | Rules notified; Data Protection Board provisions | [PIB](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf) |
| 13 Nov 2026 | Consent managers | [XDQ Labs](https://xdqlabs.com/blog/dpdp-rules-2025-timeline-november-2026-may-2027/) |
| **13 May 2027** | Notice, consent, security, breach notice, retention and erasure, data-subject rights | same |

- A proposal to shorten the runway (Jan 2026) was not notified as of the source's 23 Nov 2026 update; no December status found ([EkFrazo, secondary](https://ekfrazo.com/resources/blogs/is-dpdp-act-in-force-enforcement-date/)). Re-check before May 2027.
- Maximum penalties: Rs 250 crore for failing reasonable security safeguards; Rs 200 crore for breach-notification failures or children's data duties; ceilings per instance, set by the Board ([TCSA summary](https://www.tcsa.in/resources/dpdp-rules-2025-implementation-roadmap)). The Act's own schedule: not read.
- **Roles (my reading, not fetched):** the customer is the Data Fiduciary, Nexstopp is the Data Processor and needs a written contract with each customer. Consent under TRAI does not replace DPDP consent ([Plivo](https://www.plivo.com/docs/voice/concepts/india-calling)). **LAWYER.**

### 3.7 Platform versus customer liability

- Telecom side: sanctions hit whoever holds the numbers and sends the calls. If the number is ours, we are the sender in the operator's eyes, whatever our contract says. Operators and Plivo act on every complaint against the numbers ([Plivo](https://www.plivo.com/docs/voice/concepts/india-calling)).
- Exotel's guidance splits duties: customer owns consent, campaign class, suppression and script; platform provides tools and the right telemarketer role ([Exotel](https://exotel.com/blog/dlt-compliance-ai-voice-calling-india/)). That is guidance, not law.
- Not found: any statute or ruling on a voice-AI platform's liability for customer calls. **LAWYER.**

## 4. India: each use case, its class, and what must be true

Class is my reading from the rules above, not a ruling. When unclear, the product assumes the stricter class.

| Use case | Likely class | Number | Before we may call |
|---|---|---|---|
| **Recruitment screening** (applicants who applied) | **Service at best, and only with explicit applicant consent no older than 7 days** (Plivo's test). Whether it is outside commercial communication altogether is unproven. **LAWYER.** People who did not apply: promotional. | Shared pool only after the lawyer's written opinion (P1 gate) | Applicant consent recorded and under 7 days old (recorded today, age not checked), DPDP notice, recording notice, AI honesty line. |
| **Customer qualification** (people who filled a form) | Enquiry-based, but it asks about budget and need, which leads to a pitch. **Treated as promotional, so off the pool, until the lawyer says otherwise.** | Customer's own 140 number until then | Enquiry stored with time; lawyer ruling. |
| **Sales leads, cold or old lists** | **Promotional** | Customer's own 140 number | Customer DLT registration, telemarketer role, DND scrub, consent per lead, 9 am to 9 pm hard stop, opt-out list, A2P declaration. Block until all are true. |
| **Support to existing customers** | Service | Pool or fixed-line; 1601/1600 if regulated | Existing relationship; customer is sender of record. |
| **Appointment booking and reminders** | Transactional or service | Pool OK | Customer-supplied booking or consent; script must not upsell. |
| **Surveys and feedback** | Unclear: service if about a purchase, promotional if it promotes. **Treated as promotional, off the pool, until the lawyer says otherwise.** | Customer's own 140 number until then | Prior relationship; opt-out; no pitch. |
| **Order confirmation** | Transactional | Pool OK | Order record exists. |
| **Receptionist (inbound)** | Inbound, not unsolicited commercial communication | Customer's own number or our inbound number | Recording and DPDP notice. Outbound callbacks follow the class of the callback. |
| **Custom workflows** | Customer must pick the class; **default promotional, the strictest** | Own 140 number unless the customer shows a lower class and a person reviews it | Required `purpose` field. |

**Product rules this implies** (for the engineering and product specialists):
1. Every call request and campaign carries a **purpose** (promotional, service, transactional, recruitment, inbound). Promotional is gated on: customer's own 140 number, DND pass, stored consent, 9 am to 9 pm hard stop.
2. The shared pool carries only non-promotional calls, with per-customer complaint and answer-rate monitoring, and automatic pause on a customer's first complaint spike.
3. Calling hours stay configurable for non-promotional calls; for promotional they are capped at 9 am to 9 pm IST and can be narrowed but not widened.
4. A real DND/preference checker replaces the no-op one, and "stop calling" on a call sets a workspace do-not-call flag.
5. Customer terms: customer warrants consent and its class choice; we may pause on complaints; we keep call and consent logs.

## 5. Later markets, in brief

Mostly vendor blogs; none re-verified against statute today unless linked. All: **LAWYER** per country before launch.

| | United States | United Kingdom | UAE | Singapore |
|---|---|---|---|---|
| **AI voice** | FCC ruled (declaratory ruling, 8 Feb 2024) that AI-generated voices are "artificial" under the TCPA; consent needed ([Wiley](https://www.wiley.law/alert-FCC-Extends-Regulatory-Reach-Over-AI-Announces-TCPA-Restrictions-Cover-AI-Generated-Voices-in-Outbound-Calls)). Marketing needs prior express written consent. | No AI-specific rule; treat as automated marketing calls, which need consent that names automated calls ([TPS Clear](https://tpsclear.co.uk/articles/ai-cold-callers-auto-diallers-pecr)). | Telemarketing rules in Cabinet Resolutions 56 and 57 of 2024 ([Yuverse, secondary](https://www.yuverse.ai/resources/posts/tdra-telemarketing-rules-uae)). | PDPA Do Not Call provisions; No Voice Call Register wording **unproven** on the page opened ([PDPC](https://www.pdpc.gov.sg/overview-of-pdpa/do-not-call-registry/business-owner/do-not-call-registry-and-your-business)). |
| **Lists** | National Do Not Call Registry; revocation-of-consent rules were scheduled for 11 Apr 2025; the 10-business-day figure and any later delay are **unproven** ([Kelley Drye](https://www.kelleydrye.com/viewpoints/blogs/ad-law-access/eleventh-circuit-vacates-tcpa-11-consent-rule)). One-to-one consent rule was struck down 24 Jan 2025. | TPS and CTPS screening for live calls. | Do Not Call Registry run by TDRA ([TDRA FAQ](https://tdra.gov.ae/en/FAQs)). | Check the registry before calling; validity period (21 or 30 days) and B2B exemption **unproven**: the PDPC page I opened did not state them. |
| **Hours** | 8 am to 9 pm caller-local under TCPA rules: from my knowledge, **not re-checked today**. | Not found. | Secondary source: 9 am to 6 pm; official voice hours **not found** (SMS hours 7 am to 9 pm per TDRA). | Not found (one source mentions no Sunday calls; unconfirmed). |
| **Penalty** | Per-call statutory damages and FCC fines (amounts not checked). | ICO PECR maximum raised on 5 Feb 2026 to GBP 17.5 million or 4% of turnover; Ofcom up to GBP 2 million for silent or abandoned calls ([Riophany, secondary](https://riophany.io/outbound-ai-calls-uk/)). | Up to AED 150,000 (secondary). | Not found. |
| **Other** | State laws and state registries exist; not researched. | Caller ID must show; answering-machine detection is a known cause of silent calls. | Calls from numbers registered to the company's licence; 1 call a day and 2 a week if unanswered (secondary). PDPL regulations not issued (secondary). | Caller ID must not be hidden (PDPA s.45). |

**Order of entry (suggestion):** Singapore and UAE need local numbers and local entity decisions; US needs per-call consent paper trail; UK needs automated-call consent. None is a quick port. Do India first.

## 6. Needs a lawyer (list)

1. Can Nexstopp hold one KYC and run non-promotional calls for many customers on pool numbers, given Plivo's business-use-only wording and no statement on reselling? Telemarketer and DLT roles for us.
2. Does recruitment screening, survey or enquiry follow-up count as commercial communication?
3. Exact Third Amendment text, A2P declaration steps and start dates.
4. Voice content-template rules under DLT; DND scrub route.
5. Telecommunications Act 2023 duties for callers.
6. Recording notice wording; processor contract under DPDP; retention period.
7. Platform liability when a customer breaks the rules; terms of service.
8. Each later market, before any launch there.

## 7. Open facts to get (no public answer found)

- Whether Plivo's media path ends in India for our calls. (Hosting is known: Mumbai VM, `asia-south1-a`, `docs/deploy.md`.)
- Plivo: does reselling force the Platform Partner structure; whether Plivo permits one account's KYC to cover other companies' calls.
- Plivo: partner KYC process, 140 number price, A2P declaration support, transfer and voicemail behaviour in India.
- Exotel: price, concurrency, shared-number policy, AgentStream enablement terms.
- Telnyx, Tata Tele, Airtel, Jio: numbers, price, streaming.
- Official TRAI Third Amendment text (the PDF is a scanned image; get the gazette copy).
