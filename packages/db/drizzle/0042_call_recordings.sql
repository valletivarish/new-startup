-- ---------------------------------------------------------------------------
-- Own-loop call recordings.
--
-- apps/voice mixes both sides of an own-loop call, encodes it and uploads it when the call
-- ends; the API stores the audio in object storage (local disk in dev, a GCS bucket in
-- production) and keeps only where it is here. The row already belongs to one organization
-- (voice_sessions is tenant-scoped), so the recording is reachable only through it.
--
--   recording_key           object key inside the organization's namespace; NULL = no recording
--   recording_content_type  e.g. audio/mpeg
--   recording_bytes         size, for a quick "is there audio" without touching storage
-- ---------------------------------------------------------------------------

ALTER TABLE "voice_sessions" ADD COLUMN "recording_key" text;
--> statement-breakpoint
ALTER TABLE "voice_sessions" ADD COLUMN "recording_content_type" text;
--> statement-breakpoint
ALTER TABLE "voice_sessions" ADD COLUMN "recording_bytes" integer;
