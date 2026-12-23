-- ---------------------------------------------------------------------------
-- Lines and events (R4, 23 Dec 2026). Adds only. BRD 04 F5, F6, F7; 05 J2, N5, N7, N8.
--
--   number_rules                  what a calling number does by day and time, by caller list, and otherwise (F5)
--   call_handovers                one row per attempt to pass a live call to a person (F6)
--   webhook_delivery_attempts     every try of a delivery: time, code, a short part of the reply, the error (N7)
--   webhook_deliveries.once_key   one delivery of a thing per endpoint, however often it is emitted (J2)
--   webhook_endpoints             paused after the fifth failed delivery in a row (N8)
-- ---------------------------------------------------------------------------

CREATE TABLE "number_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "calling_number_id" uuid NOT NULL REFERENCES "calling_numbers"("id") ON DELETE CASCADE,
  /* First match wins: lowest position first. */
  "position" integer NOT NULL CHECK ("position" >= 0),
  /* 0 Sunday to 6 Saturday; null = every day. A window that crosses midnight belongs to the day it starts on. */
  "days" smallint[] CHECK ("days" <@ ARRAY[0,1,2,3,4,5,6]::smallint[] AND cardinality("days") > 0),
  /* Minutes after midnight; to is not included. Both null = all day. from > to crosses midnight. */
  "from_minute" smallint CHECK ("from_minute" BETWEEN 0 AND 1439),
  "to_minute" smallint CHECK ("to_minute" BETWEEN 1 AND 1440),
  /* IANA name; null = the workspace's (India time). */
  "time_zone" text CHECK (char_length("time_zone") <= 64),
  /* The caller must be on this list; the rule goes with the list. */
  "list_id" uuid REFERENCES "contact_lists"("id") ON DELETE CASCADE,
  "action" text NOT NULL CHECK ("action" IN ('assistant', 'person')),
  "agent_id" uuid REFERENCES "agents"("id") ON DELETE CASCADE,
  "person_number" text CHECK ("person_number" ~ '^\+[1-9][0-9]{7,14}$'),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "number_rules_window_whole" CHECK (("from_minute" IS NULL) = ("to_minute" IS NULL)),
  CONSTRAINT "number_rules_window_not_empty" CHECK ("from_minute" IS NULL OR "from_minute" <> "to_minute"),
  CONSTRAINT "number_rules_action_target" CHECK (
    ("action" = 'assistant' AND "agent_id" IS NOT NULL AND "person_number" IS NULL)
    OR ("action" = 'person' AND "person_number" IS NOT NULL AND "agent_id" IS NULL))
);
--> statement-breakpoint
CREATE INDEX "number_rules_number_idx" ON "number_rules" ("organization_id", "calling_number_id", "position");
--> statement-breakpoint

CREATE TABLE "call_handovers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "voice_session_id" uuid NOT NULL REFERENCES "voice_sessions"("id") ON DELETE CASCADE,
  "mode" text NOT NULL CHECK ("mode" IN ('straight', 'introduced')),
  /* The team member's number the call was passed to, never the caller's. */
  "to_number" text NOT NULL CHECK ("to_number" ~ '^\+[1-9][0-9]{7,14}$'),
  "status" text DEFAULT 'ringing' NOT NULL CHECK ("status" IN ('ringing', 'connected', 'busy', 'no_answer', 'failed')),
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ended_at" timestamp with time zone
);
--> statement-breakpoint
-- One hand-over at a time on a call: a second request while one rings, or after it connected, cannot be inserted.
CREATE UNIQUE INDEX "call_handovers_one_open" ON "call_handovers" ("voice_session_id") WHERE "status" IN ('ringing', 'connected');
--> statement-breakpoint
CREATE INDEX "call_handovers_org_idx" ON "call_handovers" ("organization_id", "started_at");
--> statement-breakpoint

CREATE TABLE "webhook_delivery_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "delivery_id" uuid NOT NULL REFERENCES "webhook_deliveries"("id") ON DELETE CASCADE,
  "attempt" integer NOT NULL CHECK ("attempt" >= 1),
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  "status_code" integer,
  /* The first part of the reply, cut short. */
  "reply" text CHECK (char_length("reply") <= 300),
  "error" text CHECK (char_length("error") <= 500)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_delivery_attempts_unique" ON "webhook_delivery_attempts" ("delivery_id", "attempt");
--> statement-breakpoint
CREATE INDEX "webhook_delivery_attempts_org_idx" ON "webhook_delivery_attempts" ("organization_id", "delivery_id");
--> statement-breakpoint

ALTER TABLE "webhook_deliveries" ADD COLUMN "once_key" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_once_unique" ON "webhook_deliveries" ("endpoint_id", "once_key") WHERE "once_key" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "paused_at" timestamp with time zone;
--> statement-breakpoint
/* Made with a practice key: it gets only practice events and is seen only by practice keys (05 N11). */
ALTER TABLE "webhook_endpoints" ADD COLUMN "is_test" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "failed_in_a_row" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint

ALTER TABLE "number_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "number_rules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "number_rules_tenant_isolation" ON "number_rules" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "call_handovers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "call_handovers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "call_handovers_tenant_isolation" ON "call_handovers" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "webhook_delivery_attempts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "webhook_delivery_attempts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "webhook_delivery_attempts_tenant_isolation" ON "webhook_delivery_attempts" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "number_rules" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "call_handovers" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "webhook_delivery_attempts" TO platform_app;
