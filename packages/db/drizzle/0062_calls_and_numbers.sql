-- ---------------------------------------------------------------------------
-- Calls, practice, limits and numbers (23 Dec 2026). R2, the calls builder (docs/platform/build-r2.md).
--
--   calling_numbers          numbers our team adds, assigns to a workspace (and an assistant) or releases,
--                            without a code release. With none in the shared pool the environment's numbers are used
--   practice_chat_days       how many typed practice replies a workspace used each day (nothing of the chat is kept)
--   voice_sessions.free_seconds   the part of a browser practice call that fell inside the first free minutes
--   incoming_call_org        also finds a company through an assigned calling number
-- ---------------------------------------------------------------------------

CREATE TABLE "calling_numbers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  -- Digits only, country code first (the same form as inbound_numbers).
  "number" text NOT NULL CHECK ("number" ~ '^[1-9][0-9]{7,14}$'),
  "provider" text NOT NULL CHECK ("provider" IN ('plivo', 'exotel')),
  "label" text DEFAULT '' NOT NULL CHECK (char_length("label") <= 100),
  "status" text DEFAULT 'active' NOT NULL CHECK ("status" IN ('active', 'released')),
  -- Null: in the shared pool our calls go out from. A workspace's number rings that workspace.
  "organization_id" uuid REFERENCES "organizations"("id") ON DELETE SET NULL,
  -- Which assistant answers. An assistant of the workspace in organization_id (the service checks it: deleting the
  -- workspace sets both back to null, one after the other, so no constraint can tie them).
  "agent_id" uuid REFERENCES "agents"("id") ON DELETE SET NULL,
  "released_at" timestamp with time zone,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "calling_numbers_number_unique" UNIQUE ("number"),
  CONSTRAINT "calling_numbers_released_unassigned" CHECK ("status" = 'active' OR ("organization_id" IS NULL AND "agent_id" IS NULL))
);
--> statement-breakpoint
CREATE INDEX "calling_numbers_org_idx" ON "calling_numbers" ("organization_id") WHERE "organization_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "calling_numbers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "calling_numbers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A workspace sees the number that rings it ("your calling number"), never another's.
CREATE POLICY "calling_numbers_tenant_read" ON "calling_numbers" FOR SELECT
  USING ("organization_id" = current_org_id());
--> statement-breakpoint
CREATE POLICY "calling_numbers_admin" ON "calling_numbers" FOR ALL
  USING (is_platform_admin()) WITH CHECK (is_platform_admin());
--> statement-breakpoint
-- The two narrow doors below: one number by its digits (an incoming call), and the pool (the dial).
CREATE POLICY "calling_numbers_number_lookup" ON "calling_numbers" FOR SELECT
  USING ("number" = NULLIF(current_setting('app.lookup_inbound_number', true), ''));
--> statement-breakpoint
CREATE POLICY "calling_numbers_pool" ON "calling_numbers" FOR SELECT
  USING (coalesce(current_setting('app.number_pool', true), '') = 'on');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "calling_numbers" TO platform_app;
--> statement-breakpoint

-- Numbers a call can go out from: active and in no workspace's hands. A number assigned to a workspace rings that
-- workspace and is not lent to anyone else's calls (a callback would reach the wrong company).
CREATE FUNCTION calling_number_pool() RETURNS TABLE (pool_number text, pool_provider text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM set_config('app.number_pool', 'on', true);
  RETURN QUERY
    SELECT n.number, n.provider FROM calling_numbers n
    WHERE n.status = 'active' AND n.organization_id IS NULL ORDER BY n.created_at, n.number;
  PERFORM set_config('app.number_pool', '', true);
END;
$$;
--> statement-breakpoint
ALTER FUNCTION calling_number_pool() OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION calling_number_pool() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION calling_number_pool() TO platform_app;
--> statement-breakpoint

-- One number rung: ours and in use (with its workspace and assistant, if any), ours and released, or not in the table.
CREATE FUNCTION calling_number_lookup(p_number text)
RETURNS TABLE (number_status text, number_org uuid, number_agent uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM set_config('app.lookup_inbound_number', p_number, true);
  RETURN QUERY SELECT n.status, n.organization_id, n.agent_id FROM calling_numbers n WHERE n.number = p_number;
  PERFORM set_config('app.lookup_inbound_number', '', true);
END;
$$;
--> statement-breakpoint
ALTER FUNCTION calling_number_lookup(text) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION calling_number_lookup(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION calling_number_lookup(text) TO platform_app;
--> statement-breakpoint

-- How a number is doing: calls placed from it in a period and how many hit a line fault. Calls are readable across
-- companies only while this function runs, and only counted.
CREATE POLICY "voice_sessions_number_health" ON "voice_sessions" FOR SELECT
  USING (coalesce(current_setting('app.number_health', true), '') = 'on');
--> statement-breakpoint
CREATE FUNCTION calling_number_health(p_number text, p_since timestamp with time zone)
RETURNS TABLE (health_calls integer, health_connected integer, health_trouble integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM set_config('app.number_health', 'on', true);
  RETURN QUERY
    SELECT count(*)::integer,
           (count(*) FILTER (WHERE v.failure_reason IS NULL OR v.failure_reason = 'callback_requested'))::integer,
           (count(*) FILTER (WHERE v.failure_reason IN ('carrier_blocked', 'network', 'engine_error', 'line_not_connected')))::integer
    FROM voice_sessions v
    WHERE NOT v.is_test AND v.started_at >= p_since
      AND regexp_replace(coalesce(v.provision_snapshot->>'callerNumber', ''), '[^0-9]', '', 'g') = p_number;
  PERFORM set_config('app.number_health', '', true);
END;
$$;
--> statement-breakpoint
ALTER FUNCTION calling_number_health(text, timestamp with time zone) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION calling_number_health(text, timestamp with time zone) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION calling_number_health(text, timestamp with time zone) TO platform_app;
--> statement-breakpoint

-- An assigned calling number rings its workspace, the way an inbound_numbers row does.
CREATE OR REPLACE FUNCTION incoming_call_org(p_to text, p_forwarded_from text, p_allow_unproven boolean DEFAULT false)
RETURNS TABLE (organization_id uuid, company_phone text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
BEGIN
  PERFORM set_config('app.lookup_inbound_number', p_to, true);
  SELECT n.organization_id INTO v_org FROM inbound_numbers n WHERE n.number = p_to;
  IF v_org IS NULL THEN
    SELECT c.organization_id INTO v_org FROM calling_numbers c WHERE c.number = p_to AND c.status = 'active';
  END IF;
  PERFORM set_config('app.lookup_inbound_number', '', true);
  IF v_org IS NULL THEN
    SELECT o.id INTO v_org FROM organizations o
    WHERE o.company_phone IS NOT NULL AND o.company_phone IN (p_to, NULLIF(p_forwarded_from, ''))
      AND (p_allow_unproven OR o.company_phone_verified_at IS NOT NULL)
    LIMIT 1;
  END IF;
  IF v_org IS NOT NULL THEN
    RETURN QUERY SELECT o.id, o.company_phone FROM organizations o WHERE o.id = v_org;
  END IF;
END;
$$;
--> statement-breakpoint

CREATE TABLE "practice_chat_days" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "replies" integer DEFAULT 0 NOT NULL CHECK ("replies" >= 0),
  PRIMARY KEY ("organization_id", "day")
);
--> statement-breakpoint
ALTER TABLE "practice_chat_days" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "practice_chat_days" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "practice_chat_days_tenant_isolation" ON "practice_chat_days" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "practice_chat_days" TO platform_app;
--> statement-breakpoint

ALTER TABLE "voice_sessions" ADD COLUMN "free_seconds" integer CHECK ("free_seconds" >= 0);
