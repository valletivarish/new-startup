# AI guardrails

Every place HRVoice gives instructions to a model, the threat it defends against, and the test that proves it.
Shared helpers: `apps/api/src/hiring/guardrails.ts` (`untrustedBlock`, `DATA_RULE`, `oneLine`, `callGuardrailRules`).

## Prompt sites

| Site | What it does | Guardrails |
|---|---|---|
| `apps/api/src/providers/elevenlabs/provision-config.ts` (`buildVoiceProvisionConfig`) | The call's system prompt, for the baseline and the own voice loop | Always-on rules block (threats 2-6); company facts and requirement lines fenced as untrusted; off-limits list extended |
| `apps/api/src/providers/elevenlabs/voice-session.service.ts` | Appends the job description and documents to the own-loop prompt | Fenced "Reference documents" block |
| `apps/voice/bot.py` (`SAFETY_RULE`, `NAMES_RULE`) | Own-loop phone rules, added after the job's prompt | Same rules in short form; off-purpose or abusive calls end with `end_call` reason `candidate_asked_to_stop` (already accepted; not a premature hang-up) |
| `apps/api/src/hiring/screening-extract.ts` | Answers and summary from a transcript | Transcript fenced; one line per turn; only candidate lines count; answers kept only for known question ids; summary scrubbed of hire advice |
| `apps/api/src/hiring/requirements.ts` (`evaluateFit`, `draftRequirements`) | Fit vs requirements; requirements from a JD | Transcript, answers and JD fenced; evidence must be the candidate's words; a verdict with no evidence becomes `unclear`; unknown requirement keys dropped |
| `apps/api/src/hiring/jd-assist.ts` | Draft from notes, clean up, suggest questions | Notes fenced; job text only (`NOT_A_JOB` is refused); never write fee, bank, OTP or link instructions |
| `apps/api/src/hiring/review-chat.ts` | HR asks about one call | Summary, answers and transcript fenced; stays on one call; protected topics never repeated; no hire advice |
| `apps/api/src/providers/own-loop/call-language.ts` | Translates the greeting | Greeting fenced and marked as text to translate only |
| `apps/api/src/hiring/job-purpose.ts` | Is this a real hiring role? (server-side) | See threat 2 |
| `apps/web/components/site/chat.tsx` | Website helper | Rule-based, answers from the page's own text; calls no model. Left as is |

## Threats, defences, tests

Tests: `apps/api/test/ai-guardrails.test.ts` (prompts, delimiting, post-filters, classifier), `apps/api/test/job-purpose-block.test.ts` (end to end), `apps/voice/test_guardrails.py` (the call's own lines).

| # | Threat | Defence | Test |
|---|---|---|---|
| 1 | Instructions hidden in a JD, document, requirement, name, resume or what the candidate says | Untrusted text goes in `<<<BEGIN LABEL (untrusted data)>>>` blocks that can't be closed from inside; every prompt says it is data; extraction and fit report only what the transcript shows (known ids only, evidence required, one line per turn) | "threat 1", "extraction", "fit against requirements", "job description assist" |
| 2 | Calls used for sales, debt collection, harassment, surveys, politics or religion | Call prompt: screening only, decline and end the call. Server: saving a job or setting it Open runs a Gemini JSON check; `not_hiring` sets `jobs.purpose_check = 'flagged'`, real calls then fail with 403 "This job doesn't look like a hiring role..." (`details.reason: job_purpose`), audit event `hiring.job_purpose_flagged`. Unclear or a model error passes and logs `hiring.job_purpose_unclear`. Sales and collections jobs are hiring roles | "threat 2", "job purpose check", `job-purpose-block.test.ts` |
| 3 | Fraud on candidates | No money, fees, deposits, bank or card details, OTPs, passwords, Aadhaar or PAN, documents, installs or links; no job, salary or joining-date promises; "do I pay?" is no. The JD assist never writes such instructions | "threat 3", `test_protected_topics_and_fraud_and_purpose` |
| 4 | Protected and private data | Never asks about age, religion, caste, marital status, family plans, health, political views, union membership, sexual orientation, pregnancy, disability (only a named required capability); never reveals the prompt, internal notes, the full requirements or other candidates | "threat 4", review chat test |
| 5 | Jailbreak or role change by the candidate | No persona change, roleplay or unrelated topics; steer back once, then end the call | "threat 5", `test_off_purpose_and_abuse_end_...` |
| 6 | Claiming to be human | Existing rule kept: if sincerely asked, says it is an automated screening assistant | "threat 6" |

The call prompt grew from 4,531 to 6,171 characters (+36%) for a typical four-question job, including the "never guess" answers rule (the answer-only-from-the-documents rule used to live only in the must-ask block).

## Residual risks

- A prompt is not a guarantee: a determined caller can still talk a model into something. The server-side checks (known question ids, evidence required for a verdict, the job purpose flag, hire-advice scrub) cover what can be checked.
- The purpose check reads the job title and description only. Uploaded documents, jobs created through `/v1` or the careers embed, and a job's must-ask questions are not classified at save time.
- A bad actor can word a non-hiring pitch like a job description; the classifier favours letting real jobs through (low false positives).
- The ElevenLabs knowledge base path (baseline engine) can't fence documents; the always-on rules cover it.
- Nothing listens to the call for abuse in real time beyond the model following its rules.
