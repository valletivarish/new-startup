# Products as data: the plan (14 Dec 2026)

The founder's ask: not only HR. Each product (HRVoice, and later support, sales, reception) is described as data,
not code, so a new agent or product goes live without a release, and every change is versioned and can be rolled back.

## What already exists (build on it)
- **Agent versions**: `agents` + `agent_versions` (packages/db/src/schema/agents.ts). A published version is
  immutable (database trigger, migration 0006); editing makes a new draft; sessions pin the version they ran on.
  The configuration is a strict zod contract (`apps/api/src/agents/configuration.ts`).
- **Use-case definition**: the app already reads its nouns and stages from `UseCaseDefinition`
  (`apps/web/lib/use-case-definitions.ts`). Only hiring exists, bundled in code.
- **Source manifests**: how people come in (one by one, spreadsheet, careers form, API) are manifests in
  `apps/web/features/sources/manifests`.

## The idea in one picture
```
Product manifest (JSON, versioned)          Agent (versioned, per workspace)
  id, name, status (live / preview / off)     created from one of the product's templates
  words: work item, contact, stages           questions, requirements, voice, language, greeting
  screens and intake sources switched on      draft → test call → publish → roll back
  agent templates (ready-made scenarios)
  results: fields to pull out, verdict words
  voices offered, languages, price unit
```
A product manifest says what the product is. An agent is one workspace's copy of a template, with its own versions.

## What JSON may and may not change
May: words, which screens and intake sources show, templates, questions, fields to pull out, verdict labels,
voices and languages offered, greeting, speaking style.
May not (stays in code, cannot be switched off by data): calling hours, consent and "never claim to be human",
off-limits topics, billing rules, workspace isolation, rate limits, who can see recordings.
Every manifest is checked against a strict schema before it can be saved, so a typo fails loudly.

## Phases
**1. Voices and natural calls (2 days)**: product-agnostic, useful at once. **Done 14 Dec (c6af3d4)**: job Set up and
Settings → Calling show 8 voices with 24 preview clips (voice × style); migration 0045. Before launch: raise the
expressive-voice quota (10 requests/min today; calls fall back to the plain voice when it is hit).
- A voice catalog: 8 Google voices (4 female, 4 male) instead of 2, each with a short preview clip.
- A speaking style per agent (warm, professional, upbeat) passed to the voice and to the script.
- Phone-natural rules in the script: short varied acknowledgements, numbers said the Indian way,
  follow the candidate's Hinglish, stop when interrupted.

**1b. Answer incoming calls (3–4 days)**: today HRVoice only dials out; a candidate who rings back, or a call to a
company's own number, reaches nothing.
- An incoming-call branch on the Exotel and Plivo answer webhooks.
- Match the caller's number to a candidate with a pending or missed call; run that job's screening as if we dialled.
  Unknown callers hear a short message (or the job's careers-form flow).
- Shared number: the latest call we made to that person decides the workspace. A company's own number: they forward
  it to a number assigned to them, so every call on it belongs to them.
- Check first with a real forward on Jio, Airtel and Vi: some carriers drop the original caller ID on forwarded calls.
- Same engine, script and results; it is also the base for the support and reception products (all inbound).

**1c. Customers with their own phone setup (with 1b)**: they keep their number and provider.
- Forwarding (any setup): all calls, or busy / no answer / after hours, forwarded to a number we assign them.
- Their phone menu (Exotel, Knowlarity, MyOperator, Ozonetel…): one option transfers to that number.
- Exotel customers: our Voicebot stream block goes straight into their own flow (we already speak this format).
- Office phone systems / other providers over SIP: later, when a larger customer needs it.
- Settings → Incoming calls: their number, forwarding steps per carrier, a test call. Handing back to a person
  uses the agent's existing transfer numbers.

**2. One manifest format, HRVoice moved into it (3 days, no visible change)**
- A shared zod schema in `packages/` for product manifests.
- `products/hrvoice.json` holds what is spread across code today: words, stages, intake sources, voices.
- The app reads the manifest; tests prove HRVoice looks exactly as before.

**3. Ready-made agents (2–3 days)**
- Templates live in the manifest. HRVoice gets 8 real Indian roles: delivery rider, telecaller, field sales
  executive, staff nurse, warehouse associate, retail store associate, accountant, software engineer.
  Each fills the questions, requirements, language, voice and style.
- "Start from a ready-made agent" in Create job; everything stays editable.

**4. Version control you can see (3 days)**
- On each agent: version history (who, when, what changed), side-by-side diff, test call on a draft before
  publishing, publish, and one-click roll back to any earlier version.
- Every publish and roll back goes in the Activity log.

**5. Live launches without a release (4–5 days)**
- Manifests stored in the database with the same draft → published → superseded pattern as agent versions.
- A platform-admin screen: edit a draft (form plus raw JSON), see what changed, preview it, publish to chosen
  workspaces first, then everyone; roll back in one click.
- The app loads the published manifest (cached) and falls back to the bundled copy if the database can't answer,
  so a bad manifest or an outage never blanks the app.
- The JSON files in `products/` stay in git as the starting point; the database holds live edits.

**6. The second product, from a manifest (1–2 weeks)**
- First choice: lead qualification calls (sales). It uses the outbound calling we already have, so it needs a
  manifest, templates and a results view driven by the manifest, not a new phone system.
- Support and reception need inbound calls (a number customers ring), which is new telephony: later.
- The landing page lists products from the manifests (live, or coming soon).

## Sturdiness that comes with it
- Schema checks on every save; no manifest can turn off the rules in code.
- Staged rollout (chosen workspaces first) and instant roll back.
- Every call records which agent version and manifest version it ran on, so a bad change can be traced.
- e2e tests run against the bundled manifest, plus one test that loads each published manifest.

## Decisions
- 14 Dec: products become data; HRVoice is the first manifest; nothing that protects candidates or money is
  configurable by data.
- Open: which second product first (proposed: sales lead qualification).
