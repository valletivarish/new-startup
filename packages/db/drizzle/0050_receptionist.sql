-- ---------------------------------------------------------------------------
-- Receptionist (14 Dec 2026): HRVoice answers a business's incoming calls (a doctor's clinic,
-- say) when the caller is not a candidate. One row per company.
--
--   enabled             answer non-candidate calls as the receptionist
--   notes               what the owner tells callers through HRVoice ("No appointments on Friday,
--                       Dr Rao is at a conference"); read on every call
--   open_hour…work_days when appointments can be booked, India time; work_days are ISO days (1 = Monday)
--   slot_minutes        length of one appointment
--   notify_email        where the summary of every call and any message goes; null = nobody
--   account_*           the owner's connected tools account (calendar for appointments, a sheet with a row
--                       per call). account_provider names the adapter; the token is sealed
--                       (connectors/zoho/seal.ts), never stored plain.
-- ---------------------------------------------------------------------------

CREATE TABLE "receptionists" (
  "organization_id" uuid PRIMARY KEY NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "enabled" boolean DEFAULT false NOT NULL,
  "notes" text DEFAULT '' NOT NULL CHECK (char_length("notes") <= 4000),
  "open_hour" smallint DEFAULT 10 NOT NULL,
  "close_hour" smallint DEFAULT 19 NOT NULL,
  "work_days" smallint[] DEFAULT '{1,2,3,4,5,6}' NOT NULL,
  "slot_minutes" smallint DEFAULT 15 NOT NULL CHECK ("slot_minutes" BETWEEN 5 AND 240),
  "notify_email" text,
  "account_provider" text,
  "account_email" text,
  "account_token" text,
  "calendar_id" text DEFAULT 'primary' NOT NULL,
  "sheet_id" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "receptionists_hours_check" CHECK ("open_hour" >= 0 AND "open_hour" < "close_hour" AND "close_hour" <= 24)
);
--> statement-breakpoint
ALTER TABLE "receptionists" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "receptionists" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "receptionists_tenant_isolation" ON "receptionists" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "receptionists" TO platform_app;
--> statement-breakpoint
-- Whose line was rung, for a caller who is not a candidate: a number assigned to one company, or a
-- company's own number (dialled, or forwarded from). A shared HRVoice number names nobody.
CREATE FUNCTION incoming_call_org(p_to text, p_forwarded_from text)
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
    LIMIT 1;
  END IF;
  IF v_org IS NOT NULL THEN
    RETURN QUERY SELECT o.id, o.company_phone FROM organizations o WHERE o.id = v_org;
  END IF;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION incoming_call_org(text, text) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION incoming_call_org(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION incoming_call_org(text, text) TO platform_app;
