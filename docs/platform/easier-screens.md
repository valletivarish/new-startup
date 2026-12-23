# Every screen easier to understand

Founder, 23 Dec 2026: "every screen should be easier to understand". Judge each screen as a first-time owner of a small
business who is not technical, and as an HR executive with 60 names in a spreadsheet. Same look, same components, same
routes. What changes: words, order, what is folded away, the next step, and what asks before it acts.

Four readers who had never seen the product went through 49 screens on 23 Dec: 26 things stopped them, 130 slowed them.
Their notes are the input; the decisions below are the answer. Where a note and a decision differ, the decision wins.

## Rules for every screen

1. The first line says what this page is for, in one sentence a shop owner would say. No second paragraph under it.
2. One main button, in the accent colour, named by what happens. Everything else is quieter.
3. An empty page says what will be here and has the button that makes the first one. No tabs, filters or counts on an
   empty page.
4. A page that cannot do something yet says why in one sentence and has the button that fixes it. Never "go to X, then
   come back" without a link.
5. Advanced things are folded under a plain name, closed at first: what a programmer needs is under "For your programmer".
6. A grey button says beside it what is missing.
7. Anything that stops calls, removes something or records a refusal asks first, and says what will happen.
8. The same thing is said once per screen.
9. No code in a sentence: no curly brackets, no short names with underscores, no "API", "CSV", "endpoint", "webhook" outside
   the programmer parts.
10. Two names never mean one thing, and one name never means two.

## Words

| Now | From now on | Note |
|---|---|---|
| People (hiring list) | Candidates | The menu item, page title and every sentence. The route stays /people. |
| Contacts | Contacts | First line: "Everyone your assistants can call." |
| workspace | company (or its name) | "Your company" in sentences. Keep "workspace" only in the programmer pages and admin. |
| Calling number: Not connected yet / Connect your calling number | Real calls: not switched on yet | One sentence, everywhere the same: "Real phone calls are not switched on for you yet. Practice calls work now." With "Ask us to switch them on". Not a step in the checklist while it is not theirs to do. |
| Draft / Publish / Published | Not live yet / Make it live / Live | "Publish changes" is "Make changes live". State chips: Live, Paused, Not live yet. |
| Version 3 / Restore | Earlier versions / Go back to this one | Folded away. |
| Agreement / Agreed / No agreement recorded / Took back their agreement | OK to call: Yes / Not asked yet / Asked us to stop | Column "OK to call". The legal line stays in the help text beside it. |
| Receptionist / Reception assistant | Incoming calls | The settings page and menu item. The assistant it makes is "Answer my phone". |
| Move forward / Moved forward / Not moving forward | Shortlist / Shortlisted / Not selected | Buttons, states, filters, reports, activity. API values and webhook names do not change. |
| Job: Draft / Active / Make active | Not open yet / Open / Open for applications | A job is not "Live": Live is for assistants and means they can take calls. Open means the job shows on the careers page and takes applications; it starts no calls. |
| Meets all / Needs a look / Doesn't meet | unchanged | HR readers understood them; explain once, where they first appear. |
| API (where someone came from) | Another app | |
| CSV, TSV | spreadsheet | "Excel or Google Sheets: save it as CSV first" once, in the upload box, with the steps. |
| Transcript | What was said | |
| Duplicate | Make a copy | |
| Answer type / When / Short name | Kind of answer / How important / (hidden) | How important: Must ask, Ask if there is time, Save it if they say it. The short name is made for them and shown only under "For your programmer". |
| Marks the call as | Tag the call | None, Call them back, Follow up. |
| Document sets | Groups of documents | |
| {{first_name}} in help text | an "Insert" row of buttons: First name, Company, and each saved detail | Pressing one puts it in the text. Under the box: "The person hears:" with a real example. |
| Access levels | What each person can do | |
| Developers | For your programmer | Last in the Settings menu, with Actions, Passwords for your systems (Secrets) and keys. |
| Asia/Kolkata | India time | |
| carrier | phone company | |

Words that stay: Assistant (first line on its page: "An assistant makes or answers one kind of call for you."), Campaign
("A campaign calls everyone on a list."), Practice call ("No phone rings."), Requirements, Questions, Job, Call, Report.

## Menu

Two small group names in the sidebar, in the existing type style, and nothing else new:

- **Hiring**: Jobs, Candidates
- **Calls**: Assistants, Campaigns, Contacts, Calls
- (no name): Reports, Settings

Settings, in this order: General, Members, What each person can do, Calling, Incoming calls, Do not call, Billing,
Documents, Connections, Activity, Your account, For your programmer. On a phone the Settings menu is a list, not a strip that is cut off. The phone tab bar has Jobs, Candidates, Assistants, Calls, Settings and "More" (Campaigns, Contacts, Reports). Someone who chose "Call my customers" or "Answer my phone" sees the Calls group first, and their phone bar has Assistants, Campaigns, Contacts, Calls, Settings and "More" (Jobs, Candidates, Reports).

## What stopped the two trial users

Two readers then tried real tasks in new accounts: a sweet-shop owner (remind customers, phone five of them, answer the
shop phone) and an HR executive (screen 60 applicants). These are the fixes, and they come before any wording:

1. **Say what you came for.** The first screen after sign-up asks one question, "What should HRVoice do first?", with three
   answers: "Call people who applied for a job", "Call my customers", "Answer my phone". The answer picks the first steps shown
   (make a job; pick a customer call; set up incoming calls) and can be changed. Everyone else's first screen stays Jobs.
   The tour is a quiet link, not the loudest button.
2. **While real calls are off, no button says "Start calling".** It says what does happen: "Practise with Gauri". One sentence
   and one button, "Ask us to switch on real calls", which sends us a real request (the support ticket that exists) and then
   says "We have your request. We will email you." It is never a link to a page that says the same thing again.
3. **"Can HRVoice call them?" is asked when people are added**, one tick for one person and one for a whole spreadsheet, in
   plain words ("They are my customers or applied to us, and expect this call"), with the date and who said so recorded as now.
4. **Chosen people can be called.** Ticking people in Contacts offers "Call these people", which opens "Create a campaign" with
   them already in it.
5. **A job's set up has its own "Hear a test call"** that uses the questions just written, before anyone is added. Today a practice call is tied to one person on the job (you play them), so the panel says "Add the job description and one candidate". A call with nobody on the job is an open decision.
6. **"Next" never skips the questions.** Order: description, questions, what the job needs, people.
7. **A practice call that fails says why**: microphone blocked, no microphone, no internet, or our fault, and what to do.
8. **Starting a campaign says who is left out and why**, with the button that fixes it, before "Start": "1 of 5 will be called.
   4 have not said yes to calls." It does not say "Everything passes".
9. A call "one day before each order" is not possible today. Say so where the time is chosen; do not hint at it.

Round 3 additions: a browser practice call that never connected is saved as "Didn't connect", not as a call, and is left off the candidate's list; practice calls on a candidate are labelled "Practice call"; with candidates ticked on a job, "Call these people" says real calls are off and has the request button; a job's "Add people" from Set up opens the add menu directly. The open decision in point 5 stays open: a job's practice call still needs one candidate.

## Screens

**First screen and Jobs.** The checklist has only things the person can do now: make a job, add people, hear a practice call.
The real-calls sentence appears once, under it. Numbers that repeat the table go. Numbers that are zero because nothing was
set up are not shown.

**Job set up.** Order: the job, questions, requirements, how it speaks (voice, language), then "Ready?". The careers-page
part moves to the end, folded, as "Let people apply from your website (optional)". Voices lead with how they sound, and a
voice that costs more says "a 2-minute call uses 3 minutes".

**Add people.** Upload a spreadsheet first, then one person, then resumes. The ways that need a programmer are folded.

**Candidate panel.** Summary, answers, what was said, then decide: Shortlist, Not selected. "Ask about this call" says that a
question can be typed.

**Assistants.** The four most used starting points first (Answer my phone, Remind people of appointments, Confirm orders,
Follow up new enquiries), the rest under "More kinds of call". Hiring is one line with a link. Cards look like buttons.

**Assistant set up.** Each part says Needed or Optional; optional parts are closed until used. "Make it live" is the one main
button and says what is missing while it is grey. Actions and look-ups sit under "Check or change something in your own
system", with "Your programmer can set this up".

**Campaigns.** The box to make one has the buttons to make an assistant and a list when there are none. A finished campaign says once that it can't be changed, with "Make a copy" beside it.

**Calls and Contacts.** Search and the two most used filters are shown; the rest are under "More filters" with a count of
those in use. On a phone the first call or contact is visible without scrolling.

**A contact.** "OK to call" and how we know come before "Call now". "They asked us to stop" is a button and asks first.

**Reports.** With no calls yet: one sentence and a button to a practice call or a campaign, not tables of zeros.

**Settings.** Calling: hours first, then voice, then numbers. Incoming calls: one box, one name, one switch, an example that
fits a shop. Connections: calendar, sheets and CRM first; Actions and Passwords for your systems move to "For your programmer".
Billing starts with nothing chosen and one month.

## How it is checked

New readers who have not seen the old notes do the same tasks on the same screens. Done when nothing stops them, every
screen scores 4 or 5, and the two tasks (a shop owner sets up phone answering; HR gets 60 people screened) finish without
help. Then the browser tests, both widths, and the copy standard.
