-- ---------------------------------------------------------------------------
-- Calls about any subject (22 Dec 2026). ADR-011 and ADR-013. Adds only: nothing recruitment uses changes.
--
--   contacts                  one row per person per company; phone is E.164 and unique in the company
--   contact_consents          append-only: agreed (or took it back), for service or promotional calls
--   suppressions              numbers this company must not call ("stop calling me"), checked before every dial
--   platform_blocked_numbers  numbers no company may call from our lines; platform admins only
--   candidates.contact_id     the person behind a candidate, filled when a candidate is saved or called
--   voice_sessions            which contact a call was for, its one outcome and the fields saved from it
--                             (the agent and its version are already on agent_sessions)
--   call_requests             may now be for an agent and a contact instead of a job and a candidate
--   organizations.calls_blocked_at   set by a platform admin: this company places no calls
-- ---------------------------------------------------------------------------

CREATE TABLE "contacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text DEFAULT '' NOT NULL CHECK (char_length("name") <= 200),
  "phone" text NOT NULL CHECK ("phone" ~ '^\+[1-9][0-9]{7,14}$'),
  "email" text CHECK (char_length("email") <= 320),
  "language" text CHECK (char_length("language") <= 10),
  "time_zone" text CHECK (char_length("time_zone") <= 64),
  "external_id" text CHECK (char_length("external_id") <= 200),
  "fields" jsonb DEFAULT '{}'::jsonb NOT NULL CHECK (jsonb_typeof("fields") = 'object'),
  "tags" text[] DEFAULT '{}' NOT NULL,
  "source" text DEFAULT 'manual' NOT NULL CHECK ("source" IN ('manual', 'csv', 'api', 'recruitment', 'incoming_call')),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_org_phone_unique" ON "contacts" ("organization_id", "phone");
--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_org_external_unique" ON "contacts" ("organization_id", "external_id") WHERE "external_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "contacts_org_created_idx" ON "contacts" ("organization_id", "created_at");
--> statement-breakpoint

CREATE TABLE "contact_consents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id") ON DELETE CASCADE,
  "purpose" text NOT NULL CHECK ("purpose" IN ('service', 'promotional')),
  "granted" boolean NOT NULL,
  "source" text NOT NULL CHECK ("source" IN ('contact', 'customer', 'import', 'api', 'call')),
  "wording" text CHECK (char_length("wording") <= 2000),
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "contact_consents_latest_idx" ON "contact_consents" ("organization_id", "contact_id", "purpose", "created_at");
--> statement-breakpoint

CREATE TABLE "suppressions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "phone" text NOT NULL CHECK ("phone" ~ '^\+[1-9][0-9]{7,14}$'),
  "source" text NOT NULL CHECK ("source" IN ('asked_on_call', 'added_by_team', 'import', 'api')),
  "voice_session_id" uuid REFERENCES "voice_sessions"("id") ON DELETE SET NULL,
  "note" text CHECK (char_length("note") <= 500),
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "suppressions_org_phone_unique" ON "suppressions" ("organization_id", "phone");
--> statement-breakpoint
CREATE INDEX "suppressions_org_created_idx" ON "suppressions" ("organization_id", "created_at");
--> statement-breakpoint

ALTER TABLE "contacts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contacts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contacts_tenant_isolation" ON "contacts" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "contact_consents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contact_consents" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contact_consents_tenant_isolation" ON "contact_consents" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "suppressions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "suppressions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "suppressions_tenant_isolation" ON "suppressions" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "contacts" TO platform_app;
--> statement-breakpoint
-- Append-only: consent is taken back with a new row, never by changing an old one.
GRANT SELECT, INSERT, DELETE ON "contact_consents" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "suppressions" TO platform_app;
--> statement-breakpoint

-- No organization_id: it applies to every company, and only platform admins write to it (is_platform_admin()).
CREATE TABLE "platform_blocked_numbers" (
  "phone" text PRIMARY KEY NOT NULL CHECK ("phone" ~ '^\+[1-9][0-9]{7,14}$'),
  "reason" text NOT NULL CHECK (char_length("reason") BETWEEN 1 AND 500),
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_blocked_numbers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "platform_blocked_numbers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "platform_blocked_numbers_read" ON "platform_blocked_numbers" FOR SELECT USING (true);
--> statement-breakpoint
CREATE POLICY "platform_blocked_numbers_admin_insert" ON "platform_blocked_numbers" FOR INSERT WITH CHECK (is_platform_admin());
--> statement-breakpoint
CREATE POLICY "platform_blocked_numbers_admin_delete" ON "platform_blocked_numbers" FOR DELETE USING (is_platform_admin());
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "platform_blocked_numbers" TO platform_app;
--> statement-breakpoint

ALTER TABLE "organizations" ADD COLUMN "calls_blocked_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "calls_blocked_reason" text;
--> statement-breakpoint

ALTER TABLE "candidates" ADD COLUMN "contact_id" uuid REFERENCES "contacts"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX "candidates_contact_idx" ON "candidates" ("contact_id") WHERE "contact_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "voice_sessions" ADD COLUMN "contact_id" uuid REFERENCES "contacts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "voice_sessions" ADD COLUMN "outcome" text CHECK (char_length("outcome") <= 64);
--> statement-breakpoint
ALTER TABLE "voice_sessions" ADD COLUMN "results" jsonb;
--> statement-breakpoint
CREATE INDEX "voice_sessions_contact_idx" ON "voice_sessions" ("contact_id", "started_at" DESC) WHERE "contact_id" IS NOT NULL;
--> statement-breakpoint

ALTER TABLE "call_requests" ALTER COLUMN "job_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "call_requests" ALTER COLUMN "candidate_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "call_requests" ADD COLUMN "agent_id" uuid REFERENCES "agents"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "call_requests" ADD COLUMN "contact_id" uuid REFERENCES "contacts"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "call_requests" ADD COLUMN "purpose" text DEFAULT 'service' NOT NULL CHECK ("purpose" IN ('service', 'promotional'));
--> statement-breakpoint
ALTER TABLE "call_requests" ADD CONSTRAINT "call_requests_target_check"
  CHECK (("job_id" IS NOT NULL AND "candidate_id" IS NOT NULL) OR ("agent_id" IS NOT NULL AND "contact_id" IS NOT NULL));
--> statement-breakpoint
CREATE INDEX "call_requests_org_contact_idx" ON "call_requests" ("organization_id", "contact_id") WHERE "contact_id" IS NOT NULL;
