-- ---------------------------------------------------------------------------
-- Assistants (R2, 23 Dec 2026): what a draft needs so two people cannot overwrite each other, and who did what.
--
--   agent_versions.revision                 counts saves of a draft; a save made on an old number is refused
--   agent_versions.updated_by_user_id       who saved it last (the name shown in "Changed by ... a moment ago")
--   agent_versions.restored_from_version    set on a version made by "Restore": the version number it copies
--
-- No new table. Who made a version is created_by_user_id and who published it published_by_user_id, as before.
-- The published-version trigger (0007) guards the configuration and identity only, so these columns need nothing from it.
-- ---------------------------------------------------------------------------

ALTER TABLE "agent_versions" ADD COLUMN "revision" integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "agent_versions" ADD COLUMN "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "agent_versions" ADD COLUMN "restored_from_version" integer;
--> statement-breakpoint
ALTER TABLE "agent_versions" ADD CONSTRAINT "agent_versions_revision_check" CHECK ("revision" >= 1);
--> statement-breakpoint
ALTER TABLE "agent_versions" ADD CONSTRAINT "agent_versions_restored_from_check" CHECK ("restored_from_version" IS NULL OR "restored_from_version" >= 1);
