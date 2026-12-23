# ADR-011: Contacts, campaigns and results as general objects, added beside recruitment

**Status:** PROPOSED, founder to accept
**Date:** 2026-12-22
**Relates to:** ADR-003 (tenant isolation), ADR-007 (agent runtime). Supersedes nothing; it extends `04_DATABASE_API_SPEC.md`.
**Evidence:** `docs/platform/05-architecture.md`, `docs/platform/04a-features-core.md`

## Context

The call engine runs any plan it is given. The data around it is shaped for recruitment: a person is a `candidate` tied to one job, a batch of calls is a `job`, and an answer is a screening answer. About a hundred files, `/v1` and the SDKs depend on those tables.

## Decision

1. **Add, never rename.** `jobs` and `candidates` stay as they are. New tables sit beside them. Every migration only adds tables, nullable columns, or loosens a constraint, so a release can be undone by switching its code off.
2. **New tables**, each with `organization_id` and row-level security enabled and forced in the same migration:
   - `contacts`: one row per person per workspace, unique on (workspace, phone in E.164). Name, email, language, time zone, custom field values, tags, outside id.
   - `contact_fields`: the workspace's own fields (text, number, date, yes/no, choice).
   - `contact_lists`, `contact_list_members`.
   - `contact_consents`: append-only. Purpose (service or promotional), given or withdrawn, source, wording, time.
   - `suppressions`: numbers a workspace must not call, with source and the call it came from.
   - `campaigns`, `campaign_contacts`: who is called, by which agent version, when, how often, and where each person stands.
3. **The call stays `voice_sessions`.** It gains nullable `agent_id`, `contact_id`, `campaign_id`, `direction`, `outcome`, `results`. Recordings, costs, minutes and webhooks already hang off this row.
4. **`call_requests` stays the only queue for outgoing calls.** `job_id` and `candidate_id` become nullable and `agent_id`, `contact_id`, `campaign_id`, `purpose` are added. A check requires either a job and a candidate, or an agent and a contact.
5. **Candidates link to contacts** through a nullable `candidates.contact_id`, filled for existing rows and on every new one. The person's history then spans jobs and campaigns.
6. **A job is not turned into a campaign.** Recruitment keeps its board. Both reach the same queue and the same gate (ADR-013).

## Rejected

- Renaming `jobs` and `candidates`: one bad migration breaks the only working product and gains nothing.
- A new `calls` table: moves recordings, money and webhooks for no customer benefit.
- One table set per use case: the founder ruled this out, and it multiplies every later feature.
- One opt-out list shared by all customers: a person who refuses one company's calls would silently miss another company's interview call. Opt-out is per workspace. A platform block list, managed by our admins, covers abuse and complaints about our numbers.

## Consequences

- Two shapes of person exist for a while. Screens for recruitment read candidates; everything else reads contacts.
- Deleting a person must clear both. One erase function does it (Q14).
- Every new table joins the isolation test, which fails when a table lacks forced row-level security.
