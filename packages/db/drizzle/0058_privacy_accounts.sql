-- ---------------------------------------------------------------------------
-- Privacy and accounts (22 Dec 2026). Adds only: nothing recruitment uses changes.
--
--   organizations.recordings_kept_days   how long a workspace keeps call audio and transcripts. Empty keeps them
--                                        until someone deletes them; nothing is erased until it is set.
--   users.terms_accepted_at / _version   when a person said yes to the Terms and Privacy Policy, and to which
--                                        version of the text. Older accounts have neither.
-- ---------------------------------------------------------------------------

ALTER TABLE "organizations"
  ADD COLUMN "recordings_kept_days" integer,
  ADD CONSTRAINT "organizations_recordings_kept_days_check"
    CHECK ("recordings_kept_days" IS NULL OR "recordings_kept_days" BETWEEN 1 AND 3650);
--> statement-breakpoint

ALTER TABLE "users"
  ADD COLUMN "terms_accepted_at" timestamp with time zone,
  ADD COLUMN "terms_version" text;
