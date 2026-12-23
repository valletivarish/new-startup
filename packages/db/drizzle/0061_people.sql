-- ---------------------------------------------------------------------------
-- People (R2, 23 Dec 2026). Adds only: nothing recruitment uses changes.
--
--   contact_fields        the company's own fields on a person (text, number, date, yes/no, choice)
--   contact_lists         named lists of people
--   contact_list_members  who is on which list
--   contact_views         saved filters
--   contact_imports       one uploaded spreadsheet: its mapping, progress and skipped rows. The file text is
--                         kept only until the import finishes, then emptied.
--   indexes on contacts   so a search over 50,000 people stays fast (names, email and number by trigram,
--                         tags, own fields)
-- ---------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint

CREATE TABLE "contact_fields" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "key" text NOT NULL CHECK ("key" ~ '^[a-z][a-z0-9_]{0,39}$'),
  "label" text NOT NULL CHECK (char_length("label") BETWEEN 1 AND 80),
  "type" text NOT NULL CHECK ("type" IN ('text', 'number', 'date', 'boolean', 'choice')),
  "options" jsonb DEFAULT '[]'::jsonb NOT NULL CHECK (jsonb_typeof("options") = 'array'),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "contact_fields_org_key_unique" ON "contact_fields" ("organization_id", "key");
--> statement-breakpoint

CREATE TABLE "contact_lists" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text NOT NULL CHECK (char_length("name") BETWEEN 1 AND 80),
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "contact_lists_org_name_unique" ON "contact_lists" ("organization_id", lower("name"));
--> statement-breakpoint

CREATE TABLE "contact_list_members" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "list_id" uuid NOT NULL REFERENCES "contact_lists"("id") ON DELETE CASCADE,
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id") ON DELETE CASCADE,
  "added_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("list_id", "contact_id")
);
--> statement-breakpoint
CREATE INDEX "contact_list_members_contact_idx" ON "contact_list_members" ("organization_id", "contact_id");
--> statement-breakpoint

CREATE TABLE "contact_views" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text NOT NULL CHECK (char_length("name") BETWEEN 1 AND 80),
  "filter" jsonb DEFAULT '{}'::jsonb NOT NULL CHECK (jsonb_typeof("filter") = 'object'),
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "contact_views_org_name_unique" ON "contact_views" ("organization_id", lower("name"));
--> statement-breakpoint

CREATE TABLE "contact_imports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "file_name" text NOT NULL CHECK (char_length("file_name") <= 255),
  "delimiter" text NOT NULL CHECK ("delimiter" IN (',', E'\t', ';')),
  /* uploaded -> previewed -> running -> done | failed */
  "status" text DEFAULT 'uploaded' NOT NULL CHECK ("status" IN ('uploaded', 'previewed', 'running', 'done', 'failed')),
  "columns" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "mapping" jsonb,
  "total_rows" integer DEFAULT 0 NOT NULL,
  "processed_rows" integer DEFAULT 0 NOT NULL,
  "created_count" integer DEFAULT 0 NOT NULL,
  "updated_count" integer DEFAULT 0 NOT NULL,
  "skipped_count" integer DEFAULT 0 NOT NULL,
  "agreed" boolean,
  "consent_purpose" text DEFAULT 'service' NOT NULL CHECK ("consent_purpose" IN ('service', 'promotional')),
  "consent_wording" text CHECK (char_length("consent_wording") <= 500),
  "list_id" uuid REFERENCES "contact_lists"("id") ON DELETE SET NULL,
  /* The file's text; emptied when the import finishes. */
  "raw" text,
  /* [{ row, reason, cells }] */
  "skipped" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "error" text CHECK (char_length("error") <= 500),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "contact_imports_org_created_idx" ON "contact_imports" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX "contact_imports_running_idx" ON "contact_imports" ("status") WHERE "status" = 'running';
--> statement-breakpoint

ALTER TABLE "contact_fields" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contact_fields" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contact_fields_tenant_isolation" ON "contact_fields" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "contact_lists" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contact_lists" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contact_lists_tenant_isolation" ON "contact_lists" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "contact_list_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contact_list_members" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contact_list_members_tenant_isolation" ON "contact_list_members" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "contact_views" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contact_views" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contact_views_tenant_isolation" ON "contact_views" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
ALTER TABLE "contact_imports" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contact_imports" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contact_imports_tenant_isolation" ON "contact_imports" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "contact_fields" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "contact_lists" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "contact_list_members" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "contact_views" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "contact_imports" TO platform_app;
--> statement-breakpoint

-- Search: a part of a name, email or number (trigram), a tag, an own-field value. All start from the company's rows.
CREATE INDEX "contacts_name_trgm_idx" ON "contacts" USING gin ("name" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX "contacts_email_trgm_idx" ON "contacts" USING gin ("email" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX "contacts_phone_trgm_idx" ON "contacts" USING gin ("phone" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX "contacts_tags_idx" ON "contacts" USING gin ("tags");
--> statement-breakpoint
CREATE INDEX "contacts_fields_idx" ON "contacts" USING gin ("fields" jsonb_path_ops);
--> statement-breakpoint
CREATE INDEX "contacts_org_created_id_idx" ON "contacts" ("organization_id", "created_at" DESC, "id" DESC);
