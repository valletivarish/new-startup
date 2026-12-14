-- Four more voices (14 Dec 2026): Indian-accent anika, tara (female), raju, aakash (male).
ALTER TABLE "jobs" DROP CONSTRAINT "jobs_voice_persona_check";
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_voice_persona_check"
  CHECK ("voice_persona" IN ('kore', 'sulafat', 'aoede', 'despina', 'iapetus', 'achird', 'umbriel', 'sadaltager', 'anika', 'tara', 'raju', 'aakash'));
--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT "organizations_default_voice_check";
--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_default_voice_check"
  CHECK ("default_voice_id" IN ('kore', 'sulafat', 'aoede', 'despina', 'iapetus', 'achird', 'umbriel', 'sadaltager', 'anika', 'tara', 'raju', 'aakash'));
