-- ---------------------------------------------------------------------------
-- Call again and "call me later" (22 Dec 2026).
--   organizations.call_again_times   how many more times HRVoice rings a person who did not
--                                    pick up (0 to 3, 2 unless the company changes it)
--   voice_sessions.callback_at       the time a person asked to be called back, when they named one
--   call_requests                    a follow-up is a call request that points at the call it
--                                    follows; one follow-up per ended call, enforced by the index
-- ---------------------------------------------------------------------------

ALTER TABLE "organizations" ADD COLUMN "call_again_times" smallint DEFAULT 2 NOT NULL;
--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_call_again_times_check"
  CHECK ("call_again_times" >= 0 AND "call_again_times" <= 3);
--> statement-breakpoint

ALTER TABLE "voice_sessions" ADD COLUMN "callback_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "voice_sessions" DROP CONSTRAINT "voice_sessions_failure_reason_check";
--> statement-breakpoint
ALTER TABLE "voice_sessions"
  ADD CONSTRAINT "voice_sessions_failure_reason_check"
  CHECK ("failure_reason" IS NULL OR "failure_reason" IN (
    'no_answer', 'busy', 'voicemail', 'line_not_connected',
    'invalid_number', 'carrier_blocked', 'network', 'unknown', 'engine_error',
    'callback_requested'
  ));
--> statement-breakpoint

ALTER TABLE "call_requests" ADD COLUMN "follows_voice_session_id" uuid REFERENCES "voice_sessions"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "call_requests" ADD COLUMN "follow_up_reason" text;
--> statement-breakpoint
-- Calls in the chain since a person or an integration last asked for one (0 = they asked).
ALTER TABLE "call_requests" ADD COLUMN "attempt" smallint DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- Set when a queue job exists for the row; a follow-up days ahead gets its job later (see sweepFollowUps).
ALTER TABLE "call_requests" ADD COLUMN "queued_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "call_requests" ADD CONSTRAINT "call_requests_follow_up_reason_check"
  CHECK ("follow_up_reason" IS NULL OR "follow_up_reason" IN ('callback_requested', 'no_answer', 'busy', 'voicemail', 'network'));
--> statement-breakpoint
CREATE UNIQUE INDEX "call_requests_one_follow_up_idx" ON "call_requests" ("follows_voice_session_id")
  WHERE "follows_voice_session_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "call_requests" DROP CONSTRAINT "call_requests_source_check";
--> statement-breakpoint
ALTER TABLE "call_requests" ADD CONSTRAINT "call_requests_source_check"
  CHECK ("source" IN ('api', 'dashboard', 'link', 'zoho', 'embed', 'follow_up'));
--> statement-breakpoint
ALTER TABLE "call_requests" DROP CONSTRAINT "call_requests_status_check";
--> statement-breakpoint
ALTER TABLE "call_requests" ADD CONSTRAINT "call_requests_status_check"
  CHECK ("status" IN ('queued', 'scheduled', 'placing', 'placed', 'skipped', 'failed', 'cancelled'));
