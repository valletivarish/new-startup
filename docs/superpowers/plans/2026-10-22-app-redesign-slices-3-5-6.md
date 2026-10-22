# App redesign, slices 3, 5 and 6 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** One server-side answer to "can this job call?" (slice 3), a callable Sample job so a new workspace hears a screening call in minutes (slice 5), and one "Add people" menu built from a source registry, with a source tag on every person (slice 6).

**Spec:** `docs/superpowers/specs/2026-10-22-app-redesign-design.md` (Founder decisions win). Copy follows `.claude/skills/website-copy/SKILL.md`.

## Global Constraints
- No change to stored candidate/job/call enums, the `/v1` response shapes, SDKs, Zapier or MCP, except where a task below says so.
- Server providers get a viewer context `{ organizationId, userId, permissions }` and filter by it (Founder decision 5).
- Calling number gates real calls only, never job status (Founder decision 1). Existing error code for "no calling number" is reused.
- Sample job: only for NEW workspaces, `jobs.is_sample = true`, excluded from Reports, `/hiring/summary` queues and counts, usage/billing; browser test calls on it capped at 3 per workspace per day (Founder decision 6); one tap deletes it.
- Words: Draft/Active/Closed; Meets all/Needs a look/Doesn't meet; "Add people"; no "agent" on HR screens.
- Every engineer works in its own worktree from `main`, commits only its own files, and runs: web vitest, `pnpm -r typecheck`, `pnpm lint`, API tests (`DOCKER_HOST=unix://$HOME/.docker/run/docker.sock TESTCONTAINERS_RYUK_DISABLED=true pnpm --filter @platform/api test`) and `pnpm --filter @platform/web build` — never building inside the main checkout.

## Review Focus
- A member without `candidates.read` must not learn candidate names through readiness or the sample job.
- An existing workspace must never get a Sample job created by a migration or backfill.
- The readiness gate must not stop an existing Active job's real calls when its number is connected (no regression for live customers).
- A source added later (e.g. "email") must appear in the Add people menu and as a row tag by adding one manifest file + one barrel line, with no other consumer edited — prove it with a test.
- Sample job data never reaches Reports, usage, `/hiring/summary` or webhooks.

---

### Task A (slice 3): Server readiness
**Files:** `apps/api/src/hiring/readiness/*` (new: `readiness.ts`, step providers, controller), registration in the jobs module; `apps/web/features/readiness/use-job-readiness.ts` (swap to the endpoint, same signature); delete the duplicated client readiness definitions it replaces (`components/jobs/setup.ts` `jobReadiness` callers, `components/home/copy.ts` `callGate`, board `testCallsOnly`) only where the endpoint covers them; one `useTelephony()` hook replacing the inline `['telephony-status']` queries.
**Interfaces:** `GET /jobs/:id/readiness` → `{ steps: { id, title, done, blocks: 'test'|'phone'|null, action?: { label, href } }[], nextAction: { label, href } | null, canTestCall: boolean, canCallForReal: boolean }`. Providers: `interface ReadinessStep { id; order; blocks; check(job, ctx): Promise<{ done: boolean; detail?: string }> }` collected via a Nest multi-provider token. Enforce `canCallForReal` when starting real calls (dashboard and `/v1`), reusing the existing error code.
- [ ] Tests first: step ordering, each step's done/blocked state, viewer-context filtering, enforcement on start-calling via dashboard and `/v1`, an Active job with a connected number keeps calling.
- [ ] Implement; web hook swaps to the endpoint with the same return type; delete replaced client definitions.
- [ ] Commit `feat: one server answer to "can this job call?"`.

### Task B (slice 5): Sample job
**Files:** migration `packages/db/drizzle/0039_sample_job.sql` (+ Drizzle schema, schema-drift test): `jobs.is_sample boolean not null default false`; workspace creation path creates the Sample job (title "Sample: Software engineer", the standard must-ask questions, requirements, one sample person) — NEW workspaces only; exclusions in Reports/usage/`/hiring/summary`/webhooks; browser test-call cap 3/day/workspace on the sample job; web: "Sample" tag on its card and a one-tap "Delete the sample job" with confirmation; the job card/Next line for the sample says "Hear a test call".
- [ ] Tests first: new workspace gets exactly one sample; existing workspaces untouched by the migration; exclusions; cap (4th test call in a day refused with a plain message); delete removes job + its people + calls.
- [ ] Implement; commit `feat: a Sample job so a new workspace hears a call in minutes`.

### Task C (slice 6): Sources registry and the Add people menu
**Files:** `apps/web/lib/registry.ts` (`createRegistry<T extends { id: string; order?: number }>()` with duplicate-id guard), `apps/web/features/sources/contract.ts` (`SourceManifest { id, group: 'enter'|'import'|'connect'|'share', label, description, tag, permission?, available(ctx): 'enabled'|'needs-setup'|'hidden' }`), `features/sources/manifests/<one per source>.ts` (typed, CSV/Excel, resumes, careers form, ask-the-candidate link, Zoho Recruit [hidden unless connected], API), `features/sources/panels/*` (lazy, moved from `components/candidates/add-candidates.tsx` — split the two dialogs into one file each), `features/sources/index.ts` barrel; the job People tab's add buttons become one **Add people** menu (each option one line of description); every person row shows a source tag from `candidates.source`; ask-the-candidate link creation UI (the API already exists).
- [ ] Tests first: registry rejects duplicate ids and sorts by order; the OCP test — register a fake "email" source manifest in the test and assert the menu and the row tag render it with no consumer edited; contract test — every manifest resolves a panel; `available()` hides Zoho when not connected.
- [ ] Implement; commit `feat: one Add people menu built from a source registry`.

### Task D: Integration, QA and release (founder)
- [ ] Merge A, B, C; full gate (typecheck, lint, API, web, connectors, `pnpm test:clients`).
- [ ] QA (Haiku): new-workspace walkthrough at 1440 and 390 — sample job → test call → Review; Add people menu; readiness checklist and Next banner.
- [ ] Reviewer (Sonnet): security/isolation on the new endpoints and the exclusions.
- [ ] Deploy VM (migration 0039) then Vercel; push.
