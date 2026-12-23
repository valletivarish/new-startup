-- ---------------------------------------------------------------------------
-- Campaigns (R3, BRD 03 section H). Adds only: single calls, hiring and follow-ups are unchanged.
--
--   campaigns            one assistant calling the people in some lists, inside hours, limits and a budget
--   campaign_lists       which lists it calls, and which it leaves out
--   campaign_people      one row per person, taken when it starts: where they stand and when they are next
--   campaign_history     every change of state or setting, who made it (null: the system). Append only
--   call_requests, voice_sessions   which campaign a call belongs to. A campaign places calls only through
--                        call_requests, so it passes the one gate like every other call (ADR-013)
--   campaigns_running()  the narrow door the runner uses to find work across companies: ids, nothing else
--   campaigns.*          permissions, given wherever the matching old one is held (BRD 03 section 4.8)
-- ---------------------------------------------------------------------------

CREATE TABLE "campaigns" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text NOT NULL CHECK (char_length("name") BETWEEN 1 AND 100),
  "agent_id" uuid REFERENCES "agents"("id") ON DELETE SET NULL,
  /* The published version every call uses; taken at Start. */
  "agent_version_id" uuid REFERENCES "agent_versions"("id") ON DELETE SET NULL,
  "purpose" text DEFAULT 'service' NOT NULL CHECK ("purpose" IN ('service', 'promotional')),
  "state" text DEFAULT 'draft' NOT NULL CHECK ("state" IN ('draft', 'scheduled', 'running', 'paused', 'finished', 'cancelled')),
  /* Why the system paused it; null when a person did. */
  "pause_reason" text CHECK ("pause_reason" IN ('out_of_minutes', 'budget_reached', 'assistant_unavailable', 'workspace_suspended', 'line_disconnected', 'system_errors', 'checks_failed')),
  /* Goes up with every change of state or setting, the system's included: an action must name the one it saw. */
  "revision" integer DEFAULT 1 NOT NULL CHECK ("revision" >= 1),
  "changed_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL,
  /* Null while a draft: start when told to. */
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  /* 0 Sunday to 6 Saturday; hours are whole, end not included. They narrow the company's hours, never widen them. */
  "days" smallint[] DEFAULT '{0,1,2,3,4,5,6}' NOT NULL CHECK ("days" <@ '{0,1,2,3,4,5,6}'::smallint[] AND cardinality("days") BETWEEN 1 AND 7),
  "start_hour" smallint CHECK ("start_hour" BETWEEN 0 AND 23),
  "end_hour" smallint CHECK ("end_hour" BETWEEN 1 AND 24),
  "calls_at_once" smallint DEFAULT 2 NOT NULL CHECK ("calls_at_once" >= 1),
  "calls_per_day" integer CHECK ("calls_per_day" >= 1),
  "extra_tries" smallint DEFAULT 2 NOT NULL CHECK ("extra_tries" BETWEEN 0 AND 3),
  "budget_minutes" integer CHECK ("budget_minutes" BETWEEN 1 AND 100000),
  /* What the assistant may use in every call of this campaign: { offer: "..." }, at most 20 (checked by the API). */
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL CHECK (jsonb_typeof("details") = 'object'),
  "calling_number_id" uuid REFERENCES "calling_numbers"("id") ON DELETE SET NULL,
  /* The practice line only: nobody's phone rings (switch T9, and workspaces with no calling line). */
  "is_test" boolean DEFAULT false NOT NULL,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "started_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  /* Free slots go first to the campaign served longest ago. */
  "last_served_at" timestamp with time zone,
  "system_errors_in_row" smallint DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "campaigns_hours_check" CHECK (("start_hour" IS NULL) = ("end_hour" IS NULL) AND ("start_hour" IS NULL OR "start_hour" < "end_hour")),
  CONSTRAINT "campaigns_dates_check" CHECK ("ends_at" IS NULL OR "starts_at" IS NULL OR "ends_at" > "starts_at")
);
--> statement-breakpoint
CREATE INDEX "campaigns_org_created_idx" ON "campaigns" ("organization_id", "created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX "campaigns_working_idx" ON "campaigns" ("state", "starts_at") WHERE "state" IN ('scheduled', 'running');
--> statement-breakpoint

CREATE TABLE "campaign_lists" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "campaign_id" uuid NOT NULL REFERENCES "campaigns"("id") ON DELETE CASCADE,
  "list_id" uuid NOT NULL REFERENCES "contact_lists"("id") ON DELETE CASCADE,
  "leave_out" boolean DEFAULT false NOT NULL,
  PRIMARY KEY ("campaign_id", "list_id")
);
--> statement-breakpoint
CREATE INDEX "campaign_lists_list_idx" ON "campaign_lists" ("list_id");
--> statement-breakpoint

CREATE TABLE "campaign_people" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "campaign_id" uuid NOT NULL REFERENCES "campaigns"("id") ON DELETE CASCADE,
  /* Null once the person was deleted: the row stays so the totals still add up, with nothing that names them. */
  "contact_id" uuid REFERENCES "contacts"("id") ON DELETE SET NULL,
  /* Oldest first: the order they are called in. */
  "position" integer NOT NULL,
  /* waiting, calling, retry (a time is set), done (answered), no_connect, skipped. The six counts add up to the people. */
  "state" text DEFAULT 'waiting' NOT NULL CHECK ("state" IN ('waiting', 'calling', 'retry', 'done', 'no_connect', 'skipped')),
  /* Why skipped or not connected: a gate or preview reason, a failure reason, 'cancelled', 'end_date', 'deleted'. */
  "reason" text CHECK (char_length("reason") <= 40),
  "tries" smallint DEFAULT 0 NOT NULL,
  /* Extra tries given by hand with Retry, on top of the campaign's own. */
  "extra" smallint DEFAULT 0 NOT NULL,
  "callbacks" smallint DEFAULT 0 NOT NULL,
  "next_at" timestamp with time zone,
  "last_voice_session_id" uuid REFERENCES "voice_sessions"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_people_once_unique" ON "campaign_people" ("campaign_id", "contact_id");
--> statement-breakpoint
CREATE INDEX "campaign_people_next_idx" ON "campaign_people" ("campaign_id", "state", "next_at", "position");
--> statement-breakpoint
CREATE INDEX "campaign_people_contact_idx" ON "campaign_people" ("organization_id", "contact_id") WHERE "contact_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE "campaign_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "campaign_id" uuid NOT NULL REFERENCES "campaigns"("id") ON DELETE CASCADE,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  /* Null: the system. */
  "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "by_system" boolean DEFAULT false NOT NULL,
  /* created, started, scheduled, unscheduled, paused, resumed, cancelled, finished, retry_requested, setting */
  "event" text NOT NULL CHECK (char_length("event") <= 40),
  "field" text CHECK (char_length("field") <= 40),
  "old_value" text CHECK (char_length("old_value") <= 500),
  "new_value" text CHECK (char_length("new_value") <= 500),
  "reason" text CHECK (char_length("reason") <= 200)
);
--> statement-breakpoint
CREATE INDEX "campaign_history_campaign_idx" ON "campaign_history" ("campaign_id", "at");
--> statement-breakpoint

ALTER TABLE "call_requests" ADD COLUMN "campaign_id" uuid REFERENCES "campaigns"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "call_requests" ADD COLUMN "campaign_person_id" uuid REFERENCES "campaign_people"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- One request in flight for a person of a campaign, whatever the runner does twice.
CREATE UNIQUE INDEX "call_requests_campaign_person_live_idx" ON "call_requests" ("campaign_person_id")
  WHERE "campaign_person_id" IS NOT NULL AND "status" IN ('queued', 'scheduled', 'placing');
--> statement-breakpoint
ALTER TABLE "call_requests" DROP CONSTRAINT "call_requests_source_check";
--> statement-breakpoint
ALTER TABLE "call_requests" ADD CONSTRAINT "call_requests_source_check"
  CHECK ("source" IN ('api', 'dashboard', 'link', 'zoho', 'embed', 'follow_up', 'campaign'));
--> statement-breakpoint
ALTER TABLE "voice_sessions" ADD COLUMN "campaign_id" uuid REFERENCES "campaigns"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX "voice_sessions_campaign_idx" ON "voice_sessions" ("campaign_id", "started_at" DESC) WHERE "campaign_id" IS NOT NULL;
--> statement-breakpoint

ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "campaigns" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "campaigns_tenant_isolation" ON "campaigns" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
CREATE POLICY "campaigns_runner" ON "campaigns" FOR SELECT
  USING (coalesce(current_setting('app.campaign_runner', true), '') = 'on');
--> statement-breakpoint
ALTER TABLE "campaign_lists" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "campaign_lists" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "campaign_lists_tenant_isolation" ON "campaign_lists" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "campaign_people" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "campaign_people" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "campaign_people_tenant_isolation" ON "campaign_people" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "campaign_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "campaign_history" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "campaign_history_tenant_isolation" ON "campaign_history" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "campaigns" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "campaign_lists" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "campaign_people" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "campaign_history" TO platform_app;
--> statement-breakpoint

CREATE FUNCTION campaigns_running(p_now timestamp with time zone)
RETURNS TABLE (running_org uuid, running_campaign uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM set_config('app.campaign_runner', 'on', true);
  RETURN QUERY
    SELECT c.organization_id, c.id FROM campaigns c
    WHERE c.state = 'running' OR (c.state = 'scheduled' AND c.starts_at <= p_now)
    ORDER BY c.last_served_at NULLS FIRST, c.started_at, c.id;
  PERFORM set_config('app.campaign_runner', '', true);
END;
$$;
--> statement-breakpoint
ALTER FUNCTION campaigns_running(timestamp with time zone) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION campaigns_running(timestamp with time zone) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION campaigns_running(timestamp with time zone) TO platform_app;
--> statement-breakpoint

INSERT INTO "permissions" ("key", "resource", "action", "description", "is_sensitive") VALUES
  ('campaigns.read', 'campaigns', 'read', 'read on campaigns', false),
  ('campaigns.create', 'campaigns', 'create', 'create on campaigns', false),
  ('campaigns.update', 'campaigns', 'update', 'update on campaigns', false),
  ('campaigns.run', 'campaigns', 'run', 'run on campaigns', false)
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT rp."role_id", np."id"
FROM "role_permissions" rp
JOIN "permissions" op ON op."id" = rp."permission_id"
JOIN "permissions" np ON np."key" = CASE op."key"
  WHEN 'jobs.read' THEN 'campaigns.read'
  WHEN 'jobs.create' THEN 'campaigns.create'
  WHEN 'jobs.update' THEN 'campaigns.update'
  WHEN 'calls.initiate' THEN 'campaigns.run'
END
WHERE op."key" IN ('jobs.read', 'jobs.create', 'jobs.update', 'calls.initiate')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
