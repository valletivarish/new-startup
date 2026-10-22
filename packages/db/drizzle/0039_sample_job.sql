-- ---------------------------------------------------------------------------
-- Sample job: a callable demo job that only NEW workspaces get.
--
-- jobs.is_sample marks it. This migration only adds the column (default false)
-- and never inserts or updates a row: existing workspaces are untouched, and
-- the sample is created by the workspace-creation path instead. Reports,
-- usage, /hiring/summary and webhooks leave sample jobs out.
-- ---------------------------------------------------------------------------

ALTER TABLE "jobs" ADD COLUMN "is_sample" boolean NOT NULL DEFAULT false;
