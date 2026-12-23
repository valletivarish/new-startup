-- ---------------------------------------------------------------------------
-- Web actions (R4, BRD 05 J1, J9 to J15, 4.2 and 4.3). Adds only.
--
--   workspace_secrets  a secret a person saved, sealed under SECRETS_KEY; never returned by any route
--   web_actions        one thing an assistant can do on a call, in the customer's own system
--   action_runs        each run on a call: what was asked, what came of it. Inputs and the answer are
--                      cleared when the call's transcript or results are (the trigger at the end)
-- ---------------------------------------------------------------------------

CREATE TABLE "workspace_secrets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text NOT NULL CHECK (char_length("name") BETWEEN 1 AND 60),
  "kind" text NOT NULL CHECK ("kind" IN ('bearer', 'header', 'basic')),
  /* seal(): key version, iv, tag, cipher. Not the value. */
  "sealed" text NOT NULL,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "workspace_secrets_org_id_unique" UNIQUE ("organization_id", "id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_secrets_name_unique" ON "workspace_secrets" ("organization_id", lower("name"));
--> statement-breakpoint

CREATE TABLE "web_actions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text NOT NULL CHECK ("name" ~ '^[A-Za-z][A-Za-z0-9_]{0,39}$'),
  "description" text NOT NULL CHECK (char_length("description") BETWEEN 1 AND 300),
  "kind" text DEFAULT 'read' NOT NULL CHECK ("kind" IN ('read', 'write')),
  "method" text DEFAULT 'GET' NOT NULL CHECK ("method" IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
  "url" text NOT NULL CHECK (char_length("url") <= 2000),
  "inputs" jsonb DEFAULT '[]'::jsonb NOT NULL CHECK (jsonb_typeof("inputs") = 'array'),
  "access_type" text DEFAULT 'none' NOT NULL CHECK ("access_type" IN ('none', 'bearer', 'basic', 'header')),
  /* The header a 'header' secret is sent in. */
  "access_header" text CHECK (char_length("access_header") <= 100),
  "secret_id" uuid,
  "headers" jsonb DEFAULT '[]'::jsonb NOT NULL CHECK (jsonb_typeof("headers") = 'array'),
  "timeout_seconds" integer DEFAULT 5 NOT NULL CHECK ("timeout_seconds" BETWEEN 1 AND 8),
  "tries" integer DEFAULT 1 NOT NULL CHECK ("tries" BETWEEN 1 AND 3),
  /* "My system ignores repeated requests": a write may then be tried again. */
  "retry_writes" boolean DEFAULT false NOT NULL,
  "keep_fields" jsonb DEFAULT '[]'::jsonb NOT NULL CHECK (jsonb_typeof("keep_fields") = 'array'),
  "failure_line" text DEFAULT '' NOT NULL CHECK (char_length("failure_line") <= 200),
  "confirm_first" boolean DEFAULT false NOT NULL,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  /* The secret must be this workspace's own, and cannot be deleted while an action uses it. */
  CONSTRAINT "web_actions_secret_fk" FOREIGN KEY ("organization_id", "secret_id")
    REFERENCES "workspace_secrets" ("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "web_actions_org_id_unique" UNIQUE ("organization_id", "id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "web_actions_name_unique" ON "web_actions" ("organization_id", lower("name"));
--> statement-breakpoint
CREATE INDEX "web_actions_secret_idx" ON "web_actions" ("secret_id");
--> statement-breakpoint

CREATE TABLE "action_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "voice_session_id" uuid NOT NULL REFERENCES "voice_sessions"("id") ON DELETE CASCADE,
  "action_id" uuid REFERENCES "web_actions"("id") ON DELETE SET NULL,
  "action_name" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('read', 'write')),
  "method" text NOT NULL,
  /* The host only: never the path, the query or an input. */
  "host" text NOT NULL,
  "inputs" jsonb DEFAULT '{}'::jsonb NOT NULL CHECK (jsonb_typeof("inputs") = 'object'),
  /* Made from the call, the action and the exact inputs; every try of a run sends it. */
  "idempotency_key" text NOT NULL,
  /* asked: the details were read back and the yes is awaited. running: claimed, a request may be on its way. */
  "status" text NOT NULL CHECK ("status" IN ('asked', 'running', 'done', 'failed', 'denied', 'not_confirmed', 'too_slow')),
  /* A request left us: a write may have happened. */
  "sent" boolean DEFAULT false NOT NULL,
  "asked_at_turn" integer,
  "confirmed_at_turn" integer,
  "http_status" integer,
  "reason" text CHECK (char_length("reason") <= 300),
  /* What the assistant was given: only the fields the person chose, cut to 2,000 characters. */
  "answer" jsonb,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone,
  "duration_ms" integer
);
--> statement-breakpoint
CREATE INDEX "action_runs_call_idx" ON "action_runs" ("voice_session_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX "action_runs_org_idx" ON "action_runs" ("organization_id", "action_id", "started_at");
--> statement-breakpoint

ALTER TABLE "workspace_secrets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workspace_secrets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "workspace_secrets_tenant_isolation" ON "workspace_secrets" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "web_actions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "web_actions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "web_actions_tenant_isolation" ON "web_actions" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "action_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "action_runs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "action_runs_tenant_isolation" ON "action_runs" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "workspace_secrets" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "web_actions" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "action_runs" TO platform_app;
--> statement-breakpoint

-- What a person said on a call is cleared by erasing them or by the workspace's retention: whichever path clears the
-- call's transcript or results also clears the inputs and answers of its action runs (BRD 05 section 6, Retention).
CREATE FUNCTION "clear_action_run_data"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "action_runs" SET "inputs" = '{}'::jsonb, "answer" = NULL WHERE "voice_session_id" = NEW."id";
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "voice_sessions_clear_action_runs" AFTER UPDATE OF "transcript", "results", "contact_id" ON "voice_sessions"
  FOR EACH ROW
  WHEN ((OLD."transcript" IS NOT NULL AND NEW."transcript" IS NULL) OR (OLD."results" IS NOT NULL AND NEW."results" IS NULL)
        OR (OLD."contact_id" IS NOT NULL AND NEW."contact_id" IS NULL))
  EXECUTE FUNCTION "clear_action_run_data"();
