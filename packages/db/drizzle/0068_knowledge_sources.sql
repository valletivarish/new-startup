-- knowledge: website pages, questions and answers, document versions, search in Indian languages (BRD 05 I3 to I9, I11)
-- Additive only. New tables carry forced row-level security from here.

-- A chunk now knows its page and its kind, and carries the non-Latin words of its text split by the app (terms),
-- found through a GIN index on the same words as a text-search vector. array_to_tsvector does no parsing: the words
-- stay exactly as the app wrote them, whatever the database's locale does to Indian scripts.
ALTER TABLE "knowledge_chunks" ADD COLUMN "page" integer;
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD COLUMN "kind" text NOT NULL DEFAULT 'document';
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD COLUMN "terms" text[] NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD COLUMN "terms_tsv" tsvector GENERATED ALWAYS AS (array_to_tsvector("terms")) STORED;
--> statement-breakpoint
CREATE INDEX "knowledge_chunks_terms_tsv_idx" ON "knowledge_chunks" USING gin ("terms_tsv");
--> statement-breakpoint

-- Every version of a document, with the window in which its text was the one searched.
-- A call reads the version that was live when it started (I8).
CREATE TABLE "knowledge_document_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL REFERENCES "knowledge_documents"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "name" text NOT NULL,
  "content_type" text NOT NULL,
  "byte_size" integer NOT NULL DEFAULT 0,
  "checksum" text NOT NULL,
  "storage_key" text,
  /* added | replaced | restored | refreshed | edited | reread */
  "change" text NOT NULL DEFAULT 'added',
  "restored_from" integer,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "live_from" timestamp with time zone,
  "live_until" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_document_versions_unique" ON "knowledge_document_versions" ("document_id", "version");
--> statement-breakpoint
CREATE INDEX "knowledge_document_versions_org_idx" ON "knowledge_document_versions" ("organization_id", "document_id");
--> statement-breakpoint
ALTER TABLE "knowledge_document_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "knowledge_document_versions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "knowledge_document_versions_tenant_isolation" ON "knowledge_document_versions"
  FOR ALL USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "knowledge_document_versions" TO platform_app;
--> statement-breakpoint
-- Documents that exist today: one version row each, live since they were indexed.
INSERT INTO "knowledge_document_versions"
  ("organization_id", "document_id", "version", "name", "content_type", "byte_size", "checksum", "storage_key", "change", "live_from", "created_by_user_id", "created_at")
SELECT "organization_id", "id", coalesce("indexed_version", "version"), "name", "content_type", "byte_size", "checksum", "storage_key", 'added',
       CASE WHEN "indexed_version" IS NOT NULL THEN coalesce("processing_completed_at", "created_at") END, "created_by_user_id", "created_at"
FROM "knowledge_documents" WHERE "status" <> 'deleted';
--> statement-breakpoint

-- Questions and answers: a source of type faq, edited pair by pair, indexed as one chunk per pair.
CREATE TABLE "knowledge_qa_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "source_id" uuid NOT NULL REFERENCES "knowledge_sources"("id") ON DELETE CASCADE,
  "question" text NOT NULL CHECK (char_length("question") BETWEEN 3 AND 300),
  "answer" text NOT NULL CHECK (char_length("answer") BETWEEN 1 AND 2000),
  "position" integer NOT NULL DEFAULT 0,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "knowledge_qa_items_source_idx" ON "knowledge_qa_items" ("organization_id", "source_id", "position");
--> statement-breakpoint
ALTER TABLE "knowledge_qa_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "knowledge_qa_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "knowledge_qa_items_tenant_isolation" ON "knowledge_qa_items"
  FOR ALL USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "knowledge_qa_items" TO platform_app;
--> statement-breakpoint

-- A website kept as a source: where it starts, how far to read, how often to read it again, and what the last read did.
CREATE TABLE "knowledge_web_sites" (
  "source_id" uuid PRIMARY KEY REFERENCES "knowledge_sources"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "start_url" text NOT NULL CHECK (char_length("start_url") <= 2000),
  "scope" text NOT NULL CHECK ("scope" IN ('page', 'site')),
  "refresh" text NOT NULL DEFAULT 'manual' CHECK ("refresh" IN ('manual', 'daily', 'weekly')),
  /* pending | reading | ready | failed */
  "status" text NOT NULL DEFAULT 'pending',
  "failure_reason" text,
  "pages_read" integer NOT NULL DEFAULT 0,
  /* [{ "url": "...", "reason": "..." }]: pages left out, in plain words */
  "skipped" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "last_read_at" timestamp with time zone,
  "next_read_at" timestamp with time zone,
  "reading_since" timestamp with time zone,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "knowledge_web_sites_org_idx" ON "knowledge_web_sites" ("organization_id");
--> statement-breakpoint
ALTER TABLE "knowledge_web_sites" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "knowledge_web_sites" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "knowledge_web_sites_tenant_isolation" ON "knowledge_web_sites"
  FOR ALL USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "knowledge_web_sites" TO platform_app;
