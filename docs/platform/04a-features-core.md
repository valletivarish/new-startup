# Feature inventory, core: sections A to I (22 Dec 2026)

Product Manager view of the founder's list, checked against the code in the working tree on 22 Dec 2026.
Sections J onward are in other files.

## The 5 things to know first

1. **The data model is hiring-shaped.** A "contact" is a `candidates` row tied to one job (unique per job and phone). A "campaign" is a `jobs` row. The "agent" is a hidden per-workspace engine row that customers never see (`apps/api/src/hiring/workspace-engine.ts`). Almost every "built only for hiring" row below is fixed by one change: make Agent, Contact, List and Campaign first-class objects. That is added row **C0 / G0**.
2. **The call engine is the strongest part.** Streaming talk, interruption, turn-taking, 11 languages, recording, per-call latency and cost are built and measured (`apps/voice`). What is missing is everything that lets a customer *configure* it: flows, tools, transfer, variables, extraction.
3. **Section D (visual workflow builder) is entirely missing.** No schema, no runtime, no canvas. Only the `workflows.*` permission names exist (`packages/permissions/src/permissions.ts`). Largest single item.
4. **Sections H and G lack compliance basics for non-hiring calls**: no opt-out, no suppression list, no-op do-not-disturb checker (`apps/api/src/integrations/dnd.ts`), no per-purpose consent.
5. **Public website is hiring-only and its legal pages are hidden** until the founder fills company details (`apps/web/components/site/contact.ts`, `legal/ready.ts`).

## How to read the tables

- **Status:** Built, Part built (screen or backend only, or works with gaps), Built only for hiring (works, but cannot be used for another use case without change), Missing, In progress (someone else is finishing it now: do not plan it again).
- **Size:** S under half a day, M under two days, L under a week, XL more.
- Paths: `W` = `apps/web`, `A` = `apps/api/src`, `V` = `apps/voice`, `D` = `packages/db`.
- "Gap id" names (for example `no-bulk-call`) are from `docs/launch-gaps.md`.
- Rows marked **added** are not on the founder's list; each is something a customer needs.
- Sizes are for one engineer who already knows the code. They do not include the founder-side steps.

---

## A. Public website

| # | Item | Status | Evidence | What is missing | Size | Depends on | Acceptance check |
|---|---|---|---|---|---|---|---|
| A1 | Landing page | Built only for hiring | `W/app/page.tsx`, `W/components/landing/landing.tsx`; title and copy say "AI screening calls to your job applicants"; `products.tsx` lists three other products as coming soon | Platform positioning (any business, many use cases); copy under `.claude/skills/website-copy` | M | Product naming; C5 templates | Open `/`: first screen says what the platform does for any business, no hiring-only wording |
| A2 | Demos | Part built | One recorded hiring call plays in the hero (`W/components/landing/call-demo.tsx`, `public/audio/sample-call.mp3`) | One real recording per use case | M | Real recordings of templates (C5); founder approval | Each use-case page plays its own recording and transcript |
| A3 | Use-case pages | Missing | Public routes are only `/`, `/developers`, `/login`, `/privacy`, `/terms` (`W/app/sitemap.ts`). `/products/[id]` is signed-in and says "coming soon" | One page per template: what it does, sample call, example questions, call to action | L | A1, A2, C5 | `/use-cases/appointments` returns 200 with a sample call and a button that opens sign-up with that template chosen |
| A4 | Pricing | Part built | `#pricing` section on the landing (`landing.tsx:294`), `W/components/site/pricing-math.ts`; figures from `A/credits/catalog.data.ts` | Standalone `/pricing`, premium-voice 1.5x explained, free-minutes claim confirmed (`free-minutes-claim-vs-catalog`) | S | Founder confirms the offer | `/pricing` numbers equal the catalog values (a test ties them) |
| A5 | Docs | Part built | `/developers` API reference generated from OpenAPI (`W/app/developers/page.tsx`, `A/integrations/openapi.ts`), SDKs in `packages/sdk-js`, `sdk-python` | Product guides (build an agent, import contacts, run a campaign), SDK docs for non-hiring nouns | L | C, G, H features exist to document | `/docs` has a quick start that a new user finishes in 15 minutes with no help |
| A6 | FAQ | Built only for hiring | `#faq` on the landing, `W/components/site/faq.tsx` | Platform-wide answers (recording, languages, data, billing) | S | A1 | Every FAQ answer is true for non-hiring use; a reviewer finds no "candidate" wording |
| A7 | Contact | Part built | Public support chat and helper chat work (`A/support/support.controller.ts` `public/support/chats`, `W/components/site/support-chat.tsx`). `CONTACT` fields are all `null` | A contact page or form, real email and address | S | Founder gives details | `/contact` shows the real email and a form that creates a support ticket |
| A8 | Registration | Built | `W/app/login/page.tsx` register mode; better-auth (`A/auth/better-auth.ts`) | Terms and Privacy acceptance and a verify-email prompt (`signup-terms-and-verify`) | S | A10 live | Sign-up cannot finish without ticking Terms; user sees a "check your email" state |
| A9 | Interactive voice demo | Missing | Browser test call exists only inside the app and needs a login and a candidate (`A/providers/own-loop/browser-call.controller.ts`) | Anonymous "talk to a demo agent" with a short time cap, per-IP and daily cost cap, bot protection, no recording by default | L | E1, `voice-public-url-missing` fix, abuse limits | A visitor with no account talks 2 minutes in the browser; a third attempt from one IP in an hour is refused; daily spend stops at the cap |
| A10 | Legal pages | Part built | `W/app/privacy`, `W/app/terms`, hidden until `POLICY_READY` (`W/components/site/legal/ready.ts`) | Founder facts (company, address, grievance officer) and 7 founder notes; text for recording, minors, other use cases | S (eng) | Founder | `/privacy` and `/terms` load, footer links show, no "[[FOUNDER" text left |
| A11 | Trust and data page **added** | Missing | None | Where data lives, recording retention, subprocessors, DPDP rights, security summary. Business buyers ask before they pay | M | A10, I11, B10 | A buyer can find retention and subprocessor answers without emailing us |

---

## B. Users and organisations

| # | Item | Status | Evidence | What is missing | Size | Depends on | Acceptance check |
|---|---|---|---|---|---|---|---|
| B1 | Registration | Built | `A/controllers.ts` auth routes, `A/auth/better-auth.ts`; `signup-same-company.test.ts` | Terms acceptance | S | A10 | New account created; `auth.user_registered` audit row exists |
| B2 | Email verification | Part built | Email sent on sign-up (`better-auth.ts:115`), `POST /auth/resend-verification` (`controllers.ts:220`). `requireEmailVerification: false` | In-app prompt; block paid calls and invites until verified; production mail (Mailpit catches it today: `email-goes-to-mailpit`) | S | Mail provider (founder) | Unverified user sees a banner and cannot start a real call; the link verifies |
| B3 | Password recovery | Built | `W/app/reset-password`, forgot mode on login, `sendResetPassword` (`better-auth.ts:108`), `password-reset-link.test.ts` | Real email delivery in production | S | Mail provider | Reset email arrives in a real inbox; old sessions end after reset |
| B4 | Workspaces | Built | create, ensure, switch, delete (`controllers.ts` `organizations`, `organization`), `multi-org-switching.test.ts` | Delete leaves stored recordings (`workspace-delete-orphans-recordings`); no workspace time zone or country | M | I11 | Delete a workspace: rows and recording files are gone |
| B5 | Invitations | Built | `A/organizations/invitations.service.ts`; create, resend, revoke, accept, accept-new; `W/app/invitations/accept` | None found | n/a | None | Invite a new email; accept; member lands in the right workspace with the right role |
| B6 | Roles | Part built | 7 fixed roles (`packages/permissions/src/roles.ts`), assign role (`PATCH organization/members/:id/role`), per-product access (`membership.products_changed`). `D/drizzle/0024_custom_role_permissions.sql` exists | No create or edit custom role route; Access levels page shows nothing about what a level can do (`access-levels-empty`); no permissions for contacts, campaigns, flows, numbers (only `candidates.*`, `workflows.*`); product access is UI-only (`product-access-ui-only`) | M | G0, H1, D1 | GET `/roles` lists permission keys; a viewer calling `POST /campaigns` gets 403 |
| B7 | Profiles | Part built | Name change and password change (`W/lib/api.ts` `updateUser`, `changePassword`; `W/components/settings/sections.tsx` AccountSection) | Phone, language, time zone, photo | S | None | Change name and time zone; both show after reload |
| B8 | Settings | Built only for hiring | `W/app/settings/*` (General, Members, Access levels, Calling, Billing, Company documents, Connected systems, Activity log, Developers, Your account) | Receptionist page is not in the menu (`receptionist-unreachable`); workspace-level default language, time zone, country; Numbers and Contacts settings | M | F3, G | Every settings page is reachable from the menu by its permission |
| B9 | Sessions | Part built | Server-side sessions with expiry (`better-auth.ts:81`), killed on role change and password reset | "Where you are signed in" list, sign out other devices | S | None | Sign in on two browsers, revoke one, it is signed out within a minute |
| B10 | Tenant isolation | Built | Row-level security with FORCE on tenant tables (`D/drizzle/0001`, `0003`, `0010`...), `withTenantContext`; tests `tenant-isolation`, `knowledge-isolation`, `tool-isolation`, `agent-isolation` | A new isolation test for every new table (contacts, campaigns, flows, numbers); the `lookup_*` policies for webhooks need review as inbound grows | S per table | G0, H1, D1 | Workspace A user cannot read workspace B's new rows by id or list (test per table) |
| B11 | Audit history | Part built | `A/audit/audit.service.ts`, about 40 event types, Activity page, CSV export (`W/components/settings/activity*.tsx`, `POST audit/export.csv`) | Events for API key revoke, webhook change, billing change, number change, campaign start; retention rule | S | Each new feature | Revoke an API key; an `integrations.api_key_revoked` row appears in Activity |

---

## C. Agent studio

Reality today: `agents`, `agent_versions` and a strict config contract exist (`A/agents/*`, `D/src/schema/agents.ts`), but customers only see **jobs**. The agent UI (`W/app/admin/agents`) is for platform admins only (`permission: 'platform.admin'`, `W/components/layout/app-shell/nav.ts:38`). The real call prompt is built in code from job fields (`A/providers/elevenlabs/provision-config.ts`, `V/bot.py` `system_prompt`).

| # | Item | Status | Evidence | What is missing | Size | Depends on | Acceptance check |
|---|---|---|---|---|---|---|---|
| C0 | Agent as a customer-facing object, separate from jobs **added** | Missing (P3a) | `jobs.agentId` links a job to the hidden engine agent (`workspace-engine.ts`); screening questions, language, voice live on `jobs` (`D/src/schema/hiring.ts`) | Move voice, language, questions, objective, greeting onto the agent; jobs/campaigns point to an agent. Needs a migration that keeps existing hiring jobs working | XL | B10, E10 | Create an agent with no job, call a test contact with it; existing hiring jobs behave unchanged (current tests pass) |
| C1 | Create agent | Part built | `POST /agents`, `GET /agents/packs` (`A/agents/agents.controller.ts`); `W/app/admin/agents/new` (platform admin) | Customer-facing "New agent" that works without a job | L | C0, C5 | A normal workspace owner creates an agent from a template in under 3 minutes |
| C2 | Edit agent | Part built | `PATCH agents/:id`, `PATCH agents/:id/versions/:versionId` (draft only); admin page | Customer-facing editor | L | C0 | Edit greeting; saved as draft; published version unchanged |
| C3 | Duplicate agent | Missing | No route (`agents.controller.ts`) | Copy latest version into a new agent | S | C0 | "Duplicate" gives a new draft agent with the same settings and a new name |
| C4 | Archive agent | Part built | `POST agents/:id/archive`, terminal state (`A/agents/lifecycle.ts`); archive dialog in admin page | Customer UI; block archive while an active campaign uses it | S | C0, H2 | Archived agent disappears from pickers; running campaigns using it refuse archive |
| C5 | Templates | Built only for hiring | `A/agents/packs/registry.ts`: 6 types, all 5 non-hiring ones are copies of the hiring pack (support, sales, appointments, reminders are labelled "Coming soon"; custom is labelled "General-purpose agent"); Sample job (`hiring/sample-job.ts`) | Real templates: lead qualification, support, appointment booking and reminders, survey, feedback, order confirmation, receptionist, plus the 8 Indian hiring roles from `docs/platform-plan.md` phase 3. Each = questions, language, voice, extraction fields, sample call | L (M each) | C0, E10 | Each template creates a working draft that completes a test call and returns its fields |
| C6 | Instructions | Part built | `conversation.instructions` field exists (`configuration.ts`, comment says platform-authored); own-loop prompt ignores it and builds from job data | Customer-editable instructions merged safely with the platform rules in `V/bot.py` (no human claim, no money, no OTP) | M | C0 | Add "never mention price"; test call obeys; safety rules still hold under a jailbreak line |
| C7 | Personality | Part built | `jobs.voice_style` warm, professional, upbeat (`D/drizzle/0045`); `identity.persona` text field unused by own-loop | Free-text persona wired in; formality and pace controls | S | C6 | Switch style; the test call tone changes audibly (founder listens) |
| C8 | Voice | Built only for hiring | 8 Google voices plus ElevenLabs and Sarvam voices (`jobs.voice_persona` check, 0045, 0046), previews, workspace default (`W/components/settings/default-voice.tsx`, `W/components/voice/voice-picker.tsx`) | Per agent, not per job; premium 1.5x minute shown at choice | S | C0 | Pick a voice on the agent; the preview and a test call use it |
| C9 | Language | Built only for hiring | 11 languages per job (`jobs_screening_language_check`); STT per language (`V/bot.py:154`); nine languages hear English stall lines (`language-fallback-english`) | Per agent; fix fallback lines; languages outside India | M (L for non-Indian) | C0 | Create a Tamil agent; stall, silence and closing lines are in Tamil |
| C10 | Model | Part built | `capabilities.intelligenceTier` in config but unused by own-loop; platform admin sets engine per job (`POST admin/costs/jobs/:jobId/engine`, `jobs.voice_engine`, `tts_model`); LLM adapters `A/llm/registry.ts`, `V/bot.py` `build_llm` | Customer-visible Standard / Premium choice mapped to model and voice engine with its price | M | Engine part: none (P2); customer choice: C0 (P3a); pricing decision | Choose Premium; the call records the premium engine and charges 1.5 minutes per minute |
| C11 | Objectives | Built only for hiring | Must-ask questions and requirements on the job (`jobs.screening_questions`, `requirements`); agent `purpose` text | A generic goal and checklist: what must be learned, what counts as success, what to do on each outcome | M | C0, E10 | Write 3 goals for a survey agent; the result shows each goal as answered or not |
| C12 | Dynamic variables | Missing | Candidate name, company, role are fixed in the hiring prompt (`provision-config.ts`) | `{{first_name}}`, custom contact fields, per-campaign values in greeting and instructions; preview with sample data | M | G5, C6 | Greeting "Hi {{first_name}}" says the right name on 3 contacts; a missing value shows a safe fallback |
| C13 | Limits | Part built | `maxSessionSeconds`, `maxTurns` in config; call length cap and idle timeout in `V/bot.py`; `call-hard-stop` gap | Per-agent max length setting that reaches the engine and a hard backstop | S | C0 | Set 3 minutes; the call ends politely at 3 minutes, and by 3:30 hard |
| C14 | Greeting | Part built | First line built in code per company and role; `conversation.greeting` unused | Editable greeting with variables; must keep identity and the "automated assistant" line | S | C12 | Edit greeting; first words of a test call match |
| C15 | Closing | Part built | Goodbye rules in the prompt and `V/phrases.py` | Editable closing line per agent | S | C6 | Edit closing; call ends with that line, once |
| C16 | Fallback | Part built | Spoken fallback lines (`V/phrases.py`); backup voice, listening and model (`V/failover.py`, in progress); config `rules` with `escalate` | Customer-set "when you cannot answer": take a message, offer a callback, transfer | M | E13, I12 | Ask an off-topic question; the agent follows the chosen fallback and records it |
| C17 | Versions | Part built | Immutable published versions with trigger (`D/drizzle/0006`), `GET agents/:id/versions`, calls pin a `provision_snapshot` (`0020`) | History screen, diff, one-click rollback, who changed what (`docs/platform-plan.md` phase 4) | M | C0 | Publish v2, roll back to v1; new calls use v1; old calls still show v2 |
| C18 | Draft and published | Part built | Lifecycle allow-list (`A/agents/lifecycle.ts`), publish and pause routes, admin UI | Customer UI; "unpublished changes" marker | S | C0 | Edit after publish shows "unpublished changes"; calls keep using the published version |
| C19 | Test conversations (text) | Part built | Sessions API with events (`POST sessions`, `A/agents/sessions.service.ts`, `A/intelligence/orchestrator.ts`); no web client calls it (`W/lib/api.ts`) | A text chat on a draft against the real model | M | C0 | Type to a draft agent; replies follow the draft; no phone minutes used |
| C20 | Browser voice test | Built only for hiring | `POST jobs/:jobId/browser-calls`, `W/components/candidates/browser-call-panel.tsx`; older ElevenLabs panel `W/src/integrations/elevenlabs/VoiceTestPanel.tsx`; `VOICE_PUBLIC_URL` is set nowhere (`voice-public-url-missing`) | Test without a candidate; on a draft; fix the socket URL; one panel instead of two (`two-test-call-panels`) | M | C0, F-config | Click "Talk to it" on a draft agent; the browser conversation works with no candidate |
| C21 | Test phone calls | Built only for hiring | `placeTestCall` (`A/providers/own-loop/own-loop.service.ts`), `is_test` flag, free-minute cap weak (`test-cap-weak`) | Ring my own number without a candidate record; draft agent | M | C0, G | Enter my number, press Test; my phone rings and the call is not counted as a real contact |
| C22 | Validation | Part built | Strict zod contract (`configuration.ts`); job readiness steps (`A/hiring/readiness`); purpose check (`job-purpose.ts`, hiring-only) | Pre-publish checks for any agent: greeting present, language and voice agree, variables resolve, no banned content, number present for inbound | M | C0 | Publish with an undefined `{{x}}`; blocked with a plain message naming it |

---

## D. Visual workflow builder

Nothing exists. The engine today is one LLM with a prompt and an `end_call` tool, not a graph. Competitors ship this (reference points at the end). Decision for the founder: **prompt-led flows first** (each node is a stage the model follows, easiest to ship) or **strict graph** (each node runs exactly, predictable, costly to build). Sizes below assume prompt-led.

| # | Item | Status | Evidence | What is missing | Size | Depends on | Acceptance check |
|---|---|---|---|---|---|---|---|
| D0 | Flow schema and call runtime **added** | Missing | None. Only `workflows.*` permission names (`packages/permissions/src/permissions.ts`) | Versioned flow JSON, validator, and a runtime in `apps/voice` that moves between nodes, with the saved flow pinned per call | XL | C0, C17, E10, E11 | A 4-node flow saved as JSON runs a test call in order and the call log lists the nodes visited |
| D1 | Drag-and-drop design | Missing | None (no canvas library in `apps/web/package.json`) | Canvas, add and connect nodes, auto-save, phone-friendly view-only mode | XL | D0, existing UI kit | Build a 5-node flow with mouse only; reload; it is the same |
| D2 | Question node | Part built | Must-ask list asked in prompt order (`V/bot.py` `system_prompt`) | Node with wording, expected answer type, retry count, skip rules | M | D0 | Node asks its question; answer stored in the named variable |
| D3 | Response node | Part built | Free LLM replies | Node with exact text or a guided reply, interruptible or not | S | D0 | Node speaks the exact text; no extra words |
| D4 | Condition node | Missing | `rules` with `on_message_contains` only (`configuration.ts`, API-side) | Branch on variable, extracted answer, time, or the model's judgement | M | D0, D5 | "age under 18" routes to the polite end node in a test call |
| D5 | Variable extraction node | Built only for hiring | Post-call extraction only (`A/hiring/screening-extract.ts`); not during the call | In-call extraction to named typed variables, usable in later nodes | M | D0, E10 | Caller says "next Tuesday"; variable `date` holds the right date and the next node uses it |
| D6 | API node | Missing | A tool registry exists (`A/tools/registry.ts`, `executor.ts`, `authorizer.ts`) with test tools only (`builtin-tools.ts`); not available inside calls (`own-loop.service.ts:317` gives tools only to receptionist) | HTTP request node: URL, headers, secrets, timeout, response mapping, SSRF protection | L | D0, E11 | Node calls a test URL; response field is spoken; a 5-second timeout takes the error path |
| D7 | Knowledge node | Missing | Knowledge is stuffed into the prompt, no per-turn retrieval (`A/knowledge/prompt-knowledge.ts`) | Node that answers from chosen sources and says when it does not know | M | I6, D0 | Ask a document question; answer matches the document; unknown question takes the "not found" path |
| D8 | Transfer node | Missing | Same gap as E13/F6 | Node that hands the live call to a number, with a whisper line | L (shared with E13) | E13, F6 | Test call reaches the transfer node; the destination phone rings and the caller is connected |
| D9 | Booking node | Built only for reception | `book_appointment`, `find_free_slots`, `move_appointment`, `cancel_appointment`, `take_message` (`A/receptionist/tools.ts`), Google adapter `A/receptionist/adapters/google.ts` | As a reusable node for any agent; calendar port with more vendors | M | D0, E11 | Node books a slot in a connected test calendar; the event appears |
| D10 | End node | Part built | `end_call` tool with reasons incl. voicemail and candidate_asked_to_stop (`V/bot.py:346`) | Node with outcome label and closing line | S | D0 | Each end node sets its outcome; the result shows it |
| D11 | Error paths | Missing | None | Per-node on-failure, on-timeout, on-no-answer, on-unclear-three-times edges | M | D0 | Make an API node fail; the call takes the red edge and says the fallback line |
| D12 | Validation | Missing | None | Flow check before publish: one start, every path reaches an end, no unused variable, no dead node | M | D0 | A flow with a dead-end node cannot be published; message names the node |
| D13 | Testing | Missing | Browser test exists for jobs only (C20) | Test a flow in browser and by text, showing the current node and variables live; replay a past call on the graph | L | D0, D1, C20 | During a test call the active node is highlighted and variables update |
| D14 | Versions | Missing | Agent versions exist (C17); flows have none | Flow versions inside agent versions, diff, rollback | M | D0, C17 | Roll back a flow; the next call follows the old nodes |
| D15 | Reusable templates | Missing | None | Flow templates per use case; "save as template"; shared blocks | M | D0, C5 | Create a flow from "Appointment booking"; it runs without edits |

---

## E. Real-time voice engine

Built in `apps/voice` (pipecat): Exotel and Plivo audio in, Deepgram or Google listening, Gemini model, ElevenLabs, Google or Sarvam voice out.

| # | Item | Status | Evidence | What is missing | Size | Depends on | Acceptance check |
|---|---|---|---|---|---|---|---|
| E1 | Natural two-way streaming talk | Built | `V/bot.py` `run_call`, `V/server.py`, `V/fake_exotel.py` for load runs | None; voices judged by the founder only | n/a | None | A 3-minute call is a real conversation, not turn-by-turn prompts |
| E2 | Low latency | Part built | Response time p50 and p90 measured per call (`V/meter.py`); transcript wait tuned (`bot.py:63`) | A stated target, a dashboard and an alert when p90 passes it; test at planned peak | M | E15 | Target set (founder); at 10 simultaneous fake calls p90 stays under it |
| E3 | Interruption | Built | Interruptions counted (`meter.py`); prompt rule "stop and answer" (`bot.py:198`) | None found | n/a | None | Talk over the agent; it stops within one second and answers what was said |
| E4 | Silence | Built | 7-second idle prompts then ends with reason `silence` (`bot.py:616`, `:714`) | Nine languages say the lines in English (`language-fallback-english`) | S | None | Stay silent on a Tamil call; prompt and goodbye are in Tamil |
| E5 | Turn-taking | Built | Silero VAD plus Smart Turn v3 plus a sentence-end check (`bot.py:81`, `:614`) | None found | n/a | None | Pause mid-sentence for one second; the agent waits |
| E6 | Noise | Missing | No noise filter in `bot.py` (no matches for noise or filter); only VAD tuning | Noise-reduction on caller audio and a measured test on street and traffic audio (`CORPUS_RECORDING_SPEC.md` exists for recordings) | M | None | On a recorded noisy call, word error rate falls vs without the filter (numbers recorded) |
| E7 | Context | Part built | Whole-call context in `LLMContext`; the full prompt is re-sent every turn (`long-call-context-and-transfer`) | Token budget per turn; memory across calls (a person called before) | M | None for the summary (P2); G9 only for memory across calls (P3) | Turn 15 of an 8-minute call stays within an agreed token budget; a repeat call knows the last outcome |
| E8 | Multilingual | Built | 11 Indian languages, Deepgram `multi` for Hindi mix, Google Chirp 2, Sarvam voices (`bot.py:154-160`) | Fix English fallbacks; mid-call language switch; languages outside India | M | C9 | Caller switches Hindi to English; agent follows without being asked |
| E9 | Pronunciation | Part built | Numbers said the Indian way (`bot.py:196`) | Per-agent pronunciation list (brand and product names, spellings), tested per voice | M | C0 | Add "Nexstopp" with its sound; the voice says it right in 3 calls |
| E10 | Structured extraction | Built only for hiring | `A/hiring/screening-extract.ts` (answers, summary), `call-fit.ts`, `fit-percent.ts`; `V/nest.py` delivers the transcript | Customer-defined result fields (text, number, yes/no, date, pick-list), per-call outcome labels, retry on bad JSON (`chunker-and-gemini-json`) | L | The existing hidden agent's configuration (P2); C0, C11 only for the customer screens (P3a) | Define 4 fields for a survey; call result lists the 4 values with the transcript quote each came from |
| E11 | Tools | Part built | Receptionist tools only (`own-loop.service.ts:317`, `runCallTool` refuses non-receptionist); generic registry unused in calls (`A/tools/*`) | Tools usable by any agent: HTTP call, calendar, CRM, SMS; spoken "one moment" while waiting (exists, `bot.py:697`) | L | None for built-in tools (P2: one `if` in the engine); D6 for customer REST tools (P5) | Attach a "lookup order" tool; agent reads back the order status from a test server |
| E12 | Ending | Built | `end_call`, goodbye guard, `premature_end` (`bot.py:272`) | Goodbye race and hard backstop (`goodbye-guard-race`, `call-hard-stop`) | S | None | Scripted LLM says goodbye then ends: one goodbye only |
| E13 | Human escalation | Missing | Only the old ElevenLabs path has a transfer tool (`provision-config.ts:217`); own engine has no transfer (grep of `V/` and `A/telephony`) | Real handoff to a person (see F6); a spoken "the team will call you back" fallback now | L | F6 | "Let me talk to a person" connects to the set number; if nobody picks up, the agent offers a callback |
| E14 | Supplier failure | In progress | `V/failover.py`, `test_failover.py`, backup voice, listening, model in `bot.py`; carrier failover in `A/telephony/phone-provider.ts` (other people finishing) | Not for me: confirm after they land | n/a | In-progress work | Force each vendor to fail; caller hears a fallback voice or apology within 10 s |
| E15 | Latency and cost per call measured | Part built | Per-call usage and response stats (`V/meter.py`), cost ledger (`A/costs/costs.service.ts`, `pricing.ts`), admin Costs page (platform admin) | Customer view of per-call minutes and cost; platform alert on cost or latency spike (`no-monitoring-alerts`) | M | None | Open a call as a customer: minutes, charge and response time shown; an expensive call triggers an alert |

---

## F. Telephony

Carriers: Exotel and Plivo behind `PhoneProvider` (`A/telephony/phone-provider.ts`), router with failover on refused dial, round-robin number pool from environment lists.

| # | Item | Status | Evidence | What is missing | Size | Depends on | Acceptance check |
|---|---|---|---|---|---|---|---|
| F1 | Inbound calls | Part built | `A/telephony/exotel-webhook.controller.ts` `exotel/incoming`, `plivo-webhook.controller.ts` `answer`; `answerIncomingCall` matches caller to a candidate or the receptionist (`own-loop.service.ts:387`); `D/drizzle/0048` | Inbound for any agent on any number (support line, order line); abuse limits (`incoming-call-abuse`) | L | C0, F3, F5 | Ring a test number assigned to a support agent; that agent answers with its own greeting |
| F2 | Outbound calls | Built | `A/integrations/call-requests.service.ts`, `Telephony.dial`, `POST jobs/:jobId/candidates/:id/outbound-call`, `POST /v1/.../calls` | Carrier error at dial fails permanently (`carrier-failure-not-retried`); status after the call (`call-request-stays-placed-after-call-ends`) | S | None | Dial error from the carrier retries once on the second provider |
| F3 | Number management and provisioning | Part built | Numbers are environment lists (`EXOTEL_PHONE_NUMBER`, `PLIVO_PHONE_NUMBERS`, `A/config.ts:283-294`); `inbound_numbers` table assigns a number to a company; no route or screen to add or assign; Settings calling shows state only | Admin screen: add numbers, assign inbound number to an agent, release, see health; later buy via carrier API. Shared pool, no KYC stays | L | F1 | Platform admin adds a number and assigns it to a workspace without a deploy |
| F4 | SIP | Missing | Only in the plan (`docs/platform-plan.md` 1c "later") | SIP trunk in and out for customers with their own PBX | XL | F5, a carrier that supports it | A test PBX call reaches an agent over SIP and an agent call leaves over the customer trunk |
| F5 | Routing | Part built | Caller-to-company by last call or assigned number (`0048` function `incoming_call_match`) | Rules: by number, hours, caller list, fallback to voicemail or transfer | M | F1, F3 | Out-of-hours call to a number goes to the "closed" agent |
| F6 | Transfer | Missing | None in `A/telephony/*` | Redirect a live call to a phone number on Plivo and Exotel; cold and warm; failure handling. Same work as E13 | L | Carrier API | Mid-call transfer connects the caller to a test mobile; a busy target returns the caller to the agent |
| F7 | Webhooks | Part built | Customer webhooks with signing, deliveries, resend (`A/integrations/webhooks.service.ts`, `v1-webhooks.controller.ts`); carrier hooks | Customer-facing events are only `call.completed`, `call.failed`, `ticket.updated` (`A/integrations/events.ts`, `v1-schemas.ts:112`). Missing: call.started, call.analyzed, contact, campaign events; Plivo signature check (`plivo-no-signature-check`) | M | G0, H1 | Subscribe; end a test call; a signed `call.completed` arrives with the extracted fields |
| F8 | Status | Part built | Carrier outcome read from API (`getCallOutcome`), statuses in UI (`W/lib/status-labels.ts`) | Stuck sessions, status stays "placed" (`stuck-sessions-no-cleanup-side-effects`) | S | None | Kill the carrier webhook; session closes within 5 minutes with a reason |
| F9 | Recording with consent | Part built | Recording, mp3, durable bucket option (`V/recording.py`, `A/providers/own-loop/recordings.ts`, `docs/call-recordings.md`), permission `calls.read_recording`, player | Recording notice in the call opening (founder decision, `recording-announcement-decision`), per-agent recording on/off, retention schedule, durable storage in production | M | Founder decision; I11 | Call with recording off has no audio file; call with it on says the notice and stores audio |
| F10 | Voicemail | Part built | Model detects and calls `end_call` reason voicemail (`bot.py:120`); old path leaves a message | Setting: leave a short message or hang up; retry rule | S | E12 | Agent set to "leave message" speaks it then hangs up; result says voicemail |
| F11 | Retries | In progress | `A/integrations/follow-ups.ts`, `D/drizzle/0053_call_again.sql` (call again and "call me later") | Not for me | n/a | In-progress work | Not tested here |
| F12 | Caller ID | Part built | Calls leave from the shared pool (`NumberPool`); company named in greeting | Choice of number per agent or campaign, spam-label watch, show same number for callbacks | M | F3 | Two campaigns show their own numbers; a callback to that number reaches the agent |
| F13 | Concurrency | Part built | `org_call_limits` 50 a day, 3 concurrent default (`A/integrations/call-limits.ts`), racy (`concurrency-race-and-platform-cap`); voice process has no live-call cap (`no-live-call-cap`) | Atomic limits, platform-wide cap, voice-side cap with polite refusal | M | None | 20 simultaneous requests with a limit of 3 place exactly 3 |
| F14 | Regions | Part built | India only: IST hours (`calling-hours.ts`), +91 focus, Indian carriers, `GOOGLE_STT_LOCATION asia-southeast1` | Other countries: carrier, caller-ID rules, local calling hours, language, price | L | Founder market order | A US test number can be dialled in its own local hours |
| F15 | Provider abstraction and recovery | Built | `PhoneProvider` interface, `REGISTRY` (`telephony/index.ts`), failover on refusal; same pattern for LLM, STT, TTS in `bot.py` | Carrier-side health check and automatic switch on repeated failure; third carrier proves the interface | M | E14 | Disable the preferred carrier; calls go out on the other with no manual step |
| F16 | Number health (spam labels) **added** | Missing | None | Count answer rates per number; rest a number that drops. Shared pool dies without it | M | F3, E15 | A number with answer rate under a threshold stops being picked and an admin is told |

---

## G. Contacts

Today a contact is `candidates` (`D/src/schema/hiring.ts`): one row per job, unique on (job, phone), with `consent_at`, `source`, `external_id`, `is_test`.

| # | Item | Status | Evidence | What is missing | Size | Depends on | Acceptance check |
|---|---|---|---|---|---|---|---|
| G0 | Contact as a workspace-level record, separate from a job **added** | Drafted in tree (0054 schema, unused) | `candidates.job_id` not null; `people.ts` lists person-per-job | `contacts` table (phone unique per workspace), membership in lists and campaigns, migration of existing candidates, RLS. **Split: the tables, backfill, dual write and isolation test are P2 (size L, schema drafted in 0054); lists, screens and import are P3c** | L (tables) + XL (rest, counted in G1 to G9) | B10 | Same phone in two campaigns is one contact with two histories; hiring screens unchanged |
| G1 | Create contact | Built only for hiring | `POST jobs/:jobId/candidates`, `POST /candidates` (`A/hiring/candidates.controller.ts`) | Job-free creation, any phone country | M | G0 | Add a contact with no job; shown in Contacts |
| G2 | CSV import | Built only for hiring | `A/hiring/candidate-import.ts` preview and confirm; `public/templates/candidates.csv` | Map any column, custom columns, big files in background, import report download | M | G0, G5 | Upload 5,000 rows with 3 custom columns; progress shown; report lists skipped rows |
| G3 | Validation | Built | Issues: missing name, bad phone, bad email, missing country code (`candidate-import.ts:8`); `phone-e164.test.ts` | Country rules beyond India; landline vs mobile warning | S | None | A US number and a landline each get a clear message |
| G4 | Duplicates | Part built | Duplicate in batch and on job only (`candidate-import.ts:314-346`) | Across the workspace; merge; keep newest consent | M | G0 | Importing an existing number updates, not duplicates |
| G5 | Custom fields | Missing | Raw columns held only in the import preview (`raw` in `NormalizedImportRow`) | Field definitions (text, number, date, pick-list), stored values, use in prompts | M | G0 | Define "Plan"; import it; greeting variable `{{plan}}` resolves |
| G6 | Lists | Missing | Job is the only grouping | Named lists, add and remove, static first | M | G0 | Create a list of 50, add 3 more by search; count shows 53 |
| G7 | Tags | Missing | None | Free tags, filter by tag, bulk tag | S | G0 | Tag 20 contacts "hot"; filter shows 20 |
| G8 | Search | Part built | Name, job title, phone (`A/hiring/people.ts`, `W/app/people`) | Filter on tag, list, field, outcome; saved filters | S | G5-G7 | Search "Mum" plus tag "hot" returns the matches only |
| G9 | History | Built only for hiring | `W/app/people/[id]`, `GET .../stage-history`, calls per candidate | Timeline across campaigns: calls, outcomes, consent changes, messages | M | G0 | One page shows all calls with that person in every campaign |
| G10 | Consent | Part built (`contact_consents` drafted in 0054) | `consent_at`, `consent_source`; call request skips if none (`call-requests.service.ts:244`); dashboard Call button bypasses (`dashboard-call-skips-consent-dnd`) | Consent by purpose (service vs promotional), proof text and time, imported-consent attestation, enforce on every dial path | M | G0 tables (P2); works phone-keyed before any screen exists | Dial a contact with no consent from every path (API, dashboard, campaign); all refuse |
| G11 | Opt-out | Part built (`suppressions` drafted in 0054, nothing writes it) | No match for opt-out, do-not-call or suppress in `A/` or `V/`. The prompt hangs up on one call when the person asks to stop (`end_call` reason `candidate_asked_to_stop`, `V/bot.py:151`), but nothing is saved against the contact | Caller says "stop calling": agent marks it in-call, confirms, and no future call goes out; also an unsubscribe link and manual add. Per workspace (ADR-011) | M | G0 tables, not E10 | Say "do not call me again"; contact flagged; next campaign skips them and says why |
| G12 | Suppression list | Part built (`suppressions`, `platform_blocked_numbers` drafted in 0054) | `A/integrations/dnd.ts` is a no-op returning `unknown` | Workspace and platform lists, import, checked before every dial | M | G0 tables | Upload 10 numbers; none gets a call from any path |
| G13 | Export | Part built | `GET /candidates/:id/export` returns the contact row only (`candidate-export-incomplete`); no screen | Bulk export CSV with results and transcripts; single-person data export | M | G0 | Export a list; CSV has outcome, summary, extracted fields |
| G14 | Delete | Part built | `DELETE /candidates/:id`; recording audio deleted but transcript and summary kept; continues when recording delete fails (`candidate-delete-leaves-transcripts`, `erase-failure-still-deletes-candidate`); no UI | Full erase (audio, transcript, summary, answers, embeddings), UI with confirm, audit row | M | G0, I11 | Delete a contact; no call data remains; audit shows who did it |
| G15 | National do-not-disturb scrub **added** | Missing | No-op checker (`dnd.ts`) | Check the national DND register before promotional calls (needs a paid lookup; founder account) | M | G12, founder | Promotional call to a registered number is refused; service call is allowed |

---

## H. Campaigns

No campaign entity exists. Closest parts: the call-request queue (`call_requests`, pg-boss), per-company limits and hours, follow-up scheduling (in progress), a per-job board and Reports page.

| # | Item | Status | Evidence | What is missing | Size | Depends on | Acceptance check |
|---|---|---|---|---|---|---|---|
| H0 | Campaign dialer: drain a list under pacing **added** | Missing | One call per click (`no-bulk-call`, `no-calling-campaign-dialer`); `bulk-status` only changes stage | A worker that takes contacts from a list and places calls within hours, concurrency and budget, idempotent, resumes after restart | XL | G0, G6, F13 | Start a 100-contact campaign; calls never exceed the limit; kill the worker; it resumes without double calls |
| H1 | Create campaign | Missing | A job stands in for one (`D/src/schema/hiring.ts`) | `campaigns` table: name, agent, lists, schedule, windows, budget, status | L | C0, G6 | Create a campaign with an agent and a list; it appears as Draft |
| H2 | Assign agent | Part built | `jobs.agentId` to hidden engine agent | Pick any published agent; lock the version used | S | C0, C17 | Change the agent on a draft campaign; running campaigns keep their version |
| H3 | Pick lists | Missing | None | Choose lists, exclusions, and see how many will actually be called (consent, suppression, hours) | M | G6, G10-G12 | Preview says "480 of 500 will be called; 12 no consent, 8 suppressed" |
| H4 | Personalise | Part built | Name and role only in hiring prompts | Per-contact variables and per-campaign offer text | M | C12, G5 | 3 contacts hear their own name and plan |
| H5 | Schedule | Part built | `call_requests.not_before` exists for follow-ups (`follow-ups.ts`) | Start now, start at, daily windows, end date | M | H1 | Campaign set for tomorrow 10:00 starts at 10:00 and not before |
| H6 | Start, pause, resume, cancel | Missing | Only "cancel a follow-up" (`DELETE .../follow-up`) | Status machine with safe pause (in-flight calls finish, queued stop) and cancel | M | H0 | Pause: no new calls within 10 s; resume: continues; cancel: queue emptied |
| H7 | Retries | In progress | `follow-ups.ts`, `0053_call_again.sql` | Not for me; campaign-level setting to wire in later | n/a | In-progress work | Not tested here |
| H8 | Calling windows | Part built | Company hours, IST only (`A/integrations/calling-hours.ts`) | Per-campaign windows, days of week | S | H1 | Window Mon to Fri 10 to 17; Saturday calls do not go out |
| H9 | Time zones | Missing | IST hard-coded (`calling-hours.ts:11`) | Contact time zone from number or field; window applied in the contact's zone | M | G5, F14 | A contact in London with 9 to 17 window gets calls only in London hours |
| H10 | Concurrency | Part built | Company limit only (`call-limits.ts`) | Per-campaign cap under company cap; fair share between campaigns | M | F13, H0 | Two campaigns with cap 2 each under a company cap of 3 never exceed 3 |
| H11 | Progress | Part built | Per-job counts on the board (`A/hiring/summary.ts`) | Live counts: queued, calling, done, answered, failed, remaining time | M | H0 | Open a running campaign; numbers update without refresh |
| H12 | Failures | Part built | `voice_sessions.failure_reason` values (`0053`), labels in UI | Failure report by reason, retry failed only | S | H0 | "Retry the 14 no-answer" queues exactly those |
| H13 | Analytics | Part built | Reports page (`W/app/reports/page.tsx`) built from the latest 50 calls (`reports-capped`) | Server-side summary: answer rate, outcomes, cost per outcome, per campaign | M | H1, E10 | A campaign with 200 calls shows all 200 in totals |
| H14 | Exports | Part built | Audit CSV, admin invoice CSV | Results CSV with fields and transcripts, recordings link list | M | G13 | Export gives one row per call with extracted fields |
| H15 | Duplicate campaign | Missing | None | Copy settings, not contacts | S | H1 | Duplicate; new Draft with same agent, windows, budget |
| H16 | Budget limits | Part built | `org_call_limits` per day, concurrent, monthly (`PUT admin/costs/orgs/:orgId/limits`, platform admin only); prepaid minutes block calls when empty (`A/credits`) | Customer-set cap per campaign in minutes or rupees; stop with a notice at the cap; low-balance warning | M | H1, credits | Set 100 minutes; campaign stops at 100 and tells the owner |
| H17 | Cost and time estimate before start **added** | Missing | None | "About 300 minutes, about Rs X, about 2 days" shown before Start | S | H3, pricing | Estimate within 20 percent of actual on a 100-call run |

---

## I. Knowledge

| # | Item | Status | Evidence | What is missing | Size | Depends on | Acceptance check |
|---|---|---|---|---|---|---|---|
| I1 | Documents | Built | PDF, Word, PowerPoint, text, markdown (`A/knowledge/formats.ts`), upload, processing, `W/components/settings/knowledge-documents.tsx` | Per-agent attach UI (API exists: `agents/:id/knowledge`); size limits shown | S | C0 | Upload a PDF; status goes processing then ready; agent can use it |
| I2 | Text | Built | `POST knowledge/documents` with text (`knowledge.controller.ts`) | None found | n/a | None | Paste text; it becomes a ready document |
| I3 | Website import | Missing | `url_reference` source type exists in the enum (`knowledge.service.ts:32`) but nothing fetches a URL | Fetch one page or crawl a site (safe fetcher, robots, size limit), refresh schedule | L | I5 | Enter a URL; pages indexed; changed page re-indexed on refresh |
| I4 | FAQs | Part built | Source type `faq` (enum) stored as plain text | Question and answer editor; answers preferred over long documents | S | I6 | Add 10 Q and A; the exact answer is spoken for a paraphrased question |
| I5 | Indexing | Built | Chunker, embeddings, hybrid search columns (`D/drizzle/0023`), processor, reindex, `processing_runs` | Indic text chunking, English-only text-search config (`chunker-and-gemini-json`) | M | None | A Telugu paragraph is split on word boundaries and found by a Telugu query |
| I6 | Retrieval | Part built | Retrieval is stored (vector plus text), but calls do not use it: whole documents are put in the prompt with character budgets (`A/knowledge/prompt-knowledge.ts`); no search route (`knowledge.controller.ts`) | Per-turn retrieval inside a latency budget; shortest-first when over budget; fix the long-document drops (`knowledge-rag-and-guard-gaps`) | L | I5, E11 | Ask 5 questions from a 100-page handbook; right passage used each time; added latency under 300 ms (target to confirm) |
| I7 | Sources | Part built | `knowledge_sources`, `agent_knowledge_sources`, `job_knowledge_sources` | Show which source answered; source priority; per-agent allow list in UI | M | I6 | After a test call each answer lists its source and page |
| I8 | Versions | Part built | `document_version` and `indexed_version` pointer make re-index safe (`knowledge.service.ts:9`) | User-visible history, replace file keeping the old one, rollback | S | None | Replace a PDF; old version restorable; calls in flight keep the old text |
| I9 | Retrieval testing | Missing | The Company documents page comment promises a search; there is no route or client call | "Ask the knowledge base" box returning passages and scores | M | I6 | Type a question; top 3 passages with source shown |
| I10 | Tenant isolation | Built | FORCE RLS on sources, documents, chunks (`D/drizzle/0010`); per-org embedding cache (`0023`); `knowledge-isolation.test.ts` | Re-test once a retrieval route exists | S | I6 | Workspace B asks about workspace A's secret phrase; nothing returned |
| I11 | Deletion and retention | Part built | Delete removes chunks at once (`knowledge.service.ts:389`, `:570`) | Retention schedule for documents, transcripts, recordings (`no-retention-schedule`, founder); embedding cache cleanup on delete; erase on workspace delete | M | Founder policy | Delete a document; no chunks, no cached embeddings; set retention 90 days and old recordings vanish |
| I12 | "I do not know" behaviour **added** | Part built | Prompt-only guard, `refuseWhenNoKnowledge` in config (`configuration.ts`) | Runtime check that an answer came from retrieved text; fallback: take a message or offer a callback | M | I6, C16 | Ask something not in the documents; the agent says so and takes a message, no invented fact |

---

## Counts

"Built for one use case" = built only for hiring, or only for the receptionist (D9). Counted from the Status column.

| Section | Items | Built | Part built | Built for one use case | Missing | In progress |
|---|---|---|---|---|---|---|
| A | 11 | 1 | 5 | 2 | 3 | 0 |
| B | 11 | 5 | 5 | 1 | 0 | 0 |
| C | 23 | 0 | 14 | 6 | 3 | 0 |
| D | 16 | 0 | 3 | 2 | 11 | 0 |
| E | 15 | 6 | 5 | 1 | 2 | 1 |
| F | 16 | 2 | 10 | 0 | 3 | 1 |
| G | 16 | 1 | 5 | 3 | 7 | 0 |
| H | 18 | 0 | 10 | 0 | 7 | 1 |
| I | 12 | 4 | 6 | 0 | 2 | 0 |

## Build order that follows from the dependencies

1. **C0 + G0** (Agent and Contact as real objects). Everything else waits on these. XL each. Do before any new template, campaign or flow.
2. **E10, E11, E13 and F6** (generic extraction, tools in calls, transfer). Needed by templates and flows.
3. **G10 to G12, G15** (consent, opt-out, suppression, DND). Needed before any non-hiring campaign, not only legal: a sales or reminder campaign without them is a risk to the shared number pool.
4. **H0, H1, H6** (campaign and dialer). Then H3, H5, H16, H17.
5. **C5 templates**, then **A1 to A3** (website follows what exists).
6. **D** (flow builder) last. It rests on C0, E10, E11 and the engine runtime change, and a prompt-led version may not be needed to launch.

## Reference points from competitors (not a target)

Read on 22 Dec 2026. These are company documentation pages, so treat them as the vendor's own description.

| Point | What the page says (paraphrased) | Link |
|---|---|---|
| Retell flow builder node types | Conversation, subagent, function, logic, end. Page says nothing on built-in testing or versions | https://docs.retellai.com/build/conversation-flow/overview |
| Retell batch calls | Calls go out as concurrency slots free up; the batch can be scheduled; a call window sets hours and days. Batch is marked deprecated in favour of a Dialer | https://docs.retellai.com/deploy/make-batch-call (via search result, page not opened) |
| Retell knowledge base | Sources: files, URLs (single or crawl, refreshed daily when on), text, and Drive, OneDrive and Notion; per-base limits exist (500 URLs, 25 documents) | https://docs.retellai.com/build/knowledge-base (via search result, page not opened) |
| Vapi transfer | Cold, warm (introduction to the destination) and an assistant-led warm transfer (marked experimental); SIP destinations; destination chosen at run time | https://docs.vapi.ai/call-forwarding |
| Bland pathways | Node-based flows with default, webhook, knowledge base, end, transfer, wait nodes (and more in the API reference); variable extraction before a webhook; a per-call event timeline of node moves | https://docs.bland.ai/tutorials/pathways and https://docs.bland.ai/tutorials/pathway-call-events (via search results, pages not opened) |

Not found: public documentation from CallKaro read in this pass (see `docs/callkaro-analysis.md` for the earlier work). Pricing and quality claims of these vendors were not checked here.

## Unverified or to recheck

- C19: I found no web client for the sessions API by grep of `apps/web/lib/api.ts`; a screen may call it by another name.
- B6: `GET /roles` exists (`controllers.ts:621`, lists system and workspace roles, no permission keys read). Custom role rows exist in the database (migration 0024) but I found no create route; confirm with the owner of auth.
- E6: no noise filter by grep; the pipeline library may filter inside a setting I did not see.
- Sizes assume prompt-led flows (D) and one engineer; XL items need a design note first.
- In-progress items (E14, F11, H7, and the live-call cap if the production-setup person takes it) were not tested.
