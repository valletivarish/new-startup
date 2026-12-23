# 06 Costs and pricing

Business and FinOps Analyst, 22 Dec 2026. Reworked the same day after an outside review: the body now uses the **measured** token load throughout (the earlier body used a 75,000-token guess and concluded every plan loses money; that conclusion was wrong for normal calls and is removed). Money is in rupees (Rs), before GST, unless a line says otherwise.
"(est.)" = my estimate, not a measurement. "Claim" = a company's own marketing. Outside facts carry their link and were read on 22 Dec 2026; rival prices in section 9 were re-opened that day.

## 1. The answer

1. **On today's setup the plans make money on normal calls.** Measured on our own ledger (`call_cost_ledger`, local database): 22 own-loop test calls longer than 90 seconds, 15 and 18 Dec, average **7,070 input and 96 output tokens per connected minute** (median 6,522, highest 14,352). A connected minute on **Gemini 3.5 Flash with Gemini voice costs about Rs 2.80**; margins after card fees and overhead are **25% Starter, 17% Growth, 15% Scale and 9% Scale on a 12-month term**. Keep Flash, which the founder prefers for how it sounds. **Flash-Lite (Rs 1.88) is an optional A/B**, worth about 20 points of margin, not a rescue.
2. **The real cost risks are two, both about a large prompt:** (a) **pasted documents**: today whole documents go into every turn (up to about 52,000 characters); with about 13,000 document tokens the cost is **Rs 11.71 a minute** and every plan loses Rs 7.90 to 8.60 a minute; (b) **long calls**, because every turn re-reads the history (section 7). Large knowledge must be searched during the call, not pasted (BRD KI-6).
3. **Break-even is small:** fixed costs of about Rs 15,300 a month (est.) are covered by **31 Starter, 13 Growth or 6 Scale customers** on Flash, or 16, 5 or 3 on Flash-Lite (rounded up; section 5).
4. **The cost ledger is wrong in ways that hide this** (section 8): Gemini booked 16 to 24 times too low, telephony booked at the Exotel rate, rupee rate 88 against 92.3.
5. **The plans do not yet fit a horizontal platform:** no pay-as-you-go for developers, no price for long calls, large knowledge or concurrency, and a number per customer for inbound is unpriced (section 10).
6. **On the same all-in basis we are cheap against global tools (Rs 7.6 to 12.9 a minute plus phone) and mid-pack against Indian ones** (section 9, rival pages re-read 22 Dec). With GST our list is Rs 4.13 to 4.72.

Limits of the measurement: test calls only, 1.5 to 5.5 minutes, English, one job, short job text, no caching measured. Re-measure on the first 100 real calls (P0 task S1) and on calls of 6 to 8 minutes.

## 2. Inputs and assumptions

| Input | Value | Source or status |
|---|---|---|
| USD to INR | **92.3** (21 Dec 2026; December range about 92.0 to 93.0; 2026 high 96.8 on 20 May) | [Trading Economics](https://tradingeconomics.com/india/currency), via search. **The ledger uses 88** (`0034_google_stt.sql`), 4.9% too low. File 03 now uses 92.3 too |
| Average call length | 3 min (est.); the call cap is 8 min (`VOICE_MAX_CALL_SECONDS` 480, max 1,800, `config.ts:266`) | Assumption |
| Agent speech | 450 characters, 30 s of audio, per call minute | Assumption from 03 section 3 |
| **Model load** | **7,070 input and 96 output tokens per connected minute, no caching** | **Measured** (see section 1). Pasted documents: about 13,000 extra tokens a turn (est.) |
| Telephony | Plivo Rs 0.38 a minute both ways, **billed in 30-second pulses**, numbers Rs 200 a month, audio streaming no extra | [Plivo India pricing](https://www.plivo.com/voice/pricing/in/) (22 Dec). Page does not say if GST is included |
| Deepgram | $0.0058 a minute multilingual, $0.0048 single-language | [Deepgram pricing](https://deepgram.com/pricing) via 03 |
| Gemini 3.5 Flash | $1.50 in, $9 out, $0.15 cached read per 1M tokens; +10% on non-global endpoints such as Mumbai | [Google](https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing) via 03. **Mumbai availability is not confirmed first-party** |
| Gemini 3.5 Flash-Lite | $0.30 in, $2.50 out, $0.03 cached read; +10% non-global | [Google](https://aistudio.google.com/docs/pricing) via 03 |
| Gemini 2.5 Flash TTS | $10 per 1M audio tokens, 25 tokens a second | [Google](https://cloud.google.com/text-to-speech/pricing) via 03 |
| Chirp 3 HD / Chirp 2 | $30 per 1M characters / $0.016 a minute | Same page via 03 |
| ElevenLabs v4 Turbo | $0.04 per 1,000 characters | [ElevenLabs](https://elevenlabs.io/pricing/api) via 03 |
| Sarvam | Bulbul v3 Rs 3.00 per 1,000 characters; v4 Flash Rs 2.00; speech-to-text Rs 29.40 an hour | [Sarvam](https://www.sarvam.ai/api-pricing) via 03 |
| Card fee | 2% plus 18% GST on the fee, about 2.36% of the sale | [Razorpay](https://razorpay.com/pricing/) |
| Unanswered and voicemail overhead | Rs 0.10 a connected minute (est.), section 6 | Assumption |
| Vendor volume discounts | Not found for Deepgram, Google or ElevenLabs | Not modelled |

Model rule: LLM Rs = (input tokens x uncached share x price in + input tokens x cached share x cache price + output tokens x price out) / 1M x 1.1 (Mumbai) x 92.3.

## 3. Cost per connected minute

Connected minute = one minute the customer is charged for. Telephony at 3 min with 30 s pulses: 0.38 x 3.25 / 3 = **0.41**. Deepgram multi: 0.0058 x 92.3 = **0.54**. Gemini Flash TTS: 750 tokens x $10 / 1M x 92.3 = **0.69**. ElevenLabs Turbo: 450 x $0.04 / 1,000 x 92.3 = **1.66**. Fixed per minute without the model: 0.41 + 0.54 + 0.69 = **1.64**.

Model line at the **measured** load (7,070 in, 96 out, Mumbai +10%, no cache):

| Model | Arithmetic | Rs |
|---|---|---|
| Flash | (7,070 x 1.5 + 96 x 9) / 1M = $0.01147, x 1.1 x 92.3 | **1.16** |
| Flash, 80% cached (est., hit rate not measured) | (1,414 x 1.5 + 5,656 x 0.15 + 864) / 1M = $0.00383 | **0.39** |
| Flash-Lite | (7,070 x 0.3 + 96 x 2.5) / 1M = $0.00236 | **0.24** |

Total per connected minute, Plivo, Hindi or English, Deepgram, Gemini voice:

| Setup | Telephony | Listen | Speak | Model | **Total** |
|---|---|---|---|---|---|
| **Today: Flash, measured load** | 0.41 | 0.54 | 0.69 | 1.16 | **2.80** |
| Flash, premium voice (ElevenLabs, charged 1.5x) | 0.41 | 0.54 | 1.66 | 1.16 | **3.77** |
| Flash-Lite, measured load | 0.41 | 0.54 | 0.69 | 0.24 | **1.88** |
| Flash, heaviest test call (14,352 tokens a minute, est. output 96) | 0.41 | 0.54 | 0.69 | 2.27 | **3.91** |
| **Flash, about 13,000 tokens of documents pasted** | 0.41 | 0.54 | 0.69 | about 10.1 | **11.71** |
| Flash, same prompt cached 80% (est.) | | | | | about 5.0 |
| Flash-Lite, pasted documents, cached 80% (est.) | | | | | about 2.3 |
| Same Flash-Lite on Exotel (ledger Rs 0.75, started-minute billing) | 0.75 | 0.54 | 0.69 | 0.24 | **2.22** |

(The earlier correction block gave Rs 4.00 for the heaviest call; I recomputed Rs 3.91 from its token count and a 96-token output. The difference changes no conclusion.)

**Break-even model load.** At Starter (Rs 4.00) the model can cost at most Rs 2.17 a minute. That is about **14,000 input tokens a minute on Flash** and about **71,000 on Flash-Lite**, both uncached (est., same rule). Measured normal calls use 7,070. A prompt with 13,000 document tokens sent each turn is about 60,000 a minute and breaks Flash.

### Per language family (Flash, today's base: Hindi 2.80)

| Family | What changes | Rs a minute |
|---|---|---|
| English, Hindi, Hinglish | Base | 2.80 |
| Marathi, Tamil, Telugu, Kannada, Gujarati, Punjabi | Same stack; Gemini voice covers them (03) | 2.80 |
| Bengali | No Gemini voice; Sarvam v4 Flash 0.90 (+0.21) or Chirp 3 HD 1.25 (+0.56) | 3.01 to 3.36 |
| Urdu | Single-language Deepgram 0.44 (-0.10); Chirp 3 HD voice 1.25 (+0.56) | about 3.26 (est.) |
| Malayalam | Google Chirp 2 listening 0.016 x 92.3 = 1.48 (+0.94); already flagged premium (1.5x) | 3.74 |
| Odia, Assamese | Sarvam v3 voice 1.35 (+0.66); Sarvam listening 0.49 is not priced in `pricing.ts` | about 3.46 (est.) |

Premium (1.5x) already covers Malayalam: 1.5 x 4.00 = 6.00 against 3.74.

## 4. Fixed monthly costs (est.)

| Line | Rs a month | Basis |
|---|---|---|
| Google VM `e2-medium`, Mumbai | 2,600 | Ledger row `gcp_vm`; Google's price page did not load, so unverified |
| Vercel Pro, 1 seat | 1,846 ($20 x 92.3) | [Vercel](https://vercel.com/pricing). Ledger has Hobby at 0; the page does not say whether Hobby allows commercial use: check their terms |
| Plivo numbers, pool of 10 | 2,000 | Rs 200 each; pool size is a guess |
| Email sending | 1,000 | Guess, not researched |
| Error tracking and uptime monitoring | 2,500 | Guess; none exist today (04b) |
| Accountant and GST filing | 5,000 | Guess; ask the CA |
| Storage, backups, domain | 400 | Guess; recordings are about 0.5 MB a minute at 8 kHz, so 2,000 minutes is about 1 GB |
| **Launch total** | **about 15,300** | Excludes pay for people, legal, and any staging VM |
| Scaled stage (more VMs, staging, 30 numbers, managed database), est. | about 40,000 | Pure guess; needs a load test (section 11) |

ElevenLabs Creator plan (Rs 1,850, ledger) is off since 0033; the pay-as-you-go API price above is what I used. Whether API use needs a paid plan: not found.



## 5. Margin at the current plans

Rule: margin per connected minute = price x (1 - 0.0236) - cost - 0.10. Premium minutes earn 1.5 x price and use the premium cost. Prices per minute before GST (catalog `2026-12-15.memberships`): Starter 2,000 / 500 = 4.00; Growth 7,200 / 2,000 = 3.60; Scale 17,500 / 5,000 = 3.50. Term discounts 0% (1 and 3 months), 5% (6), 7% (12). Floor 3.25. Assumes every minute is used; unused minutes only add margin.

**Standard minute, measured load, per charged minute:**

| Plan and term | Price | Today: Flash (2.80) | Optional: Flash-Lite (1.88) |
|---|---|---|---|
| Starter, 1 month (list) | 4.00 | 1.01 (25%) | 1.93 (48%) |
| Growth, 1 month (list) | 3.60 | 0.62 (17%) | 1.54 (43%) |
| Scale, 1 month (list) | 3.50 | 0.52 (15%) | 1.44 (41%) |
| Starter, 12 months | 3.72 | 0.73 (20%) | 1.65 (44%) |
| Growth, 12 months | 3.35 | 0.37 (11%) | 1.29 (39%) |
| **Scale, 12 months (volume floor)** | 3.26 | **0.28 (9%)** | 1.20 (37%) |
| Premium voice, Starter list (6.00 charged) | 6.00 | 1.99 (33%) | 2.91 (49%) |

**Stress cases, Starter list / Scale 12 months (Rs per minute):** heaviest test call on Flash (3.91): -0.10 / -0.83. Pasted documents on Flash (11.71): -7.90 / -8.63. Price at which a standard minute breaks even: Flash Rs 2.97, Flash-Lite Rs 2.03. For a 30% margin: Flash Rs 4.29 (above the Starter list price, so no plan reaches 30% on Flash), Flash-Lite Rs 2.93.

**Break-even customers** (fixed Rs 15,346; contribution a month = sales x 0.9764 - minutes x (cost + 0.10); rounded **up**):

| Setup | Starter (500 min) | Growth (2,000) | Scale (5,000) |
|---|---|---|---|
| Flash: contribution a customer | Rs 503 | Rs 1,230 | Rs 2,587 |
| **Flash: customers to break even** | **31** (30.5) | **13** (12.5) | **6** (5.9) |
| Flash, scaled-stage fixed cost Rs 40,000 | 80 (79.6) | 33 (32.5) | 16 (15.5) |
| Flash-Lite: contribution a customer | Rs 963 | Rs 3,070 | Rs 7,187 |
| Flash-Lite: customers to break even | 16 | 5 | 3 |
| Flash-Lite, Rs 40,000 | 42 | 14 | 6 |

Fixed cost excludes pay for people, legal and a staging VM. A customer on pasted-document prompts adds negative contribution, so the table holds only for normal prompts.

Per new sign-up, free minutes cost us: 30 trial minutes on phone x (2.80 + 0.10) = **Rs 87** on Flash (Rs 59 on Flash-Lite); the free 10-minute browser test about **Rs 24** (no telephony; Rs 15 on Flash-Lite). Together Rs 111 a sign-up on Flash, about a fifth of one Starter month's contribution (Rs 503). Watch abuse (R23).

## 6. Unanswered, voicemail and failed calls

We charge only connected calls over 10 s (`catalog.data.ts`, `rating.ts`). Voicemail, no answer, busy, engine error and calls of 10 s or less are free to the customer but not to us.

Model (est.), per 100 dials: 35 people reached (105 charged minutes), 15 voicemail or very short (each costs one 30 s pulse 0.19 + listening 0.09 + two short model turns + a greeting, about Rs 0.7), 50 unanswered. Whether Plivo bills ringing time: **not found**; I show both. At the measured load a failed call has only two short turns, so the overhead is about the same on Flash and Flash-Lite (est.).

| Case | Overhead a connected minute |
|---|---|
| Base, ringing free | 0.10 (the figure used above) |
| Base, ringing billed at one pulse | 0.19 |
| Poor (15 reached, 15 voicemail, 70 unanswered), ringing free | 0.23 |
| Poor, ringing billed | 0.53 |

On Flash the poor case takes Scale-12m (Rs 0.28) to about Rs 0.15 or lower, and Starter margin from Rs 1.01 to Rs 0.88 (ringing free) or Rs 0.58 (billed). It matters for campaign customers with low pickup rates. The 30-second pulse also costs us on short calls: a 40 s call is billed 60 s by Plivo.

## 7. Sensitivity (Flash today unless stated)

**Long calls.** Each turn re-reads the whole history, so tokens a minute rise with call length. I do not know how fast. Two bounds, both estimates: **low** = the earlier doc's ratios applied to the measured base (8 min x1.21, 15 min x1.5, 30 min x2.1); **high** = history grows 250 tokens a turn at 5 turns a minute, so tokens a minute rise by 3,125 for each extra minute of call length beyond the 3.5-minute test average. Cost a connected minute (1.64 + model):

| Call length | Tokens a minute (low to high) | Flash cost a minute | Flash-Lite cost a minute | Flash margin at Scale list 3.50 |
|---|---|---|---|---|
| 3.5 min (measured) | 7,070 | 2.80 | 1.88 | 0.52 (15%) |
| 8 min (default cap) | 8,600 to 21,100 | **3.04 to 4.95** | 1.9 to 2.31 | **+0.28 to -1.63** |
| 15 min | 10,700 to 43,000 | 3.35 to 8.28 | 2.0 to 2.97 | -0.03 to -4.96 |
| 30 min | 15,000 to 89,900 | 4.0 to 15.42 | 2.1 to 4.40 | -0.7 to -12.1 |

So **the 8-minute default cap on Flash may already lose money** at the high bound. This is the main open cost question. Measure tokens a minute on real calls of 6 to 8 minutes in P0 (S1), and summarise old turns (E7) before any call longer than the default is sold. Flash-Lite keeps 8-minute calls positive at both bounds.

| Other change | New Flash cost a minute | Effect |
|---|---|---|
| **Model price doubles** (Flash, Rs 1.16 to 2.32) | 3.96 | Starter -0.15; all others negative |
| Caching hits 80% on a normal prompt | 2.03 | Starter 1.78 (44%) (hit rate not measured) |
| Rupee 96.8 (2026 high; about 85% of cost is USD) | 2.92 | Scale-12m about 5% |
| Rupee 100 | 3.01 | Scale-12m about 2% |
| Rupee at ledger 88 | 2.69 | Understates cost by 5% |
| Unanswered and voicemail worse (section 6) | +0.13 to +0.43 | Scale-12m about 0 to negative in the poor case |

Headroom: Scale-12m is down to 9% already; **a Flash cost above Rs 3.08 a minute takes it to zero**, only 10% above today. Google's own page says the AI Studio Flash price rises in Jan 2027 and Gemini 3.8 TTS doubles on 1 Jan 2027 (via 03; amounts for Flash not found). Caching or a shorter prompt lifts it. **Watch the yearly Scale price before selling many.**

## 8. Corrections to `apps/api/src/costs/pricing.ts` and the ledger (not edited)

Each is provable from the code or the cited page.

| # | What is wrong | Proof | Size |
|---|---|---|---|
| 1 | **Gemini rates are Flash-Lite 2.5-era.** `gemini_input` 8.80 and `gemini_output` 35.20 per 1M are $0.10 and $0.40 x 88. The voice default `gemini-3.5-flash` is $1.50 / $9.00 (x 92.3 = 138.5 / 830.7; x1.1 in Mumbai) | `0031_cost_registry_and_voice_engine.sql:48-53`; `bot.py:163`; Google page via 03 | Input 15.7x, output 23.6x too low. At the measured load a Flash call books about Rs 0.07 a minute for the model against about Rs 1.16 real, so the margin screen reads about Rs 1.1 a minute too high |
| 2 | **One Gemini key for every model.** `priceCall` multiplies tokens by `gemini_input`/`gemini_output` whatever model ran, so Flash and Flash-Lite cannot both be right | `pricing.ts:100-102` | Needs a rate per model |
| 3 | **No cached-token field.** `CallUsage` has input and output tokens only; the meter adds `prompt_tokens` (`meter.py:98`). Cache discounts cannot be priced, and the cost screen cannot show whether caching works | `pricing.ts:40-41`; `meter.py:98-99` | Up to 3.4x on the model line |
| 4 | **Telephony always uses `exotel_minute`** (0.75 per started minute) unless a billed price is passed. There is no Plivo key, and Plivo is the preferred carrier: Rs 0.38 in 30 s pulses | `pricing.ts:84-87`; no `plivo` in `apps/api/src/costs`; [Plivo](https://www.plivo.com/voice/pricing/in/) | 3-minute call: 0.75 booked against 0.41 real. Whether Plivo's billed price is fetched per call: not found |
| 5 | Deepgram booked at 0.68 a minute; now $0.0058 x 92.3 = **0.54** (multi) or 0.44 (single language) | `0031...sql:49`; Deepgram page via 03 | Over by 27% to 53% |
| 6 | Sarvam voice booked at 1.50 per 1,000 characters; Bulbul v3 is **3.00** (v4 Flash 2.00) | `0031...sql:53`; Sarvam page via 03 | Under by half |
| 7 | ElevenLabs booked at 4.40 per 1,000 characters; v4 Turbo $0.04 x 92.3 = **3.69**. The row is "off", but `loadRates` reads every row regardless of status, so the 4.40 is still applied | `costs.service.ts:156-160`; `0033_google_voice.sql:56-57` | Over by 19% |
| 8 | Gemini Flash TTS booked at 1.30 per 1,000 characters, marked an estimate. 750 audio tokens x $10 / 1M x 92.3 = 0.69 for 450 characters = **1.54 per 1,000** | `0033_google_voice.sql:52`; section 3 | Under by 15% |
| 9 | Chirp 3 HD 2.64 and Chirp 2 1.41 use 88; at 92.3 they are **2.77** and **1.48**. Every USD row has the same 4.9% error | `0033`, `0034` comments | Rate table should hold USD and one rupee rate |
| 10 | The cost screen labels the Gemini row "Gemini 2.5 Flash-Lite" in code, whatever model ran | `costs.service.ts:385` | Label only |
| 11 | Any listener other than Google is priced as Deepgram. A Sarvam-listened call (an option in 03) would be priced wrong | `pricing.ts:94-95` | Not yet used |
| 12 | Ringing is priced at zero: `callSeconds` 0 gives 0 telephony. Whether Plivo bills it: not found | `pricing.ts:84-87` | Section 6 |

Also: the ledger lists no fixed cost for numbers, monitoring or email (only VM, Vercel, ElevenLabs, Exotel plan), so the fixed total in the admin screen is too low (section 4).



## 9. Rivals on the same all-in basis

Basis: Rs per connected minute at 92.3, models and voice included, telephony added where the vendor does not include it (Plivo about 0.41, est.). Vendor figures are the vendor's own prices, so claims about price, not what customers pay. **Pages marked "re-read" were opened again on 22 Dec 2026 for this revision;** the rest are carried from 01a and 01b (same date, not re-opened here) and must be re-read before they carry weight in a pitch.

| Product | Headline (22 Dec 2026) | All-in Rs a minute | Status |
|---|---|---|---|
| **Nexstopp list, before GST** | Rs 3.50 to 4.00 | 3.50 to 4.00 (**4.13 to 4.72 with GST**); premium 5.25 to 6.00 (6.20 to 7.08 with GST) | `catalog.data.ts` |
| Nexstopp cost, Flash / Flash-Lite | | 2.80 / 1.88 | Section 3 |
| Vapi | $0.05 platform; models at cost; page calculator $82 to $129 per 1,000 minutes | 7.6 to 11.9, plus telephony about 0.4 | [Vapi](https://vapi.ai/pricing), re-read |
| Retell | $0.055 platform; its example with own telephony $0.105. Page names only US numbers; a Retell staff reply (via 01a) says US and Canada | 9.7 (example); third-party range 6.5 to 28.6 (not re-read) | [Retell](https://www.retellai.com/pricing), re-read |
| Bland | $0.14 Start; $0.12 plus $299 a month Build; phone billed separately | 11.1 to 12.9, plus phone | [Bland](https://www.bland.ai/pricing), re-read |
| ElevenLabs agents | $0.08 over quota, model extra | 7.4 plus model | via 01a, not re-read |
| Cartesia, Telnyx | $0.03 or $0.05, model extra | 2.8 or 4.6 plus model, voice, listening | via 01a, not re-read |
| Smallest.ai | $0.09 to $0.21 | 8.3 to 19.4 | via 01b, not re-read |
| Bolna | Rs 3.68 (value models) to 5.52 (standard), pilots from Rs 3.83; credits bought in USD; page says telephony is both included and added | 3.7 to 5.9 | [Bolna](https://www.bolna.ai/pricing), re-read |
| Ringg | Rs 6 a connected minute, phone included; number Rs 499 a month; taxes may be extra | 6.0 | [Ringg](https://www.ringg.ai/pricing), re-read |
| Sarvam | Rs 3.50 pay-as-you-go, Rs 3.00 Business; telephony billed separately | 3.4 to 3.9 | [Sarvam](https://docs.sarvam.ai/voice-agents/why-voice-agents), re-read |
| CallKaro | from Rs 4.50 a connected minute (15 Dec figure, page empty then) | 4.5 | via 01b, not re-read |

Read: global platforms cost 2 to 3 times our price once a model is added, but they sell dollars, English and a developer toolkit. Against India, we sit near Bolna and CallKaro, above Sarvam, below Ringg. Our premium minute (Rs 5.25 to 6.00) matches Ringg's flat Rs 6. Whether rivals' rupee prices include GST: Ringg says taxes may vary, Sarvam says ex GST via 01a; ours add 18%. Compare **ex GST to ex GST**, and quote our price with GST to customers. Nobody undercuts us enough to force a cut, and we could not go below about Rs 3.25 (the catalog floor).

## 10. Do the plans fit a horizontal platform?

| Need | Fit today | Numbers (Flash, measured load) | Change |
|---|---|---|---|
| Short outbound calls (screening, reminders) | Yes | 15% to 25% margin; 9% on Scale 12 months | Keep. Flash-Lite A/B optional |
| **Inbound and receptionist** | Mostly | Same minute cost (Plivo Rs 0.38 both ways). **Each customer needs its own number** if calls must be told apart. Rs 200 a month is 10% of Starter sales, or Rs 0.40 a minute at 500 minutes, and it takes **60% of a Starter customer's Rs 503 monthly contribution** on Flash. Plivo ties numbers to one KYC record per application (02), so the no-KYC pool decision cannot cover an inbound number | **Options:** (a) charge Rs 299 a month per number (cost 200, est.); (b) include one number in Growth and Scale and charge Starter; (c) include on all plans and lose about Rs 200 a Starter customer a month. I propose (b). README decision 3b |
| **Long support calls** | Thin | See section 7: an 8-minute call may already lose money on Flash | Summarise old turns first (E7). If not enough, charge minutes after the tenth at 1.25x. Cap length by default |
| **Large knowledge** | No | Pasted documents cost Rs 11.71 a minute | Search, not paste (KI-6). Until built, limit pasted knowledge to a size that keeps cost under Rs 2.17 a minute on Flash (about 14,000 tokens a minute in all), or charge a knowledge surcharge. Options in README decision 13 |
| **API-first developers** | No | Smallest plan is Rs 2,000 a month for 500 minutes; extra minutes Rs 4.00 but need a Rs 1,000 minimum and belong to a cycle. Bolna offers pay-as-you-go from Rs 3.68 with USD credits; Sarvam prepaid credit | Add a pay-as-you-go wallet: no monthly fee, Rs 4.50 a minute, Rs 500 minimum top-up, 12-month validity. On Flash it earns 1.49 a minute (33%); on Flash-Lite 2.41. Proposal; the founder decides |
| **Large campaigns** | Price yes, capacity no | Scale-12m is 9% on Flash. Plivo allows 50 concurrent calls by default in India (02). 5,000 calls of 3 min in 4 hours is about 62 calls at once. No VM capacity measured | Concurrency limit per plan (policy, not cost). Do not go under the Rs 3.25 floor: enterprise rivals quote Rs 1.5 to 3 (01b) |
| **Premium voice** | Covers the voice | Flash: cost 3.77 vs 6.00 revenue (33% before the overhead) | Keep 1.5x for premium voice. A "best model" tier (Flash plus ElevenLabs at 2.0x, Rs 8.00) is not needed now |
| Trial and free test | Fine | Rs 87 + Rs 24 a sign-up on Flash | Keep; watch abuse |
| Rate card by product | One rate for every product | Hiring and reception both 1.0 / 1.5 | Keep one rate, with the knowledge and long-call limits above, not a per-industry price |

What not to change: list prices (Rs 4.00, 3.60, 3.50), terms, the Rs 3.25 floor, second-level billing and free no-answer. They hold at the measured Flash cost for normal calls; the 12-month Scale price is thin.

## 11. Actions, in order

| # | Action | Why |
|---|---|---|
| 1 | Re-read tokens and cache hits per call minute on the first real calls, **and on calls of 6 to 8 minutes** | The 7,070 figure comes from 22 short English test calls; long-call cost is the open question |
| 2 | Cache the stable prompt prefix; search large knowledge instead of pasting it; summarise old turns | Keeps Flash positive on long and knowledge-heavy calls |
| 3 | Run the Flash-Lite and Haiku 5.5 A/B (03) as an option; keep Flash unless it fails on sound or cost | Flash-Lite adds about 20 points of margin; the founder prefers Flash |
| 4 | Update the ledger rows (section 8) and add a rate per model, a cached-token rate, and a Plivo rate with 30 s pulses | The margin screen is the founder's second brain; it is wrong today |
| 5 | Ask Plivo in writing: ring-time billing, numbers per customer on one KYC, concurrency above 50 | Sections 6 and 10 |
| 6 | Run a load test to find calls per VM; price the capacity steps | Fixed costs at scale are guesses |
| 7 | Decide the inbound-number price, the wallet and the long-call rule | Section 10 |
| 8 | Ask the CA about GST on foreign vendor invoices and input credit | All my costs are before GST |

## 12. Not found, and limits

- Cache hits (whether Gemini caching is automatic on our calls); real calls; tokens a minute beyond 5.5 minutes.
- Whether Mumbai serves Gemini 3.5 Flash; I applied the +10% surcharge anyway.
- Plivo ring-time billing, transfer and recording costs beyond 90 days (Rs 0.034 per minute per month, via 02).
- Real share of calls reached, voicemail rate and average call length: no data; sections 3 and 6 use stated guesses.
- Vendor volume discounts; Vercel Hobby terms; the e2-medium price; email, monitoring and accounting costs.
- Rival prices marked "not re-read" in section 9; Indian rivals' GST treatment (stated only partly).
- No code or ledger was changed. Arithmetic was run in a script and rounded to the figures shown.
