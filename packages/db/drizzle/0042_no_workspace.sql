-- ---------------------------------------------------------------------------
-- A person with no workspace: what they can be shown.
--
-- 1. Invitations waiting for their email. Invitations are only visible by token
--    hash or inside their own organization, so a signed-in person with no company
--    could not be told about them. pending_invitations_for_email() is the one door:
--    it sets a transaction-local setting that a SELECT-only policy matches, returns
--    only pending, unexpired rows for that exact email, and clears it again.
--    The caller (the API) only ever passes the signed-in person's own verified email.
--
-- 2. Who was removed from which workspace, so the screen can say "You no longer
--    have access to <workspace>". (Suspended members already have a membership row
--    with status 'suspended'.) One row per person and workspace, readable by that
--    person and by the workspace that removed them.
-- ---------------------------------------------------------------------------

CREATE POLICY "organization_invitations_email_lookup" ON "organization_invitations" FOR SELECT
  USING (
    "status" = 'pending'
    AND "email" = NULLIF(current_setting('app.lookup_invitee_email', true), '')::citext
  );
--> statement-breakpoint
CREATE FUNCTION pending_invitations_for_email(p_email text)
RETURNS TABLE (id uuid, organization_id uuid, organization_name text, role_name text,
               invited_by_name text, expires_at timestamp with time zone, token_hash text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM set_config('app.lookup_invitee_email', p_email, true);
  RETURN QUERY
    SELECT i.id, i.organization_id, o.name::text, r.name::text,
           COALESCE(NULLIF(u.name, ''), u.email)::text, i.expires_at, i.token_hash
    FROM organization_invitations i
    JOIN organizations o ON o.id = i.organization_id
    LEFT JOIN roles r ON r.id = i.role_id
    LEFT JOIN users u ON u.id = i.invited_by_user_id
    WHERE i.status = 'pending' AND i.expires_at > now() AND i.email = p_email::citext
    ORDER BY i.created_at DESC;
  PERFORM set_config('app.lookup_invitee_email', '', true);
END;
$$;
--> statement-breakpoint
ALTER FUNCTION pending_invitations_for_email(text) OWNER TO platform_migrator;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pending_invitations_for_email(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pending_invitations_for_email(text) TO platform_app;
--> statement-breakpoint

CREATE TABLE "workspace_departures" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "reason" text NOT NULL CHECK ("reason" IN ('removed')),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "workspace_departures_user_org_unique" UNIQUE ("user_id", "organization_id")
);
--> statement-breakpoint
ALTER TABLE "workspace_departures" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workspace_departures" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "workspace_departures_isolation" ON "workspace_departures"
  FOR ALL
  USING ("user_id" = current_actor_id() OR "organization_id" = current_org_id())
  WITH CHECK ("organization_id" = current_org_id() OR "user_id" = current_actor_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "workspace_departures" TO platform_app;
