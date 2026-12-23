# ADR-012: One set of agent settings for every use case, with steps stored in the same place

**Status:** PROPOSED, founder to accept
**Date:** 2026-12-22
**Relates to:** ADR-007. Extends the `AgentConfiguration` contract in `apps/api/src/agents/configuration.ts`.

## Context

Agents and unchangeable published versions exist, but the real call script is built from a job. Five of the six "packs" are copies of the recruitment one. There is no workflow builder.

## Decision

1. **One contract.** `AgentConfiguration` grows by optional keys with defaults, so every version already published still loads. No separate schema version and no rewrite of stored rows. New keys: purpose kind (service or promotional), voice and speaking style, closing line, questions (what to ask, answer type, required), results (fields to save, outcomes to choose from), what to do when it cannot answer, call length, and `steps`.
2. **One compiler.** A pure function `compilePlan(version, contact, campaign)` builds the plan the call engine runs. The platform's fixed rules (main BRD section 6) are added last, outside anything a customer can edit. Text from customers, contacts and documents is fenced as information, never instructions.
3. **Starting points are data.** A template is a filled-in configuration plus the words its screens use. Adding a use case is adding a template, not code.
4. **Recruitment keeps its own prompt until the general one is proven equal.** The recruitment script the founder approved on calls is not rewritten as a side effect. A stored-output test fails if it changes.
5. **Two ways to run a conversation, one format:**
   - **Simple** (`steps` empty): the model follows the goal and the questions.
   - **Steps** (R5): code, not the model, decides the next step. The model holds one step at a time and reports what it learned; code checks the answer, follows the matching branch, and hands back the next step.
6. **The list editor and the canvas edit the same `steps`.** The canvas is a second view, so neither can drift.
7. **Results are worked out after the call from the transcript**, on the job queue so a restart cannot lose them. Every field must rest on what the person said, or it stays empty.

## Rejected

- Free prompt box only: no guarantee that an answer is collected, no clean results.
- Canvas first: the largest build, and people who are not technical make better calls from a goal and a few questions. It still ships, in R5.
- Letting the model choose branches freely: a branch then works most of the time, which is not good enough for an order or a booking.

## Consequences

- Each step change costs one extra round trip. R5 must measure it; the target in the main BRD still applies.
- Published versions stay fixed, so a call can always be traced to the exact settings it ran on.
