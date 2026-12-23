# Build plan: R5 "Steps: say exactly how a call goes"

23 Dec 2026. Starts when R4's screens have passed their review. Requirements: `BRD's/14_PLATFORM/02_STEPS.md` (rows D0 to D18, section 4 for every limit, message and permission). Builders code against those tables; this file fixes who builds what, how the parts join, and how it is checked.

## What a customer can do at the end

Open an assistant, switch Simple to Steps, and set what it says, what it asks, what it does with each answer and when it ends. See the same steps as boxes and arrows. Watch a test call move through them. Open a finished call and see the path it took.

## Choices made here

| Choice | Why |
|---|---|
| One engine, in one place: `packages/steps`, plain TypeScript with no dependencies. It checks a set of steps and it moves a call from one step to the next | The server runs calls with it, typed practice uses it, and the website uses the same checks and replay. Two engines (one in the voice service) would drift apart |
| The voice service asks our server for the next step over the local connection and holds no step rules of its own | The two run on one machine: a few milliseconds against 700 for the model. The engine's memory is a row in the database, so a restart loses nothing |
| **One model round trip per answer, not two.** The model hears the person and reports with one tool, `step_answer { value or unclear, words }`. `words` is a short natural reaction ("Got it, thank you."). The server answers with the exact text to speak next, and the voice service speaks the reaction and that text at once | Asking the model again to word the next question would add 0.6 to 1 second to every turn (D17). A fixed question after a natural reaction sounds like a person and says what the customer wrote |
| Say steps after an answer, Check steps and exact texts never go to the model. Only a guided Say, a documents answer and "are you a machine?" do | D4 and D17: no extra round trip |
| Step texts in another language are translated when the assistant is published, like the greeting today, and stored with the version | A call must not wait for a translation, and the customer can read what will be said |
| The call's path is its own table (`call_path`), one row per step taken, kept and erased with the transcript | It holds what the person said (section 6) |
| Canvas: `@xyflow/react` (MIT licence, free, used widely) for drag, connect, pan and zoom; the automatic arrangement is our own small function (steps never loop, so a row per depth is enough) | Drawing and connecting boxes by hand-written pointer code is the part most likely to be wrong on a trackpad or by keyboard |
| Simple assistants and recruitment jobs do not change by one byte | Stored-output tests |

## How a call runs with steps

1. The call's plan pins the version's `steps`. Nothing read from the live draft.
2. The opening (with the company's name) is spoken, then the first step. If the first step is an exact Say, it follows the opening without a pause.
3. **Ask:** the server gives the text. The voice service speaks it and gives the model one instruction for this turn: the question, the answer type, what counts as unclear, and the tool. Questions from the person are answered briefly from the assistant's information, then the question is asked again. The server checks the value (number range, choice, real date, yes or no), counts the tries, and decides. Dates are read back once by the server's own sentence.
4. **Silence, time limit and voicemail** are the voice service's timers and detection, as today. It reports `no_reply` or `timeout`, and the server picks the arrow.
5. **Web action, documents, calendar, pass to a person:** the R4 runners, called by the engine. Their limits, holding line and "not sure" line stay the same.
6. **End:** the outcome and the one closing line come from the step. The model cannot end the call another way, except the fixed rules: "stop calling me", asked to be called later, voicemail.
7. Any fault in the engine takes the safety net. The call is never silent for more than 15 seconds.

The internal route: `POST /internal/voice/calls/:callId/step` with `{ event: 'start' | 'answer' | 'no_reply' | 'timeout' | 'spoken', value?, words?, turn }` answers `{ say: [{ text, interruptible }], ask: { instruction, tool } | null, wait: { silenceSeconds, limitSeconds } | null, end: { outcome } | null, holding: boolean }`. A repeated event with the same `turn` gets the same answer (the voice service may retry).

## Who builds what

| Builder | Rows | Owns | Migration |
|---|---|---|---|
| engine | D0, D2 to D7, D9, D10 to D12, D18 (rules), D8 (on the fake line) | `packages/steps/**`; `apps/api/src/steps/**` (run a step, the internal route, the path); `agents/configuration.ts` and `publish-check.ts` for `steps`; `calls/compile-plan.ts` | 0072 `call_path`, `call_step_state` |
| voice | D0, D3, D11, D17, D18 on a live call | `apps/voice/**`: the step loop, timers, not-interruptible lines, one tool per turn; `e2e/fake-voice.mjs` can walk steps | |
| versions | D13 (typed test and replay data), D14, D15, D16 | `apps/api/src/agents/**` versions compare and go back, starting points with steps, blocks, switching; typed practice in `calls/practice.ts` | 0073 `step_blocks`, private starting points |
| screens A | The list editor, Check steps, Simple and Steps switch, starting points and blocks | `apps/web/components/steps/**` (list), the assistant's Set up | |
| screens B | Canvas, live panel in practice, the Steps tab on a call with replay, compare versions | `apps/web/components/steps/canvas/**`, `components/calls/**`, `versions-card.tsx` | |

`packages/steps` is written first with these exports, so the other four can start on day one:

```ts
export type Step = Say | Ask | Check | Save | Web | Docs | Person | Book | End;
export interface Steps { start: string; items: Step[]; layout?: Record<string, { x: number; y: number }> }
export interface Problem { stepId: string | null; code: string; message: string; blocks: boolean }
export function checkSteps(steps: Steps, known: Known): Problem[];           // section 4 "Checks before publishing"
export function begin(steps: Steps, facts: Facts): Move;                     // the first thing to do
export function next(steps: Steps, state: State, event: Event, facts: Facts): Move; // pure: same input, same answer
export function fromQuestions(config: { questions; closing; outcomes }): Steps;     // D16
export function arrange(steps: Steps): Record<string, { x: number; y: number }>;    // D1 auto-arrange
```

`facts` holds the time (so a pretend time works), contact details and time zone. `Move` says what to speak, what to run, what to wait for or how to end, with the new `State`.

## How it is checked

1. `packages/steps`: the order example takes every one of its paths; 12 copies with one fault each are refused with the message in section 4; 2,000 random sets of steps never loop, never stall and always end.
2. Voice tests with the scripted model: right path in 10 of 10; three unclear answers; two silences; the step limit; "stop calling me" inside every step type; one model request per answer.
3. Reviewers who built none of it: **the engine** (wrong values, repeats, two events at once, a version published during the call, a restart in the middle), **the screens** in a real browser (build the order example with the mouse in under 5 minutes, by keyboard, on a phone), **the words**.
4. When ElevenLabs has credit: 10 real calls on the order example with the v4 voices, timed (D17), beside the same assistant on Simple. The cost of a minute for both goes to the founder.

## For the founder to accept

- ADR-012 point 5 (code decides the next step, the model holds one step at a time). The BRD, this plan and the inventory all recommend it. Work goes ahead on that basis.
- A Recruiter may run test calls of steps, as the role allows today (02 section 7, question 4).

## Blocked

| Row | Waits for |
|---|---|
| D8 on a real number | Phone account and one number. Built and tested on the fake line; it can be drawn but not published until then |
| D17 real timing | ElevenLabs credit (2 January) |

## Where it stands (23 Dec 2026, 12:45 pm)

The engine package (`packages/steps`) is being built and attacked as `wf_50e78b31-5c7`; its exact shapes are in that workflow's script and, once built, in `packages/steps/src`. Everything else waits for R4's screens (`wf_8f7cedb3-7ba`) to pass, because it touches the same files.
