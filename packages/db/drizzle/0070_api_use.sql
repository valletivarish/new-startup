-- api: shared rate limit, what each key did, and which objects a practice key made (BRD 05 N9, N10, N11, N1)

-- One row per key: the requests it made in the current minute, counted by every server we run (N9).
-- Unlogged: a crash loses at most one minute of counts, and the write is cheaper without the log.
CREATE UNLOGGED TABLE "api_key_rate" (
  "api_key_id" uuid PRIMARY KEY REFERENCES "api_keys"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "window_start" timestamptz NOT NULL,
  "requests" integer NOT NULL
);
--> statement-breakpoint
-- A key's day (Asia/Kolkata): requests, errors, how long the answers took (ten buckets, see api-key-use.ts) and the last route.
CREATE TABLE "api_key_use" (
  "api_key_id" uuid NOT NULL REFERENCES "api_keys"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "requests" integer NOT NULL DEFAULT 0,
  "errors" integer NOT NULL DEFAULT 0,
  "wait_buckets" integer[] NOT NULL DEFAULT '{0,0,0,0,0,0,0,0,0,0}',
  "last_route" text,
  "last_at" timestamptz,
  PRIMARY KEY ("api_key_id", "day")
);
--> statement-breakpoint
CREATE INDEX "api_key_use_org_day_idx" ON "api_key_use" ("organization_id", "day");
--> statement-breakpoint
-- What a practice key (nx_test_) made: a practice key sees only these, a live key none of them. Ids only, no names.
CREATE TABLE "api_practice_objects" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" text NOT NULL CHECK ("kind" IN ('agent', 'contact', 'list', 'campaign')),
  "object_id" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("kind", "object_id")
);
--> statement-breakpoint
CREATE INDEX "api_practice_objects_org_idx" ON "api_practice_objects" ("organization_id", "kind");
--> statement-breakpoint
-- What a caller of POST /v1/calls sent along: spoken or used on this call, and returned unchanged.
ALTER TABLE "call_requests" ADD COLUMN "variables" jsonb;
--> statement-breakpoint
ALTER TABLE "call_requests" ADD COLUMN "metadata" jsonb;
--> statement-breakpoint
ALTER TABLE "api_key_rate" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "api_key_rate" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "api_key_rate_tenant_isolation" ON "api_key_rate" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "api_key_use" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "api_key_use" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "api_key_use_tenant_isolation" ON "api_key_use" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "api_practice_objects" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "api_practice_objects" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "api_practice_objects_tenant_isolation" ON "api_practice_objects" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "api_key_rate" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "api_key_use" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "api_practice_objects" TO platform_app;
