-- ---------------------------------------------------------------------------
-- Eight voices instead of two, and a speaking style per job (14 Dec 2026).
--
-- jobs.voice_persona / organizations.default_voice_id  any of the 8 Google Chirp 3 HD voices
--     HRVoice offers: female kore, sulafat, aoede, despina; male iapetus, achird, umbriel, sadaltager.
-- jobs.voice_style  warm | professional | upbeat; null = warm. Sets the tone of the voice and the script.
-- ---------------------------------------------------------------------------

ALTER TABLE "jobs" DROP CONSTRAINT "jobs_voice_persona_check";
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_voice_persona_check"
  CHECK ("voice_persona" IN ('kore', 'sulafat', 'aoede', 'despina', 'iapetus', 'achird', 'umbriel', 'sadaltager'));
--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT "organizations_default_voice_check";
--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_default_voice_check"
  CHECK ("default_voice_id" IN ('kore', 'sulafat', 'aoede', 'despina', 'iapetus', 'achird', 'umbriel', 'sadaltager'));
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "voice_style" text
  CONSTRAINT "jobs_voice_style_check" CHECK ("voice_style" IN ('warm', 'professional', 'upbeat'));
