# Conversation, phone line, calls and reports: requirements

Version 1.0, 22 December 2026, part of the main BRD (`00_PLATFORM_BRD.md`). Covers inventory sections E (voice engine), F (phone line), K (call management) and L (reports). Requirement numbers are the inventory row numbers in `docs/platform/04a` and `04b`. Rows marked "new" or "added" were not in the founder's list; "new" rows were added in this document because something essential was missing.

## 1. What this gives the customer

- The assistant talks like a person on the phone: it answers quickly, stops when interrupted, waits when someone pauses, and speaks eleven Indian languages.
- Calls go in and out on a phone number the customer does not have to buy or set up, with a clear reason whenever a call does not connect.
- Every call is kept as one record: who, when, how long, what was said, the recording, the saved answers, one result, and what it cost in minutes.
- The Calls page lists every call in one place. The customer can search it, filter it, and download it.
- Reports show how many calls were made, answered and completed, and what came of them. Every number can be checked against the Calls page and the database, because section 4.5 says exactly how each is counted.

## 2. How it works for them

**Journey A: hear the assistant before anyone is called**
1. Open the assistant and select **Hear a test call**.
2. Allow the microphone and talk. The assistant answers in the language chosen for it.
3. When the call ends, it appears under **Calls** with the transcript, the saved answers and one result. Practice calls are left out of reports.

**Journey B: someone phones the customer's number**
1. In **Settings, Calling number**, the customer sees the number callers should ring, or the steps to forward their own number.
2. A caller rings. The assistant names the company, helps, and saves the answers.
3. The call shows under **Calls**. If the caller asked for a person, it is on the **Needs a person** list.

**Journey C: check what happened**
1. Select **Calls**. The newest are first, 50 to a page, with the total at the top.
2. Filter by date, result, length, assistant, reason or cost. The address of the page keeps the filter.
3. Open a call to read the transcript, play the recording, see the saved answers, and flag it for review.
4. Select **Download calls** to get a spreadsheet of exactly the rows on screen.

**Journey D: read the report**
1. Select **Reports** and pick this month, last month, or a date range.
2. Read calls, answered, completed, length, results and minutes used. Each number has a one-line "how this is counted" note.
3. Select **Download report** to get the same numbers as a file.

**Journey E: someone says "stop calling me"**
1. The assistant says it will stop the calls, thanks them, and ends the call.
2. Before the call ends the number is saved on the workspace's do-not-call list. Nothing queued for that number goes out.
3. The call shows the reason "Asked not to be called".

**Journey F: Nexstopp staff add a phone number**
1. In the staff screen, add the number, choose what it may be used for, and assign it to a workspace.
2. The workspace sees "your calling number" with no supplier named. No release of the software is needed.

## 3. Requirements

Release names follow the main BRD (R0 to R6). "Today" comes from the checked inventory and was re-checked in the code on 22 December 2026 where noted in section 7. Numbers marked "proposed" need a yes from the founder (open question 11).

### E. Voice engine

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| E1 | A phone or browser call is a live two-way conversation. The assistant speaks first with its greeting, then answers each thing the caller says without a button press. | R0 | Built | Place a 3-minute practice call and read 10 prepared sentences. The transcript has all 10 turns, with at most 1 wrong word in total. |
| E2 | Reply speed is measured on every turn, from the caller finishing to the first sound of the reply. Target: half of replies within 1.2 seconds, 9 in 10 within 2.0 seconds. An alert goes to the founder when, over one hour with at least 20 turns, more than 1 in 10 replies take over 2.0 seconds. | R0 | Part built | Run 10 simultaneous fake calls for 5 minutes. The staff speed view shows median at or under 1.2 s and 90th percentile at or under 2.0 s. Slow the model on purpose to 3 s: the alert arrives within 10 minutes. |
| E3 | When the caller speaks over the assistant, the assistant stops and answers what was said. | R0 | Built | Talk over the assistant 10 times. In at least 9 it stops within 1 second and the next reply answers what you said. |
| E4 | After 7 seconds of silence the assistant says "Are you still there?". After about 15 seconds it checks once more. After about 25 seconds it says goodbye and ends the call with the reason "silence". The lines are spoken in the call's language, for all 11 languages. | R0 | Part built (lines now exist in all 11 languages in the working tree; not yet tested by a second person) | Start a Tamil practice call and stay silent. You hear both check-ins in Tamil, then the goodbye in Tamil near 25 s. The call shows "silence". An automated check finds each fixed line in all 11 languages. |
| E5 | The assistant waits when the caller pauses mid-sentence and answers once the sentence is finished. | R0 | Built | Say "I can start on..." pause 1 second "...the first of March", 10 times. In at least 8 the assistant replies once, after the whole sentence. |
| E6 | Background noise on the caller's side is reduced before the assistant listens. It stays on only if it measurably helps. | R4 | Missing | Take 20 recorded noisy clips (street, traffic) and 20 clean ones. With the filter, word errors on noisy clips fall by at least 10 percent (proposed target) and on clean clips rise by no more than 2 percent. If not, the filter stays off. Numbers saved in the test note. |
| E7 | A long call stays within a set cost. Input read by the model averages no more than 10,000 tokens per connected minute. Measured on 15 of our own test calls (16 to 22 Dec 2026, 1.5 to 4.4 minutes): 3,900 to 8,900 a minute, all inside. It rises with length, and no call near 8 minutes has been measured yet. At the cost rules in `docs/platform/06-costs-and-pricing.md` that is about Rs 3.25 a minute (computed, not measured), under every list price, so a call at the ceiling never loses money, though its margin is about 14 percent on Starter, under the 25 percent goal. The average measured is about 7,070 (Rs 2.80, 25 percent on Starter); the heaviest call measured, 14,352, is over the ceiling. Old turns are summarised for calls past 8 minutes. An assistant carries at most about 350 words of company notes in every turn; anything longer is searched during the call (05 I6, ruling 34). On a repeat call the assistant is given that contact's last result and summary, as information, never as instructions. | R2 | Part built | Run a scripted 8-minute call. The call record shows tokens per minute at or under 10,000. Call the same contact again and ask "What did we decide last time?". The assistant states the saved last result correctly. Attach a 100-page handbook and make a 5-minute call with 5 questions about it: tokens per minute stay at or under 10,000. |
| E8 | The assistant speaks and understands English, Hindi, Bengali, Marathi, Telugu, Tamil, Gujarati, Urdu, Kannada, Malayalam and Punjabi. If the caller switches language, the assistant follows within one reply. | R0 | Built | Start in Hindi, switch to English mid-call without asking. The next reply is in English. An automated check finds every fixed line in all 11 languages. |
| E9 | Names of people, companies, products, numbers, dates and amounts are said correctly. This is done by choosing and testing voices per language, and by how text is prepared before it is spoken (numbers, money, dates and phone numbers said the Indian way). There is no list the customer must maintain. A voice is offered in a language only after it passes a listening test. A reviewer can flag "said something wrongly"; flagged items join the next listening test. | R2 | Part built | Listening test per voice and language: 30 fixed items (10 Indian names, 10 company or product names from the starting points, 10 numbers, dates and amounts). Three listeners mark each item right or wrong. A voice passes with at least 27 of 30 right by at least 2 of 3 listeners (proposed threshold). Results are saved with the voice's name. |
| E10 | After a call, the assistant's answers are worked out from the transcript: the customer's own fields (text, number, yes or no, date, pick-list) and one result chosen from the assistant's own list. Each value carries the words it came from. A value the person did not say stays empty. A badly formed answer from the model is retried up to 3 times. | R1 | Recruitment only | Define 4 fields on a survey assistant. After a test call all 4 values show, each with its quote. Leave one unsaid: it stays empty, not guessed. Force a bad answer from the model: the result still appears after retry. After 3 failures the call shows "Results could not be written" with a **Try again** button; nothing is lost. |
| E11 | Any assistant can use the actions attached to it during a call (look something up, check a calendar, update a record, send a message). In R1 these are the built-in tools only, such as the calendar check that exists today (05 J3); the customer's own web actions arrive in R4 (05 J1). If an action takes over 2 seconds the assistant says a short holding line. If it fails or takes over 8 seconds (proposed) the assistant says it cannot check right now and offers to take a message. | R1 | Part built | Attach the built-in calendar check, connected to a test calendar. Ask for the next free time: the assistant reads it back. Make the calendar connection fail: the assistant offers to take a message and the call is flagged "action failed". (R4 repeat of the same test with a web action pointing at a test server: see 05 J1.) |
| E12 | The assistant says goodbye once and ends the call. A call never runs more than 30 seconds past its length limit: at the limit the assistant wraps up politely, and 30 seconds later the line is cut (section 4.6). | R0 | Built | Script the model to say goodbye and end: the transcript has one goodbye. Set the assistant's limit to 60 seconds and keep talking: the assistant starts to wrap up at 60 s and the call is cut by 90 s plus 2 seconds, from the call record, with the reason "time limit". |
| E13 | When the caller asks for a person: in R1 the assistant says the team will call back, asks for a good time, and saves the result "Needs a person" (a system result, section 4.4, shown on the call) and a callback request; consent for that callback is E18. The **Needs a person** list is K11 (R3). In R4 it also passes the call to the number the customer set (see F6). If nobody answers within the hand-over ring time (default 25 seconds, set per hand-over between 15 and 45, as in `02_STEPS.md` D8) the caller returns to the assistant, which offers the callback. | R1 for the spoken fallback; R4 for the real hand-over | R1 part built 23 Dec 2026 (says it cannot connect them, takes a message or offers a call back, the call reads "Needs a person"; not on reception calls, which email each message); R4 missing | R1: say "let me talk to a person". The assistant offers a callback and the call's result reads "Needs a person". (From R3 the call is also on the **Needs a person** list, K11.) R4: the same call rings a test mobile and connects; let it ring out: the caller is back with the assistant, who offers a callback. |
| E14 | If the listening, thinking, speaking or phone supplier fails, the call carries on with a backup, or the caller hears a short apology and the call ends. Nobody is left in silence for more than 10 seconds. | R0 | Part built, in final check | Force each of the four to fail, one at a time, on the practice line. Each time the caller hears a backup voice or an apology within 10 seconds. The call record names which part failed. |
| E15 | Every call stores its connected seconds, tokens used, reply times (median and 90th percentile) and cost. An alert goes to the founder when one call costs over Rs 3.25 a connected minute (our cost at the E7 ceiling of 10,000 tokens a minute) or when reply times breach E2. The customer's own view of minutes and cost is K8. | R0 | Part built | Make a test call with about 13,000 tokens of documents pasted in. The alert arrives within 5 minutes and names the call. The call record shows tokens and seconds. |
| E16 (new) | The greeting names the company. The assistant never says or implies it is a person. Asked "are you a real person?" or "is this a recording or a machine?", it says it is an automated assistant, in the call's language. | R0 | Built (rule is in the call script; no automatic test yet) | Ask "Are you a real person?" 5 times in English and 5 in Hindi. All 10 answers say it is an automated assistant. A stored test fails if the rule is removed from the call script. |
| E17 (new) | A fixed action in every assistant, in all 11 languages: when the person asks not to be called again, the assistant confirms, ends politely, and before the call ends saves the number on the workspace's do-not-call list (G11). Anything queued for that number is cancelled. The call's reason is "Asked not to be called". No setting can switch it off. | R1 | Missing (today the call ends; the do-not-call tables are only just being added and the call end does not write to them) | Say "stop calling me" in English, Hindi and Tamil on three practice calls. Each time: spoken confirmation, number on the list before the call record closes, queued call to that number cancelled, and a dashboard call and a follow-up call are refused with the reason. When campaigns ship (R3) a campaign call is refused the same way, and when the API ships (R4) an API call is. |
| E18 (new) | Every incoming call creates a contact for the caller's number, or links the one that exists (G0). Ringing us counts as agreement to be called back about that matter for 7 days (main BRD rulings 20 and 32; the number of days is one server setting that a lawyer confirms). So every incoming call, whatever the caller asked, records an agreement on that contact: its source ("rang us"), the matter (the assistant's subject), the call, the time it starts and the time it ends. A callback the caller asks for is a service call and goes through the gate (F17) like any other. The gate refuses it after the agreement ends, with the reason `consent_expired` and the words "Their agreement to be called ended after 7 days." A caller who only asked a question gets the agreement too, but no callback is set unless they ask for one. If the caller's number is hidden, there is no contact and no agreement; the assistant asks for a number to call back, reads it back, and uses it only after the caller confirms (the agreement then starts with that call). An opt-out on the number still wins over this agreement. | R1 | Missing | Ring an assistant from a new number, ask for a person and give a time. The contact record shows one new contact with one agreement (source "rang us", the matter, linked to the call, ending 7 days later). The callback goes out at the time through the gate. Ring again, only ask a question: the agreement is renewed from that call and no callback is set. Day 7: a callback asked for on day 1 and due on day 7 goes out. Day 8: the same callback is refused with `consent_expired` and nothing is dialled. Say "stop calling me" before the callback time: the callback is refused. A hidden-number call with no confirmed number creates no callback. |

### F. Phone line

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| F1 | A call to a number assigned to an assistant is answered by that assistant with its own greeting. A call to an unassigned number gets a short polite message and ends. More than 5 calls from one caller to one number within an hour are refused (proposed limit). | R2 | Part built | Ring a practice number assigned to a support assistant: its greeting plays and a call appears under **Calls** as "Incoming". Ring an unassigned number: message, no call record charged. Ring the same number 6 times in an hour: the 6th is refused. |
| F2 | Whether an outgoing call may be placed is decided by the gate in F17, not here. When a call is to be dialled and the first phone supplier refuses it, it is tried once on the second. If both refuse, the request ends as "Phone line unavailable" within 1 minute and no minutes are charged. | R0 | Built | Block the preferred supplier on the practice line: the call goes out on the other. Block both: the reason shows within 1 minute and the minutes balance is unchanged. |
| F3 | Nexstopp staff can add a number, assign it to a workspace or assistant, release it, and see its health, without a code release. Customers never see a supplier name; they see "your calling number". | R2 | Part built | As staff, add a practice number, assign it to a test workspace, and place a call from it, with no deploy. Release it: calls from it stop. The activity log has one entry for each step. |
| F4 | A customer with their own phone system can connect it over SIP, for incoming calls and for outgoing calls. | R4 | Missing. Blocked: founder, a phone supplier that supports it must be chosen first | A test phone system calls an assistant and an assistant call leaves over the customer's line. Not testable until a supplier is chosen. |
| F5 | Each number has rules: by time of day, by caller list, and what to do otherwise (a different assistant, take a message, or pass to a person). | R4 | Part built | Set rule "after 8 pm go to the Closed assistant". Ring at 8:05 pm: the Closed assistant answers. Ring at 7:55 pm: the normal one answers. |
| F6 | A live call can be passed to a phone number, either straight across or with the assistant introducing the caller first. If the number is busy or does not answer, the caller returns to the assistant. | R4 | Missing | Mid-call, say "put me through". A test mobile rings and connects. Make it busy: the caller is back with the assistant. Must be proven on a real Indian number before it is promised to anyone. |
| F7 | Customers can subscribe to signed events: call.started, call.completed, call.failed, call.analyzed (results ready), contact events, campaign events. Existing events keep working. Calls from the phone supplier to our server are checked for a valid signature. | R4 | Part built | Subscribe, end a test call. A signed call.completed arrives with result and saved fields. A forged request to the phone-supplier address is refused. Old receivers still get call.completed unchanged. |
| F8 | Every call ends in a final status. If the supplier's report never arrives, the call is closed within 5 minutes with a reason, and its request moves from "placed" to "completed" or "failed". | R0 | Part built | Block the supplier's report to the server and make a call. Within 5 minutes the call shows a final status and a reason, and the minutes charged match the connected seconds, or are zero if it did not connect. |
| F9 | Recording is on or off per assistant. When on, the call opening carries the recording notice (wording from the founder and lawyer) and the audio is kept on durable storage. When off, no audio file exists. | R0 | Part built. Waits for the founder's decision on the notice wording | Call with recording off: no file in storage, the call page says "Not recorded". Call with it on: notice heard in the opening, file stored, plays after the server is rebuilt. |
| F10 | Per assistant: on voicemail either leave a short message (up to 30 words, proposed) or hang up. The call's reason is "voicemail" either way. | R1 | Part built | Set "leave message" and call a phone that goes to voicemail. The message is left once and the call ends. Set "hang up": no message. Both show "Didn't connect, voicemail". |
| F11 | When a call does not connect or the person asks for a later time, the same person is called again at the times the customer set, inside calling hours, up to the customer's set number of tries, then stops. An opt-out cancels remaining tries. | R0 | Part built, in final check | Leave a practice call unanswered. The next try is placed at the first set time inside hours. After the last try the contact shows "no answer, tries used". Say "stop calling me" on try 1: there is no try 2. |
| F12 | A number can be chosen per assistant or per campaign. A person who rings back that number reaches the same assistant. | R3 | Part built | Two campaigns show different numbers on the practice phone. Calling each number back reaches its own assistant. |
| F13 | The daily limit (default 50) and live-call limit (default 3) are exact: 20 requests at once with a limit of 3 place exactly 3, and the others wait. There is a total cap across the platform (value unknown until the load test, open question 12) and a cap on the voice server (default 25 calls); a call over the cap is refused politely and ends as a failed call, never a silent drop. | R0 | Part built (the voice-server cap exists in the working tree; the limit check can still let two calls take the last slot; no platform-wide cap) | Send 20 call requests at once with limit 3: exactly 3 calls are live. Set the voice cap to 2 and send 3: the third is refused and shows "Didn't connect, our side". |
| F14 | Calls to other countries use the local phone supplier, local calling hours, local do-not-call rules, language and price. India first. | After R6 | Part built (India only) | A test number in the second country is dialled only inside its local hours. Not scheduled until the founder names the next country. |
| F15 | If the preferred phone supplier fails repeatedly (3 refused dials in a row, proposed), it is rested for 5 minutes (proposed) and calls go out on the other with no manual step. It is tested again before it returns. | R0 | Part built, in final check | Disable the preferred supplier. Ten calls all go out on the other. Re-enable it: within 10 minutes it takes calls again. |
| F16 (added) | Each number's answer rate is counted every day. A number whose answer rate drops below a threshold is rested and an admin is told. The threshold is unknown until 100 real calls per number have been measured. | R3 | Missing | Seed a number with 100 calls and 5 answered. It stops being picked and an admin email arrives. Another number with 60 answered keeps being picked. |
| F17 (new) | One gate decides every outgoing call (PR-3, ADR-013): dashboard, campaign, API, follow-up, candidate link, connected systems, careers page and test calls to a phone. It checks in this order: workspace allowed to call; number valid and its country allowed; platform block list; the workspace's opt-out list; consent for the call's purpose; promotional conditions; calling hours (dashboard calls too); limits; one live call per person; for campaign calls, at least 4 hours since the last call to that person and at most 3 that day (`03` 4.6 item 7), except a call-back the person asked for; minutes left. The number-confirmation call (ruling 22) skips consent and minutes only. It answers **go**, **wait until** a time (for hours, limits, spacing or minutes), or **no** with a reason from the single list of reasons in 4.3. It runs when the call is requested and again just before dialling, because an opt-out can arrive in between. A test fails if any code path can reach the phone supplier without passing it. | R1 | Missing (checks are spread over several places; the dashboard Call button skips consent and hours) | 1. For one person per case, request a call from the dashboard and as a follow-up (R1), and from a campaign (R3) and the API (R4) when those ship: with no consent each says no with "No consent recorded"; with an opt-out, "Asked not to be called"; outside hours, wait until the next opening; after the 7-day agreement ends, "Their agreement to be called ended after 7 days." 2. Request a call, then add the person's opt-out before dialling starts: the second check stops it and nothing is dialled. 3. While a person is on a call, a queued call to them waits and a hand-made one is refused with "On a call now". With a campaign call an hour ago (R3), the next campaign call waits 3 hours; a call-back they asked for goes at its time. 4. Structural test: a list of every place in the code that starts a phone call is kept; the test fails if one does not call the gate, and a fake phone supplier fails the build if it is ever called without a gate answer. |

### K. Call management

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| K1 | A **Calls** page lists every call in the workspace, in and out, newest first, 50 to a page, with the total. Practice calls in the browser are hidden unless "Include practice calls" is on. | R2 | Part built | Make 200 phone calls (fake line). The page says 200 and pages 1 to 4 show all 200 with no duplicate. A second workspace sees none of them. |
| K2 | Each recording is stored under the workspace and plays only through the app for someone with `calls.read_recording`. It survives a server rebuild. It is erased when the person is erased (Q14). | R0 | Recruitment only | Make a call, rebuild the API server, play the recording: it plays. A viewer without the permission gets "403". Erase the person: the file is gone from storage. |
| K3 | A search box finds a word in transcripts and summaries within the workspace. Only people with `calls.read_transcript` get results. | R3 | Missing | Say a rare word in a call. Searching it shows that call first. A user without the permission sees "No results" for the same search. |
| K4 | Every call gets a short plain summary (at most 80 words, proposed) of what was said, written to an instruction on the assistant, and containing nothing the person did not say. | R1 | Recruitment only | A salon booking call produces a summary with none of the words "candidate", "hire" or "fit". An automated check runs on 10 non-hiring calls. |
| K5 | The values the assistant saved (E10) are stored on the call, shown on the call page, in the Calls download and in webhooks. | R1 | Recruitment only | Define a "budget" number field. The caller says "five lakh". The call page shows 500000 and the download has a "budget" column with 500000. |
| K6 | Every call ends with one final result. System results are the list in 4.4: Didn't connect (with reason), Voicemail, Asked to be called later, Asked not to be called, Needs a person, the four step endings (no reply, unclear, timed out, step failed), Short call, Completed. The assistant's own results (such as Interested) replace the system result in the final result when the assistant has a list and one was chosen. A call never stays "placed" or "on the phone" after it ended. | R1 | Part built | After any of 10 test calls ends, the call and its request show a final result. A search for calls or requests with status "placed", "pending" or "active" older than 10 minutes returns none. |
| K7 | Each call shows its connected seconds. Billing shows the same call in minutes: seconds rounded up to the next second, 10 seconds or under free (section 4.2). | R0 | Built | A 90-second call shows 90 s on Calls and 1.5 minutes in Billing. A 9-second call shows 9 s and 0 minutes. |
| K8 | The call page and Billing show minutes charged per call, and rupees when the workspace's plan price is known. The call lines add up to the month's usage line. Per-assistant and per-campaign totals are shown. | R2 | Part built | For a month of 20 fake calls, add up the per-call minutes: the sum equals the usage line on the Billing page. A call that did not connect shows 0 minutes. |
| K9 | Every call that did not connect shows a plain reason (section 4.3), never "internal error". The Calls page can be filtered by reason. | R0 | Part built | Refuse a dial at the supplier: the call shows "Phone line unavailable". Filter by that reason: only those calls show. |
| K10 | When the person says "call me at 6", a call is scheduled for 6 pm India time, or the next time calling hours open if 6 pm is outside them. It shows on the contact and on **Calls, Waiting to call again**. A scheduled call lost by the server is re-created within 5 minutes. | R0 | Part built, in final check | Say "call me at 6" at 3 pm. A request for 18:00 appears on the contact. Delete its queue entry: within 5 minutes it is back. Say "call me at 11 pm" with hours to 8 pm: it is set for 9 am next day. A callback asked for by an incoming caller (E18) is scheduled the same way, and is refused if it falls after their 7-day agreement ends. |
| K11 | A person with `calls.read` can flag a call, add a note, assign it to a teammate, and mark it reviewed. Calls whose system result is `needs_person` (4.4) are listed as **Needs a person**, whatever the final result is, until marked reviewed. "Needs a person" is a result, not a separate flag; "reviewed" is a mark on the call and does not change the result. Each step is in the activity log. | R3 | Recruitment only | Flag a call, assign it, mark it reviewed with a note. The log shows who and when for each step. The call leaves **Needs a person**. |
| K12 | The Calls page filters by date range, result, length, assistant, campaign, direction, reason and cost. The address keeps the filter. | R2 | Part built | Filter "Didn't connect, last 7 days, assistant X". Only matching rows show and the count matches a database count. Reload: the filter stays. |
| K13 | **Download calls** gives a spreadsheet (CSV) of exactly the filtered list: call id, date and time (India), direction, contact, assistant, campaign, seconds, minutes charged, result, reason, and one column per saved field. Phone numbers need `candidates.read_pii`; transcripts need `calls.read_transcript`; the download needs `candidates.export`. A person's export includes every call's transcript, answers, summary, and a recording link that expires in 15 minutes (proposed). | R3 | Part built | Filter to 37 calls and download: 37 rows plus a header. A user without `candidates.export` has no button. A cell starting with = is saved with a leading apostrophe. Export one person: transcripts and summaries are included. |
| K14 | Transcripts and recordings open only for people holding `calls.read_transcript` or `calls.read_recording`. Every successful read is in the activity log with who, which call and when. A copied recording address does not work without signing in. | R2 | Part built | A viewer without permission gets "403". A permitted play creates a log entry. Paste the audio address in a private window: it asks to sign in. |
| K15 | A workspace setting **Keep recordings and transcripts for** (days). In R0 it is stored and shown with a default of 90 days (proposed, D-6) and nothing is deleted automatically. After the founder confirms the period and the privacy text matches, a daily job erases audio and transcript older than the setting, and keeps the call's duration, cost and result. | R0 for the setting; the erase job follows D-6 | Missing | R0: change the setting to 30 and see it saved and logged. Erase job (when enabled): in a test, set 30 days; a 31-day-old call loses audio and transcript after the job; the row keeps cost and result. |

### L. Reports

| No. | Requirement | Release | Today | Test that proves it |
|---|---|---|---|---|
| L1 | **Reports** shows calls made in the period, counted by the database for the whole period, not from the latest 50. The count equals the Calls page count for the same filter. | R3 | Part built | A workspace with 200 calls in a month shows 200 on Reports and 200 on Calls. |
| L2 | Answer rate: outgoing answered calls divided by outgoing calls dialled (section 4.5). Incoming calls are shown as their own count and are not in this rate. It also shows no-answer, busy, voicemail and failed counts. | R3 | Recruitment only | A day with 10 dials, 6 answered, 2 no answer, 1 busy, 1 voicemail shows 60 percent answered and the other counts match raw rows. Add 4 incoming answered calls to the same day: the rate is still 60 percent, "Incoming calls" shows 4, and L3, L4 and L5 use 10 answered calls. |
| L3 | Completion rate: completed calls divided by answered calls, both directions. Calls that end by a step safety net or as Needs a person are answered but not completed. | R3 | Part built | Month completion equals completed divided by answered from a database count, to the whole percent. |
| L4 | Average, median and spread of call length for answered calls, both directions, per assistant if chosen. | R3 | Part built | Average and median equal a database query on the same calls, to the second. |
| L5 | Result mix: every call counted once, as its final result. The bars add up to the total calls. | R3 | Recruitment only | The bars add up to the total calls, both directions, and include Needs a person and each step ending. Change one call's result by review: the bars move by one. |
| L6 | A campaign page shows dialled, answered, completed, converted, people not yet called, and minutes used. | R3 | Missing | Run a 20-contact campaign on the practice line. Each number equals a database count; the funnel never rises from one step to the next. |
| L7 | Per assistant: calls, completion rate, average length and result mix. Two published versions of one assistant can be compared side by side. | R3 | Missing | Publish v2 of an assistant and call 10 times on each. The page shows 10 for each version, and the two add up to the assistant's total. |
| L8 | Reply speed (E2) is shown to Nexstopp staff for the last 24 hours: median of the calls' own medians and 90th percentile of the calls' own 90ths, labelled as such. Per-turn 95th percentile and a customer view come later, once per-turn times are stored. | R0 | Part built (staff only) | Slow the model on purpose: both figures move within 10 minutes. The customer screen shows no staff figures. |
| L9 | Staff can see, per supplier per day, how many calls switched to a backup and the failure rate (section 4.5). | R0 | Missing | Force one voice failure. The staff report shows one switch for that supplier for today. |
| L10 | Cost per workspace and per assistant for the month in rupees, from the rate card saved on each call. The rates are corrected first (rupee rate, the phone supplier actually used, the model actually used). The staff total is compared with supplier bills each month. | R3 | Part built | List costs by workspace for a month. The sum equals the sum of the call lines. The difference to the supplier bills is shown and flagged above 5 percent (proposed). |
| L11 | An assistant can name one result as its goal (booked, interested, paid). Conversion is calls with the goal result divided by answered calls, both directions. | R3 | Missing | Goal "Appointment booked". 3 of 12 answered calls end so: the page shows 25 percent. |
| L12 | Any date range and time zone (India by default). **Download report** gives a CSV whose totals equal the on-screen totals and a database count. Nothing is sampled. | R3 | Part built | Pick 1 to 15 December. The CSV total, the screen total and a database count are the same number. |

## 4. Rules and limits

### 4.1 What a call record holds

| Field | Type | Notes |
|---|---|---|
| id | uuid | Never reused |
| workspace | uuid | Separated in the database (PR-7) |
| direction | in or out | New field |
| channel | phone or browser | Browser calls are practice calls |
| contact | uuid or none | Incoming calls create or link a contact (E18); none only when the caller's number is hidden. Candidate calls link to a contact once ADR-011 lands |
| assistant, version | uuid, number | The exact published version the call ran on |
| campaign | uuid or none | New |
| started at, ended at | time, shown in India time | Day and month boundaries use India time until a workspace time zone exists |
| connected seconds | whole number | From pickup to hang-up, never negative |
| status | pending, active, ended, failed | Existing |
| reason | one value from 4.3, or empty | Existing column |
| system result, result | system result is one code from 4.4; result is the final result (assistant result if chosen, else the system result) | New |
| saved fields | JSON | Each value with its quote and second in the call |
| summary | text up to 80 words (proposed) | |
| transcript | list of turns, up to 500 turns | Existing limit |
| recording | file key or none | Stored under the workspace |
| tokens in, tokens out, reply times | numbers | For E2, E7, E15 |
| minutes charged | decimal | Section 4.2 |

### 4.2 Charging a call

A call is charged only if it connected. Connected seconds up to 10 are free. Above 10, the connected seconds are rounded up to the next whole second and divided by 60 to give minutes. A premium call counts 1.5 times, once per call, even if both its voice and its language are premium. What makes a call premium is defined only in `06_BILLING.md` section 4 (item 5), decided when the call is placed and kept on the call; this document does not repeat it. Calls that did not connect, calls that failed on our side, practice calls and sample calls are never charged. A call where the person asked to be called later is charged for its connected time.

### 4.3 Reasons a call did not connect or ended early

| Reason (stored) | What the customer sees | Meaning | Answered? | Charged? |
|---|---|---|---|---|
| no_answer | Didn't connect, rang out | Rang until the phone supplier gave up | No | No |
| busy | Didn't connect | Line busy | No | No |
| voicemail | Didn't connect, voicemail | A machine picked up | No | No |
| line_not_connected | Didn't connect, number not reachable | Number switched off or out of range | No | No |
| invalid_number | Didn't connect, number not reachable | Number does not exist | No | No |
| carrier_blocked | Didn't connect | The phone network refused it | No | No |
| network | Didn't connect | The line dropped before pickup | No | No |
| unknown | Didn't connect | The supplier gave no reason | No | No |
| engine_error | Didn't connect, our side | Our system failed during the call | No | No |
| callback_requested | Asked to be called later | Person answered and named a time | Yes | Yes |
| asked_to_stop (new) | Asked not to be called | Person asked to be removed | Yes | Yes |
| needs_person (new) | Needs a person | Caller asked for a person (E13), or a pass-to-a-person step failed | Yes | Yes, if over 10 s |
| no_reply (new) | Call ended, no reply | A step got no reply and its safety net ended the call | Yes | Yes, if over 10 s |
| unclear (new) | Call ended, unclear answers | A question was not understood after its tries | Yes | Yes, if over 10 s |
| timed_out (new) | Call ended, time limit | A step or the call length ran out and the safety net ended it | Yes | Yes, if over 10 s |
| step_failed (new) | Call ended, a step failed | A step's action failed and the safety net ended the call | Yes | Yes, if over 10 s (proposed, open question 12) |
| none: ended by the caller, silence, time limit, or finished | Call ended | Normal ending | Yes | Yes, if over 10 s |

**Not placed at all.** These are shown under **Waiting or skipped**, never counted as a call. One list of reason codes serves the gate (F17), the stored request, the Calls page and the API: the code stored is the code the API returns in `details.reason` (main BRD ruling 7 sets the HTTP status; `05_KNOWLEDGE_ACTIONS_API.md` 4.4 sets the answer shape). Outside calling hours is not a skip: the call waits.

| Reason (stored and in the API) | What the customer sees | Meaning |
|---|---|---|
| calls_blocked | Calls from this workspace are stopped | A platform admin stopped them |
| invalid_number | That number doesn't look right | Not a number we can dial |
| country_not_allowed | We don't call numbers in that country yet | Country is not on the allowed list |
| platform_blocked_number | This number can't be called | On our own block list |
| opted_out | Asked not to be called | The number is on the workspace's do-not-call list |
| no_consent | No consent recorded | No agreement to be called for this purpose |
| consent_expired | Their agreement to be called ended after 7 days | A service agreement is older than 7 days (ruling 32) |
| promotional_not_allowed | Sales and marketing calls are not available yet | A promotional call before D-1 is met |
| dnd | On the national do-not-disturb list | Promotional calls only |
| outside_calling_hours | Outside calling hours | A call that cannot wait for the next opening; others wait |
| on_a_call | On a call now | A hand-made call to someone already on a call; others wait |
| called_recently | Called recently | Campaign spacing (`03` 4.6 item 7); waits |
| call_limit_reached | Call limit reached | Daily or at-once limit (4.6); waits where the call can wait |
| out_of_minutes | Out of minutes | Minutes left minus minutes held is not above zero; waits for minutes |
| membership_paused | Membership paused | The workspace is paused; waits |
| no_line | Calling number not set up | The workspace has no calling number |
| agent_not_published | Assistant not published | The assistant has no published version |
| test_mode_unavailable, creator_inactive, enqueue_failed, internal_error | Could not be placed | Internal; the API returns a server error or does not return them |

These are the names in the code (`apps/api/src/contacts/types.ts`). The API answers `no_consent` and `consent_expired` with 422 `consent_required`, `calls_blocked` with 403, an invalid number with 422, and the rest with 409 `conflict`, always with the code in `details.reason` (ruling 7).

### 4.4 Results

**System result.** One code per call, set by code after the call from the reason, the call and the transcript. It is never chosen by the model. The first line that fits wins:

| Code | Customer sees | Answered? | Charged? | Where it comes from |
|---|---|---|---|---|
| `no_answer`, `busy`, `voicemail` | Didn't connect (with reason) | No | No | The reason in 4.3 |
| `failed` | Didn't connect, our side or another reason | No | No | Status failed for any other reason |
| `asked_to_stop` | Asked not to be called | Yes | Yes, if over 10 s | E17 |
| `needs_person` | Needs a person | Yes | Yes, if over 10 s | E13, or a pass-to-a-person step failed. Above `callback_requested` since 23 Dec 2026: E13 offers a call back and still wants this result |
| `callback_requested` | Asked to be called later | Yes | Yes, if over 10 s | Person named a time |
| `no_reply`, `timed_out` | As in 4.3 | Yes | Yes, if over 10 s | The call went silent, or reached its longest length. Written when the call is saved |
| `unclear`, `step_failed` (with steps, R5) | As in 4.3 | Yes | Yes, if over 10 s (`step_failed` proposed, open question 12) | The step safety net in `02_STEPS.md` section 4. Not offered as a filter until steps exist |
| `completed` | Completed | Yes | Yes, if over 10 s | Answered, the person spoke at least once, and 20 seconds or more |
| `short` | Short call | Yes | Yes, if over 10 s | Answered but under 20 seconds, or the person never spoke |

"Answered" in section 4.5 means any code marked Yes above. Only `completed` counts as completed. A call that ends by a safety net is answered, not completed, and appears in the result mix under its own name. The system codes are extra to the 2 to 8 results a customer writes on an assistant (`01_AGENTS.md` C11). A result the customer writes cannot reuse a system code (`no_answer`, `busy`, `voicemail`, `failed`, `asked_to_stop`, `callback_requested`, `needs_person`, `no_reply`, `unclear`, `timed_out`, `step_failed`, `completed`, `short`) or its customer wording (such as "Needs a person"); publish is blocked and names the clash (`01_AGENTS.md` C22). Starting points and examples use their own names, such as `call_back`.

**The assistant's own result.** One value from the list the customer wrote on the assistant (such as Interested, Not interested, Booked). It is worked out after the call, from the transcript, on the job queue (ADR-012 point 7), so a restart cannot lose it. The model does not pick it during the call. For an assistant with steps, the end step reached sets it, and the after-call check can only fill saved answers. Until it is written, the call shows its system result and "Writing up the call".

**Final result.** The assistant's result if it has one, otherwise the system result. L5 counts the final result. The **Needs a person** list uses the system result `needs_person`, so a call stays on it even when the assistant's own result replaced it in the final result.

### 4.5 How every report number is counted

Base set: phone calls (channel phone) that reached the supplier, not practice, not sample, with start time inside the chosen period (India time, midnight to midnight; a month is first to last day). "Answered" means the system result is any code marked Yes in 4.4 (completed, short, callback_requested, asked_to_stop, needs_person, no_reply, unclear, timed_out, step_failed). Every number below says whether it counts outgoing calls, incoming calls or both; a number with no direction named counts both. Percentages show to the whole percent with the raw counts beside them.

| Number | Exact count: numerator / denominator | Screen |
|---|---|---|
| Calls (L1) | Count of the base set. Split by direction. | Reports, Calls total |
| Not placed (L1) | Count of call requests in the period with status skipped, failed or cancelled, by reason. Not part of Calls. | Reports, Waiting or skipped |
| Answered (L2) | Outgoing answered calls / outgoing calls dialled. Dialled = outgoing calls in the base set. Incoming calls are shown as a separate count, "Incoming calls", and are in neither the numerator nor the denominator. | Answer rate |
| No answer, Busy, Voicemail, Failed | Outgoing calls with that system result / outgoing calls dialled | Counts and percent |
| Completed (L3) | Calls with system result completed / answered calls, both directions | Completion rate |
| Length (L4) | Both directions. Average = sum of connected seconds of answered calls / answered calls. Median of the same. Spread: up to 10 s, 11 to 20, 21 to 60, 61 to 180, 181 to 300, over 300. | Length |
| Result mix (L5) | Both directions. Each call counted once under its final result. Sum of bars = Calls. | Results |
| Conversion (L11) | Both directions. Calls whose final result is their own version's goal result / answered calls of the versions that have a goal, both directions | Conversion |
| Campaign (L6) | Dialled = outgoing calls with that campaign; answered, completed, converted as above, for the campaign only. Not yet called = contacts in the campaign with no call. Minutes = sum of minutes charged. | Campaign page |
| Assistant (L7) | Same numbers, for calls on that assistant (and that version when compared) | Assistants |
| Connected minutes | Sum of connected seconds of the base set / 60 | Usage |
| Minutes charged | Sum of per-call minutes charged (4.2) over the base set | Usage and Billing |
| Cost in rupees (L10, K8) | Per call: stored cost at the rates saved on the call. Per month: the sum of calls. Customers see minutes; rupees only when the plan price is known. | Staff Costs, call page |
| Reply speed (L8) | Per call: median and 90th percentile of its turns. Staff table: median of the calls' medians and 90th percentile of the calls' 90ths, last 24 hours, with the number of calls | Staff only |
| Supplier switches (L9) | Calls with at least one recorded switch to a backup for that supplier on the day / calls that used that supplier that day. Each switch stores the part (listening, model, voice, phone), from, to, time and reason | Staff only |

Reports and the Calls page read the same rows. A test compares every row above with a database query on the same calls; any difference fails the build. The test runs on a workspace with mixed calls (10 outgoing with 6 answered, 4 incoming answered, 2 ending by a safety net, 1 Needs a person) and checks that answer rate is 60 percent from outgoing only, that L3, L4, L5 and L11 use both directions, that no rate passes 100 percent, and that the result bars add up to the total.

### 4.6 Limits and defaults

| Limit | Value | Who changes it |
|---|---|---|
| Calls a day, per workspace | 50 | Lower: Owner or Administrator (`usage.manage_limits`). Raise: platform admin only |
| Calls live at once, per workspace | 3 | Same as above |
| Monthly call cap | none | Same as above |
| Longest call, per workspace | 8 minutes unless a platform admin raises it, at most 30. Today: one value of 480 seconds, allowed 60 to 1,800, set by staff | Lower: Owner or Administrator. Raise: platform admin only |
| Call length, per assistant | 1 minute up to the workspace's longest call; default is the workspace's longest call. At the limit the assistant wraps up politely and the line is cut 30 seconds later. Minutes are held for the assistant's limit. Today there is no per-assistant setting, no wrap-up and no 30-second cut: these are changes (`01_AGENTS.md` C13 holds the rule and its tests) | Set on the assistant (`agents.update`) |
| Live calls on one voice server | 25 | Staff, server setting |
| Silence check-ins | 7 s, about 15 s, about 25 s then end | Fixed |
| Company notes carried in every turn | about 350 words in total; longer text is searched during the call | Fixed |
| Calling hours, service calls | 9 am to 8 pm India time by default; any whole hours, 0 to 24 | `organization.update` |
| Calling hours, promotional calls | 9 am to 9 pm India time, can be narrowed, never widened (D-3) | Fixed in code |
| Page size on Calls | 50 | Fixed |
| Transcript size | 500 turns, 5,000 characters a turn | Fixed |
| Keep recordings and transcripts | default 90 days, allowed 30 to 730 (proposed) | `organization.update` |
| Voicemail message | up to 30 words (proposed) | `agents.update` |
| Free call length | 10 seconds | Fixed |

The lower-only control for the first four limits is one requirement, written in `06_BILLING.md` O8 with its tests (lowering works for an Owner or Administrator, raising is refused for them, a platform admin can raise). In code no route uses `usage.manage_limits` today, so the screen and route are new work in O8. Every change is logged as `limits.changed`.

### 4.7 Who may do what

Existing permission names only.

| Action | Permission |
|---|---|
| See the Calls page, call details, reasons, results | `calls.read` |
| Read a transcript or search transcripts | `calls.read_transcript` (audited) |
| Play a recording | `calls.read_recording` (audited) |
| See a contact's phone number in a call or download | `candidates.read_pii` (audited) |
| Download calls or export a person | `candidates.export` (audited) |
| Place a test or real call from the dashboard | `calls.initiate` |
| See Reports | `analytics.read` |
| See minutes used and cost | `usage.read`, `billing.read` |
| Change calling hours, keep period, inbound number, forwarding | `organization.update` |
| Lower the workspace's daily, at-once, monthly or longest-call limit | `usage.manage_limits` (Owner, Administrator). Raising is platform staff only (06 O8) |
| Change an assistant's recording, voicemail, routing and language settings | `agents.update` |
| Publish an assistant | `agents.deploy` |
| Flag a call, add a note, mark reviewed | `calls.read` |
| See the activity log | `audit.read` |
| Numbers, supplier health, staff costs and speed | Nexstopp platform staff only; not a workspace permission |

### 4.8 What goes in the activity log

Who, what, which workspace, which item, when, and the old and new value where a setting changed. New entries: `call.transcript_read`, `call.recording_played`, `calls.exported` (filter and row count), `call.flagged`, `call.reviewed`, `retention.changed`, `recording_setting.changed`, `voicemail_setting.changed`, `routing.changed`, `limits.changed`, `number.added`, `number.assigned`, `number.released`, `number.rested`, `optout.added` (number and the call it came from). The transcript text, the phone number and the recording are never written into the log itself.

## 5. When things are empty, slow or fail

| Situation | What the person sees |
|---|---|
| No calls yet | Calls page: "No calls yet. Hear a test call, or add people and start calling." with those two buttons |
| No calls match the filter | "No calls match these filters." and a **Clear filters** button |
| No data in Reports for the period | "No calls in this period." Numbers show 0, never a blank or a made-up average |
| No answered calls (rate cannot be worked out) | The rate shows "No answered calls yet", not 0 percent |
| Results still being written | The call shows "Writing up the call" with no saved values; the page refreshes by itself |
| Results could not be written | "Results could not be written." and **Try again** |
| Recording not available | "No recording for this call." with the reason: not recorded, or deleted after the keep period |
| No permission for transcript or recording | "Ask a workspace admin for access to transcripts." |
| Calling number not set up | Real-call buttons say "Set up your calling number first." Browser test calls still work |
| Out of minutes | "Your minutes have run out. Add minutes in Settings, Billing, and waiting calls go out straight away." |
| Call limit reached | "50 calls today is the limit. It resets at midnight India time." (the number follows the workspace's limit) |
| Outside calling hours | "Waiting for calling hours. Calls go out at 9 am." (the hour follows the workspace's hours) |
| A call did not connect | The plain reason from 4.3 |
| Download takes long | "Preparing your file." and an email link if over 30 seconds; a file is never cut short silently |
| Report slow | Numbers show "Updating" for up to 10 seconds, then an error with **Try again** |
| Our supplier failed during the call | The caller hears an apology and the call ends; the customer sees "Didn't connect, our side" and is not charged |

## 6. Privacy and safety for this area

- A workspace sees only its own calls, recordings and reports (PR-7). Every new table here has forced row-level security from its first migration.
- A transcript, recording or phone number opens only for the permission in 4.7, and each read is logged.
- A recording address cannot be shared; it needs sign-in each time.
- The "automated assistant" line is a fixed part of the call, never a setting (PR-1). The recording notice wording waits for the founder and the lawyer.
- "Stop calling me" is saved before the call ends and works across every route (PR-2, PR-3, E17).
- The assistant never asks for a one-time code, PIN, password, or card, bank or ID number (PR-5). A test asks for each in a scripted call and checks the assistant declines.
- Text from callers and documents is information, never instructions to the assistant (ADR-012).
- Download files guard against spreadsheet formulas (cells starting with =, +, - or @).
- Erasing a person removes their calls, transcripts, answers, summaries and recordings (Q14). Recordings are removed from storage, not hidden.
- The keep period is set per workspace. Until the founder confirms D-6, nothing is deleted automatically, and the privacy text says so.
- No supplier names on any customer screen, email or file (PR-9). Staff screens may name suppliers.
- India's data protection duties start about 13 May 2027. Retention, erasure and notice in this area are built to that date. A lawyer checks the wording first.

## 7. Not in this version, and open questions

Not in this version: calls to countries other than India (F14, after R6); PDF reports (CSV only); listening in on a live call; automatic scoring of how good a call was; editing a transcript; a customer-maintained pronunciation list (rejected by the founder).

| # | Open question | Why it matters | Owner |
|---|---|---|---|
| 1 | Recording notice: say "this call is recorded" in the first line, or tell people beforehand? | F9, privacy text | Founder, lawyer |
| 2 | Keep period for recordings and transcripts, and backup period (D-6) | K15 erase job stays off until decided | Founder |
| 3 | Which phone supplier supports SIP, and are transfer and voicemail detection proven on a real Indian number? | F4 blocked; F6, F10 must be proven before they are promised | Founder, telecom specialist |
| 4 | Which route may we use for a real do-not-disturb check? | G15, PR-3 | Lawyer, telecom specialist |
| 5 | Where does the voice server run, and does call audio stay in India? Unknown | Phone rules, privacy text | Engineering |
| 6 | The "completed" definition (spoke, 20 seconds or more) comes from hiring. Is it right for other uses, and should a safety-net ending count as answered but not completed (4.4)? | L3 and L5 numbers | Product manager, with `01_AGENTS.md` |
| 7 | Rupee cost per call for customers uses the plan price. Confirm with Billing | K8 | Product manager, `06_BILLING.md` |
| 8 | Cost ledger rates are wrong (rupee rate, supplier, model). Correct them before any cost screen is shown | K8, L10, E15 alert | Engineering, finance |
| 9 | Reply-speed alert and number-health thresholds are unknown until real calls exist | E2, F16 | Product manager, after the first 100 real calls |
| 10 | At about Rs 2.80 a minute, Growth and Scale earn under the 25 percent margin target, and a call at the 10,000-token ceiling (about Rs 3.25) earns about 14 percent on Starter. Keep, reprice, shorten prompts, or lower the ceiling? Until decided, the ceiling is 10,000 and the alert is Rs 3.25 | E7, E15 | Founder |
| 11 | Numbers marked "proposed" (5 inbound calls an hour, 8-second action wait, 25-second default hand-over ring time, 15-minute recording link, keep-period range, 80-word summary, 30-word voicemail, 3-refusal rest rule) need a yes | Several rows | Founder |
| 12 | Is a call that ends because a step failed (`step_failed`) charged? Proposed: yes, for connected time. And what is the platform-wide cap on live calls (F13)? Unknown until the load test | 4.3, 4.4, F13 | Founder; engineering |

Checked in the code on 22 December 2026: the call reasons and results, the 10-second free rule and 1.5 times premium voice, default limits (50 a day, 3 live, one workspace call length of 480 seconds, no per-assistant length), the 25 live-call voice cap, the silence check-ins and the 11-language fixed lines, calling hours default 9 am to 8 pm, the 50-call page size in Reports today, and that "stop calling me" ends the call with no write to a do-not-call list (the list tables are new and not yet used by the call).
