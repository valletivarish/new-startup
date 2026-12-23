-- ---------------------------------------------------------------------------
-- The phone line (22 Dec 2026).
--
--   organizations.company_phone_verified_at   set when a call to the number read out the right code
--   incoming_call_org                         answers only for a proven company number (or when told to allow unproven ones)
--   phone_verifications                       one row per check call: a hashed code, 10 minutes, 5 tries
--   incoming_call_attempts                    who rang a company's line, to limit repeat callers and a company's day
--   call_requests.dial_tries                  dials the carrier certainly did not take, before the request gives up
-- ---------------------------------------------------------------------------

ALTER TABLE "organizations" ADD COLUMN "company_phone_verified_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_company_phone_verified_check"
  CHECK ("company_phone_verified_at" IS NULL OR "company_phone" IS NOT NULL);
--> statement-breakpoint
-- A different number is a different claim: proof never carries over, whoever changes it (the app or a person with SQL).
CREATE FUNCTION organizations_company_phone_reset() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.company_phone IS DISTINCT FROM OLD.company_phone
     AND NEW.company_phone_verified_at IS NOT DISTINCT FROM OLD.company_phone_verified_at THEN
    NEW.company_phone_verified_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "organizations_company_phone_reset" BEFORE UPDATE OF "company_phone" ON "organizations"
  FOR EACH ROW EXECUTE FUNCTION organizations_company_phone_reset();
--> statement-breakpoint

DROP FUNCTION incoming_call_org(text, text);
--> statement-breakpoint
-- Whose line was rung, for a caller who is not a candidate: a number assigned to one company, or a company's own
-- number (dialled, or forwarded from) once a call to it has proven the company controls it. `p_allow_unproven`
-- keeps numbers set before the check working outside production; production never passes it.
CREATE FUNCTION incoming_call_org(p_to text, p_forwarded_from text, p_allow_unproven boolean DEFAULT false)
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
ALTER FUNCTION incoming_call_org(text, text, boolean) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION incoming_call_org(text, text, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION incoming_call_org(text, text, boolean) TO platform_app;
--> statement-breakpoint

CREATE TABLE "phone_verifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "phone" text NOT NULL CHECK ("phone" ~ '^[1-9][0-9]{7,14}$'),
  "code_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "attempts" smallint DEFAULT 0 NOT NULL,
  "verified_at" timestamp with time zone,
  "closed_at" timestamp with time zone,
  "requested_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "phone_verifications_org_created_idx" ON "phone_verifications" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX "phone_verifications_phone_created_idx" ON "phone_verifications" ("phone", "created_at");
--> statement-breakpoint
ALTER TABLE "phone_verifications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "phone_verifications" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "phone_verifications_tenant_isolation" ON "phone_verifications" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "phone_verifications" TO platform_app;
--> statement-breakpoint
-- How many check calls one number had in the last day, across companies. Each company sees only its own rows, so the
-- count goes through one narrow door: the rows are readable (to count) only while this function runs.
CREATE POLICY "phone_verifications_number_count" ON "phone_verifications" FOR SELECT
  USING (coalesce(current_setting('app.phone_check_count', true), '') = 'on');
--> statement-breakpoint
CREATE FUNCTION phone_verification_calls_today(p_phone text) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('app.phone_check_count', 'on', true);
  SELECT count(*)::int INTO n FROM phone_verifications WHERE phone = p_phone AND created_at > now() - interval '1 day';
  PERFORM set_config('app.phone_check_count', '', true);
  RETURN n;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION phone_verification_calls_today(text) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION phone_verification_calls_today(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION phone_verification_calls_today(text) TO platform_app;
--> statement-breakpoint

-- Has any company opted this number out? A check call rings a number its owner never asked us to ring, so another
-- company's "stop calling me" must hold here too. Yes or no only: no company sees another's list.
CREATE POLICY "suppressions_number_lookup" ON "suppressions" FOR SELECT
  USING (coalesce(current_setting('app.phone_check_optout', true), '') = 'on');
--> statement-breakpoint
CREATE FUNCTION phone_opted_out_anywhere(p_phone text) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  found boolean;
BEGIN
  PERFORM set_config('app.phone_check_optout', 'on', true);
  SELECT EXISTS (SELECT 1 FROM suppressions WHERE phone = p_phone) INTO found;
  PERFORM set_config('app.phone_check_optout', '', true);
  RETURN found;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION phone_opted_out_anywhere(text) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION phone_opted_out_anywhere(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION phone_opted_out_anywhere(text) TO platform_app;
--> statement-breakpoint

CREATE TABLE "incoming_call_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "caller_phone" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "incoming_call_attempts_caller_idx" ON "incoming_call_attempts" ("organization_id", "caller_phone", "created_at");
--> statement-breakpoint
CREATE INDEX "incoming_call_attempts_org_idx" ON "incoming_call_attempts" ("organization_id", "created_at");
--> statement-breakpoint
ALTER TABLE "incoming_call_attempts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incoming_call_attempts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "incoming_call_attempts_tenant_isolation" ON "incoming_call_attempts" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "incoming_call_attempts" TO platform_app;
--> statement-breakpoint

ALTER TABLE "call_requests" ADD COLUMN "dial_tries" smallint DEFAULT 0 NOT NULL;
