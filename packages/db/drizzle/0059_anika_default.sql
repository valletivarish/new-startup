-- ---------------------------------------------------------------------------
-- Anika becomes the voice new jobs start with (23 Dec 2026, apps/api/src/hiring/voice.ts).
--
-- Her calls use 1.5 minutes a minute. A job with no voice of its own follows the default, so without this
-- every existing job would change voice and cost more without anyone choosing it. Each keeps what it has:
-- its company's default voice, or Kore. No structure changes.
--
-- FORCE RLS is briefly dropped so platform_migrator (owner, no BYPASSRLS) sees every job, as in 0021.
-- ---------------------------------------------------------------------------

ALTER TABLE "jobs" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

UPDATE "jobs" j
SET "voice_persona" = coalesce((SELECT o."default_voice_id" FROM "organizations" o WHERE o."id" = j."organization_id"), 'kore')
WHERE j."voice_persona" IS NULL;
--> statement-breakpoint

ALTER TABLE "jobs" FORCE ROW LEVEL SECURITY;
