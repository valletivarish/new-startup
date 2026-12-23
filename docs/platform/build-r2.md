# Build plan: R2 "Your own assistant"

22 Dec 2026. Starts when R1 (safe calls) has passed its independent review. Requirements: `BRD's/14_PLATFORM/` rows marked R2. This file only fixes who builds what, the routes both sides code against, and how it is checked. If it differs from a BRD row, the BRD wins, and the builder says so in the report.

## What a customer can do at the end

Pick a starting point, change the words, hear it in the browser, publish it, undo a bad version in one click, keep their people in one place, and see every call on one page. Hiring works exactly as before.

## Choices made here

| Choice | Why |
|---|---|
| Hiring stays on its own pages. The Assistants page lists general assistants and links to Jobs | Hiring jobs share one engine; turning each into an assistant changes data that works today |
| The product dropdown stays for now (D-4) | The founder asked for it. Removing it is the founder's call |
| Company documents are looked up by a tool the model calls (`look_up`), not on every turn | Most turns need no document. Only a question pays the extra half second and the extra text. The passages leave the conversation after the answer |
| Typed practice keeps nothing on the server | The browser sends the conversation each time. Less to protect, no new table |
| One open draft per assistant, with a revision number | Two people cannot overwrite each other (ruling 13) |
| The play button on a voice plays the recorded sample that exists | The practice call says the customer's own opening line. No paid request on every click |

## Who builds what

Each builder owns its files. Shared files (`app.module.ts`, `tokens.more.ts`, `lib/api.ts`, `registry.ts`) get small additions only, re-read right before the edit.

| Builder | Rows | Files | Migration |
|---|---|---|---|
| assistants | C0 to C5, C8, C11, C14 (limits), C17, C18, C22, M6 to M9, M11, Q23, Q10 | `apps/api/src/agents/**` | 0060 |
| people | G1 to G9, G14 (contact part), I10 | `apps/api/src/contacts/**` except the gate and suppressions | 0061 |
| calls | K1, K8, K12, K14, O2, O8, O20, C19, C20, F1, F3 | `apps/api/src/calls/calls-list*`, `apps/api/src/calls/practice*`, `credits`, `telephony/numbers*` | 0062 |
| conversation | C6, C7, C9, C12 to C16, E7, E9 (text preparation), I1, I6, I12, I13, M10 | `apps/voice/**`, `calls/compile-plan.ts`, `calls/call-tools.ts`, `knowledge/**`, `receptionist/**` | none |
| screens A | Assistants list, chooser, Set up, Practice, Versions, Receptionist entry | `apps/web/app/assistants/**`, `apps/web/components/assistants/**` | |
| screens B | Contacts, lists, import, person page, Calls page, limits in Billing, staff numbers | `apps/web/app/contacts/**`, `app/calls/**`, `components/contacts/**`, `components/calls/**` | |

The four server builders run together. The two screen builders start when the routes exist.

## Settings added to an assistant (`AgentConfiguration`, all optional with a default)

| Key | Values | Default |
|---|---|---|
| `startingPoint` | `reception`, `appointment_reminder`, `order_confirmation`, `survey`, `feedback`, `blank`, or null | null |
| `direction` | `outgoing`, `incoming` | `outgoing` |
| `affectsAPerson` | true, false, null (null blocks publishing) | null |
| `callPurpose` | `service`, `promotional`, null (null blocks publishing; a null assistant can practise) | as stored today for old versions |
| `conversation.pace` | `slower`, `normal`, `faster` | `normal` |
| `conversation.formality` | `friendly`, `formal` | `friendly` |
| `conversation.maxCallSeconds` | 60 to 1800, or null for the workspace's longest call | null |
| `fields[].type` | adds `rating` (1 to 5) | |

`identity.persona` is "How it should sound" (500 on save, longer old text still loads). `purpose` is the goal (500 on save). `conversation.instructions` is "Extra instructions" (4,000 on save).

## Routes

All are signed-in, workspace-scoped, and use the permission in the BRD table. Errors use the shapes that exist (`errors.ts`). Lists return `{ items, total, nextCursor }` unless the route exists today with another shape.

**Assistants**

| Route | Body | Answer |
|---|---|---|
| `GET /agents/starting-points` | | `{ startingPoints: [{ key, version, name, summary, direction, callable, notCallableReason, affectsAPerson, contactFields: [{key,label,type}], configuration }] }` |
| `GET /agents?archived=1` | | general assistants only: `{ agents: [{ id, name, status, startingPoint, direction, hasUnpublishedChanges, publishedVersion, lastCallAt, callsLast7Days, updatedAt }] }` |
| `POST /agents` | `{ name, startingPoint, affectsAPerson }` (the old hiring body still works) | the assistant with its first draft |
| `GET /agents/:id` | | adds `draft: { versionId, number, revision, configuration, updatedAt, updatedByName } or null`, `published: { versionId, number, configuration, publishedAt } or null`, `hasUnpublishedChanges` |
| `PUT /agents/:id/draft` | `{ configuration, revision }` (`revision: null` opens a new draft) | `{ versionId, revision }`; 409 `stale_revision` with `details: { changedByName, changedAt }` |
| `GET /agents/:id/publish-check` | | `{ ok, problems: [{ code, field, message }] }` |
| `POST /agents/:id/publish-draft` | `{ revision }` | `{ versionId, number }`; 422 `publish_blocked` with the same `problems` |
| `POST /agents/:id/versions/:versionId/restore` | | `{ versionId, number, restoredFrom }` |
| `POST /agents/:id/duplicate` | | the new assistant |
| `GET /agents/:id/practice` | | `{ freeSecondsLeft, paidSecondsLeft, canPractise, reason }` |
| `POST /agents/:id/chat` | `{ messages: [{ role: 'person' or 'assistant', text }] }`, 30 at most | `{ reply, ended }` |
| `POST /agents/:agentId/test-calls`, `POST /agents/:agentId/calls` | exist since R1 | |

**People**

| Route | Body | Answer |
|---|---|---|
| `GET /contacts` | query: `q, tag, listId, field.<key>, outcome, consent, blocked, cursor, limit` | `{ items, total, nextCursor }`; phone masked without `candidates.read_pii` |
| `POST /contacts`, `PATCH /contacts/:id`, `DELETE /contacts/:id`, `GET /contacts/:id` | name, phone, email, language, timeZone, tags, fields | |
| `GET /contacts/:id/timeline` | | `{ items: [{ type, at, ... }] }` newest first |
| `POST /contacts/:id/consent` | exists since R1 (check the name) | |
| `POST /contacts/bulk` | `{ select: { ids } or { filter }, action: 'add_tag', 'remove_tag', 'add_to_list', 'remove_from_list', 'delete', value }` | `{ changed }` |
| `GET, POST /contact-fields`, `PATCH, DELETE /contact-fields/:id` | `{ key, label, type, options }` | |
| `GET, POST /contact-lists`, `PATCH, DELETE /contact-lists/:id` | `{ name }` | with `count` |
| `GET, POST /contact-views`, `DELETE /contact-views/:id` | `{ name, filter }` | |
| `POST /contact-imports` (file) | multipart CSV or TSV | `{ id, columns, sample }` |
| `POST /contact-imports/:id/preview` | `{ mapping }` | `{ ready, needsFixing, existing, rows: first 20 problems }` |
| `POST /contact-imports/:id/confirm` | `{ agreed: true or false, listId or null }` | `{ status }`; over 500 rows runs in the background |
| `GET /contact-imports/:id`, `GET /contact-imports/:id/skipped.csv` | | progress, then the skipped rows |

**Calls, practice, limits, numbers**

| Route | Answer |
|---|---|
| `GET /calls` query: `from, to, result, assistantId, jobId, direction, reason, minSeconds, maxSeconds, minCost, maxCost, practice, cursor, limit` | `{ items, total, nextCursor }` |
| `GET /calls/:id` | who, assistant and version, result and its group, outcome, answers, summary, actions run, length, minutes charged, rupees; transcript and recording only through routes that check permission and write the log |
| `GET /calls/usage?month=YYYY-MM` | minutes and rupees per assistant; adds up to the month's Billing line |
| `GET, PUT /organization/call-limits` | `{ callsPerDay, callsAtOnce, longestCallSeconds, ceiling: {...} }`; PUT refuses anything above the ceiling |
| `GET, POST /platform/numbers`, `PATCH /platform/numbers/:id`, `POST /platform/numbers/:id/release` | staff only |

## Left over from R1, done here

| Item | Builder |
|---|---|
| The model that ran a call is saved with the call (`llmModel` in the call's plan), so its cost uses the right price. Until then every call is priced as the dearer model | conversation |
| A practice call stops being free at the exact second the free time ends (`assertTestMinutesLeft` already returns the seconds left) | calls |
| A message taken on an assistant call is shown and emailed; a call back asked for on one is really placed | conversation |
| The home list and the live-call card know when a call back is planned (today only the person's page does) | screens B |
| `/people`, Home and Reports count assistant calls apart from hiring calls, never mixed in silently | calls |
| A planned call that was skipped says why on the person's page ("Their agreement to be called ended after 7 days"), with the button to ask again. Today it just never happens | screens B (reason text), calls (sends it) |
| Support tickets keep no name or number of a person who was deleted | people |

## How it is checked

1. Three reviewers who built none of it: **behaviour** (runs each BRD test it can, on the real API with a fake phone line), **money, privacy and separation** (two workspaces, roles, limits, log entries), **screens** (1440 and 390 px in light and dark, against the screen each one copies, and every word against the copy standard).
2. Findings go to a separate fixer, then the same reviewer checks again. Up to four rounds.
3. The recruitment tests and the stored-prompt test pass unchanged.
4. Exit test: someone who has not seen it makes an appointment reminder and hears it in under 10 minutes, breaks it, and undoes the break in one click.

## Not in R2

Campaigns and reports (R3), web actions and hand-over (R4), steps (R5), website pages (R6). Surveys and feedback can be heard in the browser but ring nobody until decision D-1. Real phone calls wait for a calling number.
