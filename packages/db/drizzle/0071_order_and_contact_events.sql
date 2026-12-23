-- ---------------------------------------------------------------------------
-- The order of an assistant's documents (BRD 05 I7: the document higher in the list wins).
--
-- Rows that exist keep the order the code used until now: the time they were added, then id. The table already has
-- row-level security and grants (0010); a new column needs neither.
-- FORCE RLS is briefly dropped so platform_migrator (owner, no BYPASSRLS) sees every row, as in 0059.
-- ---------------------------------------------------------------------------

ALTER TABLE "agent_knowledge_sources" ADD COLUMN "position" integer NOT NULL DEFAULT 0;
--> statement-breakpoint

ALTER TABLE "agent_knowledge_sources" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

UPDATE "agent_knowledge_sources" a SET "position" = r.n
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "agent_id" ORDER BY "created_at", "id") AS n
  FROM "agent_knowledge_sources"
) r
WHERE a."id" = r."id";
--> statement-breakpoint

ALTER TABLE "agent_knowledge_sources" FORCE ROW LEVEL SECURITY;
