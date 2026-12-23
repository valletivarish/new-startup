# HRVoice end-to-end test plan

The goal is one full run: a new company signs up, sets up a job, adds candidates, HRVoice phones them on real
phones, and results come back correctly. Everything is done by hand, with your own phones as the "candidates".

Only call numbers you own, or people who have agreed to be test candidates.

## 0. Before the run (about 30 minutes)
- [ ] Decide where to test (see "Where to test" below) and get that environment running.
- [ ] Run the automated checks, and stop if any fail:
  - [ ] `cd apps/api && npx vitest run`
  - [ ] `cd apps/web && npx vitest run`
  - [ ] the Playwright suite in `apps/web/e2e`
  - [ ] the voice tests in `apps/voice/test_*.py`
- [ ] Phone line works: the calling account has balance, the number is active, and the voice connection URL points
      at the environment being tested.
- [ ] AI voice quota: the expressive-voice limit is 10 requests a minute, so space the test calls out.
- [ ] Two or three test phones ready, ideally on different carriers (Jio, Airtel, Vi).
- [ ] Email inbox for the test company ready (Mailpit locally, or a real inbox).

## 1. Account and company
- [ ] Sign up as a new company.
- [ ] Verify the email and phone.
- [ ] Log out, then log back in.
- [ ] Settings:
  - [ ] Set calling hours (try "Any hour").
  - [ ] Choose a voice and play its preview.
  - [ ] Turn auto-advance on and then off.
  - [ ] Invite a teammate.

## 2. Job set-up
- [ ] Create a job.
- [ ] Use the job-description assist.
- [ ] Write 3 must-ask questions and 3 requirements.
- [ ] Choose a voice and speaking style.
- [ ] Run a browser test call from the job, then check the transcript and that a result appears.

## 3. Adding candidates (one of each)
- [ ] Add one person by hand.
- [ ] Upload a spreadsheet of 3 people.
- [ ] Upload 2 resumes (PDF).
- [ ] Submit the careers-page form as an applicant.
- [ ] Check that duplicates and invalid mobile numbers are refused with a clear message.

## 4. Real phone calls (the core of the test)

Use a different test phone for each row where you can.

| # | What to do on the phone | What must happen |
|---|---|---|
| 4.1 | Answer and give good answers | Full screening; the result is "Meets all"; the recording plays back |
| 4.2 | Answer and fail one requirement (for example, a 90-day notice period) | "Doesn't meet" or "Needs a look", with the reason quoted |
| 4.3 | Answer in Hinglish, and interrupt HRVoice mid-sentence | HRVoice stops talking, follows the language, and keeps going |
| 4.4 | Ask "Are you a human?" | It says it's an automated screening assistant, never a person |
| 4.5 | Ask something off-topic (salary of others, personal questions) | It declines politely and returns to the screening |
| 4.6 | Stay silent for 30 seconds or more | It checks in, then ends the call politely; no endless silence |
| 4.7 | Hang up halfway | The partial result is saved; the call isn't counted as complete |
| 4.8 | Don't answer | "No answer"; a retry is scheduled within calling hours; no charge |
| 4.9 | Reject the call (busy) | "Busy"; a retry is scheduled |
| 4.10 | Let it go to voicemail | Detected as voicemail and ended quickly; no charge |
| 4.11 | Say "call me later at 6 pm" | A callback is scheduled for 6 pm, within calling hours |
| 4.12 | Talk for a long time | The call ends at the length cap with a polite close |
| 4.13 | Call the HRVoice number back from a test phone that was called | Matched to that candidate, and the screening runs (incoming calls) |
| 4.14 | Set calling hours to exclude the current time, then add a candidate | The call is held until the window opens |

For every call, record:
- time to first word;
- how fast it replies (does it feel natural?);
- audio quality;
- whether the transcript matches what was said.

## 5. Results
- [ ] The candidate list shows the right status, verdict, summary, answers, transcript and recording for each call.
- [ ] Auto-advance (if on) moves "Meets all" candidates.
- [ ] Export or webhook results, if set up.
- [ ] Emails to the HR contact arrive and read correctly.

## 6. Money and cost (if the credits work is in the build being tested)
- [ ] Minutes are taken off per call, by the second; no-answer, busy and voicemail calls take nothing.
- [ ] At zero balance, calls are held, not dropped, and the email arrives.
- [ ] The internal cost ledger has a row per call with sensible numbers.

## 7. Phone and site
- [ ] Every step of sections 1–3 works on a phone browser (390 px wide).
- [ ] The landing page loads fast.
- [ ] The sample call plays.
- [ ] Sign-up from the landing page works.

## Where to test

| Option | What gets tested | What it needs |
|---|---|---|
| A. Local machine plus a public tunnel | All of today's local work: calling hours, incoming calls, credits | A tunnel to this computer; the phone provider's voice URL pointed at it for the test; the laptop awake throughout |
| B. The live server | Only what's on main (599f3db); none of today's local changes | Nothing new, but it tests old code |
| C. Commit and deploy today's work to the server, then test | Everything, in the real setup | Lifting the "don't commit or deploy" rule for this |

### Option A set-up (chosen): this laptop, reached through two tunnels
The live site keeps running untouched. Only a separate test app in the phone account points here.

1. Keep the laptop plugged in and awake (`caffeinate -dims` in a terminal) for the whole test.
2. Local services, already running: Postgres (port 5434), API (3001), web (3000), voice service in Docker
   (`hrvoice-voice-local`, port 8765, health at http://localhost:8765/health).
3. Install the tunnel tool once: `brew install cloudflared`.
4. Open two tunnels, each in its own terminal, and note both https addresses:
   - `cloudflared tunnel --url http://localhost:3001` (API: call status updates)
   - `cloudflared tunnel --url http://localhost:8765` (voice: the call's audio)
5. In the Exotel dashboard (founder): copy the existing Voicebot app into a new "HRVoice local test" app whose
   Voicebot URL is `wss://<voice tunnel host>/voice/exotel`. Leave the live app alone. Send me the new App ID.
6. In the local `.env`: `EXOTEL_OWN_LOOP_APP_ID=<new App ID>` and `API_URL=https://<API tunnel host>`, then
   restart the API.
7. Smoke test: one call to your own phone with a two-question job. Check that it rings, that the greeting names
   the company, that the transcript and result appear, and that the call shows as ended.
8. Test 4.13 (calling back the number) needs the number's incoming flow pointed at the test app, and while it
   is, real incoming calls also come here. Do it last, for at most 10 minutes, then point it back.
9. Afterwards: close both tunnels and stop pointing anything at this laptop.

## Bugs found
One line each: step, what happened, what should happen, the call ID if any, and severity (blocker / major / minor).
