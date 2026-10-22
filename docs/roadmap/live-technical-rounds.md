# Parked: live technical rounds (coding, machine rounds, screen share)

Status: **parked by the founder on 22 Oct 2026** — revisit after launch, once we've seen how phone screening performs with real customers.

## The idea (founder's words, tidied)
Run the next round after the phone screen inside HRVoice: live technical rounds with live coding, machine/practical rounds and live screen sharing. Invite the candidate by email or by SMS to their phone. Strict and fully monitored, so cheating isn't possible or is caught.

## What it would need (first thoughts, not a design)
- Candidate invite by email and SMS (DLT-registered SMS template in India), with a scheduled slot and a one-time join link.
- A browser room: video + audio, screen share, a collaborative code editor with language runtimes, and a "machine round" sandbox (a disposable VM or container per candidate).
- Proctoring: full-screen enforcement, tab/window-switch and copy-paste detection, multiple-face and second-voice detection, screen recording, identity check at start, a recorded audit trail HR can review. Candidates are told clearly what is monitored and give consent (DPDP Act).
- Interviewer modes: a person from the company runs it, or HRVoice runs a structured round and scores against a rubric HR writes (same rule as screening: HR decides, the AI never rejects).
- Results land on the same person panel as the phone screen.

## Open questions for later
Which roles first (developers? technicians?), who the interviewer is, which languages/runtimes, how strict proctoring must be vs candidate experience, cost per round and price, and build-vs-integrate (existing coding-interview and proctoring platforms).
