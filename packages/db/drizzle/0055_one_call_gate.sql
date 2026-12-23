-- ---------------------------------------------------------------------------
-- One gate for every outgoing call (22 Dec 2026). ADR-013. Adds only: nothing recruitment uses changes.
--
--   normalize_phone_e164()       the same number rules as providers/elevenlabs/phone-e164.ts, in SQL
--                                (a test keeps the two equal)
--   link_candidate_contacts()    every candidate with a valid number gets a contact; the same person on two
--                                jobs is one contact. Set-based, so a bulk import stays one statement
--   candidates triggers          run it after any insert, and after a phone change, whoever wrote the row
--   contacts.*  permissions      the same roles that hold the matching candidates.* permission
--   platform_live_calls()        live calls across every company, for the platform-wide cap (a company's
--                                own session can only see its own rows, so this is the one narrow way out)
--   call_requests.follow_up_reason   'engine_error': our fault after the person answered, tried again once
-- ---------------------------------------------------------------------------

CREATE FUNCTION normalize_phone_e164(raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  digits text;
  only_digits text;
  result text;
BEGIN
  IF raw IS NULL THEN RETURN NULL; END IF;
  digits := regexp_replace(btrim(raw), '[^0-9+]', '', 'g');
  IF digits ~ '^\+[1-9][0-9]{7,14}$' THEN
    -- An Indian number is +91 and ten digits: '+91 0 9000123456' must not slip past an opt-out of the real one.
    IF digits LIKE '+91%' AND length(digits) <> 13 THEN RETURN NULL; END IF;
    RETURN digits;
  END IF;
  only_digits := regexp_replace(digits, '[^0-9]', '', 'g');
  IF length(only_digits) = 10 AND only_digits ~ '^[6-9]' THEN
    result := '+91' || only_digits;
  ELSIF length(only_digits) = 12 AND only_digits LIKE '91%' THEN
    result := '+' || only_digits;
  ELSIF length(only_digits) = 11 AND only_digits LIKE '0%' AND substr(only_digits, 2) ~ '^[6-9]' THEN
    result := '+91' || substr(only_digits, 2);
  ELSIF length(only_digits) BETWEEN 8 AND 15 THEN
    result := '+' || only_digits;
  END IF;
  -- contacts.phone only accepts E.164, so a number that is not one has no contact.
  IF result LIKE '+91%' AND length(result) <> 13 THEN RETURN NULL; END IF;
  IF result ~ '^\+[1-9][0-9]{7,14}$' THEN RETURN result; END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION link_candidate_contacts(p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO contacts (organization_id, name, phone, email, source)
  SELECT DISTINCT ON (c.organization_id, p.e164)
         c.organization_id, left(coalesce(c.full_name, ''), 200), p.e164, left(c.email, 320), 'recruitment'
  FROM candidates c
  CROSS JOIN LATERAL (SELECT normalize_phone_e164(c.phone) AS e164) p
  WHERE c.id = ANY (p_ids) AND p.e164 IS NOT NULL
  ORDER BY c.organization_id, p.e164, c.created_at
  ON CONFLICT (organization_id, phone) DO NOTHING;

  UPDATE candidates c SET contact_id = ct.id
  FROM contacts ct
  WHERE c.id = ANY (p_ids)
    AND ct.organization_id = c.organization_id
    AND ct.phone = normalize_phone_e164(c.phone)
    AND c.contact_id IS DISTINCT FROM ct.id;

  -- A number that was cleared or corrected into nonsense is no longer anyone's contact.
  UPDATE candidates c SET contact_id = NULL
  WHERE c.id = ANY (p_ids) AND c.contact_id IS NOT NULL AND normalize_phone_e164(c.phone) IS NULL;
END;
$$;
--> statement-breakpoint

-- Statement-level, with transition tables: one pass for a whole import, not one per row.
-- ponytail: a failure here is a warning, never a failed candidate save; the dial links the person again
-- before the first call (integrations/call-gate.ts), and scripts/backfill-contacts.mjs catches the rest.
CREATE FUNCTION candidates_link_contacts_after_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NULL; END IF;
  PERFORM link_candidate_contacts(ARRAY(SELECT id FROM new_rows WHERE phone IS NOT NULL));
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'candidates_link_contacts: %', SQLERRM;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION candidates_link_contacts_after_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NULL; END IF;
  PERFORM link_candidate_contacts(ARRAY(
    SELECT n.id FROM new_rows n JOIN old_rows o ON o.id = n.id WHERE n.phone IS DISTINCT FROM o.phone));
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'candidates_link_contacts: %', SQLERRM;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER candidates_link_contacts_insert
  AFTER INSERT ON "candidates"
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION candidates_link_contacts_after_insert();
--> statement-breakpoint
CREATE TRIGGER candidates_link_contacts_update
  AFTER UPDATE ON "candidates"
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION candidates_link_contacts_after_update();
--> statement-breakpoint

-- Permissions: contacts.* go to every role that holds the matching candidates.* permission.
INSERT INTO "permissions" ("key", "resource", "action", "description", "is_sensitive") VALUES
  ('contacts.read', 'contacts', 'read', 'read on contacts', false),
  ('contacts.create', 'contacts', 'create', 'create on contacts', false),
  ('contacts.update', 'contacts', 'update', 'update on contacts', false),
  ('contacts.delete', 'contacts', 'delete', 'delete on contacts', false),
  ('contacts.export', 'contacts', 'export', 'export on contacts', true)
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT rp."role_id", np."id"
FROM "role_permissions" rp
JOIN "permissions" op ON op."id" = rp."permission_id"
JOIN "permissions" np ON np."key" = replace(op."key", 'candidates.', 'contacts.')
WHERE op."key" IN ('candidates.read', 'candidates.create', 'candidates.update', 'candidates.delete', 'candidates.export')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
--> statement-breakpoint

-- A company sees only its own sessions, so the platform-wide count goes through one narrow door:
-- live sessions of real (not test) calls, readable only while this function runs.
CREATE POLICY "voice_sessions_platform_live_count" ON "voice_sessions" FOR SELECT
  USING (
    coalesce(current_setting('app.platform_live_count', true), '') = 'on'
    AND NOT "is_test"
    AND (
      ("status" = 'pending' AND "created_at" > now() - interval '10 minutes')
      OR ("status" = 'active' AND coalesce("started_at", "created_at") > now() - interval '40 minutes')
    )
  );
--> statement-breakpoint
CREATE FUNCTION platform_live_calls()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('app.platform_live_count', 'on', true);
  -- The caller's own company rows are visible too (its own policy), so the same filter is repeated here.
  SELECT count(*)::integer INTO n FROM voice_sessions
  WHERE NOT is_test
    AND ((status = 'pending' AND created_at > now() - interval '10 minutes')
      OR (status = 'active' AND coalesce(started_at, created_at) > now() - interval '40 minutes'));
  PERFORM set_config('app.platform_live_count', '', true);
  RETURN n;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION platform_live_calls() OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform_live_calls() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_live_calls() TO platform_app;
--> statement-breakpoint

ALTER TABLE "call_requests" DROP CONSTRAINT "call_requests_follow_up_reason_check";
--> statement-breakpoint
ALTER TABLE "call_requests" ADD CONSTRAINT "call_requests_follow_up_reason_check"
  CHECK ("follow_up_reason" IS NULL OR "follow_up_reason" IN ('callback_requested', 'no_answer', 'busy', 'voicemail', 'network', 'engine_error'));
