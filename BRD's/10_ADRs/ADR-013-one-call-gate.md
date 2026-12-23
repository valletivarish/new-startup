# ADR-013: Every outgoing call passes one gate

**Status:** PROPOSED, founder to accept
**Date:** 2026-12-22
**Relates to:** ADR-003, ADR-004, ADR-011
**Evidence:** `docs/platform/02-telephony-and-rules.md`, launch gap `dashboard-call-skips-consent-dnd`

## Context

Consent, hours, limits and minutes are checked in different places. The dashboard's Call button skips consent. Nobody's "stop calling me" is stored. The national do-not-disturb check always answers "unknown".

## Decision

1. One function, `callGate`, decides every outgoing call: dashboard, campaign, `/v1`, follow-up, candidate link, Zoho, careers page, and test calls to a phone.
2. It answers **go**, **wait until** a time, or **no** with a reason a person can read.
3. Order of checks: workspace allowed to call; number valid and its country allowed; platform block list; the workspace's opt-out list; consent for this purpose; promotional conditions; calling hours; limits; minutes left.
4. It runs when a call is requested **and again just before dialling**, because an opt-out can arrive in between.
5. **Service calls** need consent or an existing relationship recorded on the contact. **Promotional calls** also need a promotional number registered to that customer, a do-not-disturb result, promotional consent, and 9 am to 9 pm in India. While any one is missing the answer is no.
   An agreement to service calls counts for **7 days** (India days: the 7th day still counts, the 8th does not), for every route and every kind of call, recruitment included (main BRD rulings 20, 21 and 32), because the phone supplier accepts none older. Then the answer is no with `consent_expired`: the dashboard asks once more, an API client may send `"consent": true` with the call, and a follow-up or a connected system is skipped with that reason. Ringing us, or asking on a call to be rung later, starts a new 7 days. The number of days is one server setting (`CONSENT_SERVICE_DAYS`); it changes only when a lawyer confirms.
6. "Stop calling me" is a fixed action in every call, in every language. It saves the number before the call ends, and cancels anything already queued for that person.
7. A test fails if any code path reaches the phone supplier without the gate.
8. A call to a phone for testing goes only to a number the signed-in person has confirmed is theirs. It skips consent, never the rest.

## Rejected

- Checks in each caller: this is how the dashboard came to skip consent.
- A rules engine customers can edit: these are not options.

## Consequences

- One place to change when the law changes, and one place for the lawyer to review.
- Sales calling to cold lists stays closed until the founder decides D-1 and D-2.
