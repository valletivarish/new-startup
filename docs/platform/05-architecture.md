# 05. Target architecture: one configurable engine (22 Dec 2026)

Author: Software Architect. Built on docs/platform/01a to 04b and on the code as it stands today.
No outside sources were used. "Assumption" means I did not measure it. File paths are in the repo.

## 0. The short version (for the founder)

1. **Do not rebuild.** The call engine (apps/voice) is already generic: it runs whatever plan Nest hands it (prompt, voice, language, questions, tools). The hiring shape lives in the Nest API and the database around it.
2. **Make four things real objects:** Agent, Contact, Campaign, Call outcome. Today they are hidden or borrowed: the agent is a hidden per-workspace row, a contact is a candidate tied to one job, a campaign is a job.
3. **Keep hiring working by adding beside it, never renaming.** New tables get filled by a backfill and a dual write. The old tables, screens and every `/v1` route keep working until the new ones have carried real traffic.
4. **Conversation design: prompt-driven, with a structured form on top. No visual flow builder now.** One stored format. The hiring screen and the receptionist become templates that fill it in.
5. **The cheapest big wins come first:** let any agent use tools in a call (one `if` in own-loop.service.ts), generic result extraction, one call gate (opt-out, DND, hours, consent, credits) that every caller must pass.
6. **No new infrastructure.** Postgres, pg-boss and the existing voice server carry us to the first real limits in section 12. A second voice server is the first thing to add, and only when numbers say so.

## 1. What is true today (evidence)

| Area | Today | Evidence |
|---|---|---|
| Agent | `agents` + immutable `agent_versions` + `agent_sessions`. Strict zod config, no vendor names. Customers never see it; one hidden row per workspace is used for every job. | packages/db/src/schema/agents.ts, apps/api/src/agents/configuration.ts, apps/api/src/hiring/workspace-engine.ts |
| Packs | One real pack (hiring). Five others are copies of it. Only hiring is listed. | apps/api/src/agents/packs/registry.ts |
| Contact | `candidates`: requires `job_id`, unique per (job, phone). Same person in two jobs is two rows. **Since 22 Dec, 10:01: `contacts`, `contact_consents`, `suppressions` and `platform_blocked_numbers` are drafted** (schema and migration `0054_general_calls.sql`, uncommitted); no code reads or writes them yet. | packages/db/src/schema/hiring.ts, contacts.ts, drizzle/0054_general_calls.sql |
| Campaign | None. A `jobs` row stands in for one. Questions, requirements, voice, language and voice style all sit on the job. | hiring.ts |
| Call | `voice_sessions` (one per call, keyed to an `agent_sessions` row) with transcript, `structured_answers`, `fit`, `provision_snapshot`, recording key, failure reason. Hiring links `job_id`, `candidate_id`. | schema/voice.ts |
| Queued call | `call_requests`: job + candidate NOT NULL, follow-up chain fields (attempt, reason). Placed by the CALL_QUEUE worker. | schema/clientIntegrations.ts, jobs/queue.ts |
| Result | Post-call LLM extraction reads questions, returns answers and a summary, with a hiring-only "never recommend hire" scrub. Runs in-process after the response (a restart can lose it; the code says so). | hiring/screening-extract.ts, own-loop.service.ts:229 |
| Tools | Two separate things. (a) A generic framework (`tools`, `agent_tools`, `tool_executions`, executor with authorise, validate, timeout, bound) with 4 built-in test tools, not reachable from calls. (b) The receptionist's six tools, the only ones a call can run: `runCallTool` refuses any plan whose kind is not `receptionist`. | apps/api/src/tools/*, own-loop.service.ts:379 |
| Knowledge | Sources, documents, chunks with a vector column and indexes exist. Calls do not search: they paste whole documents into the prompt under character budgets (20k job description, 20k job documents, 12k company). | schema/knowledge.ts, knowledge/prompt-knowledge.ts |
| Numbers | `inbound_numbers` (number to workspace) for incoming calls. Outbound uses a shared pool set in config. | schema/voice.ts, apps/voice/lines.py |
| Engine | Python pipecat, one process, `VOICE_MAX_CALLS` default 25, failover for listening, model, voice. Plan comes from Nest per call. Already registers `plan.tools` as functions that call back into Nest. | apps/voice/server.py:33, bot.py:699 |
| Queue | pg-boss inside the main Postgres. Queues: email, document, calls.place, webhooks, support, Zoho. | apps/api/src/jobs/queue.ts |
| Public API | `/v1`: jobs, candidates, calls, webhook endpoints, events, usage. Webhook events: call.completed, call.failed, ticket.updated. | apps/api/src/integrations/v1-*.ts, events.ts |
| Rules | Calling window per workspace, per-day and concurrent limits, never-claim-human line in the prompt. DND checker is a no-op. The opt-out store is drafted (`suppressions`, 0054) but not used; `callGate` is specified (ADR-013) and its types exist (`apps/api/src/contacts/types.ts`), the function does not. | integrations/calling-hours.ts, call-limits.ts, dnd.ts, bot.py:255 |

## 1a. Status of parallel work and which document wins (added 22 Dec 2026 after review)

Other work landed in the tree while this file was written. It is uncommitted and not reviewed.

| Piece | Where | State |
|---|---|---|
| Data model for contacts, consents, suppressions, platform block list, nullable call fields | `packages/db/src/schema/contacts.ts`, `drizzle/0054_general_calls.sql` | Drafted, no code uses it |
| Gate types (`CallPurpose`, `GateReason`, `GateAnswer`) | `apps/api/src/contacts/types.ts` | Types only; `integrations/call-gate.ts` not written |
| ADR-011 (general objects beside hiring), ADR-012 (agent settings and steps), ADR-013 (one call gate) | `BRD's/10_ADRs/` | **PROPOSED**, founder to accept |
| Platform BRD (about 29,000 words) | `BRD's/14_PLATFORM/00` to `07` | Requirements; row numbers match 04a and 04b |

**Which document is authoritative.** For the data model, the gate and opt-out scope: **ADR-011, ADR-013 and BRD 14_PLATFORM** (proposed, awaiting the founder). For market, rules, cost, vendors and phase order: `docs/platform/`. Where this file differed it is corrected below; the differences were: (1) a job is **not** turned into a campaign by backfill (ADR-011 point 6); (2) opt-out is **per workspace** plus a platform block list, not one global list (ADR-011 "Rejected"); (3) Contact, opt-out and suppression are drafted, not "missing". The roadmap no longer plans the contact tables and the gate twice: P2 wires and tests what 0054 drafted.

Two things already point the right way: `agent_sessions.business_context` was kept "untyped so the generic runtime carries no recruitment vocabulary", and docs/platform-plan.md already decided "products as data". This design finishes that thought and adds contacts, campaigns and outcomes.

## 2. Core model

### 2.1 The objects

```
Workspace (organizations, unchanged)
 ├─ Agent ──< AgentVersion (immutable once published)  [exists]
 │      config: identity, voice, language, flow (steps, fields, outcomes), tools, knowledge, after-call actions
 ├─ Contact (one per person per workspace, phone unique)  [DRAFTED in 0054, not yet used]
 │      └─< ListMember >─ List  [NEW]
 ├─ Campaign = Agent(+pinned version) + List + schedule + caps + rules  [NEW]
 ├─ Call (today voice_sessions, widened)  [EXISTS, extended]
 │      outcome + results + transcript + recording + cost
 ├─ Tool (REST, transfer, calendar, ...) ── attached to agents  [EXISTS, extended]
 ├─ KnowledgeSource ── attached to agents  [EXISTS]
 └─ PhoneNumber (pool, dedicated, forwarding)  [today inbound_numbers, generalised]
```

"Workflow" is deliberately not its own table. A workflow in this design is three things we already know how to store: the agent version's **flow** (what is said and collected), its **after-call actions** (what happens when an outcome is reached: webhook, email, sheet row, retry, transfer note), and the campaign's **retry rules**. Customers who need more connect n8n or Power Automate through webhooks, which already exist.

### 2.2 Mapping from today

| Today | Becomes | How, without breaking |
|---|---|---|
| Hidden engine agent per workspace | A normal Agent the customer can see and edit | The row already exists. Remove the platform-admin-only gate on the studio, add a customer screen that copies the Jobs screens' look. Name "HRVoice screening" stays. |
| `jobs` | **Stays the hiring board. It is not turned into a campaign** (ADR-011 point 6) | Recruitment keeps `jobs` and `candidates`. New `campaigns` and `campaign_contacts` serve every other use case. Both paths reach the same `call_requests` queue and the same `callGate`. A later decision may let a hiring job show up as a campaign in reports; no backfill is planned. |
| `candidates` | Linked to a Contact | Nullable `candidates.contact_id` (in 0054), filled for existing rows by backfill and on every new one. `candidates` stays as the hiring "application" view (resume text, screening status). |
| `voice_sessions` | The Call | Nullable `contact_id`, `campaign_id`, `direction`, `outcome`, `results` (the contact, outcome and results columns are in 0054; the rest are not). Old `job_id`, `candidate_id`, `structured_answers`, `fit` stay. |
| `call_requests` | The queued attempt | Make `job_id`, `candidate_id` nullable, add `contact_id`, `campaign_id`. The follow-up chain fields (attempt, reason) are reused as retry state. |
| `receptionists` | A template-built Agent plus its number | One agent per workspace is created from the receptionist template; its settings (hours, notes, slot length) become that agent's config; `inbound_numbers` rows point at it. Calendar and sheet connection stay on the receptionist row until step 5 of the path. |
| `agent_sessions`, `agent_events` | Unchanged | Still the ordered event log of a conversation (text and voice). |
| `tools`, `agent_tools`, `tool_executions` | Same tables, widened | Add `kind` and `config`. Section 5. |
| `inbound_numbers` | `phone_numbers` | Add provider, kind (pool, dedicated, forwarding), `agent_id` for answering, status. Keep the old name as a view until the code is moved. |

### 2.3 Options I rejected

| Option | Why not |
|---|---|
| Rename `candidates` to `contacts` and `jobs` to `campaigns` in place | About 100 files and the whole `/v1` surface use them, including row-level-security policies and tests. One bad migration breaks the only live product. A rename gains nothing a new table with a backfill does not. |
| Store contacts as free JSON on the call or campaign | No dedup, no opt-out per person, no history across campaigns, no "who did we already call". Opt-out alone needs one row per person. |
| Create a new `calls` table and migrate `voice_sessions` | Recordings, costs, ledger links, webhooks and Reports all hang off `voice_sessions.id`. Widening is one migration; moving is a rewrite with history loss risk. |
| A general workflow engine (nodes, loops, variables, sub-flows) | It is a second product. n8n and Power Automate integrations already cover "do something else after the call". Three action types cover 90 percent of asks (section 5). |
| One table per use case (appointments, surveys, leads) | The brief forbids it, and it triples the work for every later feature. Use cases are templates, not tables. |
| Customer-facing "organization product" flag deciding behaviour in code | Behaviour comes from the agent version, not from which product dropdown is chosen. The dropdown only filters which templates and words the screen shows. |

### 2.4 Needs your approval: nothing here. Only schema additions and a backfill; no behaviour changes for HRVoice.

## 3. Conversation design

### 3.1 Recommendation: prompt-driven, with a structured form. Visual builder later, over the same stored format

| Option | Verdict |
|---|---|
| Visual flow builder (nodes and arrows) as the primary design | Not now. It is the biggest build in 04a (section D: does not exist, size XL). It adds latency per node transition if run node by node, and our engine runs one model with one prompt per call. Non-technical owners also build worse calls with it than with a clear goal and a few fields. |
| Prompt only (a text box) | Too loose for the founder's customers. No guarantee that required fields are collected, no clean outcomes. |
| **Prompt plus structured form (chosen)** | A customer writes a goal and a persona, then lists what to collect (fields), what can happen (outcomes), which tools, which knowledge. The platform compiles that into the prompt and checks the result. A preview call tests it. A visual view can later be drawn from the same JSON without changing the engine. |

This matches what competitors converged on: prompt-first for most customers, flows for advanced (04a reference rows: Retell flow nodes, Bland pathways, vendor docs).

### 3.2 Stored format (inside `agent_versions.configuration`, version 2)

Existing keys stay (`identity`, `capabilities`, `guardrails`, `escalation`, `followUp`). The `Conversation`, `evaluation` and `tools` parts grow. New or changed keys:

```jsonc
{
  "schema": 2,
  "agentType": "hiring",                 // template id, display only; engine ignores it
  "direction": "outbound",               // outbound | inbound | both
  "purpose": "Screen a candidate for the job in {{variables.job_title}}",
  "category": "service",                 // service | promotional  (drives the hard rules, section 11)
  "conversation": {
    "opening": "Hi {{contact.first_name}}, this is {{agent.name}} from {{org.name}}, an automated assistant.",
    "instructions": "Free text. Tone, what to say when asked X.",
    "style": "warm",
    "steps": [                           // ordered guide, not a state machine
      { "id": "s1", "say_or_ask": "Is this a good time to talk for 3 minutes?",
        "collect": "good_time", "if_no": "end:callback" },
      { "id": "s2", "say_or_ask": "How many years have you driven a delivery vehicle?", "collect": "years_exp" }
    ],
    "maxCallSeconds": 480
  },
  "fields": [                            // what to pull out of the call
    { "key": "good_time", "label": "Can talk now", "type": "boolean", "required": true },
    { "key": "years_exp", "label": "Years of experience", "type": "number" },
    { "key": "city", "type": "choice", "options": ["Pune", "Mumbai", "Other"] }
  ],
  "outcomes": [                          // exactly one is chosen per call
    { "code": "qualified",   "label": "Meets the bar",   "when": "All required answers given and the requirements are met" },
    { "code": "not_a_fit",   "label": "Does not meet it","when": "A must-have requirement is clearly not met" },
    { "code": "callback",    "label": "Call later",      "when": "Asked to be called at another time", "retry": true },
    { "code": "no_answer",   "label": "No answer",       "system": true, "retry": true }
  ],
  "tools": [ { "ref": "tool-uuid", "when": "after the person gives a pincode" } ],
  "knowledge": [ { "sourceId": "uuid", "mode": "auto" } ],   // auto | always | search
  "afterCall": [                         // what happens when an outcome is reached
    { "on": ["qualified"], "do": [ { "action": "webhook", "event": "lead.qualified" },
                                    { "action": "email", "to": "hr@acme.com" } ] },
    { "on": ["callback"],  "do": [ { "action": "retry", "after": "from_call" } ] }
  ],
  "scorer": null                         // hiring only: { "type": "job_requirements" } keeps today's fit percent
}
```

Rules:
- Strict zod, unknown keys rejected (already the style of `AgentConfiguration`). Vendor names are still forbidden: tiers, not models.
- `{{ }}` variables come from four fixed sources: `contact`, `variables` (per-call or per-campaign), `org`, `agent`. Escaped and length-limited before they enter a prompt. They are data, never instructions (the existing `untrustedBlock` helper in hiring/guardrails.ts moves to a shared place).
- The compiler appends the fixed safety text last. A customer cannot reorder or delete it (section 11).
- Version 1 configs load through an upgrader, so old published versions keep running. Published versions stay immutable (trigger in migration 0006), so the upgrader runs at read time, not on stored rows.

### 3.3 How the engine runs it

```
Nest: compilePlan(agentVersion, contact, campaign, variables)  ->  plan  ->  apps/voice (unchanged contract)
   plan = { prompt, firstMessage, language, voice, style, questions(= required fields), tools[], maxCallSeconds, callingHours, kind }
apps/voice: runs the call; tools go back to Nest; end_call(reason = outcome code)
Nest: save result -> queue "calls.extract" -> fields + outcome + summary -> afterCall actions
```

What changes in code, smallest first:
1. `plan.tools` from the agent version, not `kind === 'receptionist'` (own-loop.service.ts:317 and :379). The Python side already registers any tool the plan lists (bot.py:699).
2. `compilePlan` replaces the hiring-only `agentPrompt` build. It is a pure function with tests, one per template, comparing today's prompts for the hiring and receptionist agents so nothing drifts.
3. `end_call` takes an outcome code from the plan instead of the fixed list; the premature-end guard (bot.py `premature_end`) checks required fields instead of "questions asked".
4. Language and voice resolve from capabilities (section 8), unchanged in effect.

### 3.4 Hiring and receptionist become templates

A template is a JSON file in the repo (and later a database row, per docs/platform-plan.md phase 5): a starting agent config, the screens to show, and the words (the existing `UseCaseDefinition` in apps/web/lib/use-case-definitions.ts already holds nouns and stages; it grows `agentTemplate`, `fields`, `outcomes`).

| Template | Direction | Category (strictest by default) | Fields and outcomes | Tools | Special |
|---|---|---|---|---|---|
| Hiring screen (today) | outbound, inbound callback | **Service**, only with applicant consent under 7 days old, and only after the lawyer's written opinion (02 section 4); else promotional | Job questions become `fields`. Outcomes: completed, callback, voicemail, no answer. | none | `scorer: job_requirements` keeps fit percent. Keeps the "never recommend hire or reject" scrub as a hiring post-processor. |
| Receptionist (today) | inbound | **Inbound** (callbacks take the class of the callback) | Outcomes: booked, rescheduled, cancelled, message taken, info only. | the six calendar and message tools, now ordinary `kind: calendar` tools | Business hours and slot length become agent config; the calendar connection is a workspace connection, not per agent. |
| Lead qualification | outbound | **Promotional until the lawyer rules otherwise** (off the pool; own 140 number) | Budget, timeline, interest as fields. Outcomes: hot, warm, cold, call later. | CRM write (REST) | Cannot ship on the pool until ruled service. |
| Appointment reminder | outbound | **Transactional**, if it only reminds; any upsell makes it promotional | Outcomes: confirmed, reschedule, cancel, no answer. | calendar | Booking record must exist. |
| Survey / feedback | outbound | **Promotional until the lawyer rules otherwise** (02 section 4) | Fields from the survey. | optional REST | Post-purchase feedback may be reclassified service by the lawyer. |
| Order confirmation | outbound | **Transactional** | Order fields. | optional REST | Order record must exist. |
| Support | inbound; outbound follow-up is service | **Service** (existing relationship) | Outcomes: resolved, ticket created, message taken; transferred only after the S6 spike passes. | REST (ticket), transfer (later) | Message-only until live transfer works (not built, not tested, 04a). |
| Custom | any | **Promotional** unless a person reviews a lower class | Empty. | any | The no-template path. |

The goal for the founder: a new use case is a JSON template plus a wording pass, not a release, until a template needs a new kind of tool.

## 4. Results and outcomes

- **Stored on the Call:** `outcome` (one code from the agent version's list, or a system code like `no_answer`, `voicemail`, `engine_error`), `results` (JSON of field values), `summary`, plus today's transcript, cost, duration. `structured_answers` is kept and written in step (hiring screens read it).
- **Extraction:** generalise `screening-extract.ts`. Input: fields and outcome list from the pinned version snapshot, plus the transcript. Output validated by a zod schema built from the field definitions (type, options, required). Rules carried over: "only what the person said", empty when not answered, transcript text fenced as data, retried with backoff. The hiring scrub stays as an optional post-processor in the hiring template only.
- **Outcome choice:** the live model proposes it through `end_call(reason=<code>)`. The extractor confirms or overrides it from the full transcript. If they disagree, the extractor wins and the call is flagged for the Reports screen. System outcomes (no answer, busy, voicemail, failed) never come from the model.
- **Run it on the queue, not in the process.** The in-process `afterCall` has a known loss on restart (the code comment says move it to the queue "if that bites"). With campaigns it will. New pg-boss queue `calls.extract`, idempotent on call id, same retry pattern as the other queues.
- **After-call actions** run from a second queue, `calls.after`: one job per action, retried, recorded, so a failing customer webhook cannot block or repeat the others. Webhook events become additive: keep `call.completed` and `call.failed`; add `contact`, `agent`, `outcome`, `results` to the payload (new keys never break old receivers), add `call.outcome.<code>` filters later.
- **Reports** read from `outcome` and `results`, server side, one query per campaign (today they are computed in the browser from the last 50 calls, 04b). Not part of this document's build order except as the consumer.

## 5. Tool and integration execution

### 5.1 One execution path

Today there are two (the framework and the receptionist's own). Merge into the framework's path: authorise, validate input, run with timeout, validate and bound output, record. The receptionist's six tools become `kind: calendar` entries behind it.

```
Voice engine -> POST /internal/voice/calls/:id/tool (exists)
  Nest: load call -> pinned agent version -> is this tool in its list? (the MODEL never decides permission)
        -> validate args (JSON Schema from the tool row)
        -> run adapter (timeout 5 s default, 10 s max) -> validate/clamp output (2k chars)
        -> record tool_executions (denied and failed too) -> return fenced result text
```

### 5.2 Tool kinds

| Kind | What it does | Notes |
|---|---|---|
| `calendar` | Free slots, book, move, cancel (today's receptionist) | Behind the existing CalendarProvider port. Google first, others by adapter. |
| `http` | Customer's REST call: method, URL, headers (secrets sealed), body template with `{{args.x}}`, response mapping to fields | The main route to "any CRM or database". Guard: HTTPS only, block private and link-local addresses and redirects to them, 5 s timeout, 64 KB response cap, per-call and per-workspace call caps, retry only for safe (GET) methods. |
| `transfer` | Hand the live call to a human number | Not built in the own engine (04a). Needs the carrier's transfer or conference call; Plivo and Exotel both have one (verify in a spike). Until then the agent says it will pass on a message (the `take_message` path). |
| `knowledge_search` | Look up an answer (section 6) | |
| `sms` / `whatsapp` | Send a text mid-call or after | Not built (04b J7); needs DLT in India. Later. |
| `end_call`, `opt_out`, `callback` | Fixed platform tools | Always present; cannot be removed (section 11). |

Business-side tool credentials (API keys for the customer's CRM) are stored sealed per workspace, like `receptionists.account_token` today. They are never put in a prompt or a transcript.

### 5.3 Writes need care
Booking or updating a record mid-call can be repeated by a model that retries. Every write-kind tool gets an idempotency key (call id + tool + hash of args) so a repeat returns the first result. The receptionist's in-process `serialized()` lock (tools.ts:170) only works inside one API process; with more than one API replica it must become a Postgres advisory lock. See section 12.

### 5.4 Integrations (Zoho, Sheets, n8n, MCP, SDKs)
Unchanged. Zoho stays a connector that creates contacts and call requests; it moves from "creates candidates" to "creates contacts and list members" as step 4. n8n, Power Automate, MCP and both SDKs speak `/v1`, which stays (section 9).

## 6. Knowledge retrieval

Keep today's way for small content; add search for large content. Do not rip out the paste-in.

| Size of an agent's attached knowledge | How it reaches the call |
|---|---|
| Up to about 6,000 words (about 8k tokens; assumption, set by the existing character budgets) | Pasted into the prompt as today. Fast, no extra latency, no retrieval misses. |
| Larger | The prompt gets a short index (titles, one line each). A `knowledge_search(query)` tool runs hybrid search (vector plus full-text, both already indexed in `knowledge_chunks`), returns the top 3 chunks, about 600 tokens. Adds one tool round trip, expect 300 to 800 ms (assumption, measure). A holding phrase covers it (the engine already says one after 2 seconds, bot.py:703). |
| URLs | A fetcher creates a `url_reference` source (type exists, no fetcher, 04a). Same chunk path. SSRF guard as for HTTP tools. |

- Mode per source in the agent config: `auto` (by size), `always`, `search`.
- Answer rule stays: if the search finds nothing, say so, do not invent (the config already has `refuseWhenNoKnowledge`, default on).
- Every call stores which sources and document versions it used in `provision_snapshot` (already the pattern), so a wrong answer can be traced.
- Embedding provider is already pluggable (`embedding_provider` on chunks). No change.

## 7. Campaign runner on the existing queue

### 7.1 Tables
`campaigns`: agent id + pinned version policy (`follow_published` or `pinned`), list id, status (draft, running, paused, done, stopped), schedule (days, window, timezone), caps (concurrent, per day), retry policy, `category`, `variables` JSON. `list_members` (ADR-011 names the tables `contact_lists`, `contact_list_members`, `campaigns`, `campaign_contacts`; use the ADR names): list, contact, per-campaign state (`pending`, `calling`, `done`, `retry_wait`, `skipped`), attempts, next_at, last_outcome. Both with the standard org column and forced row-level security.

### 7.2 Runner (no new infrastructure)

```
pg-boss schedule "campaign.tick" every 60 s (one job, singleton)
  for each running campaign:
    room = min(campaign cap, org concurrent cap - live calls, global cap - live calls, pool lines free)
    pick up to `room` list_members: state in (pending, retry_wait due) FOR UPDATE SKIP LOCKED
    for each: gate = callGate(contact, campaign, now)  (section 11)  -> allowed? create call_request (state placing) + enqueue CALL_QUEUE
                                                       -> refused? mark skipped with the reason (opted out, outside hours, DND)
```

- Placing, limits, ledger reservation and the call itself reuse today's `call_requests` + CALL_QUEUE + `place()` path. The campaign only decides **who and when**.
- Retries reuse the follow-up chain being finished now ("call again / call me later" is in progress by someone else; I did not change it). The rule: the runner asks that code "is a retry due and allowed" and does not keep a second retry clock.
- Pace: one tick places at most `room` calls. At 60 s ticks and 2 calls per second carrier limit (Plivo India default, 02) the ceiling is far above what one server can host, so the tick is not the bottleneck.
- Pause, resume, stop are state changes; a stop also cancels `scheduled` call_requests. A running call is never cut by a stop.
- Out-of-hours is not an error: members wait, nothing is dialled, the campaign shows "waiting for calling hours".
- Dedup: the same contact is never in two live calls (unique partial index on live state per contact).
- Budget: a campaign checks the prepaid balance before each placement and pauses itself with a clear reason when it cannot cover one more call (the ledger reserve exists).

## 8. Provider independence

Already good, keep the same shape and extend it by one rule: **nothing a customer saves names a vendor.**

| Layer | Today | Target |
|---|---|---|
| Agent config | Tiers (intelligence, voice) and a voice persona | Same. A catalog in code maps (voice, language, style) to (supplier, model, id, price multiplier). Premium voices bill 1.5 minutes per minute (founder decision). |
| Speech to text, model, voice | Plan carries supplier choice; bot.py has primary plus backup for each (failover) | The catalog says primary and backup per language. Adding a supplier is one adapter in apps/voice and one catalog row. |
| Telephony | `lines.py` registry (Exotel, Plivo); Nest `telephony/` | Same. Plivo preferred. Numbers carry `provider`; outbound picks from the pool by provider, then by health. |
| Tools | `ports.ts` interfaces with adapters | Same pattern for CRM and calendar adapters. |
| Legacy ElevenLabs conversational-agent path | voice-session.service.ts (2,102 lines) and `voice_provider_deployments` | Freeze. No new features. Remove after the own engine carries 100 percent of customer calls for a release cycle. |
| Cost | Per-call usage metered by apps/voice; ledger rows are stale (03: model rate about 15 times too low) | Fix the rates before any non-hiring price is promised. Not an architecture change; it is a data fix and it is blocking for pricing. |

## 9. Public API: grow /v1, never break it

Principle: **add, do not rename or remove.** Anything that works in `/v1` today works after every step below.

- Keep every current route and response field: jobs, candidates, `POST /v1/jobs/:jobId/candidates/:id/calls`, `GET /v1/calls/:id`, webhooks, events, usage, `nx_test_` keys, idempotency, rate limit. The old routes become a facade over the new model (job maps to its campaign, candidate to its contact and member). A contract test pins their OpenAPI output today and fails on any change.
- Add generic resources under the same prefix, additive:

| New route | Purpose |
|---|---|
| `POST /v1/calls` {agent_id, to, variables, metadata, not_before} | One call, any agent, no job needed. Returns call id. |
| `GET /v1/calls`, `GET /v1/calls/:id` (new fields: `outcome`, `results`, `contact`, `agent`) | Same call object, now with outcome and results beside the old fields. |
| `/v1/agents` (list, get, create from template, publish), `/v1/agents/:id/versions` | Build and publish agents from code. |
| `/v1/contacts`, `/v1/lists`, `/v1/lists/:id/members` | Import and manage who to call. |
| `/v1/campaigns` (+ `start`, `pause`, `stop`, `results`) | Run a batch. |
| `/v1/numbers`, `/v1/tools`, `/v1/knowledge` | As the dashboard does. |
| `POST /v1/contacts/:id/opt-out` | Add to the suppression list. |

- Scopes (apps/api/src/integrations/scopes.ts) grow one scope per resource; existing keys keep today's scopes only.
- Webhooks: new event names are opt-in per endpoint; existing endpoints keep receiving only what they subscribed to.
- Test keys (`nx_test_`) keep running on the fake line for the new routes too.
- The rate limit counter is per process memory (04b N9). Fine for one API process; must move into Postgres or a shared counter before a second replica (section 12).
- Only if a break is unavoidable: `/v2`, announced in advance, with `/v1` running alongside. I see no break needed.

## 10. Tenancy

- Unchanged model: every table has `organization_id`, forced row-level security, per-transaction tenant context (ADR-003). Every new table follows the same migration template and joins the route-coverage and isolation tests that already exist.
- Two intentional exceptions, both through narrow database functions like today's `incoming_call_match`: the shared **number pool** (no workspace owns a pool number) and the **suppression list lookup** at dial time (a worker with no tenant context must check opt-out).
- Contacts are per workspace. The same phone in two workspaces is two rows; opt-out is also checked against a platform-wide hash list (section 11) so one person's "stop" is honoured by all customers on our shared pool numbers. That follows from the shared-pool decision: complaints land on our numbers, not the customer's.
- Workspace-level caps stay in `org_call_limits`; campaigns add their own lower caps. A hard platform cap sits above both.
- Secrets (tool credentials, calendar tokens) sealed at rest, never returned by any API, never in a prompt or log.
- Sub-accounts for agencies (one login, many client workspaces): out of scope now; the model leaves room (workspace has no parent column yet).

## 11. What stays code and can never be configured off

A customer, a template, an API call or an agent version cannot change these. They live in the compiler, the call gate and the engine, with tests, and not in any config schema.

| Rule | Where enforced | Notes |
|---|---|---|
| **AI honesty.** Never claim to be a person; say "automated assistant" if asked; open by naming the company and that it is automated. | `compilePlan` appends the fixed text after all customer text; the config schema has no field for it; a test fails if a compiled prompt lacks it. | Today it is in bot.py (RECEPTION_RULES and phone rules). Move the shared text into one function used by every template. No Indian rule requires it (02), so it is our own rule, as decided. |
| **Opt-out.** "Stop calling me" ends the call politely, writes the contact to the suppression list, and the gate refuses all later calls to that number from any campaign or API. | Fixed `opt_out` tool always registered; table `suppressions` (per workspace: phone in E.164, source, the call it came from; drafted in 0054) plus the platform-wide `platform_blocked_numbers` that only our admins write (ADR-011); `callGate`. | Today the call hangs up but stores nothing (04a G11). Highest-priority gap. Per-workspace by design: see README decision 4 for why a global list was rejected. |
| **Calling hours.** Window per workspace as decided. | `callGate` plus the engine's own clock. | Conflict flagged in section 14: for `promotional` calls the law limit (9 am to 9 pm IST, 02) is a hard cap in code. Service calls keep the customer's hours. |
| **Consent and DND.** A call needs consent recorded on the contact (or an existing relationship flag for service calls); a real DND check when the supplier is chosen (today a no-op). | `callGate`. | The dashboard Call button currently skips both (04b). It must go through the gate. |
| **Number classes.** Promotional calls only from number classes allowed for promotion. | `callGate` picks the pool line by category. | Ties to the telephony decision in 02. |
| **Fraud and abuse.** Never ask for OTP, card, bank, PIN or ID numbers (already in the prompt rules); an automated scan of every agent at publish and of live transcripts; velocity limits per workspace and per destination; new workspaces start with low caps; premium-rate and unlisted destinations blocked; destination country allow-list; max call length; max parallel; kill switch per workspace and global. | Publish check (generalises the existing job `purpose_check`), `callGate`, an admin kill switch. | |
| **Billing rules.** Balance checked before dialling; minutes settled once per call; premium multiplier. | Existing credits code. | |
| **Recording and data access.** Who can see recordings and transcripts, retention, erasure. | Existing permissions; retention is a gap (04b). | |

`callGate(contact, campaign|request, now)` is one function in one file. Campaign runner, `/v1` call routes, the dashboard button, Zoho and follow-ups all call it, and a test fails if a code path places a call without it (grep-style test over `placeCall` callers). This is the single answer to most of the compliance gaps in 02 and 04.

## 12. Scaling limits of the single server

### 12.1 What we know and what we do not
- **Machine size: not found in the repo.** docs/deploy.md names one Google Cloud VM (`hrvoice-vm`, asia-south1) running Postgres, the API, the worker, the voice server and Caddy together, but not its CPU or memory. First action: read it from the cloud console and write it here.
- **Per-call CPU and memory: not measured** (no load test exists, 04b). Voice activity detection and turn detection run locally in each call (bot.py:81 and :614). My assumption is 0.15 to 0.3 of one CPU core per live call and 150 to 300 MB; **treat both as a guess to be replaced by a measurement**.

### 12.2 The limits, in the order they bite

| Limit | Value | Source | Bites at |
|---|---|---|---|
| Live calls per voice process | 25 default (`VOICE_MAX_CALLS`) | apps/voice/server.py:33 | 25 at once. Raising it only helps if CPU allows. |
| Per-workspace concurrent calls | 3 default | call-limits.ts | A customer's batch runs 3 at a time until raised. |
| Carrier concurrency (Plivo India, Professional) | 50 calls, 2 new calls per second; more needs Enterprise | 02 | 50 at once across all customers on that account. |
| Database connections | 10 per API process (`max: 10`) | packages/db/src/client.ts | About 10 requests in a transaction at once. Each live call makes few Nest requests (plan, tools, result, recording). Fine to about 100 live calls (assumption); campaign ticks and webhooks add load. |
| Recording upload | Audio posted base64 through Nest (memory spike per call end) | own-loop.service.ts saveRecording | Bursts when many calls end together. Move to direct upload to storage past about 50 concurrent. |
| In-process state | Rate-limit counters, receptionist booking locks, after-call work all live in one process | 04b N9, tools.ts:170, own-loop.service.ts:229 | A second API replica breaks them. Fix them first (below). |
| One Postgres on the same VM | Also runs pg-boss and RLS on every query | docker-compose.gcp.yml | Disk, backups and failure are the real risk, more than speed. Backups are being done by others. |
| Money | About 2.8 rupees a minute measured on our own test calls (7,070 input tokens a minute, Gemini 3.5 Flash), against 3.5 to 4 rupees of price. Pasting long documents into the prompt can push it past 11 rupees | 06, correction of 22 Dec | Knowledge must be searched, not pasted, once it is large (section 6). |

### 12.3 When to change (proposed triggers, to be confirmed after a load test)

| Trigger | Change | Cost of change |
|---|---|---|
| Before launch | Run one load test: 10, 25 and 40 simulated calls against the fake line, record CPU, memory, latency. Without this every number above is a guess. | 1 to 2 days |
| Peak live calls above about 15 for a week, or voice CPU above 60 percent at peak | Add a **second voice server** (new VM, same image). Nest chooses the host per call from a short list in config; sticky by call id. No load balancer product, no Kubernetes. | 2 to 3 days |
| Before any second API replica | Move rate-limit counters to Postgres, booking locks to advisory locks, after-call to the queue (the last is already in section 4). | 3 to 4 days |
| Postgres CPU above 60 percent, or disk over 70 percent, or founder wants no single point of failure | Move Postgres to the cloud's managed database (same engine, no code change, as long as the pooler stays in transaction mode, which RLS requires). | 1 day plus a short cutover |
| Peak above about 40 live calls, or carrier plan limit hit | Enterprise carrier plan, and a third voice server. Recordings direct to storage. | Carrier contract |
| More than about 100 live calls | Re-think. By then the business can afford a platform engineer. | |

What I would **not** add now: Kubernetes, a message broker, a separate vector database, a service mesh, a second queue system. pg-boss and Postgres vectors are enough at this size, and every extra part is one more thing the founder must pay for and fix.

## 13. Path from today to the target (nothing breaks at any step)

Each step ships alone, keeps HRVoice working, and has a test that today's hiring flow is unchanged (the compiled prompt for a hiring job must equal today's, character for character, until the founder wants it changed).

| Step | What | Size (one engineer who knows the code; estimates) | Unlocks |
|---|---|---|---|
| 1 | `callGate` + `suppressions` + opt-out tool + real DND hook; route dashboard and /v1 calls through the gate | 4 to 6 days | Safe to call any non-hiring list. Closes the largest compliance gaps. |
| 2 | `compilePlan` as a pure function with golden tests; plan tools from the agent version; move fixed safety text into it | 3 to 4 days | Any agent can have tools. Receptionist keeps working through the same path. |
| 3 | Generic extraction on the queue (`calls.extract`, `calls.after`); `outcome` and `results` columns; additive webhook fields | 4 to 5 days | Results for any use case. Fixes the lost-answers risk. |
| 4 | `contacts` and consents wired (tables drafted in 0054): backfill from candidates, dual write, Zoho and CSV import write contacts; then `lists` and `list_members` screens | 4 to 6 days, the wiring part moves to roadmap P2 | Contacts that outlive one job. |
| 5 | Agents become customer-visible; templates for hiring and receptionist as JSON; `phone_numbers` | 5 to 7 days | Create an agent without code. |
| 6 | HTTP tool kind, knowledge search tool, URL source | 5 to 7 days | CRM lookups; large knowledge. |
| 7 | `campaigns` + runner + Reports from outcomes | 6 to 8 days | Batches for any use case. |
| 8 | Generic `/v1` routes, scopes, OpenAPI, SDK methods, contract tests | 5 to 6 days | Developers. |
| 9 | Live transfer spike and build; second template (lead qualification); voice catalog and cost rates fixed | 5 to 8 days | Second product usable. Transfer is a spike first: the carriers' transfer behaviour is unverified. |
| 10 | Visual flow view (read and edit over the stored JSON) | XL, only if customers ask | The "builder" screenshot competitors have. |

Steps 1 to 3 give the biggest gain for the least change. Step 7 is what makes it "a platform"; steps 4 and 5 are its base.

Rollback: every migration is additive (new tables, nullable columns). A step is undone by turning off its code path (feature flag per step); old tables and routes are untouched, so rolling back never loses hiring data.

## 14. Decisions that need the founder

| # | Decision | My recommendation | Why |
|---|---|---|---|
| D1 | Build the agent as "prompt plus form" now, visual flow builder later only if customers ask | Yes. | Faster, cheaper, better calls for non-technical owners; the format leaves room for a visual view. |
| D2 | Promotional (sales, marketing) calls: keep "any hour" or cap at 9 am to 9 pm IST in code | Cap promotional at 9 to 9 in code; keep customers' own hours for service calls | The rules in 02 treat promotional hours as law whatever the consent. Your "each customer sets hours" decision stays true for everything else. Needs a lawyer to confirm which templates count as promotional. |
| D3 | Shared number pool with no customer KYC for promotional calling | Use the pool only for calls the lawyer confirms as service or transactional; promotional calls wait for the telephony decision in 02 (customer's own 140 number, registration) | Plivo's page says KYC is once per account, so a pool under our own KYC may be allowed (02, correction); the stronger reason is that penalties hit the number holder, so one customer's spam can cost every customer their calls. That penalty claim rests on one secondary source (Mantis AI) and needs the lawyer. Business risk, not a coding one. |
| D4 | Opt-out scope | **Per-workspace opt-out plus a platform block list we manage** (ADR-011), not one global list. Alternative: a global hashed list. | A person refusing one company would silently miss another company's interview or service call under a global list, and one number processed across companies raises a DPDP purpose question. The platform block list covers complaints about our numbers. Whether a hashed number may be kept after erasure is a lawyer question (BRD 07). Full options in README decision 4. |
| D5 | Review first agents of a new workspace before they can call at volume (publish check plus a person looks at the first one) | Yes, for the first agent and for any agent in a sales or collections category | The fraud and abuse rule needs a human early; later it can be automatic. |
| D6 | Show customers the agent screen (hide today's "HRVoice screening" agent) in the first release of step 5 | Yes, but only after steps 1 to 3 | Opening it earlier exposes gaps (no opt-out, no tools). |
| D7 | Freeze the old ElevenLabs conversational-agent code and remove it later | Yes. | 2,100 lines no new feature will use; removal is a clean-up, not urgent. |
| D8 | Priority order of the path in section 13 | As listed. If you want a second use case in front of customers fastest, do 1, 2, 3, then 7 on top of the existing job-shaped data and do 4 and 5 afterwards. | The runner can start with `jobs` and `candidates` as its list source; it costs a later rework onto `campaign_contacts`. |

## 15. Open questions (unknown or not found)

- Size of the production VM (CPU, memory, disk): not found. Needed for section 12.
- Real per-call CPU and memory: not measured.
- Whether Plivo or Exotel call-transfer works with our streaming setup and what it costs: not tested.
- Whether recruitment screening, surveys and follow-ups count as "promotional" under TRAI: not found; lawyer needed (02 unknown).
- Which DND lookup we are allowed to use and its price: not found (02).
- Whether the "call again" and failover work in progress changes the retry fields I propose to reuse: check with their owner before step 7.
- Latency effect of the knowledge search round trip and of the HTTP tool round trip on live calls: not measured.
- Whether `/v1` customers exist who depend on exact field order or on omitted fields: unknown; the contract test pins today's output as the answer.
