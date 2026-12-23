-- ---------------------------------------------------------------------------
-- The company's own phone number (14 Dec 2026, platform plan 1c).
--
-- A company keeps the number it already gives out and forwards it to HRVoice; callers keep
-- dialling the same number. organizations.company_phone is that number, digits only, country
-- code first. One company per number, so nobody can claim another company's calls.
--
-- incoming_call_match() gains p_forwarded_from (the number the caller dialled before the
-- forward, when the carrier passes it on): a call to the company's own number, or forwarded
-- from it, belongs to that company just like a call to the number HRVoice assigned it.
-- It also returns that company's own number, so the call record shows what the candidate dialled.
-- ---------------------------------------------------------------------------

ALTER TABLE "organizations" ADD COLUMN "company_phone" text
  CONSTRAINT "organizations_company_phone_check" CHECK ("company_phone" ~ '^[1-9][0-9]{7,14}$');
--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_company_phone_unique" ON "organizations" ("company_phone");
--> statement-breakpoint
DROP FUNCTION incoming_call_match(text, text);
--> statement-breakpoint
CREATE FUNCTION incoming_call_match(p_to text, p_caller text, p_forwarded_from text)
RETURNS TABLE (organization_id uuid, candidate_id uuid, job_id uuid, eligible boolean, forwarded boolean,
               company_phone text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
  v_company_phone text;
BEGIN
  IF p_caller !~ '^[0-9]{10}$' THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup_inbound_number', p_to, true);
  SELECT n.organization_id INTO v_org FROM inbound_numbers n WHERE n.number = p_to;
  PERFORM set_config('app.lookup_inbound_number', '', true);
  -- organizations is RLS-exempt (0001): a dialled number that is a company's own number names it.
  IF v_org IS NULL THEN
    SELECT o.id INTO v_org FROM organizations o
    WHERE o.company_phone IS NOT NULL AND o.company_phone IN (p_to, NULLIF(p_forwarded_from, ''))
    LIMIT 1;
  END IF;
  IF v_org IS NOT NULL THEN
    SELECT o.company_phone INTO v_company_phone FROM organizations o WHERE o.id = v_org;
  END IF;
  PERFORM set_config('app.lookup_caller_phone', p_caller, true);
  RETURN QUERY
    SELECT c.organization_id, c.id, c.job_id,
           (c.screening_status <> 'reviewed' AND NOT EXISTS (
              SELECT 1 FROM voice_sessions d
              WHERE d.candidate_id = c.id AND d.status = 'ended' AND NOT d.is_test)),
           v_org IS NOT NULL,
           v_company_phone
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
ALTER FUNCTION incoming_call_match(text, text, text) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION incoming_call_match(text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION incoming_call_match(text, text, text) TO platform_app;
