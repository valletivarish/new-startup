-- ---------------------------------------------------------------------------
-- Reviews and downloads (R3, BRD 03 G13, H14 and BRD 04 K11, K13). Adds only.
--
--   call_reviews     what a person marked on a call: flagged, a note, who should look at it, reviewed.
--                    The call's own result never changes here; each step is also in the activity log
--   data_exports     a spreadsheet being prepared or ready. The file is in object storage and goes after 24 hours
--   contact_events   what people did to a contact that no other table keeps: a do-not-call mark taken off
-- ---------------------------------------------------------------------------

CREATE TABLE "call_reviews" (
  "voice_session_id" uuid PRIMARY KEY NOT NULL REFERENCES "voice_sessions"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "flagged" boolean DEFAULT false NOT NULL,
  "note" text CHECK (char_length("note") <= 2000),
  "assignee_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "reviewed_at" timestamp with time zone,
  "reviewed_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "call_reviews_org_idx" ON "call_reviews" ("organization_id", "flagged", "assignee_user_id");
--> statement-breakpoint

CREATE TABLE "data_exports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" text NOT NULL CHECK ("kind" IN ('contacts', 'calls', 'campaign')),
  "status" text DEFAULT 'preparing' NOT NULL CHECK ("status" IN ('preparing', 'ready', 'failed')),
  /* What was asked for: the filter, ids, list or campaign, whether transcripts or recordings were ticked. */
  "request" jsonb DEFAULT '{}'::jsonb NOT NULL CHECK (jsonb_typeof("request") = 'object'),
  "file_name" text NOT NULL CHECK (char_length("file_name") <= 200),
  "rows" integer,
  "object_key" text,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "data_exports_org_created_idx" ON "data_exports" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "data_exports_expires_idx" ON "data_exports" ("expires_at");
--> statement-breakpoint

CREATE TABLE "contact_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id") ON DELETE CASCADE,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "event" text NOT NULL CHECK ("event" IN ('do_not_call_removed'))
);
--> statement-breakpoint
CREATE INDEX "contact_events_contact_idx" ON "contact_events" ("organization_id", "contact_id", "at");
--> statement-breakpoint

ALTER TABLE "call_reviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "call_reviews" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "call_reviews_tenant_isolation" ON "call_reviews" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "data_exports" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "data_exports" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "data_exports_tenant_isolation" ON "data_exports" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "contact_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contact_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contact_events_tenant_isolation" ON "contact_events" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "call_reviews" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "data_exports" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "contact_events" TO platform_app;
