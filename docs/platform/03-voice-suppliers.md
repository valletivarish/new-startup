# 03 Voice suppliers: listening, speaking, model, and build-vs-buy

Voice AI Engineer, 22 Dec 2026. All outside facts were read on 22 Dec 2026 unless a row says otherwise.
"Claim" = the company's own marketing. "Third party" = a blog or forum, not the company. USD to INR at **92.3** (21 Dec 2026, same rate as 06). The ledger still uses 88 (`0034_google_stt.sql`); that is fixed in 06 section 8. Rupee figures below were converted again on 22 Dec after a reviewer found the two files disagreed.

## 1. Answer first

| Block | Today | Verdict |
|---|---|---|
| Listening (STT) | Deepgram Nova-3 (Google Chirp 2 for Malayalam and as backup) | **Keep, but switch to Deepgram's India endpoint now** (same price, same key). **Add** Sarvam Saaras v4 as a tested option for Indian languages and noisy 8 kHz lines. |
| Speaking (TTS) | Gemini 2.5 Flash TTS and Chirp 3 HD (Google), ElevenLabs v4 Turbo (premium), Sarvam Bulbul v3 | **Keep all four. Change** Sarvam to Bulbul v4 Flash (cheaper). **Do not add** Cartesia or Smallest until a blind ear test beats Gemini/ElevenLabs in Hindi. |
| Model (LLM) | Gemini 3.5 Flash on calls (Mumbai), 3.5 Flash-Lite as fallback | **Keep Gemini 3.5 Flash for now (the founder prefers its sound; margin is positive on the measured load, 06). Run the Flash-Lite A/B as an option, not a must.** The model is the biggest swing line only if the prompt is large (pasted documents). **Add** Claude Haiku 5.5 and one GPT mini as measured candidates only. |
| Speech-to-speech | None | **Do not add yet.** No Hindi 8 kHz proof, no Indian-region path for Gemini Live, and it does not remove the 13K-token prompt cost. Re-test in Q1 2027. |
| Managed platform | Own pipecat engine (ElevenLabs agent kept as a baseline arm) | **Keep our own pipeline.** Vapi/Retell/Bland platform fees alone are about our selling price (section 6). |

Under 1 second is reachable without a rebuild: India Deepgram endpoint, then end-of-turn tuning, then a faster first sentence (section 7). Nothing needs buying.

## 2. Speech to text (listening)

Our line: 8 kHz mu-law in from Exotel/Plivo, resampled up by pipecat. Cost per call minute is the whole minute (we meter `sttSeconds`).
Arithmetic: price per minute in USD x 92.3.

| Supplier / model | Price (source) | INR per min | Published latency | Indian languages | Data handling and India region |
|---|---|---|---|---|---|
| **Deepgram Nova-3** (now) | Monolingual $0.0048/min, multilingual $0.0058/min pay-as-you-go ([pricing](https://deepgram.com/pricing)) | 0.44 mono, **0.54 multi** (we use `multi` for Hindi) | Claim for Flux: about 260 ms end-of-turn (Deepgram figure as relayed in a web-search summary; page not opened). **Ours, measured 15 Dec: final transcript 0.41-0.77 s after caller stops, median 0.5 s** (bot.py:63) | Nova-3: Hindi, Bengali, Gujarati, Kannada, Marathi, Tamil, Telugu in multilingual mode; Malayalam, Punjabi, Urdu monolingual ([docs](https://developers.deepgram.com/docs/models-languages-overview)). No Hindi-English code-switch mode named in docs. | **India endpoint `api.in.deepgram.com`, generally available since 15 Sep 2026, runs on AWS Hyderabad, same price, same API keys** ([Deepgram](https://deepgram.com/learn/deepgram-india-endpoint-now-generally-available)). We still call the global endpoint. Metadata and billing stay in the US; `mip_opt_out=true` for full in-country. |
| Deepgram Flux (multilingual) | $0.0078/min (same pricing page) | 0.72 | Claim: under 400 ms with turn detection built in | Hindi, Bengali, Gujarati, Kannada, Marathi, Tamil, Telugu in v1.5; no Malayalam, Punjabi, Urdu ([docs](https://developers.deepgram.com/docs/models-languages-overview)) | Same India endpoint. Third-party error comparison (7.4% vs 6.6% against Nova-3, from a web-search summary): not verified. |
| **Google Chirp 2** (Malayalam, backup) | $0.016/min list, 0-500k min ([pricing](https://cloud.google.com/speech-to-text/pricing)); page does not list Chirp separately | 1.48 | Not found | 9 languages in our failover list; Malayalam only via Google | Streams only from regional endpoints; we use Singapore (`asia-southeast1`), not India. Mumbai streaming for Chirp 2: not found. |
| **Sarvam Saaras v4** | Rs 29.40/hour pay-as-you-go, Rs 22.80 Business ([pricing](https://www.sarvam.ai/api-pricing); the page lists a general speech-to-text rate and does not name Saaras v4, so the match to v4 is assumed) | **0.49** (29.40 / 60) | Claim (Sarvam's own launch post, 25 Sep 2026): streaming first token under 150 ms ([post](https://www.sarvam.ai/blogs/introducing-saaras-v4)) | 22 Indian languages plus English (23 in all); REST, batch, realtime and WebSocket ([docs](https://docs.sarvam.ai/api-reference-docs/getting-started/models)) | The launch post makes no 8 kHz or phone claim and gives no Hindi phone-call error rate against Deepgram (an earlier draft of this row said otherwise; removed as unsupported). Its benchmarks are on Indian-language test sets, not telephony. No independent Saaras v4 test found. India region statement: not found. |
| AssemblyAI 3.7 Realtime | $0.30/hour; Agent tier $0.45/hour ([pricing](https://www.assemblyai.com/pricing)) | 0.46 / 0.69 | Not found | 32 languages with Hindi, Marathi, Urdu; **no Tamil, Telugu, Bengali, Gujarati, Kannada, Malayalam, Punjabi** ([search summary of docs](https://www.assemblyai.com/llms/models.md)) | EU endpoint only; no India endpoint found. **Drop: too few Indian languages.** |
| ElevenLabs Scribe v2 Realtime | $0.22/hour ([API pricing](https://elevenlabs.io/pricing/api)) | 0.34 | Claim: under 150 ms ([news article repeating ElevenLabs, 11 Dec 2025](https://analyticsindiamag.com/ai-news-updates/from-kannada-to-hindi-elevenlabs-scribe-v2-transcribes-in-real-time)) | Article says 11 Indian languages and names six: Hindi, Tamil, Malayalam, Kannada, Telugu, Gujarati; the other five are not named | India data residency exists (`api.in.residency.elevenlabs.io`) but is **Enterprise-only** and limits storage only; processing may leave India ([docs](https://elevenlabs.io/docs/overview/administration/data-residency)). Worth one test. (Claim of a newer Scribe v3 Live: not checked.) |
| Soniox | $0.12/hour ([pricing](https://soniox.com/pricing)) | 0.18 | Not found | Page says 60+ languages, names none; Indian coverage unconfirmed | Not found |
| Smallest Pulse | about $0.004/min realtime ([pricing](https://smallest.ai/pricing)) | 0.37 | Claim: 64 ms to first token | "21+ languages" on the page; Indian list not named | India hosting: not found |
| OpenAI gpt-live-transcribe | $0.017/min ([search summary of OpenAI pricing](https://developers.openai.com/api/docs/pricing)) | 1.57 | Not found | Not checked | Regional processing +10% |

Read: price is not the issue (0.2 to 1.4 Rs a minute). Accuracy on 8 kHz Hindi and code-mixed speech, and finalisation time, decide. We have no WER test of our own on real calls. **Next step (cheap):** replay 50 recorded calls through Deepgram India, Saaras v4 and Chirp 2, score against hand transcripts. Recordings already exist (`docs/call-recordings.md`).

## 3. Text to speech (speaking)

Assumption, written down so it can be checked: the agent speaks about 30 s of each minute, about **450 characters** (about 15 characters a second). Real figure comes from `ttsCharacters` / call seconds in the ledger.
Arithmetic: 450 chars x price per 1,000 chars x 92.3 / 1,000 (USD) or 0.45 x Rs price per 1k (INR).

| Supplier / model | Price (source) | INR per call min | Published latency | Indian languages | Notes |
|---|---|---|---|---|---|
| **Gemini 2.5 Flash TTS** (default) | $0.50 per 1M text tokens, **$10 per 1M audio tokens**, 25 audio tokens a second ([pricing](https://cloud.google.com/text-to-speech/pricing)) | 30 s x 25 = 750 tokens x $10/1M = $0.0075, x 92.3 = **0.69** | Not found | We use 9 (en hi mr te ta gu kn ml pa); no Bengali, Urdu | Output is 24 kHz, down to 8 kHz by us. 3.8 Flash TTS preview doubles to $18/1M audio on 1 Jan 2027; 2.5 Flash does not change on that page. The page prices 2.5 Flash TTS in one row shared with a Flash-Lite preview TTS model, so the rate may cover both. Ledger row 1.30/1k chars = 0.59 per min: close. |
| **Google Chirp 3 HD** | $30 per 1M chars ([pricing](https://cloud.google.com/text-to-speech/pricing)) | 450 x 30/1M = $0.0135, x 92.3 = **1.25** | Not found | Not re-checked this pass; we pick Kore/Iapetus by our own test (`docs/voice-selection.md`) | True 8 kHz output. Fallback voice. 1M chars/month free. |
| **ElevenLabs v4 Turbo** (premium) | $0.04 per 1k chars; v4 full $0.08 ([API pricing](https://elevenlabs.io/pricing/api)) | 0.45 x 3.69 = **1.66** (v4: 3.32) | Claim: about 100 ms median, about 150 ms to first speech (not re-checked). Third party (Vapi test, 27 Oct 2026, English, already-open **websocket**, 50 trials): 158 ms median, 213 ms p90 ([PR](https://github.com/VapiAI/humanness-index/pull/17)) | 90+ languages (claim) | The ledger still has the old Flash rate of 4.40/1k (status off): stale. We call it over HTTP streaming, not websocket; the Vapi figure above is websocket, so ours is likely slower (not measured). |
| **Sarvam Bulbul v3** (now) | Rs 30 per 10,000 chars pay-as-you-go ([pricing](https://www.sarvam.ai/api-pricing)) | 0.45 x 3.00 = **1.35** | Not found | 11 incl. English and Odia, 30+ voices ([docs](https://docs.sarvam.ai/api-reference-docs/getting-started/models)) | **Ledger says 1.50/1k; the page says 3.00/1k. We under-record Sarvam voice cost by half.** Fix the row. |
| **Sarvam Bulbul v4 Flash** | Rs 20 per 10,000 chars | 0.45 x 2.00 = **0.90** | Not found | 10 (Hindi, English, English-Hindi, Bengali, Gujarati, Kannada, Marathi, Punjabi, Tamil, Telugu): **no Malayalam, no Odia**, so v3 stays for those | 200+ voices (docs). Cheaper than v3 and recommended by Sarvam. Listen test needed. |
| Cartesia Sonic 3 | 1 credit a character; Scale $299 for 8M credits = $0.0374/1k ([pricing](https://cartesia.ai/pricing)) | 0.45 x 3.45 = **1.55** | Claim: first audio under 90 ms ([page](https://cartesia.ai/product/text-to-speech-tts)) | Hindi, Tamil, Telugu, Bengali, Kannada, Malayalam, Marathi, Odia, Punjabi in the India list; Gujarati and Urdu appear only in the full 49-language list; Hinglish in one generation ([languages page](https://www.cartesia.ai/languages)) | 8 kHz telephony output: not confirmed. No cost gain over ElevenLabs Turbo. |
| Smallest Lightning v3.1 | $0.175 per 10k chars ([pricing](https://smallest.ai/pricing)) | 0.45 x 1.62 = **0.73** | Claim: under 100 ms | "14+ languages"; Indian list not named | Cheapest of all if the Hindi quality holds. Unproven. |
| Deepgram Aura-2 | $0.030 per 1k chars | 1.25 | Not found | Hindi: not checked | Skip. |

Read: our four voices already cover cheap (Gemini 0.69, Bulbul v4 0.90), mid (Chirp 1.25) and premium (ElevenLabs 1.66). The 1.5-minutes-per-minute premium multiplier covers ElevenLabs cost with room. Do not add a fifth supplier for price. Add one only for a language we cannot serve (Odia, Assamese, Maithili: `docs/voice-selection.md` says Google has none; Sarvam Bulbul v3 lists Odia, Cartesia lists Odia).

## 4. Language models

**Correction, 22 Dec 2026 (the rupee columns in this table use the 75,000-token guess, which is now known to be wrong for normal calls).** Measured on 22 of our own test calls (1.5 to 5.5 minutes, English, short job text), a call minute uses **7,070 input and 96 output tokens** on average, about a tenth of the guess. At that load Gemini 3.5 Flash costs about **Rs 1.16** a minute and Flash-Lite about **Rs 0.24** (Mumbai, no cache). The 75K figure only applies when long documents are pasted into every turn. Read the table as "cost if a prompt is large"; the real costs are in `06-costs-and-pricing.md`.

Typical call turn (from `docs/robustness-gaps.md` M10): the full history plus a fixed block of about 13K tokens is re-sent every turn. **Assumption:** about 15K input tokens a turn, 5 turns a minute = **75,000 input and 200 output tokens per call minute.** Check against the meter before acting.
Arithmetic: tokens x price per 1M / 1M x 92.3.

| Model | Price per 1M in / out (source) | INR per call min, no cache | With 80% of input cached | Speed and tool use | India region / data |
|---|---|---|---|---|---|
| **Gemini 3.5 Flash** (voice default, bot.py:163) | $1.50 / $9.00 global, cache read $0.15; non-global endpoints +10% ($1.65 / $9.90 / $0.165) ([Google Vertex pricing](https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing)). Not on the AI Studio page, which lists 3.6 Flash at $0.75 / $3.75 (cached $0.075) only to 31 Dec 2026, rising in Jan 2027 ([page](https://aistudio.google.com/docs/pricing)) | Global: 0.1125 + 0.0018 = $0.1143 = **10.55**. Mumbai (+10%): **11.6** | Global 0.0333 = **3.07**. Mumbai: **3.4** | Ours: Mumbai 0.5-0.9 s to first speech-ready text, global 1-2 s with stalls. Tool calls work (plan tools, end_call). | Mumbai (asia-south1) listed by a third-party tracker; Google's page names no regions, so Mumbai availability is not confirmed first-party. The +10% non-global surcharge is Google's (applies from 1 Jul 2026). |
| **Gemini 3.5 Flash-Lite** (fallback) | $0.30 / $2.50, cache read $0.03 ([Google](https://aistudio.google.com/docs/pricing)); non-global +10% ([Vertex](https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing)) | 0.0225 + 0.0005 = $0.023 = **2.12** (Mumbai 2.3) | 0.0018 + 0.0045 + 0.0005 = $0.0068 = **0.63** (Mumbai 0.69) | Not measured by us on the main path | Same Vertex path |
| Claude Haiku 5.5 | $0.10 / $0.50 up to 100k prompt; cache hit $0.01 ([Anthropic](https://platform.claude.com/docs/en/about-claude/pricing)) | 0.0075 + 0.0001 = $0.0076 = **0.70** | 0.0006 + 0.0015 + 0.0001 = $0.0022 = **0.20** | Speed: not found. Tool use: yes. | Global by default; US-only option +10%; **no India region found** on first-party. Bedrock/Vertex Mumbai: not found. |
| Claude Sonnet 5.6 | $2 / $10 | $0.152 = **14.0** | $0.038 = **3.5** (cache hit $0.10) | Not found | As above |
| OpenAI cheapest listed (gpt-6-luna) | $0.10 / $0.50 ([OpenAI](https://developers.openai.com/api/docs/pricing), page summary) | **0.70** | cached price not read | Speed and tool use: not found | Regional processing +10%; India-hosted realtime SIP endpoint mentioned by a third party |
| Groq gpt-oss-120b | $0.33 / $0.71; about 500 tokens/s ([Groq](https://console.groq.com/docs/models)) | 0.0249 = **2.30** | n/a | Fast output, but voice cares about time to first token: not found | No India region found |
| Cerebras gpt-oss-120b | $0.35 / $0.75; about 3,000 tokens/s (third party: [summary](https://www.deai.org/news/cerebras-inference-pricing)) | about **2.4** | n/a | Developer tier is "not meant for production" | No India region found |
| Sarvam 105B | Rs 10 / Rs 25 per 1M, cached Rs 0.25; page labels it introductory pricing ([pricing](https://www.sarvam.ai/api-pricing)) | 0.75 + 0.005 = **0.76** | 0.015 + 0.15 + 0.005 = Rs **0.17** | Not found; Indian-language focus | Indian company; region statement: not found |

Findings:
1. **The ledger is stale for the voice model.** `0031_cost_registry` prices Gemini at Rs 8.80 in / 35.20 out per 1M (2.5 Flash-Lite era). Flash 3.5 is Rs 138.5 in / 830.7 out at 92.3 (before the Mumbai +10%): about 16 to 24 times higher. Calls on Flash are under-costed in the margin report (more so on Mumbai, which costs 10% extra).
2. **Superseded by the measurement.** On the measured 7,070 tokens a minute the model line is about Rs 1.2 on Flash and Rs 0.24 on Flash-Lite, so margin is positive on both (06). The real model risk is a large prompt: about 13,000 pasted document tokens a turn takes Flash to about Rs 10 a minute for the model alone. Search knowledge during the call instead of pasting it.
3. Cheap speed-focused hosts (Groq, Cerebras) have no India region and unknown time to first token; our Mumbai Gemini already answers in 0.5-0.9 s. No measured advantage, so no move.
4. Hindi tool-use quality is not published for any of these. Test on our own 20 scripts before switching.

## 5. Speech-to-speech models

| Model | Price (source) | INR per call min | Latency | Fit for us |
|---|---|---|---|---|
| Gemini Live (3.8 / 4 Live) | $3 per 1M audio in, $12 per 1M audio out, about 25 tokens a second; Google puts it at $0.005 in and $0.018 out per min ([third party quoting Google](https://www.cekura.ai/blogs/gemini-live-api-pricing)) | Floor: 0.0045 + 0.009 = $0.0135 = **1.25**. Third-party (Cekura) 10-turn, 5-minute example: about $0.03 a minute = **2.8**, no caching, excludes thinking and transcripts, so a floor | Not found | Hindi listed (not re-checked); **no official 8 kHz phone path, no SIP**, 16 kHz in / 24 kHz out; calls over 10 min need session resume ([third party](https://github.com/vishwajit76/ai-calling-prototype)). No Hindi 8 kHz quality data. Gemini Live shares the same prompt-size problem. |
| OpenAI GPT-Live | $0.05 per active minute, $0.02 standby; model and tools extra ([OpenAI pricing via search](https://developers.openai.com/api/docs/pricing)) | **4.6** + tools | Not found | Native SIP with an India-hosted endpoint (third party, not confirmed). Indian-language quality: not found. |
| OpenAI gpt-realtime-2.1 / mini | $32 / $64 per 1M audio; mini $10 / $20 | about 9.2 (third-party estimate $0.10/min); mini about 2.8 | Not found | Same unknowns |
| ElevenLabs realtime speech-to-speech | $0.08 per connected minute plus model tokens ([pricing](https://elevenlabs.io/pricing/api)) | **7.4** + model | Not found | Closest to our own-loop voice quality; costs more than our whole stack |

Verdict: no measured advantage. A bundle model removes our stage delays but also removes control we rely on (language fallback, failover per step, voice choice, recording, tools with idempotency). Revisit when one of them publishes Hindi 8 kHz results and an Indian region.

## 6. Managed platform or our own pipeline

| | Vapi | Retell | Bland | **Ours (own pipecat)** |
|---|---|---|---|---|
| Platform fee | $0.05/min = **Rs 4.62** ([pricing](https://vapi.ai/pricing), re-read 22 Dec 2026) | Voice engine $0.055/min = Rs 5.08 ([pricing](https://www.retellai.com/pricing), re-read 22 Dec 2026) | $0.14/min Start (Rs 12.9), $0.12/min Build plus $299/month (Rs 11.1); Enterprise custom ([pricing](https://www.bland.ai/pricing), re-read 22 Dec 2026) | Our fixed cost: VM about Rs 2,600/month |
| Typical all-in per min (excl. telephony) | $0.082-0.129 = **Rs 7.6-11.9** (page calculator, $82 to $129 for 1,000 minutes) | $0.07-0.44; their example $0.105 = **Rs 9.7** | $0.12-0.14 | **about Rs 2.3-5.0 on cached or normal prompts** (below) |
| India data region | Not on page | Not on page | Data residency is an Enterprise feature; regions not named, India not mentioned | Mumbai LLM, India STT possible |
| Indian languages | Not on page | Not on page | Not on page | 11+ with failover per step |

Our stack per call minute (Rs, 92.3, Mumbai +10%): Plivo 0.41 + Deepgram multi 0.54 + Gemini Flash TTS 0.69 = 1.64, plus the model. **On the measured 7,070 tokens a minute: Flash 2.80, Flash-Lite 1.88.** On a 75K-token prompt (pasted documents) the model line decides: Flash-Lite cached 2.33, Flash cached 5.02, Flash uncached 13.24. Premium voice (ElevenLabs 1.66 instead of 0.69) adds 0.97, covered by charging 1.5 minutes.

Verdict: **own pipeline.** A managed platform's platform fee alone (Rs 4.6-5.1) equals our selling price of about Rs 4 a minute, and it hides the per-step failover and Indian-language routing we already built. Buying makes sense only for something we do not run: carrier numbers and compliance (Plivo, already decided).

## 7. Where the 1.2-1.4 s goes, and the route under 1 s

Measured 16 Dec: reply starts 1.2-1.4 s after the caller stops. Stage figures below are **reconstructed from our own comments and settings, not timed per stage**. `enable_metrics=True` is already on (bot.py:651), so a per-stage log is one grep away.

| Stage | Where the time sits | Evidence |
|---|---|---|
| Caller stops, Deepgram final transcript | **0.4-0.8 s, median 0.5 s** | bot.py:63-66 (measured 15 Dec, global endpoint from India). A third-party user saw final transcript at 344-393 ms on the global endpoint vs 159-169 ms on the India endpoint, from an Indian server (web-search summary of a user's test); one data point. |
| Turn decision | 0.2 s VAD silence (bot.py:614) runs inside the same window; Smart Turn adds time when unsure, our sentence-end shortcut cuts it | bot.py:71-110 |
| Gemini first reply | 0.5-0.9 s in Mumbai; 1-2 s global | our 16 Dec measure |
| Voice first audio | about 0.15-0.3 s | vendor claims only (150-213 ms ElevenLabs, third party); not timed by us |
| Phone line and network | about 0.1-0.2 s | assumption |

Sum of the middle estimates: 0.5 + 0.7 + 0.2 + 0.15 = about 1.4 s. It fits the measurement. The model is the biggest block, then listening.

Route to under 1 s, cheapest first (each needs a timed call, not a promise):
1. **Deepgram India endpoint.** Set the base URL; pipecat's Deepgram service takes `base_url` (confirmed in the installed package). Saves up to 0.2 s if the third-party figure holds. Cost: zero. Risk: regional failover is off by design ("fail rather than fall back"), so Chirp 2 stays as the backup (already built).
2. **Start the model on the interim transcript** when it already ends in a sentence mark and VAD has stopped, instead of waiting for the final. Saves 0.1-0.3 s. Risk: wrong start on half-heard speech: the 15 Dec note says we hit exactly this, so keep the discard-on-change rule.
3. **Shrink the prompt.** The 13K-token block each turn costs time as well as money. Cache it (stable prefix) and drop retrieval chunks not needed. Expect 0.1-0.3 s off first token and the big cost cut in section 4.
4. **Flash-Lite as the default**, if the A/B holds on tool use and Hindi. Likely 0.1-0.3 s faster than Flash (not measured).
5. **A short first sentence.** Tell the model to open with a 3-5 word acknowledgement the voice can start on. Perceived delay drops even if total is unchanged.
6. Only then consider Deepgram Flux (built-in turn detection) or ElevenLabs websocket TTS instead of HTTP. Both need a Hindi accuracy test first.

**Measured 22 Dec on live test calls (our laptop, home internet), from the person's last sound to our first:** Kore on Google 2.7 to 3.9 s; Anika on ElevenLabs 2.1 to 2.4 s; Anika with the India listening server and the turn-end fix below 1.4 to 2.1 s. Voice first audio: Google's natural voices 1.1 to 1.3 s everywhere we can reach (global fastest; Mumbai does not serve them), ElevenLabs v4 Turbo 0.3 to 0.45 s, Chirp 3 HD 0.2 s. Model first word 0.6 to 0.95 s in Mumbai. The turn-end fix: when every word had already arrived, the listener's empty "that is all" was dropped and the turn waited up to 3 s (test_turn_end.py).

Realistic target: **0.85-1.0 s** after steps 1-4 on Mumbai Gemini. Under 0.8 s is not credible without a bundled speech-to-speech model, and section 5 shows none is ready for Indian phones.

## 8. Recommendations, in order

| # | Action | Block | Cost | Proof of done |
|---|---|---|---|---|
| 1 | **Done 22 Dec.** Switch Deepgram to `api.in.deepgram.com` (`DEEPGRAM_HOST` in bot.py) | STT | 0 | Final transcript 0.05 s after asking, against 0.33 s (nine turns each, same words, all ten languages accepted) |
| 2 | Log tokens per turn and cache hits (first reading done: 7,070 a minute on 22 test calls; repeat on real calls); set cached prefix | LLM | engineering hours | Meter shows input tokens at turn 15 and the cache hit rate (also in launch-gaps) |
| 3 | A/B Flash-Lite vs Flash vs Haiku 5.5 on 20 scripts: Hindi quality, tool calls, first-token time | LLM | few dollars of API | Table in this doc |
| 4 | Fix cost rows: Gemini 3.5 rates, Sarvam Rs 3.00/1k (v3), Deepgram multi 0.54, ElevenLabs $0.04/1k, USD to INR 92.3 | Ledger | 0 | `priceCall` tests |
| 5 | Listen test Bulbul v4 Flash vs v3 vs Gemini in Hindi, Tamil, Telugu | TTS | 0 | Founder picks by ear |
| 6 | Replay 50 recorded calls through Deepgram India, Saaras v4, Chirp 2; score vs hand transcripts | STT | few dollars | WER table; add Saaras as a per-language option if it wins |
| 7 | Re-check Gemini Live / GPT-Live for Hindi 8 kHz in Q1 2027 | S2S | 0 | Only if a vendor publishes results |

## 9. Not found / to verify
- Whether Mumbai (asia-south1) serves Gemini 3.5 Flash on Google's own pages (the +10% non-global surcharge is confirmed; the region is not named).
- Claims taken from vendors or news and not checked against a primary page: Flux 260 ms / 400 ms, Scribe v3 Live, Cartesia 90 ms, Smallest 64 ms / 100 ms, ElevenLabs 100 ms, GPT-Live India endpoint, Deepgram India 159-169 ms test.
- Time to first token for every model other than our measured Gemini.
- Plivo per-minute rate and its 8 kHz audio path.
- India region for Sarvam, Groq, Cerebras, Anthropic first-party, Soniox, Smallest, Cartesia.
- Independent Hindi 8 kHz accuracy for Saaras v4, Chirp 2 and Deepgram on our calls.
- Google Chirp 2 price (page lists only a standard tier), and whether Mumbai streams Chirp 2.
- Pricing pages change monthly; Gemini 3.8 TTS and Flash prices rise on 1 Jan 2027 per Google's page.
