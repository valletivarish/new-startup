-- ---------------------------------------------------------------------------
-- AI guardrails (docs/security/ai-guardrails.md).
--
-- jobs.purpose_check   result of the "is this a real hiring role" check run when
--                      a job is saved or set Active. 'flagged' jobs cannot place
--                      real candidate calls. Null = not checked (allowed).
-- ---------------------------------------------------------------------------

ALTER TABLE "jobs" ADD COLUMN "purpose_check" text CHECK ("purpose_check" IN ('ok', 'flagged'));
