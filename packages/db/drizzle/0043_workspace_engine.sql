-- ---------------------------------------------------------------------------
-- One hiring engine per workspace, and the voice chosen on the job.
--
-- organizations.engine_agent_id  the workspace's one internal hiring agent row. Every job
--     uses it; nobody picks it. Left null here: the API adopts the earliest published
--     hiring agent (or creates one) the first time it is needed, so existing workspaces
--     and their jobs need no data change.
-- organizations.default_voice_id the voice new jobs start with (kore | iapetus); null = kore.
-- jobs.voice_persona             was NOT NULL DEFAULT 'kore'. Now null means "use the
--     workspace default". Existing jobs keep the value they have.
-- ---------------------------------------------------------------------------

ALTER TABLE "organizations" ADD COLUMN "engine_agent_id" uuid REFERENCES "agents"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "default_voice_id" text
  CONSTRAINT "organizations_default_voice_check" CHECK ("default_voice_id" IN ('kore', 'iapetus'));
--> statement-breakpoint
ALTER TABLE "jobs" ALTER COLUMN "voice_persona" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "jobs" ALTER COLUMN "voice_persona" DROP DEFAULT;
