/** Billing in minutes (migration 0051). Plain tenant RLS; invoice_counters holds no company data. */

import { bigint, boolean, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { organizations } from './organizations.js';
import { voiceSessions } from './voice.js';

const tstz = (name: string) => timestamp(name, { withTimezone: true });
const org = () => uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' });
const paise = (name: string) => bigint(name, { mode: 'number' });

export const billingOrders = pgTable('billing_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: org(),
  /** membership | upgrade | extra */
  kind: text('kind').notNull(),
  catalogVersion: text('catalog_version').notNull(),
  planId: text('plan_id'),
  termMonths: integer('term_months'),
  minutes: integer('minutes'),
  description: text('description').notNull(),
  taxablePaise: paise('taxable_paise').notNull(),
  gstPaise: paise('gst_paise').notNull(),
  totalPaise: paise('total_paise').notNull(),
  /** awaiting_payment | paid | void */
  status: text('status').notNull().default('awaiting_payment'),
  provider: text('provider').notNull(),
  paymentRef: text('payment_ref').unique(),
  buyerName: text('buyer_name').notNull(),
  buyerGstin: text('buyer_gstin'),
  buyerState: text('buyer_state'),
  acceptedTermsAt: tstz('accepted_terms_at').notNull(),
  membershipId: uuid('membership_id'),
  createdByUserId: uuid('created_by_user_id'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  paidAt: tstz('paid_at'),
  /** What the payment was for, in paise: checked against total_paise when it arrives. */
  paidPaise: paise('paid_paise'),
  /** Set when an unpaid order was cancelled (status 'void'). */
  cancelledAt: tstz('cancelled_at'),
});

export const memberships = pgTable('memberships', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: org(),
  orderId: uuid('order_id').notNull().unique().references(() => billingOrders.id),
  catalogVersion: text('catalog_version').notNull(),
  planId: text('plan_id').notNull(),
  planLabel: text('plan_label').notNull(),
  minutesPerCycle: integer('minutes_per_cycle').notNull(),
  cyclePaise: paise('cycle_paise').notNull(),
  termMonths: integer('term_months').notNull(),
  discountBp: integer('discount_bp').notNull(),
  cyclesTotal: integer('cycles_total').notNull(),
  cycleIndex: integer('cycle_index').notNull().default(0),
  startsAt: tstz('starts_at'),
  cycleEndsAt: tstz('cycle_ends_at'),
  endsAt: tstz('ends_at'),
  pauseDaysAllowed: integer('pause_days_allowed').notNull(),
  pauseDaysUsed: integer('pause_days_used').notNull().default(0),
  nextPlanId: text('next_plan_id'),
  nextPlanLabel: text('next_plan_label'),
  nextMinutesPerCycle: integer('next_minutes_per_cycle'),
  nextCyclePaise: paise('next_cycle_paise'),
  cancelledAt: tstz('cancelled_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const membershipPauses = pgTable('membership_pauses', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: org(),
  membershipId: uuid('membership_id').notNull().references(() => memberships.id, { onDelete: 'cascade' }),
  startsAt: tstz('starts_at').notNull(),
  endsAt: tstz('ends_at').notNull(),
  days: integer('days').notNull(),
  endedAt: tstz('ended_at'),
  createdByUserId: uuid('created_by_user_id'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const creditEntitlements = pgTable('credit_entitlements', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: org(),
  /** trial | goodwill | cycle | extra */
  source: text('source').notNull(),
  priority: integer('priority').notNull(),
  milliGranted: bigint('milli_granted', { mode: 'number' }).notNull(),
  validFrom: tstz('valid_from').notNull(),
  validUntil: tstz('valid_until'),
  ref: text('ref').notNull().unique(),
  catalogVersion: text('catalog_version').notNull(),
  membershipId: uuid('membership_id').references(() => memberships.id, { onDelete: 'set null' }),
  orderId: uuid('order_id').references(() => billingOrders.id),
  note: text('note'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const creditLedger = pgTable(
  'credit_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: org(),
    /** grant | debit | adjustment */
    kind: text('kind').notNull(),
    entitlementId: uuid('entitlement_id').references(() => creditEntitlements.id),
    /** Signed; 1000 = one minute. */
    milliCredits: bigint('milli_credits', { mode: 'number' }).notNull(),
    voiceSessionId: uuid('voice_session_id').references(() => voiceSessions.id, { onDelete: 'set null' }),
    product: text('product'),
    seconds: integer('seconds'),
    source: text('source'),
    ref: text('ref').unique(),
    /** Why, on a correction. */
    note: text('note'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('credit_ledger_org_idx').on(t.organizationId, t.createdAt)],
);

export const creditInvoices = pgTable('credit_invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: org(),
  number: text('number').notNull().unique(),
  orderId: uuid('order_id').notNull().unique().references(() => billingOrders.id),
  description: text('description').notNull(),
  minutes: integer('minutes'),
  taxablePaise: paise('taxable_paise').notNull(),
  gstPaise: paise('gst_paise').notNull(),
  totalPaise: paise('total_paise').notNull(),
  gstRateBp: integer('gst_rate_bp').notNull(),
  sac: text('sac').notNull(),
  sellerName: text('seller_name').notNull(),
  sellerGstin: text('seller_gstin'),
  sellerState: text('seller_state').notNull(),
  buyerName: text('buyer_name').notNull(),
  buyerGstin: text('buyer_gstin'),
  buyerState: text('buyer_state'),
  paymentRef: text('payment_ref').notNull(),
  issuedAt: tstz('issued_at').notNull().defaultNow(),
});

export const invoiceCounters = pgTable('invoice_counters', {
  financialYear: text('financial_year').primaryKey(),
  lastNumber: integer('last_number').notNull(),
});

export const creditNotices = pgTable(
  'credit_notices',
  {
    organizationId: org(),
    kind: text('kind').notNull(),
    ref: text('ref').notNull(),
    sentAt: tstz('sent_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.kind, t.ref] })],
);

/** The free sign-up minutes go once to each proven phone number (migration 0056); only a hash is kept. */
export const signupTrialPhones = pgTable('signup_trial_phones', {
  phoneHash: text('phone_hash').primaryKey(),
  organizationId: org(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** One row per run of the billing sweep; holds no company data, so no RLS. */
export const billingSweeps = pgTable('billing_sweeps', {
  id: uuid('id').primaryKey().defaultRandom(),
  startedAt: tstz('started_at').notNull(),
  finishedAt: tstz('finished_at').notNull().defaultNow(),
  ok: boolean('ok').notNull(),
  companies: integer('companies').notNull().default(0),
  callsBilled: integer('calls_billed').notNull().default(0),
  ordersExpired: integer('orders_expired').notNull().default(0),
  error: text('error'),
});
