# 01a. Global competitors: voice-agent platforms

Market Researcher, global. Written 22 Dec 2026. Every outside fact has its link; "read" is the date I opened the page (all 22 Dec 2026). Prices are in USD as listed. "Claim" = the company's own marketing. "Not found" = I could not confirm it.

## 1. What matters (read this first)

1. **The field has split into three layers.** (a) Developer toolkits you assemble (Vapi, Pipecat, LiveKit). (b) Turnkey platforms with a builder (Retell, Bland, Synthflow, Thoughtly). (c) Model or carrier companies moving up into agents (ElevenLabs, Cartesia, Telnyx). Nexstopp's no-code builder plus its own engine sits across (b) and (c).
2. **Headline prices hide the real bill.** Vapi's $0.05/min is hosting only; speech, model and phone are extra. Retell's $0.055/min is also platform only. The all-in figure is 2x to 6x the headline.
3. **We found nobody who ships India compliance** (absence in the pages and sources opened, not proof; Retell's was "not found in any source I could open", section 6). No platform below has TRAI DND scrubbing, DLT, 140/1600-series handling or Indian-language depth as a built-in product (see section 6). This is Nexstopp's opening.
4. **Complaints are the same everywhere:** hidden cost stacking, weak support below enterprise, lag or robotic voice without tuning, features locked to enterprise, breaking platform changes.
5. **Independent reviews are scarce.** Most "comparison" blogs are written by a competitor or an affiliate. I flag this per row. Trustpilot counts are small.

## 2. Price at a glance (per minute, before tax)

| Platform | Platform fee | Other things you pay | Rough all-in | Source (read 22 Dec 2026) |
|---|---|---|---|---|
| Vapi | $0.05 hosting | STT ~$0.01, LLM $0.008-0.045, TTS $0.015-0.024, phone by carrier | $0.08-0.13 plus phone (vendor's own 1,000-min example) | [vapi.ai/pricing](https://vapi.ai/pricing) |
| Retell | $0.055 voice infra | LLM $0.0016-0.64 (Tell-1 $0.035), voice $0.015, ElevenLabs voice $0.04-0.10, phone $0.015 US | $0.105 with Tell-1 and own telephony (vendor); Cekura puts $0.07-0.31 | [retellai.com/pricing](https://www.retellai.com/pricing) |
| Bland | None on Start; $299/month on Build | Phone separate (own carrier or pass-through) | $0.14 Start, $0.12 Build; model, STT, TTS included | [bland.ai/pricing](https://www.bland.ai/pricing) |
| Synthflow | Not published | Custom annual contract; scoping call first | Not found | [synthflow.ai/pricing](https://synthflow.ai/pricing) |
| ElevenLabs agents | Plan minutes, then $0.08 over quota | LLM billed extra; telephony at cost; burst calls $0.16 | $0.08 plus LLM | [elevenlabs.io/pricing/agents](https://elevenlabs.io/pricing/agents) |
| Telnyx | $0.05 voice engine | LLM extra, phone from $0.0032, recording $0.002 | About $0.06 (vendor example: $0.05 + $0.0064 LLM) | [telnyx.com](https://telnyx.com/products/voice-ai-agents) |
| Cartesia | $0.03 managed agent | LLM extra; own number +$0.014 | $0.03 plus LLM, phone | [cartesia.ai/pricing](https://cartesia.ai/pricing) |
| Thoughtly | Not published | "Unlimited minutes", capped by concurrency; quote only | Not found | [thoughtly.com/pricing](https://www.thoughtly.com/pricing) |
| LiveKit Cloud | $0.01 session beyond plan | Inference and SIP; plans $0 / $50 / $500 per month | About $0.048 phone example (vendor's) | [livekit.com/pricing](https://livekit.com/pricing) |
| Pipecat | Free (BSD-2) | Your own services and hosting | Cost of the parts you pick | [docs.pipecat.ai](https://docs.pipecat.ai/getting-started/introduction) |
| Nexstopp (for scale) | About 4 rupees/min membership | Premium voice = 1.5 min per min | Not in USD; see platform-plan | internal |

Reading it: Western all-in prices run roughly $0.06 to $0.15 a minute before phone charges. Indian vendors quote in rupees (section 6).

## 3. Platform profiles

### Vapi (developer platform)
- **Does today:** assistants (speech, model, voice, tools), "squads" that hand over between assistants, config-as-code with CLI, simulations before launch, call review with alerts. [docs](https://docs.vapi.ai/quickstart/introduction)
- **Campaigns:** CSV, manual or API contacts; schedule up to 7 days ahead with a calling window and time zone; max concurrency setting; webhook pre-dial check. Config is read-only once launched; free Vapi numbers cannot run campaigns. [docs](https://docs.vapi.ai/outbound-campaigns/quickstart)
- **Limits by tier:** concurrent calls 4 / 10 / 30; data kept 14 / 30 / 180 days. Pro: 99% uptime SLA. Premier (enterprise, sales only): 99.9% uptime SLA, SSO, 1-hour P0 response (claims). Plans: Core $29/month, Pro from $999/month. HIPAA is a $2,000/month add-on; no SOC 2 claim on the pricing page. [pricing](https://vapi.ai/pricing)
- **Builder:** prompt-first, aimed at engineers; visual workflows exist but I did not confirm detail from docs.
- **Complaints:** Trustpilot 2.2/5 from 14 reviews (3 in the last 12 months); billing seen as unclear, slow or bot-only support, cancellation trouble, lag, settings not saving. Sample is tiny; the profile is unclaimed and Vapi does not invite reviews. [Trustpilot](https://www.trustpilot.com/review/vapi.ai) (read 22 Dec 2026). Quiq's review repeats this, but Quiq sells a rival product (updated 17 Aug 2026). [Quiq](https://quiq.com/blog/vapi-ai-review/)

### Retell AI (turnkey, strongest independent ratings)
- **Does today:** single-prompt and node-based "conversation flow" agents, knowledge base from sites and files, custom functions, live monitoring with listen-in and takeover, custom dashboards, automatic quality checks, REST API, Node and Python SDKs, MCP server, webhooks, web widget. [docs](https://docs.retellai.com/general/introduction)
- **Extras are billed:** knowledge base +$0.005/min, PII removal +$0.01/min, guardrails +$0.005/min, batch dial +$0.005/dial, branded caller ID +$0.10/call, AI quality assurance $0.10/min. 20 concurrent calls included, more at $8 each per month. [pricing](https://www.retellai.com/pricing)
- **Billing rules:** per second, silence and hold are billed; failed calls are not.
- **Compliance (claim):** SOC 2 Type I and II, HIPAA with BAA, GDPR. Wording differs between sections of the page.
- **Scale:** a $100M annualized revenue run rate was in an earlier draft; the cited page (Cekura) does not say this. Unproven, do not use.
- **Complaints:** outages and lag on long calls, post-payment support, batch problems (one report of calls placed at 2:32 AM outside the set window), agents sound robotic without tuning. Retell's Trustpilot and G2 scores were in an earlier draft but are not on the cited page; unproven, removed. The one cited page is Retell's own blog, so it favours Retell. [source](https://www.retellai.com/blog/vapi-vs-bland)

### Bland AI (turnkey, enterprise-leaning)
- **Does today (docs may be dated):** Retell's Bland review says a new agent builder replaced pathways and personas in Sept 2026, with migration due 15 Nov 2026, so the next line may describe the old builder. [source](https://www.retellai.com/blog/bland-ai-reviews) (competitor-written). "Pathways", a visual node flow with versions (draft, staging, production), webhook and knowledge-base nodes, transfer, global nodes, variables, text and voice testing, per-node unit tests on past calls. [docs](https://docs.bland.ai/tutorials/pathways) Docs hub lists SMS, web and email channels, evaluations, MCP and SDKs. [docs](https://docs.bland.ai/welcome-to-bland)
- **Plans:** Start $0.14/min (10 concurrent, 100 calls/day, 1 voice); Build $0.12/min plus $299/month (50 concurrent, 2,000 calls/day, 5 voices). Transfer minutes billed separately ($0.05 Start, $0.04 Build). Enterprise: isolated infrastructure, BAA, SSO, data residency, forward-deployed engineers. [pricing](https://www.bland.ai/pricing)
- **Complaints:** robotic voice, slow on interruptions, support only for enterprise, agents or knowledge bases wiped by platform changes, self-serve rate rose from $0.09/min in Dec 2025, pathways replaced by a new agent builder in Sept 2026. Outage and Trustpilot-count claims not confirmed on the cited page; evidence is thin. [summary](https://www.retellai.com/blog/bland-ai-reviews) (competitor-written)
- **Latency:** Retell's blog reports measured ranges of 500-900 ms for Vapi and 700-1,500 ms for Bland; Retell gives none for itself. Bland claims sub-400 ms (docs) and sub-200 ms (website); one user test saw about 800 ms. [Retell blog](https://www.retellai.com/blog/vapi-vs-bland), [Bland review](https://www.retellai.com/blog/bland-ai-reviews) (both competitor-written). The earlier 850 ms figure and the 50-call load test are unproven.

### Synthflow (enterprise no-code)
- **Does today:** agent from a text description; actions (transfer, book, call APIs); workflows triggered by events; knowledge from documents and sites; batch campaigns; buy or import numbers; CRM, calendar, webhooks; analytics and call export. [docs](https://docs.synthflow.ai/)
- **Pricing:** old monthly plans and per-minute rates no longer sold to new customers; custom annual contract after a scoping call. [pricing](https://synthflow.ai/pricing)
- **Compliance (claim):** SOC 2 Type 2, ISO 27001, GDPR, HIPAA with BAA, PCI DSS, ISO 42001, DORA, EU AI Act; 99.99% uptime is marketing, not a contract.
- **Complaints:** not found in independent sources during this pass.

### ElevenLabs agents (voice-model company, now a platform)
- **Plans:** Free 15 min (4 concurrent) up to Business $990 for 12,375 min (40 concurrent); over quota $0.08/min; burst up to 3x concurrency at $0.16/min; LLM billed extra or bring your own; telephony at cost; unlimited agents. [pricing](https://elevenlabs.io/pricing/agents) (the page's own table layout was unclear; confirm in-product).
- **Enterprise (claim):** BAA, custom SSO, SLAs. [pricing](https://elevenlabs.io/pricing)
- **India:** Forbes reports ElevenLabs entering Sarvam's home market. [Forbes, 15 Dec 2026](https://www.forbes.com/sites/janakirammsv/2026/12/15/elevenlabs-takes-the-voice-ai-battle-to-sarvams-home-turf/) (paywalled; read via search summary only): free credits for 1,000 Karnataka startups, India said to be its second-largest market outside the US, Karnataka deal in Oct 2026.
- **Builder, campaigns, analytics detail:** not confirmed from docs in this pass.

### Newer companies worth watching
| Company | What it is | Why watch | Source |
|---|---|---|---|
| Cartesia | Voice-model maker; "Line" agent platform; Managed Agents (Oct 2026) | Cheapest managed rate ($0.03/min), SOC 2 Type II (claim), Hindi not listed on pricing page. Funding ($186M) and the Oct 2026 Managed Agents date are unproven (not on the cited page) | [pricing](https://cartesia.ai/pricing) |
| Telnyx | Licensed carrier with its own voice-AI stack | Owns the phone network, A-level STIR/SHAKEN, claims under 500 ms end to end in the body (metadata says sub-200 ms); 80+ languages appears only in the page metadata; SOC 2 Type II (claim) | [page](https://telnyx.com/products/voice-ai-agents) |
| Thoughtly | No-code inbound and outbound with CRM sync | 200+ integrations, auto-QA from Scale tier (not Flex), 10 concurrent calls on Flex and 100+ on Scale, quote-only pricing. "Unlimited" minutes conflicts with its FAQ on allowances. $8.5M raised is unproven | [pricing](https://www.thoughtly.com/pricing) |
| Hamming AI | Testing and monitoring for voice agents | Not verified; no source read | not found |

### Open source frameworks
| Framework | Licence | What it gives | What you still build | Source |
|---|---|---|---|---|
| Pipecat | BSD-2 | Python pipeline for audio, speech, model and transport; claims 150+ services (intro page) and typical 500-800 ms turns (learn page, no benchmark given); Pipecat Cloud hosting (managed or own VPC) | Everything product-side: builder, billing, numbers, campaigns, compliance. Telephony and Flows pages not read | [intro](https://docs.pipecat.ai/getting-started/introduction), [learn](https://docs.pipecat.ai/pipecat/learn/overview) |
| LiveKit Agents | Apache 2.0 | Python or Node agents in rooms, SIP calls in and out, own turn-detection model, plugins, no-code Agent Builder, Cloud or self-host with Kubernetes | Same product layer; Cloud has plans $0 / $50 / $500 | [docs](https://docs.livekit.io/agents/), [pricing](https://livekit.com/pricing) |
| Vocode | Open source toolkit | Not assessed; earlier funding claim unproven | | not found |
| Bolna (India) | Voice-agent platform; GitHub framework not verified | See section 6 | | [Edesy](https://edesy.in/blog/sarvam-ai-competitors-india-2026) |

Nexstopp's own engine is Pipecat-based, so it sits in this family: the competitive question is the product layer, not the audio pipeline.

## 4. Feature matrix

Legend: **Strong** = documented and deep; **Yes** = documented; **Part** = partial or paid add-on; **Ent** = enterprise or sales only; **?** = not confirmed in this pass. Based on docs and pricing pages read 22 Dec 2026, not on hands-on tests.

| Area | Vapi | Retell | Bland | Synthflow | ElevenLabs | Telnyx | Cartesia | Pipecat / LiveKit |
|---|---|---|---|---|---|---|---|---|
| Voice quality | Pick any vendor voice | Yes; ElevenLabs voices at higher price | Yes, few voices on low plans; "robotic" complaints | ? | Strong (own models) | ? | Strong (own models) | You choose |
| Latency | 500-900 ms measured (Retell blog) | Not published | 700-1,500 ms measured (Retell blog); claims sub-400 | ? | ? | Claims under 500 ms | ? | Pipecat claims 500-800 ms |
| Agent setup | Code and dashboard | Prompt or flow, no code | Pathway builder | Text description, no code | Dashboard | Dashboard and API | Playground | Code (LiveKit also has a builder) |
| Workflow automation | Squads, workflows | Node flows | Pathways with versions | Event workflows | ? | ? | ? | You write it |
| Inbound / outbound | Both | Both | Both | Both | Both | Both | Both | Both with SIP |
| Telephony | Twilio, Vonage, Telnyx, SIP | Retell numbers (US, Canada), SIP | Own carrier or pass-through | Buy or import | Pass-through, SIP | Own carrier | Own number or BYO | SIP |
| Campaigns | Yes (schedule, window, concurrency) | Batch, per-dial fee | Batch (not in pathway docs) | Yes | ? | ? | ? | No |
| Knowledge | Yes | Yes (paid per minute) | Yes (10 / 50 / unlimited by plan) | Yes | ? | ? | Yes (per summary) | You build |
| Tool calling | Yes | Yes | Webhook nodes | Actions | Yes | Yes | Yes | Yes |
| Integrations | API-led | CRM, helpdesk, calendar | Webhooks | CRM, calendar | ? | ? | ? | Plugins |
| Analytics and QA | Simulations, alerts | Dashboards, QA ($0.10/min) | Analytics, evals | Volume, outcomes, export | ? | ? | Evals (free for now) | LiveKit evals |
| Developer APIs | Strong | Strong, MCP | SDKs, MCP | Yes | Yes | Yes | Yes | Native |
| Pricing clarity | Poor (stacked) | Medium (many add-ons) | Good (bundled, but caps) | Poor (quote) | Medium | Good | Good | Varies |
| Enterprise | SLA, SSO, ZDR | Custom MSA, SSO | Isolated infra, BAA | Strong claims | BAA, SSO | Yes | VPC, BAA | Self-host |
| Security / compliance | HIPAA add-on | SOC 2, HIPAA, GDPR (claim) | BAA, residency (Ent) | Broad list (claim) | BAA (Ent) | SOC 2 II (claim) | SOC 2 II (claim) | Yours |
| Customer experience | Support complaints | Best reviewed | Mixed, thin evidence | None found | ? | ? | ? | Community only |

## 5. Complaints that repeat (independent-leaning sources only)

| Theme | Where | Evidence |
|---|---|---|
| Real cost far above the headline | Vapi, Retell | [Trustpilot summary](https://www.trustpilot.com/review/vapi.ai), [Quiq](https://quiq.com/blog/vapi-ai-review/) |
| Support is slow or bot-run below enterprise | Vapi, Bland | same; [Bland summary](https://www.retellai.com/blog/bland-ai-reviews) |
| Voice sounds robotic until tuned | Bland (competitor-written source); Retell claim unproven | [source](https://www.retellai.com/blog/bland-ai-reviews) |
| Calls outside the set window, batch bugs | Retell | same |
| Platform changes break live agents | Vapi, Bland | same |
| Latency rises under load | Load-test figures (Retell +50%, Vapi +34%) unproven; removed | none verified |

Bias warning: several top search results are Retell's own blog or affiliates of Vapi. No neutral head-to-head lab test found.

## 6. Where they are weak for an Indian small or mid-size business

| Gap | Evidence | Nexstopp angle |
|---|---|---|
| **Indian numbers** | Retell sells numbers only in the US and Canada; other number origins need custom telephony (Retell staff reply). A community member, not Retell, says Indian rules need an India-based SIP route. [Retell community](https://community.retellai.com/t/needed-to-add-indian-number-to-make-call-to-indian-candidate/981) | Shared pool of Indian numbers, no customer KYC (decision) |
| **TRAI rules not built in** | Retell DND/DLT handling: not found in any source I could open (an earlier claim of "none" is unproven). Rules per the list: 140 series for promotional calls; 1600 series for service calls by BFSI and government; 1601 series (Aug 2026) for service calls outside those; A2P declaration under the Third Amendment of 18 Sep 2026. [awesome-voice-ai-india](https://github.com/MiraiMinds/awesome-voice-ai-india) (page last checked 1 Dec 2026; not legal advice) | Calling hours per customer, DND check, number series, consent log |
| **Media must stay in India** | Plivo says voice-agent SIP media must end on infrastructure in India or the call fails (same source). | Own engine and Plivo/Exotel paths |
| **Indian languages** | Language lists for Retell and Bland: not verified in this pass; earlier statements are unproven. Cartesia: Hindi not found on its pricing page. Sarvam's Saaras covers 22 Indian languages plus English (via Forbes/Edesy summaries); Bolna's count is not confirmed. | Sarvam voices already in engine; prove Hinglish on a recording |
| **Price vs rupee budgets** | Western all-in $0.06-0.15 plus phone, billed in USD with cards and add-ons. Indian vendors: Sarvam from 3.50 rupees/min ex GST (telephony extra) and Ringg from 6 per connected minute ([Ringg blog](https://www.ringg.ai/blog/best-voice-ai-startups-india), Ringg is a seller); Bolna $0.06/min Pilots plan, converted to 5.52 rupees ([Edesy](https://edesy.in/blog/sarvam-ai-competitors-india-2026), competitor blog). Not verified on vendor sites. [Ringg blog](https://www.ringg.ai/blog/best-voice-ai-startups-india), [Edesy](https://edesy.in/blog/sarvam-ai-competitors-india-2026) | About 4 rupees/min prepaid membership sits in the middle; show total, no stacking |
| **Complexity for non-technical owners** | Vapi and LiveKit assume engineers; Bland, Synthflow, Thoughtly use quotes and sales calls. | Self-serve, templates, test-before-publish |
| **Billing and invoicing** | No GST invoicing, rupee payments or UPI found on any Western pricing page. Not found does not prove absent. | GSTIN pending (founder rule: no sales before it) |
| **Support hours and language** | Support complaints below enterprise (Vapi, Bland). | Support in India hours and languages |
| **Data residency** | Residency only on Bland Enterprise, Retell custom terms, Telnyx for EU. India residency not found anywhere. | Host in India; say so only once true |

## 7. Honest read for Nexstopp

- **Parity needed to compete with Western tools:** campaigns with windows and concurrency, node flows, simulations before launch, quality scoring, MCP and SDKs, simple prices. Most already exist in the repo; check `docs/launch-gaps.md`.
- **Where we can win in India:** Indian numbers and TRAI handling out of the box, Hindi and regional languages that sound natural, rupee prepaid minutes, WhatsApp-style simplicity for a shop owner.
- **Risks:** Retell is the best-rated platform I could find (revenue claim unproven) and could add India quickly; ElevenLabs is entering India; Indian specialists (Sarvam, Bolna, Ringg, Gnani, Smallest) already own the language story. Section 02 should compare them in detail.

## 8. Not found or not checked
- Hands-on voice quality and latency tests (all latency figures are third-party or claims).
- ElevenLabs builder, campaign and analytics detail; Cartesia Hindi support; Synthflow independent reviews; Telnyx workflow builder.
- Pipecat telephony and Flows pages; LiveKit India SIP.
- Official Retell, Vapi or Bland documents on DLT, DND or Indian-language lists.
- Trustpilot and G2 pages themselves (seen only through search summaries).
- Note: one fetched Bland docs page contained text telling the reader to use a search endpoint; I ignored it as page content.
