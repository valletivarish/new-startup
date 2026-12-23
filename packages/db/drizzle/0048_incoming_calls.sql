-- ---------------------------------------------------------------------------
-- Incoming calls (14 Dec 2026, platform plan phases 1b and 1c).
--
-- inbound_numbers        a number HRVoice assigned to one company. The company forwards its own
--                        phone to it, so every call that arrives on it belongs to that company.
--                        Stored as digits only, country code first (918041234567).
-- incoming_call_match()  who is ringing: the candidate whose mobile matches the caller.
--                        On an assigned number, only that company's candidates count; on the
--                        shared HRVoice numbers, the latest call we made to that mobile decides
--                        the company and candidate. `eligible` = not reviewed and no finished
--                        (non-test) screen yet, i.e. a pending or missed call.
--
-- The webhook has no tenant yet, so the lookup runs in a SECURITY DEFINER function that opens
-- exactly the rows for this caller (and this called number) through the two GUC policies below,
-- the same pattern as pending_invitations_for_email (0042).
-- ---------------------------------------------------------------------------

CREATE TABLE "inbound_numbers" (
  "number" text PRIMARY KEY NOT NULL CHECK ("number" ~ '^[0-9]{8,15}$'),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "inbound_numbers_org_idx" ON "inbound_numbers" ("organization_id");
--> statement-breakpoint
ALTER TABLE "inbound_numbers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inbound_numbers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "inbound_numbers_tenant_isolation" ON "inbound_numbers" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
CREATE POLICY "inbound_numbers_number_lookup" ON "inbound_numbers" FOR SELECT
  USING ("number" = NULLIF(current_setting('app.lookup_inbound_number', true), ''));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "inbound_numbers" TO platform_app;
--> statement-breakpoint
CREATE INDEX "candidates_phone_last10_idx" ON "candidates" (right(regexp_replace("phone", '\D', '', 'g'), 10));
--> statement-breakpoint
CREATE POLICY "candidates_caller_lookup" ON "candidates" FOR SELECT
  USING (
    NULLIF(current_setting('app.lookup_caller_phone', true), '') IS NOT NULL
    AND right(regexp_replace("phone", '\D', '', 'g'), 10) = current_setting('app.lookup_caller_phone', true)
  );
--> statement-breakpoint
CREATE POLICY "voice_sessions_caller_lookup" ON "voice_sessions" FOR SELECT
  USING (
    NULLIF(current_setting('app.lookup_caller_phone', true), '') IS NOT NULL
    AND "candidate_id" IN (
      SELECT c.id FROM candidates c
      WHERE right(regexp_replace(c.phone, '\D', '', 'g'), 10) = current_setting('app.lookup_caller_phone', true)
    )
  );
--> statement-breakpoint
CREATE FUNCTION incoming_call_match(p_to text, p_caller text)
RETURNS TABLE (organization_id uuid, candidate_id uuid, job_id uuid, eligible boolean, forwarded boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
BEGIN
  IF p_caller !~ '^[0-9]{10}$' THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup_inbound_number', p_to, true);
  SELECT n.organization_id INTO v_org FROM inbound_numbers n WHERE n.number = p_to;
  PERFORM set_config('app.lookup_inbound_number', '', true);
  PERFORM set_config('app.lookup_caller_phone', p_caller, true);
  RETURN QUERY
    SELECT c.organization_id, c.id, c.job_id,
           (c.screening_status <> 'reviewed' AND NOT EXISTS (
              SELECT 1 FROM voice_sessions d
              WHERE d.candidate_id = c.id AND d.status = 'ended' AND NOT d.is_test)),
           v_org IS NOT NULL
    FROM candidates c
    LEFT JOIN LATERAL (
      SELECT max(vs.created_at) AS last_call FROM voice_sessions vs
      WHERE vs.candidate_id = c.id AND NOT vs.is_test
    ) l ON true
    WHERE right(regexp_replace(c.phone, '\D', '', 'g'), 10) = p_caller
      AND NOT c.is_test
      AND CASE WHEN v_org IS NULL THEN l.last_call IS NOT NULL ELSE c.organization_id = v_org END
    ORDER BY l.last_call DESC NULLS LAST, c.created_at DESC
    LIMIT 1;
  PERFORM set_config('app.lookup_caller_phone', '', true);
END;
$$;
--> statement-breakpoint
ALTER FUNCTION incoming_call_match(text, text) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION incoming_call_match(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION incoming_call_match(text, text) TO platform_app;
