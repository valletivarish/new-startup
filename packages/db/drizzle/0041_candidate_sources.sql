-- ---------------------------------------------------------------------------
-- Candidate sources: say where each person really came from.
--
-- candidates.source only allowed 'manual' and 'resume', so CSV uploads, careers
-- forms, ask-the-candidate links, Zoho Recruit and the /v1 API were all stored as
-- 'manual'. The check now allows each one (existing rows stay valid), and the
-- API writes the right value at every entry path from now on.
--
-- Old rows are relabelled only where a record proves it; everything else stays
-- 'manual'. The updates are idempotent and only touch rows still marked 'manual'.
--
-- These tables have FORCE RLS with tenant-only policies, and platform_migrator (the
-- owner) has no tenant context, so the UPDATEs would match zero rows. FORCE is dropped
-- for the backfill and restored right after, in this same transaction (same pattern as
-- 0018 and 0021).
-- ---------------------------------------------------------------------------

ALTER TABLE "candidates" DROP CONSTRAINT "candidates_source_check";
--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_source_check"
  CHECK ("source" IN ('manual', 'resume', 'csv', 'careers_form', 'link', 'zoho', 'api')) NOT VALID;
--> statement-breakpoint
-- NOT VALID takes no long lock; VALIDATE scans under a weaker lock that allows writes.
ALTER TABLE "candidates" VALIDATE CONSTRAINT "candidates_source_check";
--> statement-breakpoint

ALTER TABLE "candidates" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "zoho_applicants" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "candidate_links" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "call_requests" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- Zoho: the sync names its people zoho:<application id>, and zoho_applicants links them.
UPDATE "candidates" c SET "source" = 'zoho'
WHERE c."source" = 'manual'
  AND (c."external_id" LIKE 'zoho:%'
       OR EXISTS (SELECT 1 FROM "zoho_applicants" z WHERE z."candidate_id" = c."id"));
--> statement-breakpoint

-- Ask-the-candidate link: an unbound link creates the person and is bound to them
-- afterwards, so the link is older than the candidate. A link made for someone who
-- already existed (bound link) is newer than them and proves nothing about their origin.
UPDATE "candidates" c SET "source" = 'link'
WHERE c."source" = 'manual'
  AND c."consent_source" = 'candidate'
  AND EXISTS (SELECT 1 FROM "candidate_links" l
              WHERE l."candidate_id" = c."id" AND l."created_at" <= c."created_at");
--> statement-breakpoint

-- Careers form: the candidate's own consent plus a call requested from the form.
UPDATE "candidates" c SET "source" = 'careers_form'
WHERE c."source" = 'manual'
  AND c."consent_source" = 'candidate'
  AND EXISTS (SELECT 1 FROM "call_requests" r WHERE r."candidate_id" = c."id" AND r."source" = 'embed');
--> statement-breakpoint

-- /v1: customer-recorded consent. The dashboard and CSV upload never record any.
UPDATE "candidates" c SET "source" = 'api'
WHERE c."source" = 'manual'
  AND c."consent_source" = 'customer';
--> statement-breakpoint

ALTER TABLE "candidates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "zoho_applicants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "candidate_links" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "call_requests" FORCE ROW LEVEL SECURITY;
