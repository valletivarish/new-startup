-- ---------------------------------------------------------------------------
-- A calendar for any assistant, connection health, email templates (R4, 23 Dec 2026). Adds only.
--
--   calendar_claims    a time an assistant call is booking, held while it writes to the calendar and for a few minutes
--                      after (a calendar can show a new booking late). Two calls choosing one time take turns here,
--                      so one gets it, whichever servers they landed on. Holds no name or number.
--   connection_health  Connected or Needs attention for each connection, set by the daily check; notified_at is
--                      when the owner was told about this stretch of trouble (once).
--   email_templates   the words of an email an assistant can send. Nothing is sent until a mail account exists.
-- ---------------------------------------------------------------------------

CREATE TABLE "calendar_claims" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "calendar_id" text NOT NULL,
  "slot_start" timestamp with time zone NOT NULL,
  "slot_end" timestamp with time zone NOT NULL,
  /* The call (voice session) that holds it. No foreign key: the claim is short-lived and names nobody. */
  "claimed_by" uuid NOT NULL,
  /* Set once the booking is written. */
  "appointment_id" text,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "calendar_claims_span_check" CHECK ("slot_end" > "slot_start")
);
--> statement-breakpoint
CREATE INDEX "calendar_claims_lookup_idx" ON "calendar_claims" ("organization_id", "calendar_id", "slot_end");
--> statement-breakpoint
ALTER TABLE "calendar_claims" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "calendar_claims" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "calendar_claims_tenant_isolation" ON "calendar_claims" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "calendar_claims" TO platform_app;
--> statement-breakpoint

CREATE TABLE "connection_health" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" text NOT NULL CHECK ("kind" IN ('calendar', 'records')),
  "status" text NOT NULL CHECK ("status" IN ('connected', 'needs_attention')),
  /* A plain sentence for the screen. Never a raw error. */
  "reason" text,
  "checked_at" timestamp with time zone DEFAULT now() NOT NULL,
  /* When it last changed from one status to the other. */
  "status_since" timestamp with time zone DEFAULT now() NOT NULL,
  "notified_at" timestamp with time zone,
  PRIMARY KEY ("organization_id", "kind")
);
--> statement-breakpoint
ALTER TABLE "connection_health" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "connection_health" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "connection_health_tenant_isolation" ON "connection_health" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "connection_health" TO platform_app;
--> statement-breakpoint

CREATE TABLE "email_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text NOT NULL CHECK (char_length("name") BETWEEN 1 AND 60),
  "subject" text NOT NULL CHECK (char_length("subject") BETWEEN 1 AND 150),
  "body" text NOT NULL CHECK (char_length("body") BETWEEN 1 AND 2000),
  /* The address the caller gave, or one fixed team address. */
  "send_to" text NOT NULL CHECK ("send_to" IN ('caller_address', 'team_address')),
  "team_address" text CHECK ("team_address" IS NULL OR char_length("team_address") <= 320),
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "email_templates_address_mode_check" CHECK (("send_to" = 'team_address') = ("team_address" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "email_templates_org_name_unique" ON "email_templates" ("organization_id", lower("name"));
--> statement-breakpoint
ALTER TABLE "email_templates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_templates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "email_templates_tenant_isolation" ON "email_templates" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "email_templates" TO platform_app;
