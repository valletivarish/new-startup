-- ---------------------------------------------------------------------------
-- Billing in minutes (15 Dec 2026). Replaces the ₹20-per-completed-call price.
--
-- What a customer buys is described by the versioned plan catalog in the API
-- (apps/api/src/credits/catalog.data.ts); these tables record what was bought and used, and each
-- purchase keeps the catalog version it was sold under.
--
--   billing_orders       something to pay for: a membership, an upgrade, extra minutes
--   memberships          a plan bought for a term, its 30-day cycles, pause days and end date
--   membership_pauses    each pause, with the whole days it counted
--   credit_entitlements  each source of minutes (trial, goodwill, a cycle, extra minutes): spend
--                        priority and validity. A pause moves valid_until out.
--   credit_ledger        append-only minutes in milli-minutes (1 minute = 1000): grant +, debit −
--                        (once per call and entitlement), adjustment ±. Balance = rows on live
--                        entitlements + rows on none (an overdraft made when nothing was live).
--   credit_invoices      a GST tax invoice per paid order; invoice_counters numbers them per
--                        financial year; credit_notices makes each billing email go out once.
-- ---------------------------------------------------------------------------

CREATE TABLE "billing_orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" text NOT NULL CHECK ("kind" IN ('membership', 'upgrade', 'extra')),
  "catalog_version" text NOT NULL,
  "plan_id" text,
  "term_months" integer,
  "minutes" integer,
  "description" text NOT NULL,
  "taxable_paise" bigint NOT NULL CHECK ("taxable_paise" >= 0),
  "gst_paise" bigint NOT NULL CHECK ("gst_paise" >= 0),
  "total_paise" bigint NOT NULL,
  "status" text NOT NULL DEFAULT 'awaiting_payment' CHECK ("status" IN ('awaiting_payment', 'paid', 'void')),
  "provider" text NOT NULL,
  "payment_ref" text UNIQUE,
  "buyer_name" text NOT NULL,
  "buyer_gstin" text,
  "buyer_state" text,
  "accepted_terms_at" timestamp with time zone NOT NULL,
  "membership_id" uuid,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "paid_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "billing_orders_org_idx" ON "billing_orders" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX "billing_orders_waiting_idx" ON "billing_orders" ("created_at") WHERE "status" = 'awaiting_payment';
--> statement-breakpoint

-- starts_at is null while a renewal waits for the membership before it to end.
CREATE TABLE "memberships" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL UNIQUE REFERENCES "billing_orders"("id"),
  "catalog_version" text NOT NULL,
  "plan_id" text NOT NULL,
  "plan_label" text NOT NULL,
  "minutes_per_cycle" integer NOT NULL CHECK ("minutes_per_cycle" > 0),
  "cycle_paise" bigint NOT NULL,
  "term_months" integer NOT NULL,
  "discount_bp" integer NOT NULL,
  "cycles_total" integer NOT NULL CHECK ("cycles_total" > 0),
  "cycle_index" integer NOT NULL DEFAULT 0,
  "starts_at" timestamp with time zone,
  "cycle_ends_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "pause_days_allowed" integer NOT NULL,
  "pause_days_used" integer NOT NULL DEFAULT 0 CHECK ("pause_days_used" >= 0),
  "next_plan_id" text,
  "next_plan_label" text,
  "next_minutes_per_cycle" integer,
  "next_cycle_paise" bigint,
  "cancelled_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CHECK ("pause_days_used" <= "pause_days_allowed")
);
--> statement-breakpoint
CREATE INDEX "memberships_org_idx" ON "memberships" ("organization_id", "ends_at");
--> statement-breakpoint
ALTER TABLE "billing_orders" ADD CONSTRAINT "billing_orders_membership_fk"
  FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL;
--> statement-breakpoint

CREATE TABLE "membership_pauses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "memberships"("id") ON DELETE CASCADE,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "days" integer NOT NULL CHECK ("days" >= 0),
  "ended_at" timestamp with time zone,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "membership_pauses_membership_idx" ON "membership_pauses" ("membership_id", "starts_at");
--> statement-breakpoint

CREATE TABLE "credit_entitlements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "source" text NOT NULL CHECK ("source" IN ('trial', 'goodwill', 'cycle', 'extra')),
  "priority" integer NOT NULL,
  "milli_granted" bigint NOT NULL CHECK ("milli_granted" > 0),
  "valid_from" timestamp with time zone NOT NULL,
  "valid_until" timestamp with time zone,
  "ref" text NOT NULL UNIQUE,
  "catalog_version" text NOT NULL,
  "membership_id" uuid REFERENCES "memberships"("id") ON DELETE SET NULL,
  "order_id" uuid REFERENCES "billing_orders"("id"),
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "credit_entitlements_org_idx" ON "credit_entitlements" ("organization_id", "valid_until");
--> statement-breakpoint

CREATE TABLE "credit_ledger" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" text NOT NULL CHECK ("kind" IN ('grant', 'debit', 'adjustment')),
  "entitlement_id" uuid REFERENCES "credit_entitlements"("id"),
  "milli_credits" bigint NOT NULL,
  "voice_session_id" uuid REFERENCES "voice_sessions"("id") ON DELETE SET NULL,
  "product" text,
  "seconds" integer,
  "source" text,
  -- Debits only: "debit:<call>:<entitlement>", so a call is never debited twice.
  "ref" text UNIQUE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "credit_ledger_org_idx" ON "credit_ledger" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX "credit_ledger_entitlement_idx" ON "credit_ledger" ("entitlement_id");
--> statement-breakpoint
CREATE INDEX "credit_ledger_session_idx" ON "credit_ledger" ("voice_session_id");
--> statement-breakpoint

CREATE TABLE "credit_invoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "number" text NOT NULL UNIQUE,
  "order_id" uuid NOT NULL UNIQUE REFERENCES "billing_orders"("id"),
  "description" text NOT NULL,
  "minutes" integer,
  "taxable_paise" bigint NOT NULL CHECK ("taxable_paise" >= 0),
  "gst_paise" bigint NOT NULL CHECK ("gst_paise" >= 0),
  "total_paise" bigint NOT NULL,
  "gst_rate_bp" integer NOT NULL,
  "sac" text NOT NULL,
  "seller_name" text NOT NULL,
  "seller_gstin" text,
  "seller_state" text NOT NULL,
  "buyer_name" text NOT NULL,
  "buyer_gstin" text,
  "buyer_state" text,
  "payment_ref" text NOT NULL,
  "issued_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "credit_invoices_org_idx" ON "credit_invoices" ("organization_id", "issued_at");
--> statement-breakpoint

-- Holds no company data, so no RLS; the row update locks the counter until the order commits.
CREATE TABLE "invoice_counters" (
  "financial_year" text PRIMARY KEY NOT NULL,
  "last_number" integer NOT NULL
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "invoice_counters" TO platform_app;
--> statement-breakpoint

CREATE TABLE "credit_notices" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "ref" text NOT NULL,
  "sent_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("organization_id", "kind", "ref")
);
--> statement-breakpoint

-- Tenant isolation on every table with company data.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['billing_orders', 'memberships', 'membership_pauses', 'credit_entitlements',
                           'credit_ledger', 'credit_invoices', 'credit_notices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (organization_id = current_org_id()) WITH CHECK (organization_id = current_org_id())',
                   t || '_tenant_isolation', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- The ledger, invoices and notices are append-only for the app.
GRANT SELECT, INSERT ON "credit_ledger", "credit_invoices", "credit_notices" TO platform_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "billing_orders", "memberships", "membership_pauses", "credit_entitlements" TO platform_app;
--> statement-breakpoint

-- Longest hiring call per company (null = the 8-minute default).
ALTER TABLE "org_call_limits"
  ADD COLUMN "max_call_seconds" integer CHECK ("max_call_seconds" IS NULL OR "max_call_seconds" BETWEEN 60 AND 1800);
--> statement-breakpoint

-- Characters a Gemini-voice call spoke with the Chirp voice after Gemini failed: priced at Chirp's rate.
ALTER TABLE "call_cost_ledger" ADD COLUMN "tts_fallback_characters" integer;
--> statement-breakpoint

-- Who asked for a queued call, so a call held for minutes can go out in their name later.
ALTER TABLE "call_requests" ADD COLUMN "requested_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;
