# How a call with steps is run: the contract between the parts

Fixed on 23 Dec 2026 so the server, the voice service and the screens can be built at the same time. The rules are in `BRD's/14_PLATFORM/02_STEPS.md`; the engine is `packages/steps` (read `src/types.ts`).

## Who does what

- **`packages/steps`** decides. Pure: no clock, no database.
- **The server** keeps the state of a call (`call_step_state`), runs what a step needs (web action, documents, calendar, passing the call), writes the path (`call_path`), and answers the voice service.
- **The voice service** speaks, listens, times silences, and reports. It holds no rule about steps.

## The plan

`GET /internal/voice/calls/:callId` answers what it does today plus `steps: true` when the pinned version has steps (absent otherwise). Then `prompt` is the assistant's general part (who it is, the company, the person, the documents or `look_up`, how to answer a question from the person, the platform rules), with no questions list, no outcomes list and no closing line in it. `tools` holds `look_up` when the documents are large, never the assistant's web actions or calendar tools (those are steps now).

## One request per thing that happens

`POST /internal/voice/calls/:callId/step` (same token as the other internal routes)

```jsonc
{ "turn": 1,                       // counts up by one for every request of this call; a retry repeats the number
  "heard": "yes please",           // the person's last words, up to 500 characters, when there are any
  "event": { "type": "start" } }   // or one of the events below
```

Events: `start`; `answer { value, words? }`; `unclear { words? }`; `declined { words? }`; `confirmed { yes, words? }`; `no_reply`; `timeout`; `spoken` (a guided line or an answer from documents has been said); `time_up` (the call's own limit).

`words` is the model's short natural reaction, up to 120 characters. The server cleans it (one line, no markup) and drops it when it contains a question mark, a number the person did not say, or a promise word; it is spoken before anything else in `say`.

Answer:

```jsonc
{ "turn": 1,
  "say": [ { "text": "Got it, thank you.", "interruptible": true }, { "text": "What address should we send it to?", "interruptible": true } ],
  "then": { "do": "listen",
            "instruction": "…what the model is told for this turn only…",
            "tool": { "name": "step_answer", "description": "…", "properties": { … }, "required": [ … ] },
            "silenceSeconds": 7, "limitSeconds": 90, "stepId": "s3", "newLimit": true } }
```

The question is already the last item of `say`: the voice service speaks what is in `say`, in order, and nothing else. `then` is one of:

| `do` | What the voice service does |
|---|---|
| `listen` | After `say` has been spoken, waits for the person. On their turn it asks the model with `instruction` and `tool`. The model either calls `step_answer` (which becomes the next request) or answers a question from the person and ends by asking the step's question again. After `silenceSeconds` with nobody speaking it sends `no_reply`. `limitSeconds` runs from the first time this step was asked (`newLimit: true` starts it again); when it is over it sends `timeout` |
| `guide` | Asks the model once with `instruction` to say one thing (no tool), speaks it, sends `spoken` |
| `find` | Asks the model once, silently, with `instruction` and `tool`; its answer is the next request. The person hears nothing |
| `end` | Speaks `closing` once when it is not empty, then ends the call with reason `completed` and `outcome` |

`step_answer` takes `{ status: 'answered' | 'unclear' | 'declined', value?, words? }` for a question, `{ yes: boolean, words? }` for a read-back. The voice service maps it to the event and never invents a value.

The server runs web actions, documents, calendar and hand-over **inside** the request and answers when it knows what comes next. So a request may take as long as that step may: the voice service waits up to 60 seconds, says its holding line once after 2 seconds, and for a hand-over the server's `say` before it (`"Connecting you."`) comes back at once in a first answer with `then: { "do": "wait" }`: the voice service speaks it and sends `spoken`, and the server then rings.

A calendar step talks to the person: the server asks its own questions (up to 3 free times as a `listen` with a choice, then the read-back as yes or no) with the same `stepId`, and tells the engine the result when it is over.

A question from the person that the assistant answers changes no state. "Stop calling me", "call me later" and a voicemail are the fixed tools and detection of today, in any step, and end the call as they do today; the server then closes the path.

**Repeats.** The same `turn` again gets the same answer and does nothing twice. A lower `turn` is 409. A request for a call that has ended gets `then: end` with an empty closing. If the server cannot be reached or answers 5xx, the voice service tries twice more within 5 seconds with the same `turn`, then takes the safety net itself: the line "cannot answer" in the call's language, reason `completed`, outcome `step_failed`.

## Languages

A version's step texts are written in the assistant's language. When a call is in another language, the fixed texts (Say exact, Ask, End, retry, read-back, cannot answer) are translated once per version and language when it is published, stored with the version (`step_texts`), with `{{words}}` kept as they are, and the publish waits for them. If a translation is missing, the text is spoken as written.

## Screens

- `GET /calls/:id/path` (calls.read) `{ steps: Steps | null, entries: PathEntry[], versionNumber, assistantName, reason?: 'before_steps' }`. Without `calls.read_transcript`, `saved` is left out.
- While a practice call runs: `GET /calls/:id/path` once a second gives the path so far and `at`.
- Typed practice: `POST /agents/:id/practice/steps` (agents.test or workflows.run) `{ message?: string, state?: State, pretend?: { details?: Record<string, string>, now?: ISO } }` → `{ reply: string[], state, at, path, saved, ended, outcome }`. The browser keeps the state; the server keeps nothing. Web actions, the calendar and hand-over are not run here: a line says what would happen, and the tester picks how it goes (`message` is then one of `ok`, `failed`).
- `POST /agents/:id/steps/check` (workflows.read) `{ steps }` → `{ problems: Problem[] }`, the same as publish.
- Saving: `steps` is part of the draft (`PUT /agents/:id/draft`, with `revision`), and needs `workflows.update`.
- `POST /agents/:id/steps/from-questions` (workflows.create) → `{ steps }` made from the draft's questions; nothing is saved.
- `GET /agents/:id/versions/compare?a=&b=` (workflows.read) → `{ settings: [{ label, was, now }], steps: [{ name, change, fields: [{ label, was, now }] }] }`.
- Blocks: `GET/POST /step-blocks`, `DELETE /step-blocks/:id`. Own starting points: `POST /agents/:id/starting-point { name }`, listed by `GET /agents/starting-points` with `own: true`, `DELETE /own-starting-points/:id`.
