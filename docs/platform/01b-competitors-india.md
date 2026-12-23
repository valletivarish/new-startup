# Indian voice AI competitors (22 Dec 2026)

Market Researcher, India. All outside facts were read on 22 Dec 2026, and re-checked against the cited pages the same day by a second reader. Lines marked "not re-checked" were not reopened. "Claim" = the company's own marketing. "Not found" = I could not find it, not "does not exist". Rupee conversions use about ₹92 per $1. CallKaro is in `docs/callkaro-analysis.md` (15 Dec); only changes are noted here.

## 1. What matters (read this first)

1. **Indian per-minute prices are low and falling.** Published rates sit at about ₹3 to ₹6 a minute with models included. Enterprise deals go as low as ₹1.5 (Bolna's own page). Our ₹4 plan price is mid-pack, not cheap. Premium voice at 1.5x (about ₹6 effective) matches Ringg's flat ₹6.
2. **The self-serve lane is already crowded.** Bolna ($5 free), Ringg (free credits, amount unstated), Sarvam, Smallest.ai ("Start for free") and CallKaro (not re-checked) all let a business sign up and build. "Self-serve in minutes" will not be a difference on its own.
3. **Three kinds of rival.** (a) Self-serve builders (Bolna, Ringg, Sarvam, Smallest, CallKaro). (b) Sales-led enterprise (Gnani, Skit, SquadStack, Yellow.ai, Haptik, Exotel). (c) Phone companies adding bots (Exotel, Tata, Ozonetel, Knowlarity, MyOperator). Nobody in India is a Vapi-style developer-first platform with a strong no-code builder and Indian telephony together, except possibly Bolna.
4. **Indian-language depth is Sarvam's and Gnani's ground.** They own their speech models. We rent Deepgram, Google, Gemini and ElevenLabs. We use Sarvam voices already.
5. **We are behind on everything that needs live customers**: live phone line, volume proof, case studies, certifications, payment gateway. See section 6.

## 2. Company profiles

### Bolna (Bengaluru, YC)
- **Product:** developer-friendly voice agent builder. Dashboard plus API. "Graph agents" split a call into single-job steps (as described by a third-party teardown).
- **Price (own pricing page, read 22 Dec):** pay-as-you-go from about ₹3.68 a minute (all "Value" models) or ₹5.52 (Standard). Top-ups $10 to $5,000, up to 10 concurrent calls. Pilot packs $300 or $500 at about ₹3.83 to ₹4.25 a minute, up to 25 concurrent calls. Enterprise "as low as" ₹1.5. The page contradicts itself: one section says telephony and the platform fee are included, the FAQ says they are added per minute. A teardown checked on 6 Nov 2026 says they are added. Treat the true all-in price as unknown.
- **Target:** startups and mid-size firms; 1,050 paying customers (company figure in TechCrunch, 20 Jan 2026); site logos include Varun Beverages, Spinny, Unacademy. A teardown says the count cited was 2,500 in July and 1,050 in October 2026, citing The Inference (second-hand; I did not open that source).
- **Languages:** "22+ languages" including Hinglish (claim, homepage).
- **Telephony:** bring your own: Twilio, Plivo, Vobiz, SIP. Not a carrier.
- **Self-serve:** yes, $5 free credit.
- **Integrations:** LLM, voice, telephony and CRM connectors (list not checked).
- **Security:** homepage shows ISO 27001 and DPDP badges (claim); SOC 2 not shown.
- **Funding:** $6.3M seed led by General Catalyst, announced 20 Jan 2026 (TechCrunch, via search result).
- **Independent reviews:** thin. Trustpilot shows 4 reviews, all 1-star (the page shows a TrustScore of 2.6). They cite poor support, an unanswered refund and no demo callback. The profile is unclaimed and Trustpilot does not verify reviews, so four reviews prove little. No G2 rating found.
- Sources: [pricing](https://www.bolna.ai/pricing), [teardown](https://dev.to/teardownlab/teardown-indias-voice-ai-agent-platforms-bolna-vaani-and-unleashx-compared-4b47), [Trustpilot](https://www.trustpilot.com/review/bolna.ai), [TechCrunch funding](https://techcrunch.com/2026/01/20/bolna-nabs-6-3-million-from-general-catalyst-for-its-india-focused-voice-orchestration-platform/), [homepage](https://www.bolna.ai)

### Ringg AI (Bengaluru)
- **Product:** no-code multilingual voice, chat, WhatsApp and browser agents. Own speech models and a tuned LLM.
- **Price (own page):** ₹6 a connected minute with telephony and basic analytics included. Chat or WhatsApp ₹2 per 5-minute session. Number ₹499 a month. Advanced analytics ₹2 a call. 2 concurrent calls included; 5 more for ₹1,995. Billed by the second. Failed calls free. 30 days' notice to cancel.
- **Target:** enterprises. Homepage names Groww, CRED, Flipkart, PolicyBazaar, Practo, PharmEasy, DCB Bank, eKart and others (claims). It gives no total count; I could not support "20+ enterprises" or Shell.
- **Languages:** "20+ languages" (claim, homepage); 18 per the Jan 2026 funding article.
- **Telephony:** its own, or bring your own.
- **Self-serve:** yes, free credits (amount not stated on the page); enterprise is sales-led.
- **Security:** homepage claims SOC 2 Type II and ISO 27001 (claim); will sign HIPAA BAA and GDPR addendum.
- **Funding:** $5.5M Series A led by Arkam Ventures, reported 22 Jan 2026 (CXO Digital Pulse). A $10M Series A extension in Aug 2026 appears in the AIM list only (not confirmed elsewhere). A "$15M" figure is not on the homepage text I read.
- **Independent reviews:** not found.
- Sources: [pricing](https://www.ringg.ai/pricing), [funding](https://www.cxodigitalpulse.com/ringg-ai-raises-5-5-million-series-a-to-scale-multilingual-voice-agent-platform/), [market map](https://analyticsindiamag.com/ai-startups/every-indian-ai-funding-round-of-2026-ranked)

### Sarvam voice agents (Samvaad) (Bengaluru)
- **Product:** voice agent platform on Sarvam's own models (Saaras speech-to-text, Bulbul voices, a 105B chat model). Test simulations, outbound campaigns, analytics. An MCP server lets Claude or Cursor build and deploy agents.
- **Price (own docs, read 22 Dec):** ₹3.50 a minute pay-as-you-go, Pro ₹3.25, Growth ₹3.15, Business ₹3.00. A third-party page says the monthly plans cost from ₹9,999 (Pro) to ₹1,99,999 (Business), so the lower rates need a monthly fee; the docs page does not state the fees. Enterprise (2 lakh+ minutes a month) custom, invoiced. GST: not stated. Telephony billed separately; Indian number ₹59 per 30 days. Simulated test run ₹2 each. Self-serve is prepaid credit. A third party says Sarvam's two price pages disagree on some rates, so re-check.
- **Languages:** 11 Indian languages plus English. All data, including personal data, kept in India (claim). Code-mixing: not re-checked.
- **Telephony:** rent from Sarvam or bring your own.
- **Channels:** phone, WhatsApp, web, API.
- **Self-serve:** yes (prepaid credit). Named customers on that page: none. Model names (Saaras, Bulbul, 105B model), MCP server and WhatsApp channel: not re-checked.
- **Funding:** $234M Series B, June 2026 (AIM list; "first close" not supported). Inc42 (Mar 2026) said Sarvam was in talks to raise up to $250M. IndiaAI Mission backing: not re-checked.
- **Independent reviews:** not found.
- Sources: [docs](https://docs.sarvam.ai/voice-agents/why-voice-agents), [price summary](https://www.dograh.com/hub/blogs/sarvam-ai-voice-agents), [funding list](https://analyticsindiamag.com/ai-startups/every-indian-ai-funding-round-of-2026-ranked)

### Smallest.ai (Bengaluru and San Francisco)
- **Product:** "Atoms" voice agents plus its own models: Pulse (listening), Lightning (voice), Hydra (speech-to-speech, beta).
- **Price (own page):** $0.09 to $0.21 a minute pay-as-you-go depending on models (about ₹8 to ₹19), 20 concurrent calls (no way to add more). Free credit: amount not stated ("Start for free" only). Enterprise "as low as" $0.05. Numbers $10 a month. HIPAA zero data retention $1,000 a month add-on. SOC 2 and SSO enterprise only; 99.99% uptime SLA enterprise only. Priced in dollars, so it is the dearest in India.
- **Target:** global developers and enterprises, not India-first.
- **Security:** SSO and SOC 2 for enterprise (claim); 99.99% uptime SLA on enterprise.
- **Funding:** $13M Series A led by Seligman Ventures, announced 31 Jul 2026, total above $21M ([TechCrunch](https://techcrunch.com/2026/07/31/smallest-ai-raises-13m-to-build-ultra-fast-voice-ai-that-sounds-genuinely-human/), via search). Sources disagree on founding year and base. Languages and the "Atoms", Pulse, Lightning, Hydra product names: not re-checked (the pricing page does not use "Atoms").
- **Independent reviews:** not found (reviews found were from a competing vendor's blog).
- Sources: [pricing](https://smallest.ai/pricing), [funding](https://techcrunch.com/2026/07/31/smallest-ai-raises-13m-to-build-ultra-fast-voice-ai-that-sounds-genuinely-human/)

### Gnani.ai (Bengaluru)
- **Product:** enterprise voice agents, agent assist, analytics, biometrics. Own models: Evon (language), Prisma (listening), Timbre (voice), and a speech-to-speech model (Warp on the homepage). Inc42 (31 Mar 2026) calls its agent platform Inya; the homepage does not show that name. The "Plexus" agent platform is waitlist or early access.
- **Price:** not published; demo needed. Self-serve API key exists for its models.
- **Target:** banks, lenders, telecoms. "250+ enterprises" on the homepage (claim); Inc42 quotes the CEO as saying 150+ customers and the company as claiming 200+ enterprises, so the count varies by source. Tata Motors, Bank of Baroda, Equitas named.
- **Languages:** 40+ company-wide (homepage claim); Evon 30 Indian languages plus English; Timbre voices 9 Indian languages plus English.
- **Integrations:** 150+ enterprise connectors and Pipecat and LiveKit plugins: not re-checked.
- **Security:** SOC 2 Type II, ISO 27001, PCI DSS (homepage claims). Private cloud, on-premises and air-gapped options: not re-checked.
- **Funding:** $10M Series B led by Aavishkaar Capital, 31 Mar 2026 (Inc42). Revenue figures: not found in the cited source.
- **Independent reviews:** not found.
- Sources: [site](https://gnani.ai), [Inc42](https://inc42.com/buzz/gnani-ai-raises-10-mn-to-build-sovereign-ai-voice-agents/)

### Skit.ai (New York, India team)
- Not re-checked: PitchBook returned 403 and no other source was opened. Earlier notes (debt-collection voice agents, mostly US, sales-led, $23M Series B in 2021) are unproven.
- Not a self-serve rival as far as I know. Little overlap with us except collections.
- Source: [PitchBook](https://pitchbook.com/profiles/company/180764-47)

### SquadStack (Mumbai)
- **Product:** voice AI sales agents for lenders and consumer brands. Own models (Arth, Maya).
- **Price:** no fixed per-minute rate; quoted per campaign. The ₹2 to ₹5 figure is SquadStack's description of the market range, not its own price. On 14 Sep 2026 it announced a low fixed fee plus a success fee tied to outcomes (loans disbursed, cards issued), live in banking and finance (CIOL). Its CEO is quoted as saying "two rupees a minute is a trap" (search summary).
- **Customers (claims, CIOL):** DMI Finance, BankBazaar, IndiaMART, Kreditbee, AngelOne and 60+ other brands. "50 lakh calls a day" and "93% of pilots reach production": not re-checked.
- **Self-serve:** no. Sales-led, done with the customer.
- **Funding:** not found in the sources I opened.
- Sources: [CIOL](https://www.ciol.com/news/squadstack-ties-voice-ai-fees-to-sales-outcomes-12531317), [funding page](https://indexed.vc/companies/squadstack)

### Phone companies and enterprise chat vendors
| Company | What it has | Price | Source |
|---|---|---|---|
| Exotel | AgentStream (12 Aug 2025): voice streaming for AI bots over phone, WhatsApp, in-app and browser. Claims sub-20 ms latency and "fully compliant" telephony (CIOL). Language count: not found. Also our phone carrier option. | No AI price published. 7-day trial with 500 credits (about ₹500), but AgentStream is excluded from the plans and trial and needs KYC plus a request to sales (third-party read). | [CIOL](https://www.ciol.com/news/exotel-launches-deployment-ready-developer-focused-agentstream-9651425), [pricing note](https://convo360.ai/blog/exotel-pricing-india-ai-voice-calls/) |
| Tata Communications + Tata Tele Business | SMB voice AI built on Commotion (acquired), each agent with its own business number; 600 to 800 customers onboarded at launch. Reported 29 Jul 2026. Languages not given. | Subscription tied to outcomes, not per minute (CEO quote) | [Inc42](https://inc42.com/buzz/tata-communications-expands-voice-ai-push-eyes-smb-adoption/) |
| Ozonetel, Knowlarity, MyOperator | Voice bots and agent assist on their own phone systems. Not re-checked (the comparison page was not opened). | Unproven | [comparison](https://www.vyora.ai/exotel-alternatives) |
| Yellow.ai | Voice product "Nexus Vox", launched 5 to 6 May 2026 for enterprises; claims under 400 ms latency and 20+ Indian languages. Sarvam model link appears in one wire copy only. | No rate card (MyOperator guide, a competitor). The "500 free sessions" claim is unproven. | [Business Standard release](https://www.business-standard.com/content/press-releases-ani/built-in-bharat-yellow-ai-launches-nexus-vox-the-first-enterprise-voice-ai-that-can-clone-any-voice-and-deploy-it-across-500-languages-in-under-a-second-126050600486_1.html), [MyOperator guide](https://myoperator.com/blog/voice-ai-agent-pricing-india-2026) |
| Haptik (Jio) | WhatsApp and voice agents for small businesses, no-code, 22 Indian languages (claim), run on its Interakt platform (Sep 2025). Targets clinics, institutes, real estate. | ₹10,000 for 2,000 conversations, then ₹3 to ₹5 per conversation (per conversation, not per minute) | [YourStory](https://yourstory.com/2025/09/jios-haptik-rs-10000-whatsapp-ai-agents-small-businesses) (via search), [BusinessToday](https://www.businesstoday.in/technology/news/story/haptik-launches-whatsapp-ai-agents-for-smbs-starting-at-rs10000-492296-2025-09-04) |

Phone-company bots are usually tied to their own numbers and sold by sales. None found with a free self-serve test call.

### Newer Indian entrants (2026)
| Company | What | Funding | Source |
|---|---|---|---|
| Vaani AI Research | Own speech models; self-serve launch 29 Oct 2026, 1,000 free credits in a Product Hunt promo; no public price. Bajaj Finance invested $1M around 14 to 15 Dec 2026, after a $400,000 pre-seed in 2025. | $1.4M total (1M + 0.4M) | [teardown](https://dev.to/teardownlab/teardown-indias-voice-ai-agent-platforms-bolna-vaani-and-unleashx-compared-4b47), [Business Standard](https://www.business-standard.com/companies/news/bajaj-finance-invests-1-mn-in-vaani-ai-to-scale-multilingual-voice-tech-126121401136_1.html) (via search) |
| UnleashX | "AI employees", 15 roles; per-minute pricing unpublished, contact sales; claims 10M calls in 4 months (own material, called unverified by the teardown) | not found | teardown |
| Dograh | open-source, self-hosted voice platform (not re-checked) | not found | [market map](https://github.com/adityaaviero47/india-voice-ai-market-map) |
| Vodex | not re-checked (older voice AI for sales) | not re-checked | [Tracxn](https://tracxn.com/d/companies/vodex/__0aP9rXu4Wjq9COIsS0h7RNfgipRvHtvKhmxp6KRd_SA) |
| Arrowhead | BFSI sales and support voice (customers not re-checked) | $3M seed, Jan 2026 (AIM list) | [AIM](https://analyticsindiamag.com/ai-startups/every-indian-ai-funding-round-of-2026-ranked) |
| Karta AI | inbound calls for banks, lenders, fintechs and insurers | $3M seed, 22 Oct 2026 | [news](https://indianstartupnews.com/funding/voice-ai-startup-karta-ai-raises-3-million-in-seed-funding-led-by-peercapital-and-cedar-hill-12738027) |
| RevRag.AI | AI relationship managers for lenders and insurers; 45+ customers (company figure, 14 Oct 2026) | $2.5M seed, led by Accion Ventures | [Inc42](https://inc42.com/buzz/fintech-saas-startup-revrag-ai-nets-2-5-mn-to-build-ai-relationship-managers-for-lenders-and-insurers/) |
| Vobiz | Indian AI-first telephony (SIP, DIDs); Inc42 (6 Jun 2026) lists Bolna, Sarvam, Razorpay, Smallest.ai as customers. A possible carrier for us. DLT and spam labelling: not found. | $1M seed led by Piper Serica, about May 2026 | [Inc42](https://inc42.com/startups/how-vobiz-ai-is-building-the-backbone-of-indias-voice-ai-boom/), [Entrackr](https://entrackr.com/snippets/telephony-infra-startup-vobizai-raises-1-mn-led-by-piper-serica-11801843) (via search) |
| SuperBryn | not re-checked | not re-checked | market map |

Nearly all new money goes to banking, lending and insurance. Horizontal self-serve for small businesses is less funded.

### CallKaro: what changed since 15 Dec
No new funding, launch or news found in 2026 searches ([Crunchbase](https://www.crunchbase.com/organization/callkaro-ai) still shows 1 to 10 staff and no rounds). I could not read their live pricing page today (page returned empty), so the earlier figures stand: from ₹4.5 a connected minute, 2,000 free credits. Everything else in `callkaro-analysis.md` is unchanged.

## 3. Price table (per minute, ex-GST unless noted)

| Vendor | Entry | Notes |
|---|---|---|
| Nexstopp (plan) | about ₹4 | Membership with minutes per 30-day cycle; premium voice 1.5x |
| CallKaro | from ₹4.5 | Dynamic plan unpublished |
| Bolna | ₹3.68 to ₹5.52 | Telephony and fee unclear; enterprise to ₹1.5 |
| Ringg | ₹6 | Telephony included; by the second |
| Sarvam | ₹3.00 to ₹3.50 | Lower rates need a monthly plan fee (third party: ₹9,999 to ₹1,99,999); telephony extra; number ₹59 a month; GST not stated |
| SquadStack | Quoted per campaign; outcome-based fee announced | Lending only for outcome model; ₹2 to ₹5 is its market-range claim |
| Smallest.ai | $0.09 to $0.21 (about ₹8 to ₹19) | Dollar billing |
| Gnani, Skit, Exotel AI, Yellow.ai | not published | Sales-led. Haptik: per conversation, not per minute. |
| Market range (vendor claims) | ₹2 to ₹6 (SquadStack, [CIOL](https://www.ciol.com/news/squadstack-ties-voice-ai-fees-to-sales-outcomes-12531317)); headline ₹5.5 to ₹6 ([MyOperator guide](https://myoperator.com/blog/voice-ai-agent-pricing-india-2026), a vendor blog) | 

## 4. Feature matrix
Same rows as the global matrix. Cells are short on purpose. "?" = not found. "Claim" = from the vendor. Nexstopp column is our own state from `docs/launch-gaps.md` (22 Dec): built, not yet proven live.

### 4a. Self-serve builders
| Row | Nexstopp | CallKaro | Bolna | Ringg | Sarvam | Smallest.ai |
|---|---|---|---|---|---|---|
| Voice quality | ElevenLabs v4 Turbo, Google, Sarvam voices; 8 voices, 4 Indian-accent. Not yet judged by customers | ElevenLabs, Sarvam, Cartesia (claim) | Pick own voice vendors | Own TTS (claim) | Own Bulbul v3/v4 | Own Lightning |
| Latency | Not published; not benchmarked | 600 ms (claim, not re-checked) | not re-checked | ? | ? | not checked |
| Agent setup | Self-serve app; hiring template; browser test call | Prompts, flows, mostly done for you | Dashboard, graph agents | No-code | Platform, MCP; not no-code per docs | Builder, free agents |
| Workflow automation | Job flows, n8n, Power Automate, API | Functions, CRM, workflows | API, webhooks (?) | Workflows (?) | Campaigns | ? |
| Inbound / outbound | Both; incoming calls and receptionist built | Both | Both | Both | Both | Both |
| Telephony | Exotel, Plivo; shared pool; no live line yet | Own numbers, SIP, number buying | Bring your own | Own or BYO | Own number or BYO | $10 numbers or BYO |
| Campaigns | Basic; "call again" in progress | Up to 5,000 per batch | Batch (?) | Yes (?) | Yes | ? |
| Knowledge | Knowledge base exists | PDF, CSV, site | ? | ? | ? | KB add-on, $3 per GB |
| Tool calling | Calendar and sheets behind ports; MCP | Custom functions, Cal.com | Yes | ? | Via your code or MCP | ? |
| Integrations | n8n, Power Automate, SDKs | HubSpot, LeadSquared, WhatsApp | LLM, CRM, telephony | Some, extra charge | WhatsApp, web | ? |
| Analytics | Summaries, transcripts, recordings | 40+ variables, AI auditor | ? | Basic, ₹2 for advanced | Dashboards, test runs | ? |
| Developer APIs | REST, JS and Python SDKs, MCP | API, CLI, MCP | API-first | ? | APIs, MCP | APIs |
| Pricing | about ₹4, memberships | from ₹4.5 (not re-checked) | ₹3.7 to ₹5.5 | ₹6 | ₹3 to ₹3.5 plus plan fees | $0.09+ |
| Enterprise | None yet | Enterprise plan | Custom, to ₹1.5 | On-prem option (not re-checked) | Enterprise tier | SSO, SOC 2, 99.99% SLA |
| Security and compliance | RLS database; consent and DND checks partly open (launch-gaps) | Truecaller on Enterprise (not re-checked) | ISO 27001, DPDP (claim) | SOC 2 Type II, ISO 27001 (claim) | India data stay (claim) | SOC 2 on enterprise (claim) |
| Customer experience | No customers yet | 100+ to 500+ (claim); no reviews | 1,050 paying (company figure); 4 one-star Trustpilot reviews | Many named logos (claims) | none named | global |

### 4b. Enterprise and telco
| Row | Gnani | SquadStack | Skit | Exotel | Tata Tele / others |
|---|---|---|---|---|---|
| Voice quality | Own models | Own models | ? | Via partners | ? |
| Latency | claim only | ? | ? | sub-20 ms (claim, CIOL) | ? |
| Agent setup | Vendor-built; Plexus waitlist | Vendor-built | Vendor-built | Developers or vendor | Vendor |
| Workflow automation | 150+ connectors (claim) | Sales funnel mapped with customer | Collections flows | Applets, API | ? |
| Inbound / outbound | Both | Outbound sales | Collections | Both | Both |
| Telephony | Deployed with enterprise | Own | Own | Is the carrier | Is the carrier |
| Campaigns | Yes | 50 lakh calls a day (claim) | Yes | n/a | ? |
| Knowledge | ? | ? | ? | ? | ? |
| Tool calling | CRM, banking | Lender systems | Billing systems | Webhook | ? |
| Integrations | 150+ (claim) | Lender stacks | Collections tools | Own platform | ? |
| Analytics | Yes, plus biometrics | Outcome reports | Yes | Own | ? |
| Developer APIs | Model API self-serve | No | No | WebSocket API | ? |
| Pricing | Quote | Quoted per campaign or outcome | Quote | Quote | Outcome subscription |
| Enterprise | Private cloud, air-gapped | Core | Core | Core | Core |
| Security and compliance | SOC 2, ISO, PCI (claims) | ? | ? | "Fully compliant" (claim) | ? |
| Customer experience | 250+ enterprises (claim) | Named lenders (claims) | not re-checked | Large base (not checked) | 600 to 800 onboarded at launch |

## 5. Independent reviews
Almost none exist. Bolna has 4 Trustpilot reviews, all 1-star, mostly support complaints (unclaimed profile). Other vendors: no ratings found on G2 or Trustpilot through search. Most "best of" pages are written by competing vendors (Ringg, Botcadence, Dograh, MyOperator, Retell), so I used them only for prices and marked them as such. Nobody has published a fair call-quality comparison. A blind side-by-side test of real Hindi and English calls would be new evidence.

## 6. Openings for Nexstopp, and where we are behind

### Where we are behind (honest)
- **No live phone line, no paying customers, no case studies.** Every serious rival has logos (claims) and volume.
- **No own speech models.** Sarvam, Gnani, Smallest and Ringg own theirs. We rent ours, so our cost and quality depend on suppliers.
- **Language depth.** Sarvam covers 11 Indian languages plus English with its own models, Gnani 30 (Evon). We run 11 languages but some fixed lines (stalls, closings) still fall back to English (launch-gaps).
- **Certifications.** Gnani, Ringg and Bolna claim SOC 2 or ISO 27001. We have none.
- **Payments.** Manual only, no gateway, no GSTIN yet. Bolna, Ringg and Sarvam self-serve top-ups: payment methods not checked.
- **Reliability gaps** in launch-gaps: silent failures, no auto retry for unanswered calls, no live-call cap.
- **Price is not an edge.** Sarvam at ₹3 to ₹3.5 and Bolna at ₹3.68 are below our ₹4.
- **Breadth.** CallKaro has a CRM, WhatsApp and chat; Ringg has chat and browser agents. We are voice only.

### Openings
1. **Horizontal and no-code for non-technical teams.** Bolna is developer-first and Sarvam describes a platform, not a no-code builder. Ringg and CallKaro are the real match. Gnani, Skit and SquadStack are sales-led and lending-heavy, so a clinic, school or shop gets little attention from them.
2. **Test before paying.** A free browser test call with a real summary and transcript. Rivals give credits but I found none that stress a free first call without verification. CallKaro needs business verification for full access.
3. **Clear all-in price.** Bolna's page contradicts itself on telephony and fees and Sarvam bills telephony separately and ties lower rates to plan fees; CallKaro's dynamic plan is unpredictable; Smallest bills in dollars. One rupee price with number, voice and GST stated is a real selling point. Ringg is the model to beat here.
4. **Indian-accent voices with a speaking style per job** (4 Indian voices already). Needs blind tests to be a claim.
5. **Shared number pool, no KYC.** Faster start than rivals who ask for verification (Exotel's AgentStream needs KYC). Risk: spam labels and rules. Check TRAI and DLT rules before promoting this.
6. **Developer surface outside India's usual set:** MCP, JS and Python SDKs, n8n and Power Automate. Only Sarvam and CallKaro show MCP. Few Indian rivals show Power Automate.
7. **Receptionist with calendar and incoming calls** for small businesses. Haptik (Jio) already sells WhatsApp and voice agents to small clinics and institutes from ₹10,000 for 2,000 conversations, so this is not empty ground; Tata Tele also targets small businesses. Phone-company bots are quote-based. Appointment-heavy small firms are least served.
8. **Outcome-based pricing is arriving** (SquadStack, Tata). Worth watching, not copying. A later option for lead and booking use cases.
9. **Trust gap in the leader.** Bolna has four 1-star Trustpilot reviews (thin evidence) and a teardown reports its customer count fell from 2,500 to 1,050. A responsive, human support promise is cheap to offer.

### What to do next (research suggestions, not decisions)
- Run a blind test: 20 identical calls on Nexstopp, CallKaro, Bolna and Ringg in Hindi and English; measure delay, interruptions and name or number errors.
- Check Vobiz as an Indian carrier option beside Plivo and Exotel (price, DLT, spam labelling).
- Open the live pricing pages of Ringg, Bolna and CallKaro again before any public price change; they move.

## 7. Unknowns
- Latency for every rival except their own claims.
- Whether Bolna's price includes telephony.
- Ringg's true funding (5.5M confirmed; the 10M extension is in one list only; "15M" not found).
- Gnani's "Inya" name (Inc42) versus the Evon and Timbre names on its homepage; Gnani revenue figures.
- CallKaro's current price page (still empty to a fetcher on the second reader's check, 22 Dec).
- Sarvam's plan fees, GST treatment and whether the two price pages agree.
- Skit.ai, Vodex, SuperBryn, Dograh, Knowlarity, Ozonetel and MyOperator details (not re-checked).
- Any customer review beyond Trustpilot.
