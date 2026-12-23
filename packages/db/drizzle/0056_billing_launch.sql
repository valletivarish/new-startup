-- ---------------------------------------------------------------------------
-- Billing ready for launch (22 Dec 2026).
--
--   cost_services       a price can be kept in the supplier's own currency (dollars), converted by ONE
--                       rupee rate (the usd_inr row); a rate per Gemini model, a cached-token rate,
--                       Plivo with 30-second pulses, and the corrected prices of
--                       docs/platform/06-costs-and-pricing.md section 8. Calls already priced keep
--                       the figures they were priced with: no call_cost_ledger row is rewritten.
--   call_cost_ledger    which model and which carrier priced a call (null on older rows)
--   billing_orders      the amount paid, and when an unpaid order was cancelled
--   credit_ledger       a note on a correction
--   signup_trial_phones one proven phone number gets the free sign-up minutes once, across companies
--   billing_sweeps      one row per run of the billing sweep: an admin screen and /health read the last
-- ---------------------------------------------------------------------------

-- cost_services ---------------------------------------------------------------
ALTER TABLE "cost_services" DROP CONSTRAINT "cost_services_billing_check";
--> statement-breakpoint
ALTER TABLE "cost_services" ADD CONSTRAINT "cost_services_billing_check"
  CHECK ("billing" IN ('per_minute', 'per_1k_chars', 'per_1m_tokens_in', 'per_1m_tokens_out', 'per_1m_tokens_cached',
                       'per_credit', 'monthly_fixed', 'exchange_rate', 'setting'));
--> statement-breakpoint
-- currency 'USD': supplier_rate is the supplier's price in dollars; the rupee price is supplier_rate x usd_inr.
ALTER TABLE "cost_services"
  ADD COLUMN "currency" text DEFAULT 'INR' NOT NULL CHECK ("currency" IN ('INR', 'USD')),
  ADD COLUMN "supplier_rate" numeric(14, 6) CHECK ("supplier_rate" >= 0),
  ADD CONSTRAINT "cost_services_usd_has_rate" CHECK ("currency" = 'INR' OR "supplier_rate" IS NOT NULL);
--> statement-breakpoint

-- cost_services has FORCE RLS: write the price rows as platform admin, this transaction only.
SELECT set_config('app.platform_admin', 'on', true);
--> statement-breakpoint

INSERT INTO "cost_services" ("key", "name", "vendor", "used_for", "billing", "rate_inr", "status", "notes") VALUES
  ('usd_inr', 'Rupees per US dollar', 'Market', 'Turns every price kept in dollars into rupees', 'exchange_rate', 92.3, 'in_use',
   '21 Dec 2026 (Trading Economics); 2026 range 92.0 to 96.8. Change it here and every dollar price follows. Old calls keep the figure they were priced with.'),
  ('plivo_minute', 'Plivo calls', 'Plivo', 'Phone line for every call', 'per_minute', 0.38, 'testing',
   'India rate, billed in 30-second pulses (a started 30 seconds costs half this). Page does not say if GST is included.'),
  ('ring_pulses', 'Ring time billed (pulses)', 'Plivo', 'Pulses charged for a call that rang and was never answered', 'setting', 0, 'in_use',
   'Set to 1 or 2 if Plivo bills ringing. Not found on its pricing page, so it stays 0 until Plivo answers in writing.')
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint

INSERT INTO "cost_services" ("key", "name", "vendor", "used_for", "billing", "rate_inr", "currency", "supplier_rate", "status", "notes") VALUES
  ('gemini_cached', 'Gemini 3.5 Flash cached input', 'Google', 'Thinking, answers (input tokens read from the cache)', 'per_1m_tokens_cached', 0, 'USD', 0.15, 'in_use',
   'Per 1M cached tokens; a cache hit costs a tenth of a fresh input token'),
  ('gemini_flash_lite_input', 'Gemini 3.5 Flash-Lite in', 'Google', 'Thinking, answers (input tokens), Flash-Lite calls', 'per_1m_tokens_in', 0, 'USD', 0.30, 'testing', NULL),
  ('gemini_flash_lite_output', 'Gemini 3.5 Flash-Lite out', 'Google', 'Thinking, answers (output tokens), Flash-Lite calls', 'per_1m_tokens_out', 0, 'USD', 2.50, 'testing', NULL),
  ('gemini_flash_lite_cached', 'Gemini 3.5 Flash-Lite cached input', 'Google', 'Input tokens read from the cache, Flash-Lite calls', 'per_1m_tokens_cached', 0, 'USD', 0.03, 'testing', NULL)
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint

-- Corrected prices (section 8, items 1, 5 to 9), each in the supplier's currency.
UPDATE "cost_services" SET "currency" = 'USD', "supplier_rate" = 1.50, "name" = 'Gemini 3.5 Flash in',
  "notes" = 'USD 1.50 per 1M input tokens. Was the 2.5 Flash-Lite price. Mumbai endpoint adds 10%: not applied, availability unconfirmed.', "updated_at" = now()
WHERE "key" = 'gemini_input';
--> statement-breakpoint
UPDATE "cost_services" SET "currency" = 'USD', "supplier_rate" = 9.00, "name" = 'Gemini 3.5 Flash out',
  "notes" = 'USD 9.00 per 1M output tokens. Was the 2.5 Flash-Lite price.', "updated_at" = now()
WHERE "key" = 'gemini_output';
--> statement-breakpoint
UPDATE "cost_services" SET "currency" = 'USD', "supplier_rate" = 0.0058, "updated_at" = now(),
  "notes" = 'USD 0.0058 a minute, multilingual (single-language is 0.0048)'
WHERE "key" = 'deepgram_stt';
--> statement-breakpoint
UPDATE "cost_services" SET "rate_inr" = 3.00, "updated_at" = now(), "notes" = 'Bulbul v3, Rs 3.00 per 1,000 characters (v4 Flash is 2.00)'
WHERE "key" = 'sarvam_tts';
--> statement-breakpoint
UPDATE "cost_services" SET "currency" = 'USD', "supplier_rate" = 0.04, "updated_at" = now(), "notes" = 'v4 Turbo, USD 0.04 per 1,000 characters. Off, but old calls may still be priced.'
WHERE "key" = 'elevenlabs_tts';
--> statement-breakpoint
UPDATE "cost_services" SET "currency" = 'USD', "supplier_rate" = 0.016667, "updated_at" = now(),
  "notes" = '750 audio tokens x USD 10 per 1M for 450 characters = USD 0.0167 per 1,000 characters'
WHERE "key" = 'gemini_flash_tts';
--> statement-breakpoint
UPDATE "cost_services" SET "currency" = 'USD', "supplier_rate" = 0.03, "updated_at" = now(), "notes" = 'USD 30 per 1M characters'
WHERE "key" = 'google_tts';
--> statement-breakpoint
UPDATE "cost_services" SET "currency" = 'USD', "supplier_rate" = 0.016, "updated_at" = now(), "notes" = 'Chirp 2 streaming, USD 0.016 a minute, before volume tiers'
WHERE "key" = 'google_stt';
--> statement-breakpoint
-- Keep rate_inr in step for anything that still reads it directly (the app converts on every read).
UPDATE "cost_services" SET "rate_inr" = round("supplier_rate" * 92.3, 6) WHERE "currency" = 'USD';
--> statement-breakpoint

SELECT set_config('app.platform_admin', '', true);
--> statement-breakpoint

-- call_cost_ledger ------------------------------------------------------------
ALTER TABLE "call_cost_ledger" ADD COLUMN "llm_model" text;
--> statement-breakpoint
ALTER TABLE "call_cost_ledger" ADD COLUMN "carrier" text;
--> statement-breakpoint

-- orders ----------------------------------------------------------------------
ALTER TABLE "billing_orders" ADD COLUMN "paid_paise" bigint CHECK ("paid_paise" IS NULL OR "paid_paise" >= 0);
--> statement-breakpoint
ALTER TABLE "billing_orders" ADD COLUMN "cancelled_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD COLUMN "note" text CHECK (char_length("note") <= 300);
--> statement-breakpoint

-- The free sign-up minutes: once per proven phone number, across companies. Only a hash is kept.
CREATE TABLE "signup_trial_phones" (
  "phone_hash" text PRIMARY KEY NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "signup_trial_phones" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "signup_trial_phones" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "signup_trial_phones_tenant_isolation" ON "signup_trial_phones" FOR ALL
  USING ("organization_id" = current_org_id()) WITH CHECK ("organization_id" = current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON "signup_trial_phones" TO platform_app;
--> statement-breakpoint

-- One row per run of the billing sweep. Holds no company data, so no RLS (like invoice_counters).
CREATE TABLE "billing_sweeps" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "started_at" timestamp with time zone NOT NULL,
  "finished_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ok" boolean NOT NULL,
  "companies" integer NOT NULL DEFAULT 0,
  "calls_billed" integer NOT NULL DEFAULT 0,
  "orders_expired" integer NOT NULL DEFAULT 0,
  "error" text
);
--> statement-breakpoint
CREATE INDEX "billing_sweeps_finished_idx" ON "billing_sweeps" ("finished_at");
--> statement-breakpoint
GRANT SELECT, INSERT ON "billing_sweeps" TO platform_app;
