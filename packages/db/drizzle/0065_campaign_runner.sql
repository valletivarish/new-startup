-- ---------------------------------------------------------------------------
-- The campaign runner (R3, 23 Dec 2026). Adds only.
--
--   practice_switches   the practice-setup switches T1, T4, T7 and T9 (BRD 03 section 4.10): one row per workspace
--                       and switch, off after 8 hours. A platform admin writes them; the runner reads its own workspace's.
--                       practice_switches_in_use() lets the API refuse to start in production while any is set
--   calling_numbers.rested_at   a number whose answer rate fell too low stops being picked (04 F16)
--   indexes             the runner's queries: the next people to call, a person's calls, a campaign's open requests
-- ---------------------------------------------------------------------------

CREATE TABLE "practice_switches" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "switch" text NOT NULL CHECK ("switch" IN ('T1', 'T4', 'T7', 'T9')),
  /* T1 { factor }, T4 { at }, T7 { releaseAt }, T9 {} */
  "value" jsonb DEFAULT '{}'::jsonb NOT NULL CHECK (jsonb_typeof("value") = 'object'),
  "set_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "set_at" timestamp with time zone DEFAULT now() NOT NULL,
  /* Every switch turns itself off. */
  "expires_at" timestamp with time zone NOT NULL,
  PRIMARY KEY ("organization_id", "switch")
);
--> statement-breakpoint
ALTER TABLE "practice_switches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "practice_switches" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "practice_switches_tenant_read" ON "practice_switches" FOR SELECT
  USING ("organization_id" = current_org_id());
--> statement-breakpoint
CREATE POLICY "practice_switches_admin" ON "practice_switches" FOR ALL
  USING (is_platform_admin()) WITH CHECK (is_platform_admin());
--> statement-breakpoint
CREATE POLICY "practice_switches_probe" ON "practice_switches" FOR SELECT
  USING (coalesce(current_setting('app.practice_probe', true), '') = 'on');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "practice_switches" TO platform_app;
--> statement-breakpoint

-- How many switches are on, in any workspace. Nothing else is readable through it.
CREATE FUNCTION practice_switches_in_use() RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('app.practice_probe', 'on', true);
  SELECT count(*)::integer INTO n FROM practice_switches s WHERE s.expires_at > now();
  PERFORM set_config('app.practice_probe', '', true);
  RETURN n;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION practice_switches_in_use() OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION practice_switches_in_use() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION practice_switches_in_use() TO platform_app;
--> statement-breakpoint

ALTER TABLE "calling_numbers" ADD COLUMN "rested_at" timestamp with time zone;
--> statement-breakpoint
-- A rested number is not lent to any call; the pool is what the dial picks from.
CREATE OR REPLACE FUNCTION calling_number_pool() RETURNS TABLE (pool_number text, pool_provider text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM set_config('app.number_pool', 'on', true);
  RETURN QUERY
    SELECT n.number, n.provider FROM calling_numbers n
    WHERE n.status = 'active' AND n.organization_id IS NULL AND n.rested_at IS NULL ORDER BY n.created_at, n.number;
  PERFORM set_config('app.number_pool', '', true);
END;
$$;
--> statement-breakpoint
-- Every pool number, rested or not, for the daily look at how each is doing.
CREATE FUNCTION calling_numbers_to_judge() RETURNS TABLE (judge_number text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM set_config('app.number_pool', 'on', true);
  RETURN QUERY SELECT n.number FROM calling_numbers n
    WHERE n.status = 'active' AND n.organization_id IS NULL AND n.rested_at IS NULL ORDER BY n.number;
  PERFORM set_config('app.number_pool', '', true);
END;
$$;
--> statement-breakpoint
ALTER FUNCTION calling_numbers_to_judge() OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION calling_numbers_to_judge() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION calling_numbers_to_judge() TO platform_app;
--> statement-breakpoint
CREATE POLICY "calling_numbers_rest" ON "calling_numbers" FOR UPDATE
  USING (coalesce(current_setting('app.number_rest', true), '') = 'on')
  WITH CHECK (coalesce(current_setting('app.number_rest', true), '') = 'on');
--> statement-breakpoint
-- Rests one pool number; true only for the process that did it, so one email goes out however many look.
CREATE FUNCTION calling_number_rest(p_number text) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE done integer;
BEGIN
  PERFORM set_config('app.number_rest', 'on', true);
  PERFORM set_config('app.number_pool', 'on', true);
  UPDATE calling_numbers SET rested_at = now(), updated_at = now()
    WHERE number = p_number AND status = 'active' AND organization_id IS NULL AND rested_at IS NULL;
  GET DIAGNOSTICS done = ROW_COUNT;
  PERFORM set_config('app.number_rest', '', true);
  PERFORM set_config('app.number_pool', '', true);
  RETURN done > 0;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION calling_number_rest(text) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION calling_number_rest(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION calling_number_rest(text) TO platform_app;
--> statement-breakpoint

-- A person's calls, newest first (settling a call, the retry rules).
CREATE INDEX "call_requests_campaign_person_idx" ON "call_requests" ("campaign_person_id", "created_at" DESC)
  WHERE "campaign_person_id" IS NOT NULL;
--> statement-breakpoint
-- A campaign's requests that are not finished (a queue job lost between saving and queueing).
CREATE INDEX "call_requests_campaign_open_idx" ON "call_requests" ("campaign_id")
  WHERE "campaign_id" IS NOT NULL AND "status" IN ('queued', 'scheduled', 'placing');
--> statement-breakpoint
-- The next people to call: those never tried, in order; and those with a time (a retry, a person held for a rule).
CREATE INDEX "campaign_people_fresh_idx" ON "campaign_people" ("campaign_id", "position")
  WHERE "state" = 'waiting' AND "next_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "campaign_people_due_idx" ON "campaign_people" ("campaign_id", "next_at", "position")
  WHERE "state" IN ('waiting', 'retry') AND "next_at" IS NOT NULL;
--> statement-breakpoint
-- Who is on a call now, across campaigns (one person, one call).
CREATE INDEX "campaign_people_calling_idx" ON "campaign_people" ("organization_id", "contact_id")
  WHERE "state" = 'calling' AND "contact_id" IS NOT NULL;
