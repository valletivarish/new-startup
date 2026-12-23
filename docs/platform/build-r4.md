# Build plan: R4 "Connect it to your own systems"

23 Dec 2026. R3 passed its reviews and its 200-person exit test the same morning, so this has started. Requirements: the rows marked R4 in `BRD's/14_PLATFORM/` (01 M4, M5; 04 E6, F4 to F7; 05 I3 to I11, J1 to J15, N1 to N14). The exact rules are in 05 sections 4.1 to 4.6: builders code against those tables, not against this file. This file fixes who builds what, what exists to build on, and how it is checked.

## What a customer can do at the end

Let an assistant look something up in their own system or change it there, book into their calendar, read their website, answer from question-and-answer pairs, send calls to the right assistant by time of day, pass a caller to a person, and do all of it from their own software through the API.

## Choices made here

| Choice | Why |
|---|---|
| A web action is one row in `web_actions`, pinned into the published version, and run by one function | The same path serves practice, live calls and the Test button, so what is tested is what runs |
| `calls/call-tools.ts` stays the only place a call can run anything | It already pins names per call, limits time and records each run (`results.toolRuns`) |
| The old `tools`, `agent_tools` and `tool_executions` tables are left alone | No call uses them (05 J14). Removing them is a separate, founder-approved clean-up |
| One outgoing-request guard (`net/safe-fetch.ts`) for actions, website import and webhooks | Three address checks would drift apart. It resolves the name, refuses non-public addresses in every written form, and connects to the address it checked |
| Secrets have their own key (`SECRETS_KEY`, with a version number), apart from the login secret | 05 J11. Zoho and calendar tokens move to it when next saved |
| Calendar becomes an action any assistant can have; the receptionist's own setup keeps working | Same port and adapter (`receptionist/ports.ts`), no second calendar code |
| Customer records (J4) go through web actions first; a named system is added when the founder picks one | Which system comes first is open (05 section 7). A web action already creates or updates a record in any system with an API |
| Passing a call to a person is built and tested on the fake phone line, and switched off for customers until it works on one real Indian number | 04 F6 says so |

## Who builds what

| Builder | Rows | Owns | Migration |
|---|---|---|---|
| actions | J1, J9, J10, J11, J13, J14, J15, J12 (actions) | `apps/api/src/actions/**`, `net/safe-fetch.ts`, `calls/call-tools.ts`, the holding and failure lines in `apps/voice` | 0066 `web_actions`, `workspace_secrets`, `action_runs` |
| bookings | J3, M5, M4, J8, J6 (until mail exists: says so), J12 (connections, daily check) | `apps/api/src/receptionist/**`, `connections/**`, `agents/starting-points.ts` | 0067 |
| knowledge | I3, I4, I5, I7, I8, I9, I11 | `apps/api/src/knowledge/**` | 0068 |
| lines | F5, F6, F7 (events, supplier signatures) | `apps/api/src/telephony/**`, `integrations/{events,webhooks.service,deliver}.ts`, routing rules | 0069 |
| api | N1, N3, N4, N7, N9 to N12, N14 | `apps/api/src/integrations/{v1-*,openapi*,scopes,api-keys*}`, `packages/sdk-*`, `apps/mcp`, `integrations/**`, `apps/web/app/developers` | 0070 |
| screens A | Connections: actions, secrets, Test, run history on a call; actions and calendar in an assistant's Set up | `apps/web/app/settings/connections`, `components/connections`, `components/assistants/**`, `components/calls/**` | |
| screens B | Documents: website, questions and answers, versions, "Ask your documents"; number rules; API keys and deliveries | `apps/web/app/settings/{documents,sources,calling,advanced}`, `components/knowledge` | |

The five server builders run together (`actions` writes `safe-fetch.ts` first: `knowledge` and `lines` use it), then the two screen builders. Screens copy the nearest existing screen.

## Blocked, and by whom

| Row | Waits for |
|---|---|
| F4 (own phone system over SIP) | Founder: a phone supplier that supports it |
| F6 on real numbers | Founder: phone account and one number |
| J6 real sending | Founder: mail account (D-8) |
| J7 (SMS, WhatsApp) | Founder: messaging account and registration |
| J4, a named customer-records system | Founder: which one first. Recommendation: Zoho CRM, because the Zoho sign-in and token code exist |
| E6 (noise reduction) | 40 recorded clips; it stays off unless it measurably helps |

## How it is checked

1. A small test server in the test folder plays the customer's system: slow, failing, redirecting, huge, wrong type, private address, an address that changes between check and use.
2. Reviewers who built none of it: **attack** (addresses, secrets in every output, one workspace against another, repeated and overlapping writes), **the API** (every sample sent with a practice key, old contract unchanged, two servers sharing one rate limit), **screens** in a real browser with real rows.
3. The stored API description, the recruitment tests and the stored call scripts pass unchanged.
4. A finished call shows each action's run with the right status, and nothing says an action worked when it did not.

## What the server builders call of each other

Names and shapes are fixed here so five people can work at once. Write the shared piece you own first, with these exact exports.

**`net/safe-fetch.ts` (actions).** Used by actions, website import and webhook delivery.

```ts
export type SafeFetchFailure = 'bad_address' | 'not_public' | 'redirect' | 'timed_out' | 'unreachable' | 'too_large';
export type SafeFetchResult =
  | { ok: true; status: number; contentType: string | null; body: Buffer; location: string | null }
  /** `sent`: the request had left us, so a write may have happened. */
  | { ok: false; reason: SafeFetchFailure; sent: boolean };
export interface SafeFetchRequest { url: string; method?: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE'; headers?: Record<string, string>; body?: string; timeoutMs: number; maxBytes: number; signal?: AbortSignal }
export function createSafeFetch(deps: { allowPrivate: boolean; lookup?: Lookup }): (r: SafeFetchRequest) => Promise<SafeFetchResult>;
/** The typed address only, for a form: null when it may be saved, else the sentence to show. */
export function addressProblem(url: string): string | null;
```

It never follows a redirect: the caller decides (website import checks each hop again; actions and webhooks refuse). `allowPrivate` comes from `ACTIONS_ALLOW_PRIVATE`, read in `config.ts`, which refuses to start in production with it on. It exists so tests and the practice setup can reach a server on this machine.

**`secrets/secret-box.ts` (actions).** `seal(plain): string`, `open(sealed): string`. Keys from `SECRETS_KEY` and `SECRETS_KEY_OLD`; the sealed text starts with its key version. With no `SECRETS_KEY` the server still starts: saving a secret answers 503 `not_available` with "Secrets are not set up on this server yet." Bookings moves the Zoho and calendar tokens to it: read the old form, write the new one at the next save.

**Actions on a call (actions).** `AgentConfiguration.actions`: up to 10 ids of web actions. Publishing copies each action's settings (never a secret's value) into the version, and compiling a call copies them to `provision_snapshot.actions`. `toolSchemasFor` and `mayRun` in `calls/call-tools.ts` include them. Every run goes to `action_runs` and to `results.toolRuns`.

**The calendar on a call (bookings).** `receptionist/calendar-tools.ts` exports `CALENDAR_TOOLS` (the names and schemas), and `runCalendarTool(ctx: { organizationId: string; voiceSessionId: string; signal: AbortSignal }, name, args)`, which returns what the model is told. `AgentConfiguration.calendar`: `null` or `{ enabled: true, meetingMinutes: 15 to 240, noticeHours: 0 to 168, title: 1 to 80 }`. The actions builder calls it from `runCallTool` and lists its schemas; the receptionist keeps its own path.

**Events (lines).** `integrations/events.ts` exports `emitEvent(database, queue, organizationId, type, data, opts?: { onceKey?: string })`: one delivery for each endpoint that chose the event, never throws. Actions calls it for `action.completed` and `action.failed`. Lines wires `campaign.finished`, `minutes.low` and the call and contact events. `call.completed` and `call.failed` for hiring calls keep today's bytes.

**Migrations.** 0066 to 0070 are listed in the journal, each with an empty file. Fill in only your own; do not touch the journal. The test database is made fresh on every run, so you may edit your file until you finish. Nobody applies them to the local database: the lead does that after the review.

**Shared files** (`app.module.ts`, `controllers.ts`, `config.ts`, `errors.ts`, `tokens*.ts`, `agents/configuration.ts`, `calls/compile-plan.ts`, `own-loop.service.ts`, `jobs/queue.ts`, `.env.example`, compose files, `packages/db` schema): read again right before each small edit, change only your own lines.

## Where it stands (23 Dec 2026, 4 pm): done

- **Server: built and reviewed.** Five builders and three review rounds (`wf_44c06b21-a07`): 31, 16, then 7 faults; the last 7 fixed by the lead (the serious one: a tab in a web address let a caller choose the host that gets the secret; closed when the address is saved and again when the request is made). 2,291 server tests pass. Migrations 0066 to 0070 are on the local database (backup taken first).
- **Server gaps between builders: closed and reviewed** in three rounds (`wf_23845a58-bd6`, migration 0071): `call.started` for calls we place, contact events, the order of an assistant's documents, connecting a calendar without the receptionist, a limit of 3 calendar changes per call, the "Pass to a person" choice (off until a real line works), "Not confirmed" in Needs a person. The last fault (three deletions at once told an outside system three times) fixed by the lead.
- **Screens: built, reviewed and looked at** (`wf_8f7cedb3-7ba`, 4 rounds in a real browser: 15, 11, 11, then 3 faults). The lead fixed the last ones: a signed-in owner can open the tries of a practice message and change or resume a practice address; the two pages said practice is free for ever, now they say the first 10 minutes are (06 O2), in the app, the API text, the libraries and the no-code guides; nothing states fixed calling hours any more. Every new screen opened at 1440 and 390 with real data.
- **Found on the way:** `.gitignore` left out `apps/api/src/reports/` and `apps/api/src/secrets/` (rules meant for benchmark output and key files). A commit would have dropped both and the server would not have started. Exceptions added, and `production-boundary.test.ts` now fails if any source file is ignored.
- Tests (23 Dec, afternoon): 2,340 server tests, 727 web, 10 browser tests of these screens (`16-connections`), lint and types clean.

### Known limits, accepted

- A yes before a change is judged by the model; the server only makes sure the person spoke after the read-back.
- Saved questions and answers are matched on words, not meaning. Better matching needs a paid model call at every question: founder.
- An assistant with several documents now gives them to the model in the order of its list, not by name, so its wording may differ slightly from before.
- People added by an incoming call or by a job application send no `contact.created`.
- A practice key can tell that a number is already a contact of the workspace.
- 600 requests a minute is counted per clock minute.
- Webhook addresses on a port other than 443, or on http, no longer get events (new ones are refused when saved).

### When a real line can pass calls to a person

- The voice service gives up on any tool after about 15 seconds; a phone may ring for 20. Raise its wait for `pass_to_person` with the carrier's adapter.

### For the deployment

- Set `SECRETS_KEY` on the server. Without it, saving a secret says it is not set up.
- Documents in an Indian language read before this release need "Read again" once to be found by the new search.
- API before voice service: the new voice service sends the person's turn count, without which no change is ever confirmed.
