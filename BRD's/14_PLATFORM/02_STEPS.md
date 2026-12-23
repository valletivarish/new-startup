# Workflow builder (steps): requirements

Version 1.0, 22 December 2026, part of the main BRD (`00_PLATFORM_BRD.md`). Covers inventory section D (D0 to D15) and three new rows (D16 to D18). Release: R5 for everything in this file.

## 1. What this gives the customer

- A person can tell the assistant exactly how a call goes: what to say, what to ask, what to do with each answer, and when to end.
- Branches are set as a plain list ("If the answer is yes, go to step 5"). A drag-and-drop canvas shows the same steps as boxes and arrows. Both views edit the same data.
- Before publishing, the product checks that every path ends and nothing is left dangling, and names the step that is wrong.
- A test call shows which step the call is on and the answers saved so far. A past call can be replayed on the steps.
- Code, not the model, decides the next step. A branch is followed the same way every time, which matters for orders, bookings and hand-overs.

Steps are optional. An assistant with no steps ("Simple") works as it does today: the model follows the goal and the questions.

## 2. How it works for them

Words on screen: "Steps", "Say", "Ask", "Check", "Save an answer", "Call a web address", "Look in your documents", "Pass to a person", "Book a time", "End the call". The words "workflow", "node", "flow" and "variable" do not appear (journeys doc, section 5).

**A. Build an order confirmation in the list**

1. Open **Assistants**, open one, and switch **Simple | Steps** to **Steps**.
2. Choose **Start from my questions**, **Start from a starting point** or **Start empty**.
3. Press **Add a step** and pick a type. Fill in the box: what to say or ask, and the name the answer is saved under.
4. On an Ask step, add rules under "Where it goes": "If the answer is *yes*, go to *Order confirmed*". Add "Otherwise, go to ...".
5. Press **Check steps**. Problems are listed with the step name. Fix them.
6. Press **Hear a test call**. The panel shows the step the call is on, the answers saved so far and the arrow taken.
7. Press **Publish**. Calls from then on use this version.

**B. See the same steps on the canvas**

1. In Steps, switch **List | Canvas**.
2. Drag boxes, draw an arrow from one box to another, or press **Add a step**. Changes save by themselves.
3. Switch back to **List**. Every change is there.

**C. Review a past call**

1. Open **Calls**, open a call, open the **Steps** tab.
2. The path is shown in order, with the answer saved at each step and the arrow taken. **Replay on the steps** lights up the same path on the list or canvas.

**D. Go back to an earlier version**

1. Open **Versions**, pick an older one, press **Compare** to see what changed in the steps.
2. Press **Go back to this version**. A new version is made from the old one and published. Nothing is deleted.

**The worked example: order confirmation with a branch**

The customer sees this list. The contact list has the columns `first_name`, `order_number` and `order_total`.

| Step | What it does | Where it goes |
|---|---|---|
| 1. Greeting (Say) | "Hi {{first_name}}, I'm calling about your order {{order_number}} from {{company}}." | Go to 2 |
| 2. Confirm the order (Ask) | "Shall we go ahead and ship it today? Or would you like to change the address?" Saves the answer as *confirm*: yes, no, or change address | If yes, go to 5. If no, go to 4. If change address, go to 3. Silent, unclear three times, or timed out: go to 8. |
| 3. New address (Ask) | "What address should we send it to?" Saves as *new_address* (text) | Go to 7. No clear answer: go to 8 |
| 4. Reason (Ask, optional) | "Is there a reason you'd like to cancel? You can skip this." Saves as *cancel_reason* (text) | Go to 6 |
| 5. Order confirmed (End the call) | Says "Thank you. Your order {{order_number}} will ship today." Outcome: Confirmed | Ends |
| 6. Order cancelled (End the call) | Says "Understood, I've noted the cancellation. Thank you." Outcome: Cancelled | Ends |
| 7. Address changed (End the call) | Says "Thank you, I've noted the new address." Outcome: Address changed | Ends |
| 8. Call back (End the call) | Says "Thanks. Someone from {{company}} will call you back." Outcome: Call back | Ends |

The stored form is below. `layout` is used only by the canvas. The list ignores it.

```json
{
  "steps": {
    "start": "s1",
    "items": [
      { "id": "s1", "type": "say", "name": "Greeting", "mode": "exact", "interruptible": true,
        "text": "Hi {{first_name}}, I'm calling about your order {{order_number}} from {{company}}.",
        "next": "s2" },
      { "id": "s2", "type": "ask", "name": "Confirm the order",
        "text": "Shall we go ahead and ship it today? Or would you like to change the address?",
        "save_as": "confirm", "required": true,
        "answer": { "type": "choice", "options": ["yes", "no", "change address"] },
        "attempts": 3, "timeout_seconds": 90,
        "rules": [
          { "if": { "detail": "confirm", "op": "is", "value": "yes" }, "go": "s5" },
          { "if": { "detail": "confirm", "op": "is", "value": "no" }, "go": "s4" },
          { "if": { "detail": "confirm", "op": "is", "value": "change address" }, "go": "s3" }
        ],
        "otherwise": "s8", "on_no_reply": "s8", "on_unclear": "s8", "on_timeout": "s8" },
      { "id": "s3", "type": "ask", "name": "New address",
        "text": "What address should we send it to?",
        "save_as": "new_address", "required": true,
        "answer": { "type": "text", "max_chars": 300 },
        "attempts": 3, "timeout_seconds": 90,
        "next": "s7", "on_no_reply": "s8", "on_unclear": "s8", "on_timeout": "s8" },
      { "id": "s4", "type": "ask", "name": "Reason",
        "text": "Is there a reason you'd like to cancel? You can skip this.",
        "save_as": "cancel_reason", "required": false,
        "answer": { "type": "text", "max_chars": 300 },
        "attempts": 1, "timeout_seconds": 60,
        "next": "s6" },
      { "id": "s5", "type": "end", "name": "Order confirmed", "outcome": "confirmed",
        "closing": "Thank you. Your order {{order_number}} will ship today." },
      { "id": "s6", "type": "end", "name": "Order cancelled", "outcome": "cancelled",
        "closing": "Understood, I've noted the cancellation. Thank you." },
      { "id": "s7", "type": "end", "name": "Address changed", "outcome": "address_changed",
        "closing": "Thank you, I've noted the new address." },
      { "id": "s8", "type": "end", "name": "Call back", "outcome": "call_back",
        "closing": "Thanks. Someone from {{company}} will call you back." }
    ],
    "layout": { "s1": { "x": 0, "y": 0 }, "s2": { "x": 0, "y": 140 }, "s3": { "x": -200, "y": 280 },
                "s4": { "x": 200, "y": 280 }, "s5": { "x": 0, "y": 420 }, "s6": { "x": 200, "y": 420 },
                "s7": { "x": -200, "y": 420 }, "s8": { "x": 400, "y": 420 } }
  },
  "fields": [
    { "key": "confirm", "label": "Order decision", "type": "choice", "options": ["yes", "no", "change address"] },
    { "key": "new_address", "label": "New address", "type": "text" },
    { "key": "cancel_reason", "label": "Reason for cancelling", "type": "text" }
  ],
  "outcomes": [
    { "code": "confirmed", "label": "Confirmed" },
    { "code": "cancelled", "label": "Cancelled" },
    { "code": "address_changed", "label": "Address changed" },
    { "code": "call_back", "label": "Call back" }
  ]
}
```

Notes on the example: the outcome is called "Call back", not "Needs a person", because that name and `needs_person` belong to the system results (section 4). Step 4 has no failure arrows because it is optional: a skipped or unclear answer saves nothing and moves on to step 6. A voicemail is caught by the fixed rules and ends with the system outcome `voicemail`, not by a step.

## 3. Requirements

Releases: all R5. Dependencies from earlier releases: C0 and C17 (R2), E10 and E11 (R1), D6 needs J1 (R4), D7 needs I6 (R4), D8 needs E13 and F6 (R4).
Test words: "practice line" is the test number; "test call" is the browser call in the Steps panel.

### D. Workflow builder

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| D0 | **Step format and call engine.** A published assistant version can hold `steps` (section 4). When a call starts, the exact version is fixed for that call. The engine gives the model one step at a time. The model reports what it learned. Code checks the answer against the step's answer type, follows the matching arrow, and records each step, arrow and saved answer as the call's path. | R5 | Missing. Only the permission names `workflows.*` exist. The agent settings reject unknown keys, so `steps` must be added first | 1. Save and publish the order example (section 2). 2. Test call: answer "yes". 3. Open the call: Path reads Greeting, Confirm the order, Order confirmed; outcome Confirmed; confirm = yes. 4. Repeat with "no" and "change my address": paths end at Order cancelled and Address changed. 5. During a test call at step 2, publish a new version. The running call finishes on the old version and its record shows the old version number. 6. 10 scripted test calls, mixed answers: 10 of 10 take the right path. |
| D1 | **Canvas.** A second view of the same steps: one box per step, arrows for next and branches, drag to move, draw from one box to another to connect, add and delete, auto-arrange, zoom. Changes save by themselves. Positions are stored in `layout`. On a 390 px screen the canvas can be panned, zoomed and read, not edited. | R5 | Missing. No canvas library in the web app (the list can reuse the drag library already installed) | 1. Open Steps, switch to Canvas. 2. With the mouse only, build 5 steps (one Say, one Ask, one Check, two Ends) and connect them, in under 5 minutes. 3. Reload: same boxes, positions and arrows. 4. Switch to List: the same 5 rows with the same branches. 5. Change a wording in the list; switch to Canvas: changed. 6. At 390 px: pan, zoom and open a step work; moving or connecting does not, and the screen says to edit in the list. 7. Go offline, move a box: "Not saved yet" shows; go online: it saves. |
| D2 | **Ask step.** Asks one question, saves the answer under a name, with an answer type (text, number, yes or no, date, choice), a number of attempts (1 to 3, default 3) and whether it may be skipped. Dates are read back once for confirmation. | R5 | Part built. Must-ask questions are asked in order by the prompt, with no answer type, retry or skip rule | 1. Ask "How many years have you driven?", type number, 0 to 60, saved as `years`. 2. Test call: say "about five". The live panel shows years = 5. 3. Say "a lot": asked again; after the third unclear answer the "unclear" arrow is taken (exactly 3 asks). 4. Say "seventy": counts as unclear. 5. Date question, say "on the 28th" with the pretend date 22 Dec 2026: assistant says "Monday 28 December, is that right?"; "yes" saves 2026-12-28. 6. Optional step: say "I'd rather not say": saves nothing, goes to the next step. |
| D3 | **Say step.** Speaks exact text, or a guided line the model words from an instruction. Can be set to be interrupted or not. Does not wait for an answer. | R5 | Part built. The model replies freely; no exact-text control | 1. Exact: "Your order is {{order_number}}" with order_number 4821. The transcript line is "Your order is 4821", with no extra sentence before or after. 2. Guided: "Tell them the total" with order_total 1,499: says 1,499 rupees and states no other number. 3. Interruptible: talk over it: it stops within 1 second. 4. Not interruptible (text at most 300 characters): talk over it: it finishes. 5. In the same step say "stop calling me": it stops at once and ends the call (D18). |
| D4 | **Check step.** No speech. Looks at saved answers, the time now or the contact's details and picks an arrow: is, is not, more than, less than, between, one of, is empty. The model's judgement can be used only as a yes or no answer saved first (for example "wants a call back"). Always has an "Otherwise". | R5 | Missing. Rules support only "message contains" (`on_message_contains`) | 1. Detail `age` = 17 in the test details; Check "age less than 18" goes to the polite End step, and the call ends there. 2. `age` = 30: goes to Otherwise. 3. Check "time now is after 6 pm": set the pretend time to 7 pm: goes to "call back tomorrow"; set 11 am: goes to Otherwise. 4. The path shows the Check step took under 50 ms and the assistant spoke nothing in it. 5. A Check with no Otherwise cannot be published (D12). |
| D5 | **Save an answer step.** Pulls a typed value out of what the person already said, without asking again. Types as in Ask. If the value is not found, takes the "unclear" arrow at once (no re-asking). | R5 | Recruitment only. Answers are worked out after the call; none during it | 1. Caller says early on "tomorrow, in the evening". Save step "delivery date", type date. Pretend date 22 Dec 2026: saves 2026-12-23. 2. Caller says "on the 28th": saves 2026-12-28. 3. Caller says "sometime soon": nothing saved; "unclear" arrow taken. 4. A later Say step using {{delivery_date}} speaks the saved date. 5. A saved answer named `company` or `name`, or one with the same key as a contact field, is blocked with a message naming the step. 6. The person skipped the step and the answer is empty: the later Say step does not speak braces or a half sentence (section 4, Words in text). |
| D6 | **Call a web address step.** The step chooses a web action defined once in Settings (knowledge, actions and API requirements, J1) and runs it as a step. It inherits every limit and safety check of that action (4.2 there): method, https only, private and internal addresses refused, secrets from the stored list, time limit 1 to 8 seconds (default 5), reply size, up to 20 fields kept, and a Write action's confirm-first and one-run rule. Nothing about the address, method, secret or time limit is typed in the step. The step only adds: which saved answers fill the action's inputs, which reply fields are kept as saved answers, and the arrows. Has timeout and failure arrows. A step run counts toward the call's 10 action runs and 3 writes (same table). A step that uses a Read action may retry as that action says; a Write never repeats on its own. At publish the action is checked again: it must exist, be saved, and have a name that still matches; a deleted or changed-to-invalid action blocks publishing and the message names the step. A published version keeps the action settings it was published with. | R5 | Missing. A tool registry exists with test tools only; calls outside reception get no tools | 1. Test address returns `{"status":"shipped","eta":"Thursday"}`; map `eta`. The assistant says "Thursday". 2. Action with a 5-second limit and an address delayed 8 seconds: the timeout arrow is taken and the fallback line is spoken. 3. Address returns an error: the failure arrow is taken. 4. Define an action with `http://localhost`, a private address (10.x, 192.168.x) or `169.254.169.254`: it cannot be saved, so no step can use it. Delete a saved action that a draft step uses: publishing is blocked and the message names the step. 5. A POST that times out reaches the test server exactly once (no automatic repeat). 6. Search the call record, transcript and activity log for the secret's value: no matches. 7. A slow reply over 2 seconds: the assistant says "One moment." 8. Make a step run 11 actions in one call (test hook): the 11th is Denied and the failure arrow is taken. |
| D7 | **Look in your documents step.** Answers from the chosen company documents during the call, by searching them, not by reading all of them in. Says so when it does not know. | R5 | Missing. Whole documents are pasted into the prompt | 1. Choose a test document with a fact "returns accepted within 7 days". Ask "How long do I have to return it?": the answer says 7 days. 2. Ask something not in the document: the "not found" arrow is taken; the assistant says it does not have that and states no invented fact. 3. 9 of 10 answers start within 2.0 seconds of the person finishing. 4. The prompt for the turn does not contain the whole document (check the call record: prompt size under 3,000 tokens for a 50-page document). |
| D8 | **Pass to a person step.** Connects the live call to one or two phone numbers, tried in order, with a short line spoken only to the person who answers. If nobody answers, takes the failure arrow. Only numbers on the allowed list for the workspace. | R5 | Missing. Blocked: founder, a phone supplier that supports hand-over (F4, F6) | 1. On the practice line, reach the step. The tester's second phone rings. 2. Tester answers: tester hears the whisper line ("Order call, customer wants a refund"); the caller hears "Connecting you"; they talk; the assistant is gone. 3. Not answered for 25 seconds: failure arrow; the caller hears "No one is free right now. Someone will call you back." and the call ends as Needs a person. 4. A number outside the allowed list cannot be published. 5. After the hand-over the recording and transcript stop (see section 6). |
| D9 | **Book a time step.** Finds free times in the connected calendar, offers up to 3, books the one the person picks after reading it back, and saves the time and booking. Can also move, cancel, or take a message. Three arrows: booked, no times, failed. | R5 | Part built. Works for the receptionist only, with one calendar vendor | 1. Connect a test calendar. Test call: "I'd like Tuesday afternoon". It offers up to 3 free times; pick one; the assistant reads it back; say "yes". 2. The event appears in the calendar with the right time and name. 3. Ask for a taken time: it offers other times. 4. Calendar with no free time that day: "no times" arrow. 5. Two test calls at once ask for the same time: only one booking is made; the other is offered another time. 6. Disconnect the calendar: "failed" arrow; the assistant says it could not book and the call does not hang. |
| D10 | **End step.** Chooses the call's outcome from the assistant's list, speaks one closing line once, and ends the call. Results are saved. | R5 | Part built. An end tool exists with reasons such as voicemail; no outcome label or closing line per step | 1. Three End steps with different outcomes. Reach each in a test call: the call record shows that outcome. 2. The closing line is spoken once; no second goodbye. 3. An End without an outcome cannot be published. 4. The saved answers appear in the call's results. |
| D11 | **Error paths.** Every step that waits or depends on something has four arrows: no reply, unclear (after the attempts are used), timeout, and failure. An arrow left empty uses the safety net (section 4). | R5 | Missing | 1. Ask step: stay silent twice (about 7 seconds each): the no-reply arrow. 2. Give three unclear answers: the unclear arrow after exactly 3 asks. 3. Set the step limit to 30 seconds and talk about something else for 31 seconds: the timeout arrow. 4. Make a web-address step fail: the failure arrow; the fallback line is spoken. 5. Clear every arrow and repeat 1 to 4: the call says the fallback line and ends as Needs a person each time. It is never silent for more than 15 seconds. |
| D12 | **Checks before publishing.** Press **Check steps** or **Publish**. Blocking problems stop publishing; warnings do not. Each message names the step. The same checks run on the server, so the API cannot bypass them. | R5 | Missing | 1. Build 12 copies of the good example, each with one fault: dead step, path with no end, arrow to a missing step, Check with no Otherwise, answer used before it is saved, End with no outcome, a choice rule with a value that is not an option, a loop, an address on a private network, a Pass-to-a-person number off the list, an empty text, an Ask for "your OTP". Each is blocked, with a message naming the step. 2. The good example publishes. 3. An unused saved answer shows as a warning and publishing still works. 4. The check lists all problems at once; each links to its step. 5. Send the faulty steps through the API: refused with the same messages. 6. Check on a 40-step assistant takes under 2 seconds. |
| D13 | **Testing.** Test in the browser by voice or by typing. The panel shows the current step, saved answers and the arrow taken with the reason. The tester can set pretend contact details and a pretend date and time. Replay a past call on the steps. | R5 | Missing. The browser test exists for recruitment jobs only | 1. Open a draft with no real calls made. Press **Hear a test call**. The current step is highlighted; saved answers update as the person speaks. 2. Type test: type "no"; the Reason step lights up. 3. Change the pretend date to 23 Dec 2026: a Check on date follows the new date. 4. Open a finished practice call, press **Replay on the steps**: the same path lights up in the same order, with the answers saved at each step. 5. A person without permission to read transcripts sees the step names but not the spoken text or saved answers. 6. A test with a blocking problem will not start and says which step to fix. |
| D14 | **Versions.** Steps live inside the assistant version. Published versions never change. History shows who changed what and when. Compare two versions. One click goes back to an earlier version by making a new one from it. | R5 | Missing. Agent versions exist and cannot be edited once published; steps do not exist | 1. Publish v1, change a step, publish v2. 2. Compare v1 and v2: the changed step is listed with old and new wording. 3. Press **Go back to this version** on v1: v3 is made and published, with the same steps as v1. 4. A new test call follows the v1 path. 5. An old call from v2 still shows v2's path. 6. The activity log has an entry for each publish and the roll-back with the person's name. |
| D15 | **Starting points and blocks.** Starting points can come with steps. A person can save their own steps as a private starting point, and save a group of up to 10 connected steps as a block to insert elsewhere. Inserting makes a copy, not a link. | R5 | Missing | 1. Create an assistant from the "Appointment booking" starting point: it passes all checks and a test call books a slot without any edit. 2. Same for "Order confirmation". 3. Save an assistant as a starting point named "My order check". A second person in the same workspace sees it; a person in another workspace does not. 4. Select 3 connected steps, press **Save as a block**; insert it twice into another assistant: two copies with new step ids. 5. Edit the block's source: the copies do not change. |
| D16 (new) | **Simple and Steps switch.** Switching to Steps builds a first list from the current questions and closing line. Switching back asks first and tells the person the steps are kept in the draft but are not used until they publish. Recruitment jobs are not changed: they keep their own questions and script. | R5 | Missing | 1. A Simple assistant with 3 questions: switch to Steps: 3 Ask steps and one End step appear. 2. Switch back: a confirmation names what happens; the draft keeps the steps. 3. Open a recruitment job and run its test call: no Steps switch is shown, and the stored-output test for the recruitment script passes (ADR-012). |
| D17 (new) | **Speed and cost with steps.** Moving between steps must not make replies slower than the main BRD targets, and the cost of a connected minute is measured and reported. | R5 | Missing | 1. 20 test calls on a 5-step assistant with a branch. Median time from the person finishing to the reply is 1.2 seconds or less; 18 of 20 within 2.0 seconds. 2. The same calls on the Simple version are measured for comparison. 3. Cost per connected minute for both is written in the test report next to the Rs 2.80 measured today. If steps cost more, the difference goes to the founder before launch. 4. A Check step adds no model round trip (path log). |
| D18 (new) | **Fixed rules in every step.** The platform rules in the main BRD work inside any step and cannot be switched off by a step: "stop calling me" ends the call and saves the number; "are you a machine?" gets an honest answer and the call returns to the same step; the opening names the company and says "automated assistant" in the default wording, which the customer may edit, but the company name and the honest answer when asked cannot be removed; no step may ask for an OTP, PIN, password or card, bank or ID number. | R5 | Missing | 1. In an Ask step, in a Say step that cannot be interrupted, and in a web-address wait, say "stop calling me". The assistant confirms and ends. The number appears in the do-not-call list and any queued call for it is cancelled. 2. Ask "Are you a real person?" mid-flow: it says it is an automated assistant, then repeats the step it was on. 3. Try to publish a step "Please tell me your OTP": blocked. 4. Try "card number", "PIN", "Aadhaar": blocked. 5. The first line of every test call names the company, even if step 1 does not. 6. Edit the default opening to drop the words "automated assistant": allowed. Remove the company name: not possible. Ask "Are you a machine?" after editing: the honest answer is still given. |

## 4. Rules and limits

**Stored shape.** `steps` is a new optional key inside the assistant version's settings (ADR-012). Empty or missing means Simple. Other keys needed by steps (`fields`, `outcomes`) are defined in the assistant requirements (`01_AGENTS.md`).

| Field | Type and limit | Default |
|---|---|---|
| `steps.start` | id of a step; must be a Say or Ask step | first row |
| `steps.items` | list, 1 to 40 steps | none |
| `steps.layout` | map of step id to {x, y} numbers; canvas only; optional | auto-arranged |
| step `id` | text, `s` plus digits, up to 12 characters, unique, never reused in the same assistant | made by the product |
| step `type` | `say`, `ask`, `check`, `save`, `web`, `docs`, `person`, `book`, `end` | none |
| step `name` | text 1 to 60 characters, shown in the list, canvas and call path | "Step 3" |
| saved answer name (`save_as`) | lowercase letters, digits and `_`, starts with a letter, 1 to 40 characters; up to 30 per assistant | none |
| Answer types | text (up to 300 characters, set per step), number (with optional min and max), yes_no, date (stored as `YYYY-MM-DD`, India time unless the contact has a time zone), choice (2 to 10 options, each 1 to 40 characters) | text |
| Text spoken or asked | up to 1,000 characters; Say that cannot be interrupted, 300; End closing line, 300 | none |
| Words in text | Plain meaning: put a person's detail or a saved answer into the words, and never speak a gap. One form for the whole platform, here and in the assistant requirements (C12), contacts (G5) and the call API (ruling 1 in the main BRD, section 13): double braces around a lowercase key, no dots, for example `{{first_name}}` or `{{order_number}}`. Allowed keys: `{{name}}` (the person's full name), `{{company}}`, any contact field by its key (`first_name` and any field the workspace has defined), and any saved answer by its key. Contact fields sent with a call request are contact fields for that call. There is no fallback form (`{{first_name\|there}}`) and no `{{assistant}}`; both are dropped from this version. `name` and `company` are reserved: no contact field or saved answer may use them, and a saved answer may not reuse a contact field's key (blocked at publish, naming the step). The same keys work in Simple and in Steps, so an assistant moved between them keeps its text. Anything else is blocked. Values are cut to 200 characters and treated as information, never as instructions. **Empty value:** the braces are never spoken. Each contact field and saved answer can carry an "if empty, say" wording, set where it is defined; `{{name}}` and `{{first_name}}` default to "there". With no wording set, the whole sentence that holds the empty key is left out, and the call goes on to the step's next arrow. The Set up preview shows this before publishing. Which wording applies to which key is for the main BRD to confirm (open question 11) | none |
| `rules` on a step | up to 8, checked top to bottom, first match wins; each with `if` (`detail` or `time`, `op`, `value`) and `go` | none |
| `otherwise` | id of a step; required on every step with rules; for steps with no rules the next step is `next` | none |
| `attempts` (Ask) | 1 to 3 | 3 |
| Silence wait (Ask) | 7 seconds, as the engine waits today. First silence: the assistant asks once more. Second silence: the no-reply arrow | 7 s |
| `timeout_seconds` (Ask) | 30 to 300 | 90 |
| Loops | not allowed. A step cannot be reached again, except by its own re-asks | none |
| Call length | Not set in steps. It is the assistant's own limit, defined once in the assistant requirements (C13) from main BRD ruling 3: 1 minute up to the workspace's longest call (8 minutes unless a platform admin raises it, at most 30); default is the workspace's longest call. At the limit the assistant wraps up politely with outcome `timed_out`; 30 seconds later the line is cut. Minutes are held for the assistant's own limit (06 O8). Steps and tests use the same limit | the workspace's longest call |

**The safety net.** When an arrow is empty, or the call reaches its limit, the assistant speaks the assistant's "cannot answer" line (the assistant requirements, C16), or if none is set: "Thanks. Someone from {{company}} will follow up." It then ends; at the call limit, the line is cut 30 seconds after the wrap-up starts if it has not ended. The outcome is a system code: `no_reply`, `unclear`, `timed_out` or `step_failed` for the four cases, and `needs_person` for a "Pass to a person" failure. These are proposed new system codes beside `no_answer`, `voicemail` and `engine_error`. They always exist and need no setup.

**Step types in detail.**

| Type (screen word) | What the customer sets | What the assistant does | Where it can lead |
|---|---|---|---|
| `say` (Say) | Text. Exact or guided. Interruptible or not | Speaks the text, or words the guided instruction using only details it has. Does not wait for an answer | One `next` |
| `ask` (Ask) | Question text, `save_as`, answer type, required or not, attempts, `timeout_seconds` | Asks, listens, checks the answer type, saves it. Dates are read back once. If the person declines and the step is optional, saves nothing and goes on | `rules`, `otherwise` or `next`; `on_no_reply`, `on_unclear`, `on_timeout` |
| `check` (Check) | `rules` and `otherwise`. Sources: saved answer, contact detail, time now (before, after, between, weekday) | Says nothing. Code picks an arrow | `rules`, `otherwise` |
| `save` (Save an answer) | What to find, in plain words; `save_as`; answer type | Looks at what was said in the last 10 turns and saves one value. One attempt, no question to the person | `next`; `on_unclear` |
| `web` (Call a web address) | The chosen web action (J1); which saved answers fill its inputs; which reply fields to keep as saved answers. Limits (time limit, number of calls per call, fields, methods) come from the action (05, 4.2) | Runs the action once. Says "One moment." after 2 seconds. Retries only as the action's own setting says. Keeps the reply as information | `next`; `on_timeout`, `on_failure` |
| `docs` (Look in your documents) | 1 to 5 documents, what to look up (default: what the person just asked) | Searches during the call. Speaks at most 3 sentences from what it finds. If nothing fits, says it does not have that | `next` (found); `on_not_found`; `on_failure` |
| `person` (Pass to a person) | 1 or 2 numbers, a whisper line (up to 200 characters), ring time 15 to 45 seconds (default 25), optional hours | Tells the caller it is connecting them. Rings. Plays the whisper line to the person who answers. Joins the two. Leaves the call | `on_failure` only. A connected call has no next step |
| `book` (Book a time) | Action (book, move, cancel, take a message), calendar, length in minutes, which saved answers hold the day and time wanted | Finds free times, offers up to 3, reads the choice back, books after "yes". Re-checks the time just before booking | `next` (booked); `on_no_times`; `on_failure` |
| `end` (End the call) | Outcome (required, from the assistant's list), closing line | Speaks the closing line once and ends. Saves results | none |

**What happens on each failure, by type.**

| Type | No reply | Unclear 3 times | Timeout | Failure |
|---|---|---|---|---|
| Say | not applicable | not applicable | not applicable | engine fault: safety net, `step_failed` |
| Ask | `on_no_reply` after 2 silences | `on_unclear` after the attempts used | `on_timeout` | engine fault: safety net, `step_failed` |
| Check | not applicable | not applicable | not applicable | a missing detail counts as empty, then `otherwise` |
| Save an answer | not applicable | `on_unclear` at once (1 attempt) | not applicable | safety net, `step_failed` |
| Call a web address | not applicable | not applicable | `on_timeout` at the set seconds | `on_failure` for error replies, bad data, a missing reply field, or a refused address |
| Look in your documents | not applicable | not applicable | `on_failure` after 4 seconds | `on_not_found` when nothing fits; `on_failure` on a fault |
| Pass to a person | not applicable | not applicable | `on_failure` when nobody answers in the ring time | `on_failure` for busy, refused or not connected |
| Book a time | not applicable | not applicable | `on_failure` after 8 seconds | `on_no_times` for none free; `on_failure` for a fault or a taken time at the last check |
| End | not applicable | not applicable | not applicable | the call still ends and the outcome is saved |

The 4-second and 8-second waits are proposed; the listening tests decide the final values.

**Checks before publishing.**

| Check | Blocks publishing | Message shape |
|---|---|---|
| Exactly one start, and it is a Say or an Ask | Yes | "Step 1 must say or ask something." |
| Every arrow leads to a step that exists | Yes | "Step 4 goes to a step that was deleted." |
| Every path reaches an End | Yes | "Step 4, New address, has no way to finish the call." |
| No step that cannot be reached | Yes | "Step 6, Reason, is never used." |
| No loops | Yes | "Step 3 goes back to step 2. Repeats are not allowed." |
| Every Check and every step with rules has an Otherwise | Yes | "Step 5 needs an Otherwise." |
| An answer is saved before it is used on every path | Yes | "Step 7 uses the delivery date before it is saved." |
| Every End has an outcome from the assistant's list, and no customer outcome reuses a system code (`needs_person`, `no_reply`, `unclear`, `timed_out`, `step_failed`, `no_answer`, `voicemail`, `engine_error`) | Yes | "Step 9 needs an outcome." / "Step 9 uses 'needs_person', which the system keeps. Pick another name." |
| Rule values match the answer type and choice options | Yes | "Step 2 checks for 'maybe', which is not an option." |
| Text is not empty, is within limits, and uses only allowed words | Yes | "Step 3 uses {{foo}}, which is not known." |
| No step asks for an OTP, PIN, password, or card, bank or ID number | Yes. A word list; the fixed rules still apply during the call | "Step 3 asks for an OTP. The assistant must never ask for it." |
| Web address: HTTPS, not a private or internal address, secret exists | Yes | "Step 5 points to an internal address." |
| Documents, calendar and phone numbers exist, are connected, and are on the allowed list | Yes | "Step 8 needs a calendar. Connect one in Settings." |
| A saved answer is never used and is not a result field | No (warning) | "'cancel_reason' is saved but never used." |
| Text longer than 600 characters in a Say | No (warning) | "Step 1 is long to hear. Consider splitting it." |

**Who may do what** (existing names in `packages/permissions/src/permissions.ts`).

| Action | Permission | Roles that hold it today |
|---|---|---|
| See the steps, the canvas and the call path | `workflows.read` | Owner, Administrator, Agent Manager, Knowledge Manager, Recruiter, Analyst, Viewer |
| Switch an assistant to Steps, add or insert steps, save a block or starting point | `workflows.create` | Owner, Administrator, Agent Manager |
| Edit steps in a draft (list or canvas) | `workflows.update` | Owner, Administrator, Agent Manager |
| Delete steps, or go back to Simple | `workflows.delete` | Owner, Administrator, Agent Manager |
| Run a test call or a replay | `workflows.run` | Owner, Administrator, Agent Manager, Recruiter |
| Publish, go back to an earlier version | `agents.deploy` | Owner, Administrator, Agent Manager |
| See saved answers and spoken text in a path | `calls.read_transcript` | as today |

The Recruiter can run tests because the role already holds `workflows.run`. Whether that is wanted is a question in section 7.

**Saving.** The draft saves 2 seconds after the last change. Each save carries the draft's revision number. If someone else saved in between, the save is refused and nothing is overwritten.

**Activity log** (workspace, person, assistant, version, time are always recorded):

| Event | When | Recorded besides |
|---|---|---|
| `agent.steps.saved` | Steps changed in a draft. At most one entry per person per draft per 5 minutes | Number of steps, number of changes |
| `agent.version.published` (exists) | Publish | Adds the number of steps |
| `agent.steps.rolled_back` | Go back to an earlier version | From version, new version |
| `agent.steps.tested` | A test or replay starts | Voice or text; the call id |
| `agent.steps.block_saved` | A block or starting point is saved | Name, number of steps |

Step text, saved answers and secret values are never written to the log.

## 5. When things are empty, slow or fail

| Situation | What the person sees |
|---|---|
| No steps yet | "No steps yet. Add the first thing the assistant says or asks." Buttons: **Add a step**, **Start from my questions** |
| Check finds problems | A list under **Check steps**, worst first, each naming the step and linking to it. **Publish** is off until the blocking ones are fixed, and says why |
| Draft not saved | "Not saved yet. Trying again." After 3 failed tries: "Not saved. Check your connection. Your changes stay on this screen." |
| Someone else saved first | "Someone else changed these steps. Reload to see their changes. Your last edit was not saved." |
| Test is starting slowly | After 5 seconds: "Still starting the test." After 20: "The test could not start. Try again in a minute." Nothing is shown as working that is not |
| Test with a blocking problem | "Fix step 4 first. It has no way to finish the call." |
| Web address, calendar or documents not connected | "Step 5 needs a calendar. Connect one in Settings." Same wording as the rest of the product |
| Pass to a person not available | "Your phone line cannot hand a call over yet." The step can be drawn but not published (PR-8) |
| Canvas on a phone | "Edit steps in the list on a phone. You can look at the canvas here." |
| A call takes the safety net | The call record shows the outcome and the reason ("The person did not answer after two tries") on the Steps tab |
| A call's path is missing (older call) | "This call was made before steps were added." |
| Replay of a call on a deleted assistant | Path is shown from the stored version; the assistant name shows as deleted |

## 6. Privacy and safety for this area

- Steps and the answers saved by a call are the workspace's own and are separated in the database (PR-7). New tables for blocks, starting points and call paths follow the same rule from their first migration.
- A call's path holds what the person said at each step and saved answers. It is personal data and is treated like the transcript: it is shown only to people who can read transcripts, kept as long as transcripts are kept (D-6), and erased with the person (Q14).
- Tests use pretend details by default, not real contacts. A test call to a phone goes only to a number the signed-in person has confirmed is theirs (ADR-013, point 8).
- A web-address step sends only the inputs its action defines. It never sends the recording or the whole transcript. HTTPS only. The reply is treated as information, never as instructions. Secrets are stored outside the steps and never appear in logs, transcripts or exports.
- A person on the call who says "stop calling me" is acted on in any step (D18). No step can switch this off.
- The assistant never says it is a person and never asks for secrets (PR-1, PR-5). The word-list check for secrets is a safety aid, not a guarantee; the fixed rules apply during every call.
- After a hand-over, the assistant stops recording and transcribing when the person answers. This is the default until a lawyer says otherwise (section 7).
- A promotional assistant can be built with steps, but its calls stay blocked until D-1 is met (PR-3, PR-4). Steps never bypass the call gate.
- No supplier names appear in step names, messages or the path (PR-9).

## 7. Not in this version, and open questions

**Not in this version:** repeating sections or loops; steps that run in parallel; steps inside steps; editing steps through the public API; importing steps from other tools; sharing blocks between workspaces; A/B tests of two step lists; Steps for recruitment jobs.

| # | Question | Owner |
|---|---|---|
| 1 | The inventory says the canvas has a view-only mode on a phone. The journeys doc (section 4, item 6) says the list is the only view on a phone. This file (D1) says: edit in the list, look at the canvas on a phone. The journeys doc must be changed to say the same; that file is outside this one and is flagged. Confirm. | Founder |
| 2 | The inventory asked: prompt-led or strict graph? ADR-012 chose "code decides the next step, the model holds one step". The ADR is still proposed. Accept it, or D0 changes. | Founder |
| 3 | Decided (ruling 4): the first 10 minutes of browser practice per workspace are free, then practice uses the workspace's minutes. The Steps panel says which applies before the test. | Product, billing BRD |
| 4 | May a Recruiter run tests? They hold `workflows.run` today. Say no and we move test to `agents.test`. | Founder |
| 5 | Recording the part of a call after hand-over: stop (default here) or continue with notice? | Lawyer, founder |
| 6 | Defaults to fix by listening tests: 7-second silence, 90-second step limit, 3 attempts, the 4 and 8 second waits, the 40-step limit. | Product, voice engineer |
| 7 | New system outcome codes (`no_reply`, `unclear`, `timed_out`, `step_failed`, `needs_person`): confirm names with the reports requirements. | Product |
| 8 | Unused saved answers are a warning here. The inventory lists them among the checks. Make them block? | Founder |
| 9 | The cost of a connected minute with steps is unknown until D17 is run. | Finance, voice engineer |
| 10 | Which starting points ship with steps first. This file requires Appointment booking and Order confirmation. Others follow the starting-points requirements. | Product |
| 11 | The empty-value rule in section 4 (Words in text) and the dropped fallback form and `{{assistant}}` need to be written into main BRD ruling 1, then 01 C12 and 03 G5 must point to it. | Founder, lead |
