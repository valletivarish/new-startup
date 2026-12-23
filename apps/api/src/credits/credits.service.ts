/**
 * Billing in minutes: the one service the rest of the API talks to. It wires the parts together and
 * holds no prices or rules of its own:
 *
 *   PlanCatalog       catalog.ts       what can be bought and every price, as versioned data
 *   MembershipPolicy  membership.ts    terms, cycles, pauses and upgrades
 *   Meter, RatingRule rating.ts        a finished call → usage → minutes
 *   Ledger            ledger.ts        entitlements and append-only rows; reserve and settle
 *   PaymentProvider   payments.ts      how an order is paid (manual today)
 *   InvoiceIssuer     invoices.ts      a GST tax invoice per paid order
 * Our own cost per minute stays in costs/ and never feeds these prices.
 *
 * Calls:
 *   reserve   inside the transaction that inserts a real call's session: locks the company row, rolls
 *             the membership to the current cycle, refuses while it is paused or when the balance less
 *             one call cap per call still running is not above zero. A running call is never cut off,
 *             so the most a company can owe is one call.
 *   settle    when a call ends or fails: meter, rate, charge once; a later figure adjusts. Safe to
 *             repeat.
 * Money:
 *   checkout  the customer orders a membership, an upgrade or extra minutes (terms accepted, state
 *             given); the payment provider takes it from there. Closed in production until the seller
 *             GSTIN is set (sellingOpen).
 *   fulfil    a payment arrived (an admin today, a gateway webhook later): the amount is checked, the
 *             order is paid exactly once, minutes or the membership are granted, the invoice is issued
 *             and emailed, held calls resume.
 * Upkeep:
 *   sweep     hourly: starts waiting renewals, bills ended calls nobody settled, cancels orders unpaid
 *             for too long, sends the renewal and "ended" emails, and leaves a row in billing_sweeps.
 */

import { createHash, randomUUID } from 'node:crypto';

import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import type { NotificationProvider } from '@platform/providers';

import type { AuditService } from '../audit/audit.service.js';
import type { Env } from '../config.js';
import { ApiError } from '../errors.js';
import { minutesEmail, type MinutesEmail } from '../notifications/email-templates.js';
import {
  catalogVersion,
  currentCatalog,
  cyclePaise,
  offeredPlans,
  ruleFor,
  type Catalog,
  type EntitlementSource,
} from './catalog.js';
import { buyerStateOf, GST_STATES, STATE_NAMES } from './gst-states.js';
import { createGstInvoiceIssuer, type Invoice, type InvoiceIssuer } from './invoices.js';
import { allocate, balance, charge, grant, lots, type Tx } from './ledger.js';
import { addDays, MEMBERSHIP_POLICIES, price, type MembershipState } from './membership.js';
import { manualProvider, type PaymentProvider } from './payments.js';
import { meterCall, MILLI_PER_MINUTE, rate } from './rating.js';
import { readSweepStatus, type SweepStatus } from './sweep-status.js';

export type { Invoice } from './invoices.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
/** Hiring call cap when a company has not set its own. */
export const DEFAULT_MAX_CALL_SECONDS = 480;
/** An order nobody paid for this long is cancelled by the sweep. */
export const ORDER_EXPIRY_DAYS = 14;
/** Ended calls older than this that were never billed are left alone by the sweep. */
const RECONCILE_DAYS = 30;
// CA to confirm: GSTIN format check (15 characters: state code, PAN, entity, Z, checksum).
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export interface Actor {
  organizationId: string;
  userId: string;
}

export type CheckoutInput = {
  acceptTerms: true;
  buyerName?: string | null;
  buyerGstin?: string | null;
  buyerState?: string | null;
} & ({ kind: 'membership'; planId: string; months: number } | { kind: 'upgrade'; planId: string } | { kind: 'extra'; minutes: number });

export interface MembershipView {
  id: string;
  planId: string;
  plan: string;
  termMonths: number;
  minutesPerCycle: number;
  startsAt: string;
  endsAt: string;
  cycle: number;
  cycles: number;
  cycleEndsAt: string;
  cycleMinutesLeft: number;
  pauseDaysAllowed: number;
  pauseDaysLeft: number;
  pause: { startsAt: string; endsAt: string; active: boolean } | null;
  cancelled: boolean;
  nextPlan: string | null;
  renewal: { plan: string; termMonths: number } | null;
  upgrades: { planId: string; plan: string; cycles: number; taxableInr: number; gstInr: number; totalInr: number }[];
}

export interface BillingSummary {
  /** Minutes left, to one decimal place; negative while a call ran past zero. */
  minutesLeft: number;
  /** Minutes set aside for calls running now. */
  heldMinutes: number;
  paused: boolean;
  membership: MembershipView | null;
  /** Live minutes by where they came from. */
  sources: { source: EntitlementSource; minutes: number; validUntil: string | null }[];
  offer: {
    catalogVersion: string;
    plans: { id: string; label: string; minutesPerCycle: number; monthlyInr: number }[];
    terms: { months: number; discountPercent: number; pauseDays: number }[];
    prices: { planId: string; months: number; taxableInr: number; gstInr: number; totalInr: number; perMinuteInr: number }[];
    extra: { perMinuteInr: number; minInr: number; needsMembership: boolean } | null;
    /** States a buyer can pick; the state decides CGST and SGST or IGST. */
    states: readonly string[];
    gstPercent: number;
    cycleDays: number;
  };
  orders: { id: string; description: string; totalInr: number; createdAt: string }[];
  /** Whether memberships are on sale. Closed in production until the seller GSTIN is set. */
  selling: { open: boolean; contactEmail: string };
  freeTestMinutesLeft: number;
  maxCallMinutes: number;
  calls: { voiceSessionId: string; at: string; job: string | null; kind: 'screening' | 'reception' | 'other'; seconds: number; minutesUsed: number; free: string | null; practice: boolean }[];
  invoices: Invoice[];
}

export interface CreditsService {
  /**
   * Longest call for this company, in seconds (org_call_limits.max_call_seconds: set by our team, lowered by the company, O20).
   * With an assistant's own call length it is the shorter of the two: an assistant never runs past the workspace.
   */
  maxCallSeconds(tx: Tx, organizationId: string, assistantSeconds?: number | null): Promise<number>;
  /** Call inside the transaction that inserts a real call's session, before the insert. */
  reserve(tx: Tx, organizationId: string, now: Date): Promise<void>;
  /** reserve's check without a session, for the pre-dial checks; emails the company once when out. */
  assertCanDial(organizationId: string, now: Date): Promise<void>;
  /**
   * A browser practice call may start: the free practice time (600 s a company, ever) is not used up, or the
   * company still has minutes to pay with. Returns the seconds the call may run on both together; the part past the
   * free time is charged when the call ends (settle). Refuses with the plain reason when neither is left.
   */
  assertTestMinutesLeft(tx: Tx, organizationId: string): Promise<number>;
  isPaused(organizationId: string): Promise<boolean>;
  settle(organizationId: string, voiceSessionId: string, figure?: { source: 'bot' | 'carrier'; seconds: number }): Promise<void>;
  /**
   * The 15 free sign-up minutes, once per company and once per proven phone number. The number is the
   * one passed, else the company's verified number. With neither it grants only outside production
   * (sign-up in tests and development); in production plain sign-up gets nothing.
   */
  grantSignup(organizationId: string, provenPhone?: string | null): Promise<void>;
  checkout(actor: Actor, input: CheckoutInput): Promise<{ orderId: string; description: string; totalInr: number; redirectUrl: string | null }>;
  /** A payment arrived for an order. The gateway seam: a webhook calls this with the provider's payment id. */
  fulfil(input: {
    organizationId: string;
    orderId: string;
    paymentRef: string;
    /** What was paid, in paise: a gateway always sends it. Refused unless it equals the order's total. A manual mark-paid may leave it out (the total is recorded). */
    paidPaise?: number;
    byUserId: string | null;
  }): Promise<Invoice>;
  /** Cancel an unpaid order (the customer, or a platform admin). Cancelling twice is fine; a paid order cannot be cancelled. */
  cancelOrder(actor: Actor, orderId: string, by?: 'customer' | 'admin'): Promise<void>;
  /** A company's latest ledger rows, newest first (platform admin). */
  ledgerRows(organizationId: string, limit: number): Promise<LedgerRow[]>;
  /** A signed correction in minutes with a reason: positive adds minutes, negative takes them back (platform admin). */
  correct(byUserId: string, input: { organizationId: string; minutes: number; reason: string }): Promise<void>;
  /** Settle one call again (platform admin); safe to repeat. True when the ledger changed. */
  resettle(byUserId: string, organizationId: string, voiceSessionId: string): Promise<boolean>;
  /** Seconds of free browser practice left. */
  testSecondsLeft(tx: Tx, organizationId: string): Promise<number>;
  /** Free practice seconds left and the seconds the company's minutes cover after them (GET /agents/:id/practice). */
  practiceLeft(tx: Tx, organizationId: string): Promise<{ freeSeconds: number; paidSeconds: number }>;
  /** The last run of the sweep, for the admin screen. */
  sweepStatus(): Promise<SweepStatus | null>;
  /** Minutes for a billing error or a service failure: the only form a refund takes. */
  goodwill(byUserId: string, input: { organizationId: string; minutes: number; reason: string }): Promise<void>;
  pause(actor: Actor, lastDay: string): Promise<void>;
  resume(actor: Actor): Promise<void>;
  cancel(actor: Actor): Promise<void>;
  undoCancel(actor: Actor): Promise<void>;
  summary(organizationId: string): Promise<BillingSummary>;
  invoice(organizationId: string, invoiceId: string): Promise<Invoice>;
  /** Runs the upkeep and records a row in billing_sweeps. Returns how many unbilled calls it billed. */
  sweep(now: Date): Promise<{ callsBilled: number; ordersExpired: number }>;
}

export interface LedgerRow {
  id: string;
  at: string;
  kind: 'grant' | 'debit' | 'adjustment';
  minutes: number;
  source: string | null;
  product: string | null;
  seconds: number | null;
  voiceSessionId: string | null;
  note: string | null;
}

export interface CreditsDeps {
  database: Database;
  env: Pick<
    Env,
    | 'CREDITS_ENFORCED'
    | 'CREDITS_BIG_PACK_ENABLED'
    | 'NODE_ENV'
    | 'INVOICE_SELLER_NAME'
    | 'INVOICE_SELLER_GSTIN'
    | 'INVOICE_SELLER_STATE'
    | 'INVOICE_SERIES'
    | 'INVOICE_SAC'
    | 'VOICE_MAX_CALL_SECONDS'
    | 'WEB_URL'
    | 'SUPPORT_EMAIL'
  >;
  notifications?: NotificationProvider | null;
  /** Calls held for minutes or a pause go back to the queue (call-requests). */
  resumeHeld?: (organizationId: string) => Promise<void>;
  /** Minutes ran low for a batch: tells the endpoints that chose `minutes.low` (05 J2). Must not throw. */
  emitLow?: (organizationId: string, data: { minutesLeft: number; threshold: number }, batchId: string) => Promise<void>;
  audit?: AuditService;
  logger?: { warn(obj: object, msg: string): void };
  now?: () => Date;
  /** The catalog new purchases use; tests swap it. */
  catalog?: Catalog;
  payments?: PaymentProvider;
  invoices?: InvoiceIssuer;
}

const toMinutes = (milli: number) => Math.round(milli / 100) / 10;
const inr = (paise: number) => Math.round(paise) / 100;

export function outOfMinutes(): ApiError {
  return new ApiError(
    'out_of_minutes',
    'Your minutes have run out. Add minutes in Settings, Billing, and waiting calls go out straight away.',
  );
}

/** What a person is told when browser practice has neither free time nor minutes left. Typing to the assistant still works. */
export const PRACTICE_USED = 'Your free practice minutes are used. Add minutes to keep practising.';

export function membershipPaused(): ApiError {
  return new ApiError(
    'membership_paused',
    'Your membership is paused. Calls wait and go out when you resume it in Settings, Billing.',
  );
}

interface Membership extends MembershipState {
  id: string;
  organizationId: string;
  catalogVersion: string;
  planId: string;
  planLabel: string;
  termMonths: number;
  discountBp: number;
  queued: boolean;
  nextPlanLabel: string | null;
  cancelledAt: Date | null;
  createdAt: Date;
}

interface Pause {
  id: string;
  startsAt: Date;
  endsAt: Date;
  days: number;
}

const MEMBERSHIP_COLUMNS = sql`id, organization_id, catalog_version, plan_id, plan_label, minutes_per_cycle, cycle_paise::text,
  term_months, discount_bp, cycles_total, cycle_index, starts_at::text, cycle_ends_at::text, ends_at::text,
  pause_days_allowed, pause_days_used, next_plan_id, next_plan_label, cancelled_at::text, created_at::text`;

function toMembership(r: Record<string, unknown>): Membership {
  const d = (k: string) => (r[k] ? new Date(String(r[k])) : null);
  return {
    id: String(r['id']),
    organizationId: String(r['organization_id']),
    catalogVersion: String(r['catalog_version']),
    planId: String(r['plan_id']),
    planLabel: String(r['plan_label']),
    minutesPerCycle: Number(r['minutes_per_cycle']),
    cyclePaise: Number(r['cycle_paise']),
    termMonths: Number(r['term_months']),
    discountBp: Number(r['discount_bp']),
    cyclesTotal: Number(r['cycles_total']),
    cycleIndex: Number(r['cycle_index']),
    queued: r['starts_at'] === null,
    startsAt: d('starts_at') ?? new Date(0),
    cycleEndsAt: d('cycle_ends_at') ?? new Date(0),
    endsAt: d('ends_at') ?? new Date(0),
    pauseDaysAllowed: Number(r['pause_days_allowed']),
    pauseDaysUsed: Number(r['pause_days_used']),
    hasNextPlan: r['next_plan_id'] !== null,
    nextPlanLabel: (r['next_plan_label'] as string | null) ?? null,
    cancelledAt: d('cancelled_at'),
    createdAt: d('created_at')!,
  };
}

export function createCreditsService(deps: CreditsDeps): CreditsService {
  const { database, env } = deps;
  const now = deps.now ?? (() => new Date());
  const catalog = deps.catalog ?? currentCatalog();
  const payments = deps.payments ?? manualProvider;
  const invoices =
    deps.invoices ??
    createGstInvoiceIssuer({
      series: env.INVOICE_SERIES,
      sellerName: env.INVOICE_SELLER_NAME,
      sellerGstin: env.INVOICE_SELLER_GSTIN,
      // The GSTIN's first two digits are the registered state; the setting only covers a missing GSTIN.
      sellerState: GST_STATES[env.INVOICE_SELLER_GSTIN.trim().slice(0, 2)] ?? env.INVOICE_SELLER_STATE,
      sac: env.INVOICE_SAC,
    });
  /** The catalog something was bought under. */
  const sold = (version: string) => (version === catalog.version ? catalog : catalogVersion(version));
  const policyOf = (c: Catalog) => MEMBERSHIP_POLICIES[c.membership?.policy ?? 'prepaid_term'];

  const tenant = <T>(organizationId: string, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, fn);
  const lock = (tx: Tx, organizationId: string) =>
    tx.execute(sql`select id from organizations where id = ${organizationId} for update`);
  const audit = (actor: { organizationId: string; userId: string | null }, eventType: string, metadata: Record<string, string | number | boolean | null>) =>
    deps.audit?.record({ organizationId: actor.organizationId, actorUserId: actor.userId, eventType, resourceType: 'billing', metadata });

  async function maxCallSeconds(tx: Tx, organizationId: string, assistantSeconds?: number | null): Promise<number> {
    const rows = await tx.execute<{ s: number | null }>(sql`
      select max_call_seconds as s from org_call_limits where organization_id = ${organizationId}`);
    const workspace = rows[0]?.s ?? env.VOICE_MAX_CALL_SECONDS ?? DEFAULT_MAX_CALL_SECONDS;
    return assistantSeconds && assistantSeconds > 0 ? Math.min(workspace, Math.floor(assistantSeconds)) : workspace;
  }

  /** Memberships can be sold. In production that needs the seller GSTIN, or invoices would be 'tax invoices' without one, and a way to be contacted for payment. */
  const sellingOpen = () =>
    env.NODE_ENV !== 'production' || (GSTIN.test(env.INVOICE_SELLER_GSTIN.trim().toUpperCase()) && Boolean(env.SUPPORT_EMAIL));

  /**
   * Browser practice: a test call nobody dialled (a carrier call id in the plan means "Call my phone", which is charged from
   * its first second). The sample job's calls are never counted. Needs `vs` and `s` (agent_sessions) in scope.
   */
  const PRACTICE = sql`(vs.is_test or s.channel = 'browser') and vs.provision_snapshot->>'phoneProvider' is null
    and not exists (select 1 from jobs sj where sj.id = vs.job_id and sj.is_sample)`;

  /**
   * Free practice seconds used by a company, browser calls together. A billed call counts the free part it was given.
   * One that ended but is not billed yet counts at the wall-clock time it ran, and one nobody ever closed at its
   * per-call maximum, so abandoning calls buys nothing. `liveCap` is the part of that from calls still running.
   */
  async function practiceFigures(tx: Tx, organizationId: string): Promise<{ used: number; liveCap: number }> {
    const orgCap = await maxCallSeconds(tx, organizationId);
    const rows = await tx.execute<{ used: number; live: number }>(sql`
      select coalesce(sum(
        case
          when vs.free_seconds is not null then vs.free_seconds
          -- Still waiting for its stream 20 seconds on: it never started, so it uses nothing.
          when vs.status = 'pending' and vs.ended_at is null and vs.started_at < now() - interval '20 seconds' then 0
          when vs.ended_at is not null then greatest(
            coalesce(vs.duration_seconds, 0),
            least(extract(epoch from vs.ended_at - vs.started_at), coalesce((vs.provision_snapshot->>'maxCallSeconds')::int, ${orgCap}))
          )
          when vs.status in ('pending', 'active') then coalesce((vs.provision_snapshot->>'maxCallSeconds')::int, ${orgCap})
          else coalesce(vs.duration_seconds, 0)
        end), 0)::int as used,
        coalesce(sum(coalesce((vs.provision_snapshot->>'maxCallSeconds')::int, ${orgCap}))
          filter (where vs.free_seconds is null and vs.ended_at is null
            and (vs.status = 'active' or (vs.status = 'pending' and vs.started_at >= now() - interval '20 seconds'))), 0)::int as live
      from voice_sessions vs join agent_sessions s on s.id = vs.session_id
      where vs.organization_id = ${organizationId} and ${PRACTICE}
    `);
    return { used: rows[0]?.used ?? 0, liveCap: rows[0]?.live ?? 0 };
  }
  const testSecondsLeft = async (tx: Tx, organizationId: string) =>
    Math.max(0, catalog.freeTestSeconds - (await practiceFigures(tx, organizationId)).used);

  /**
   * Calls running now that have not been settled: each holds the minutes of its own longest length (the assistant's,
   * frozen on the call), at its own rate. A browser practice call holds only what runs past the free time.
   */
  async function heldMilli(tx: Tx, organizationId: string): Promise<number> {
    const premiumBp = catalog.rating.hiring?.premiumBp ?? 10_000;
    const cap = await maxCallSeconds(tx, organizationId);
    const rows = await tx.execute<{ weighted: number }>(sql`
      select coalesce(sum(coalesce((vs.provision_snapshot->>'maxCallSeconds')::int, ${cap})
                          * case when (vs.provision_snapshot->>'premium')::boolean then ${premiumBp} else 10000 end), 0)::float as weighted
      from voice_sessions vs
      join agent_sessions s on s.id = vs.session_id and s.channel = 'phone'
      where vs.organization_id = ${organizationId}
        and (vs.is_test = false or vs.provision_snapshot->>'phoneProvider' is not null)
        and vs.status in ('pending', 'active')
        and not exists (select 1 from credit_ledger l where l.voice_session_id = vs.id and l.kind = 'debit')
    `);
    const { used, liveCap } = await practiceFigures(tx, organizationId);
    // What the free time can still cover, not counting the calls running now (they are what is being held).
    const freeLeft = Math.max(0, catalog.freeTestSeconds - (used - liveCap));
    const practiceSeconds = Math.max(0, liveCap - freeLeft);
    return Math.round(((rows[0]?.weighted ?? 0) / 10_000 + practiceSeconds) * MILLI_PER_MINUTE / 60);
  }

  function validUntil(source: EntitlementSource, c: Catalog, from: Date, m: Membership | null): Date | null {
    const v = c.entitlements[source].validity;
    if ('days' in v) return addDays(from, v.days);
    if ('never' in v) return null;
    if (!m) throw ApiError.conflict('Extra minutes come with a membership. Choose a plan first.');
    return m.cycleEndsAt;
  }

  function grantCycle(tx: Tx, m: Membership, from: Date) {
    const c = sold(m.catalogVersion);
    return grant(tx, {
      organizationId: m.organizationId,
      source: 'cycle',
      priority: c.entitlements.cycle.priority,
      milli: m.minutesPerCycle * MILLI_PER_MINUTE,
      validFrom: from,
      validUntil: m.cycleEndsAt,
      ref: `cycle:${m.id}:${m.cycleIndex}`,
      catalogVersion: m.catalogVersion,
      membershipId: m.id,
    });
  }

  async function membershipRows(tx: Tx, organizationId: string): Promise<Membership[]> {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select ${MEMBERSHIP_COLUMNS} from memberships where organization_id = ${organizationId} order by created_at
    `);
    return rows.map(toMembership);
  }

  /**
   * The membership running at `at`, after starting a waiting renewal and granting every cycle that
   * has begun. Call under the company's lock.
   */
  async function current(tx: Tx, organizationId: string, at: Date): Promise<Membership | null> {
    for (let guard = 0; guard < 500; guard++) {
      const all = await membershipRows(tx, organizationId);
      const live = all.find((m) => !m.queued && m.startsAt <= at && m.endsAt > at);
      if (live) {
        if (live.cycleEndsAt > at || live.cycleIndex >= live.cyclesTotal) return live;
        // The next cycle: a plan change waiting for it takes effect now.
        const c = sold(live.catalogVersion);
        const end = new Date(Math.min(addDays(live.cycleEndsAt, c.membership!.cycleDays).getTime(), live.endsAt.getTime()));
        await tx.execute(sql`
          update memberships set
            cycle_index = cycle_index + 1,
            cycle_ends_at = ${end.toISOString()}::timestamptz,
            plan_id = coalesce(next_plan_id, plan_id), plan_label = coalesce(next_plan_label, plan_label),
            minutes_per_cycle = coalesce(next_minutes_per_cycle, minutes_per_cycle),
            cycle_paise = coalesce(next_cycle_paise, cycle_paise),
            next_plan_id = null, next_plan_label = null, next_minutes_per_cycle = null, next_cycle_paise = null
          where id = ${live.id}
        `);
        const [next] = (await membershipRows(tx, organizationId)).filter((m) => m.id === live.id);
        await grantCycle(tx, next!, live.cycleEndsAt);
        continue;
      }
      const waiting = all.find((m) => m.queued);
      if (!waiting) return null;
      // A renewal bought while the last membership ran starts the moment it ends.
      const before = all.filter((m) => !m.queued).at(-1);
      const start = before && before.endsAt > waiting.createdAt ? before.endsAt : at;
      if (start > at) return null;
      const s = policyOf(sold(waiting.catalogVersion)).schedule(sold(waiting.catalogVersion).membership!, start, waiting.cyclesTotal);
      await tx.execute(sql`
        update memberships set starts_at = ${start.toISOString()}::timestamptz, cycle_index = 1,
          cycle_ends_at = ${s.cycleEndsAt.toISOString()}::timestamptz, ends_at = ${s.endsAt.toISOString()}::timestamptz
        where id = ${waiting.id}
      `);
      await grantCycle(tx, { ...waiting, queued: false, startsAt: start, cycleIndex: 1, cycleEndsAt: s.cycleEndsAt, endsAt: s.endsAt }, start);
    }
    throw new Error('membership roll did not settle');
  }

  /** The pause set or running on a membership at `at`, if any. */
  async function openPause(tx: Tx, membershipId: string, at: Date): Promise<Pause | null> {
    const rows = await tx.execute<{ id: string; starts_at: string; ends_at: string; days: number }>(sql`
      select id, starts_at::text, ends_at::text, days from membership_pauses
      where membership_id = ${membershipId} and ended_at is null and ends_at > ${at.toISOString()}::timestamptz
      order by starts_at limit 1
    `);
    const r = rows[0];
    return r ? { id: r.id, startsAt: new Date(r.starts_at), endsAt: new Date(r.ends_at), days: r.days } : null;
  }

  async function pausedNow(tx: Tx, m: Membership | null, at: Date): Promise<boolean> {
    if (!m) return false;
    const p = await openPause(tx, m.id, at);
    return Boolean(p && p.startsAt <= at);
  }

  /** Move a membership's clock by `days` (negative to take days back) from a pause starting at `from`. */
  async function shift(tx: Tx, m: Membership, from: Date, days: number) {
    if (days === 0) return;
    await tx.execute(sql`
      update memberships set
        pause_days_used = pause_days_used + ${days},
        cycle_ends_at = case when cycle_ends_at >= ${from.toISOString()}::timestamptz
                             then cycle_ends_at + make_interval(days => ${days}) else cycle_ends_at end,
        ends_at = ends_at + make_interval(days => ${days})
      where id = ${m.id}
    `);
    // Minutes left in the cycle (and extra minutes bought for it) wait out the pause.
    await tx.execute(sql`
      update credit_entitlements set valid_until = valid_until + make_interval(days => ${days})
      where membership_id = ${m.id} and valid_until > ${from.toISOString()}::timestamptz
    `);
  }

  async function contacts(organizationId: string): Promise<string[]> {
    const rows = await tenant(organizationId, (tx) =>
      tx.execute<{ email: string }>(sql`
        select u.email::text as email
        from organization_memberships m
        join roles r on r.id = m.role_id and r.organization_id is null and r.key in ('owner', 'administrator')
        join users u on u.id = m.user_id
        where m.organization_id = ${organizationId} and m.status = 'active'
      `),
    );
    return rows.map((r) => r.email);
  }

  /** True the first time (kind, ref) is seen for a company. */
  const once = (organizationId: string, kind: string, ref: string) =>
    tenant(organizationId, (tx) =>
      tx.execute(sql`
        insert into credit_notices (organization_id, kind, ref) values (${organizationId}, ${kind}, ${ref})
        on conflict do nothing returning ref
      `),
    ).then((r) => r.length > 0);

  async function send(to: string[], key: string, email: MinutesEmail) {
    if (!deps.notifications) return;
    const message = minutesEmail(email);
    for (const address of to) {
      try {
        await deps.notifications.sendEmail({ to: address, ...message, idempotencyKey: `${key}:${address}` });
      } catch (err) {
        deps.logger?.warn({ err: (err as Error).message, kind: email.kind }, 'credits.notice_failed');
      }
    }
  }

  async function noticeOnce(organizationId: string, kind: string, ref: string, email: MinutesEmail) {
    if (await once(organizationId, kind, ref)) await send(await contacts(organizationId), `minutes:${organizationId}:${kind}:${ref}`, email);
  }

  const web = () => env.WEB_URL.replace(/\/+$/, '');
  const billingUrl = () => `${web()}/settings/billing`;
  const istDate = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

  /**
   * Running-low and run-out emails, once per batch of minutes added. "Low" is measured against what the
   * current plan cycle, extra minutes and trial gave, not the latest grant of any kind: a small goodwill
   * credit later does not move the line.
   */
  async function checkLow(organizationId: string) {
    const at = now();
    const state = await tenant(organizationId, async (tx) => {
      const last = await tx.execute<{ id: string }>(sql`
        select id from credit_entitlements where organization_id = ${organizationId} order by created_at desc limit 1
      `);
      const live = await tx.execute<{ id: string; source: string; milli: string }>(sql`
        select id, source, milli_granted::text as milli from credit_entitlements
        where organization_id = ${organizationId} and valid_from <= ${at.toISOString()}::timestamptz
          and (valid_until is null or valid_until > ${at.toISOString()}::timestamptz)
        order by created_at desc
      `);
      return { last: last[0], live, left: await balance(tx, organizationId, at) };
    });
    if (!state.last) return;
    if (state.left <= 0) {
      await noticeOnce(organizationId, 'empty', state.last.id, { kind: 'empty', billingUrl: billingUrl() });
      return;
    }
    const own = state.live.filter((e) => e.source !== 'goodwill');
    const base = own.length ? own : state.live;
    if (!base.length) return;
    const granted = base.reduce((sum, e) => sum + Number(e.milli), 0);
    if (state.left <= catalog.lowShare * granted) {
      await noticeOnce(organizationId, 'low', base[0]!.id, {
        kind: 'low',
        minutesLeft: Math.floor(state.left / MILLI_PER_MINUTE),
        billingUrl: billingUrl(),
      });
      await deps.emitLow?.(organizationId, { minutesLeft: Math.floor(state.left / MILLI_PER_MINUTE), threshold: Math.floor((catalog.lowShare * granted) / MILLI_PER_MINUTE) }, base[0]!.id);
    }
  }

  function grantTrial(tx: Tx, organizationId: string, ref: string, minutes: number, at: Date) {
    if (minutes <= 0) return Promise.resolve(null);
    return grant(tx, {
      organizationId,
      source: 'trial',
      priority: catalog.entitlements.trial.priority,
      milli: minutes * MILLI_PER_MINUTE,
      validFrom: at,
      validUntil: validUntil('trial', catalog, at, null),
      ref,
      catalogVersion: catalog.version,
    });
  }

  async function orgName(tx: Tx, organizationId: string): Promise<string> {
    const rows = await tx.execute<{ name: string }>(sql`select name from organizations where id = ${organizationId}`);
    return rows[0]?.name ?? 'Company';
  }

  /** Who may still be offered an upgrade, and at what price. */
  function upgrades(m: Membership): MembershipView['upgrades'] {
    const c = sold(m.catalogVersion);
    return offeredPlans(catalog, env).flatMap((p) => {
      const q = policyOf(c).upgradeQuote(catalog, m, p, m.discountBp);
      return 'refused' in q
        ? []
        : [{ planId: p.id, plan: p.label, cycles: q.cycles, taxableInr: inr(q.taxablePaise), gstInr: inr(q.gstPaise), totalInr: inr(q.totalPaise) }];
    });
  }

  async function assertMayCall(tx: Tx, organizationId: string, at: Date) {
    const m = await current(tx, organizationId, at);
    if (await pausedNow(tx, m, at)) throw membershipPaused();
    if (!env.CREDITS_ENFORCED) return;
    if ((await balance(tx, organizationId, at)) - (await heldMilli(tx, organizationId)) <= 0) throw outOfMinutes();
  }

  /**
   * What a browser practice call can run on: the free seconds left, and the seconds the company's minutes cover once
   * those are used. Past the free time a practice call uses the company's minutes. Where minutes are not enforced the
   * free time is all there is (it is ours to give, not a price), and a paused membership has no minutes to give.
   * Parallel starts take turns on the company lock, so each counts the calls the one before it opened.
   */
  async function practiceLeft(tx: Tx, organizationId: string): Promise<{ freeSeconds: number; paidSeconds: number }> {
    await lock(tx, organizationId);
    const at = now();
    const freeSeconds = await testSecondsLeft(tx, organizationId);
    const m = await current(tx, organizationId, at);
    const paidSeconds =
      env.CREDITS_ENFORCED && !(await pausedNow(tx, m, at))
        ? Math.max(0, Math.floor(((await balance(tx, organizationId, at)) - (await heldMilli(tx, organizationId))) * 60 / MILLI_PER_MINUTE))
        : 0;
    return { freeSeconds, paidSeconds };
  }

  const service: CreditsService = {
    maxCallSeconds,

    async reserve(tx, organizationId, at) {
      await lock(tx, organizationId);
      await assertMayCall(tx, organizationId, at);
    },

    async assertCanDial(organizationId, at) {
      try {
        await tenant(organizationId, async (tx) => {
          await lock(tx, organizationId);
          await assertMayCall(tx, organizationId, at);
        });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'out_of_minutes') await checkLow(organizationId).catch(() => undefined);
        throw e;
      }
    },

    async assertTestMinutesLeft(tx, organizationId) {
      const left = await practiceLeft(tx, organizationId);
      if (left.freeSeconds + left.paidSeconds <= 0) throw ApiError.conflict(PRACTICE_USED);
      return left.freeSeconds + left.paidSeconds;
    },

    practiceLeft,

    testSecondsLeft,

    async isPaused(organizationId) {
      const at = now();
      return tenant(organizationId, async (tx) => {
        await lock(tx, organizationId);
        return pausedNow(tx, await current(tx, organizationId, at), at);
      });
    },

    async settle(organizationId, voiceSessionId, figure) {
      await settleCall(organizationId, voiceSessionId, figure);
    },

    async grantSignup(organizationId, provenPhone) {
      await tenant(organizationId, async (tx) => {
        await lock(tx, organizationId);
        const ref = `trial:signup:${organizationId}`;
        if ((await tx.execute(sql`select 1 from credit_entitlements where ref = ${ref}`)).length > 0) return;
        let phone = provenPhone?.trim() || null;
        if (!phone) {
          const own = await tx.execute<{ phone: string }>(sql`
            select company_phone as phone from organizations
            where id = ${organizationId} and company_phone is not null and company_phone_verified_at is not null
          `);
          phone = own[0]?.phone ?? null;
        }
        // Plain sign-up proves nothing: in production the minutes wait for a verified phone number.
        if (!phone && env.NODE_ENV === 'production') return;
        if (phone) {
          // One number, one set of free minutes, whichever company proves it first. Only a hash is kept.
          const hash = createHash('sha256').update(phone.replace(/\D/g, '')).digest('hex');
          const claimed = await tx.execute(sql`
            insert into signup_trial_phones (phone_hash, organization_id) values (${hash}, ${organizationId})
            on conflict (phone_hash) do nothing returning phone_hash
          `);
          if (claimed.length === 0) return;
        }
        await grantTrial(tx, organizationId, ref, catalog.trial.signupMinutes, now());
      });
    },

    async checkout(actor, input) {
      if (input.acceptTerms !== true) {
        throw ApiError.validation([{ field: 'acceptTerms', message: 'Tick the box to accept the terms before you pay.' }]);
      }
      if (!sellingOpen()) {
        throw ApiError.conflict(
          `Memberships are not on sale yet. Write to ${env.SUPPORT_EMAIL || 'us'} and we will start yours as soon as they are.`,
        );
      }
      const gstin = input.buyerGstin?.trim().toUpperCase() || null;
      // The buyer's state decides CGST and SGST or IGST, so every kind of order carries it.
      const stateOf = buyerStateOf(gstin, input.buyerState);
      if ('error' in stateOf) throw ApiError.validation([{ field: 'buyerState', message: stateOf.error }]);
      const at = now();
      const policy = policyOf(catalog);
      const order = await tenant(actor.organizationId, async (tx) => {
        await lock(tx, actor.organizationId);
        const m = await current(tx, actor.organizationId, at);
        let line: { description: string; minutes: number | null; planId: string | null; months: number | null; taxablePaise: number; membershipId: string | null };
        if (input.kind === 'membership') {
          const plan = offeredPlans(catalog, env).find((p) => p.id === input.planId);
          const q = plan && policy.quote(catalog, plan, input.months);
          if (!plan || !q) throw ApiError.validation([{ field: 'planId', message: 'Pick one of the plans and terms on offer.' }]);
          if ((await membershipRows(tx, actor.organizationId)).some((r) => r.queued)) {
            throw ApiError.conflict('Your renewal is already bought. It starts when your current membership ends.');
          }
          line = {
            description: `${plan.label} membership, ${input.months} ${input.months === 1 ? 'month' : 'months'} (${plan.minutesPerCycle.toLocaleString('en-IN')} minutes every ${catalog.membership!.cycleDays} days)`,
            minutes: plan.minutesPerCycle * q.cycles,
            planId: plan.id,
            months: input.months,
            taxablePaise: q.taxablePaise,
            membershipId: null,
          };
        } else if (input.kind === 'upgrade') {
          if (!m) throw ApiError.conflict('You don’t have a membership to upgrade.');
          const plan = offeredPlans(catalog, env).find((p) => p.id === input.planId);
          if (!plan) throw ApiError.validation([{ field: 'planId', message: 'Pick one of the plans on offer.' }]);
          const q = policyOf(sold(m.catalogVersion)).upgradeQuote(catalog, m, plan, m.discountBp);
          if ('refused' in q) throw ApiError.validation([{ field: 'planId', message: q.refused }]);
          line = {
            description: `Upgrade from ${m.planLabel} to ${plan.label} for the last ${q.cycles} ${q.cycles === 1 ? 'cycle' : 'cycles'}`,
            minutes: (plan.minutesPerCycle - m.minutesPerCycle) * q.cycles,
            planId: plan.id,
            months: null,
            taxablePaise: q.taxablePaise,
            membershipId: m.id,
          };
        } else {
          const extra = catalog.extraMinutes;
          if (!extra) throw ApiError.conflict('Extra minutes are not on offer.');
          if ('cycle' in catalog.entitlements.extra.validity && !m) {
            throw ApiError.conflict('Extra minutes come with a membership. Choose a plan first.');
          }
          const taxablePaise = input.minutes * extra.perMinutePaise;
          if (!Number.isInteger(input.minutes) || input.minutes <= 0 || taxablePaise < extra.minPaise) {
            const least = Math.ceil(extra.minPaise / extra.perMinutePaise);
            throw ApiError.validation([{ field: 'minutes', message: `Extra minutes start at ₹${inr(extra.minPaise).toLocaleString('en-IN')}, which is ${least} minutes.` }]);
          }
          line = {
            description: `${input.minutes.toLocaleString('en-IN')} extra minutes`,
            minutes: input.minutes,
            planId: null,
            months: null,
            taxablePaise,
            membershipId: m?.id ?? null,
          };
        }
        const p = price(catalog, line.taxablePaise);
        const buyerName = input.buyerName?.trim() || (await orgName(tx, actor.organizationId));
        // The same thing ordered again replaces the unpaid order before it, so unpaid orders do not pile up.
        await tx.execute(sql`
          update billing_orders set status = 'void', cancelled_at = ${at.toISOString()}::timestamptz
          where organization_id = ${actor.organizationId} and status = 'awaiting_payment' and kind = ${input.kind}
            and plan_id is not distinct from ${line.planId} and term_months is not distinct from ${line.months}
            and minutes is not distinct from ${line.minutes}
        `);
        const rows = await tx.execute<{ id: string }>(sql`
          insert into billing_orders (organization_id, kind, catalog_version, plan_id, term_months, minutes, description,
            taxable_paise, gst_paise, total_paise, provider, buyer_name, buyer_gstin, buyer_state, accepted_terms_at,
            membership_id, created_by_user_id)
          values (${actor.organizationId}, ${input.kind}, ${catalog.version}, ${line.planId}, ${line.months}, ${line.minutes},
            ${line.description}, ${p.taxablePaise}, ${p.gstPaise}, ${p.totalPaise}, ${payments.id}, ${buyerName},
            ${gstin}, ${stateOf.state}, ${at.toISOString()}::timestamptz,
            ${line.membershipId}, ${actor.userId})
          returning id
        `);
        return { id: rows[0]!.id, description: line.description, totalPaise: p.totalPaise, company: buyerName };
      });
      const checkout = await payments.createCheckout({
        id: order.id,
        organizationId: actor.organizationId,
        description: order.description,
        totalPaise: order.totalPaise,
      });
      await audit(actor, 'billing.order_created', { orderId: order.id, kind: input.kind, totalPaise: order.totalPaise });
      // Manual payment: tell us, so we can send payment details.
      if (!checkout.redirectUrl) {
        await send([env.SUPPORT_EMAIL], `order:${order.id}`, {
          kind: 'order',
          company: order.company,
          description: order.description,
          totalInr: inr(order.totalPaise).toLocaleString('en-IN'),
          adminUrl: `${web()}/admin/costs`,
        });
      }
      return { orderId: order.id, description: order.description, totalInr: inr(order.totalPaise), redirectUrl: checkout.redirectUrl };
    },

    async fulfil({ organizationId, orderId, paymentRef, paidPaise, byUserId }) {
      const at = now();
      let invoice: Invoice;
      let fresh = true;
      let kind = '';
      try {
        invoice = await tenant(organizationId, async (tx) => {
          await lock(tx, organizationId);
          const rows = await tx.execute<Record<string, unknown>>(sql`
            select id, kind, catalog_version, plan_id, term_months, minutes, description, taxable_paise::text,
                   gst_paise::text, total_paise::text, status, payment_ref, buyer_name, buyer_gstin, buyer_state, membership_id
            from billing_orders where id = ${orderId} and organization_id = ${organizationId}
            for update
          `);
          const o = rows[0];
          if (!o) throw ApiError.notFound('Order');
          kind = String(o['kind']);
          if (o['status'] === 'paid') {
            // The same payment reported twice (a webhook retry): nothing more to do.
            if (o['payment_ref'] !== paymentRef) throw ApiError.conflict('That order is already paid under another payment reference.');
            fresh = false;
            return (await tx
              .execute<{ id: string }>(sql`select id from credit_invoices where order_id = ${orderId}`)
              .then((r) => invoices.get(tx, organizationId, r[0]!.id)))!;
          }
          if (o['status'] !== 'awaiting_payment') throw ApiError.conflict('That order was cancelled.');
          if (!sellingOpen()) {
            throw ApiError.conflict('The seller GSTIN is not set, so no tax invoice can be issued. Set INVOICE_SELLER_GSTIN first, then mark this paid again.');
          }
          // A payment for another amount is not this order's payment: nothing is granted and nothing is recorded.
          const total = Number(o['total_paise']);
          if (paidPaise !== undefined && paidPaise !== total) {
            throw ApiError.conflict(`The payment was ₹${inr(paidPaise)}, but the order is ₹${inr(total)}. Nothing was changed.`);
          }
          if (String(o['kind']) === 'extra' && !(await current(tx, organizationId, at)) && 'cycle' in sold(String(o['catalog_version'])).entitlements.extra.validity) {
            throw ApiError.conflict(
              'This order is for extra minutes, but the company has no running membership for them to go with. Nothing was changed. Ask them to buy a membership first and mark this paid again, or cancel the order and return the money.',
            );
          }
          await tx.execute(sql`
            update billing_orders set status = 'paid', payment_ref = ${paymentRef}, paid_at = ${at.toISOString()}::timestamptz,
              paid_paise = ${paidPaise ?? total}
            where id = ${orderId}
          `);
          const c = sold(String(o['catalog_version']));
          const policy = policyOf(c);
          if (kind === 'membership') {
            const plan = c.membership!.plans.find((p) => p.id === o['plan_id'])!;
            const q = policy.quote(c, plan, Number(o['term_months']))!;
            await tx.execute(sql`
              insert into memberships (organization_id, order_id, catalog_version, plan_id, plan_label, minutes_per_cycle, cycle_paise,
                term_months, discount_bp, cycles_total, pause_days_allowed, created_at)
              values (${organizationId}, ${orderId}, ${c.version}, ${plan.id}, ${plan.label}, ${plan.minutesPerCycle}, ${q.cyclePaise},
                ${q.term.months}, ${q.term.discountBp}, ${q.cycles}, ${q.term.pauseDays}, ${at.toISOString()}::timestamptz)
            `);
            await current(tx, organizationId, at);
          } else if (kind === 'upgrade') {
            const plan = c.membership!.plans.find((p) => p.id === o['plan_id'])!;
            const m = (await membershipRows(tx, organizationId)).find((r) => r.id === o['membership_id']);
            if (!m) throw ApiError.notFound('Membership');
            await tx.execute(sql`
              update memberships set next_plan_id = ${plan.id}, next_plan_label = ${plan.label},
                next_minutes_per_cycle = ${plan.minutesPerCycle}, next_cycle_paise = ${cyclePaise(plan.monthlyPaise, m.discountBp)}
              where id = ${m.id}
            `);
          } else {
            const m = await current(tx, organizationId, at);
            await grant(tx, {
              organizationId,
              source: 'extra',
              priority: c.entitlements.extra.priority,
              milli: Number(o['minutes']) * MILLI_PER_MINUTE,
              validFrom: at,
              validUntil: validUntil('extra', c, at, m),
              ref: `order:${orderId}`,
              catalogVersion: c.version,
              membershipId: m?.id ?? null,
              orderId,
            });
          }
          return invoices.issue(tx, {
            organizationId,
            orderId,
            description: String(o['description']),
            minutes: o['minutes'] === null ? null : Number(o['minutes']),
            taxablePaise: Number(o['taxable_paise']),
            gstPaise: Number(o['gst_paise']),
            totalPaise: Number(o['total_paise']),
            gstRateBp: c.gstRateBp,
            buyerName: String(o['buyer_name']),
            buyerGstin: (o['buyer_gstin'] as string | null) ?? null,
            buyerState: (o['buyer_state'] as string | null) ?? null,
            paymentRef,
            at,
          });
        });
      } catch (e) {
        const code = (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
        if (code === '23505') throw ApiError.conflict('That payment reference was already used for another order.');
        throw e;
      }
      if (fresh) {
        await audit({ organizationId, userId: byUserId }, 'billing.order_paid', { orderId, kind, invoice: invoice.number, paidPaise: Math.round(invoice.totalInr * 100) });
        await noticeOnce(organizationId, 'invoice', invoice.id, {
          kind: 'invoice',
          number: invoice.number,
          totalInr: invoice.totalInr.toLocaleString('en-IN'),
          invoiceUrl: `${billingUrl()}/invoices/${invoice.id}`,
        }).catch((err: unknown) => deps.logger?.warn({ err: (err as Error).message }, 'credits.invoice_email_failed'));
        if (kind === 'upgrade') await audit({ organizationId, userId: byUserId }, 'billing.membership_upgraded', { orderId });
        await deps.resumeHeld?.(organizationId);
      }
      return invoice;
    },

    async goodwill(byUserId, { organizationId, minutes, reason }) {
      const at = now();
      await tenant(organizationId, async (tx) => {
        await lock(tx, organizationId);
        await grant(tx, {
          organizationId,
          source: 'goodwill',
          priority: catalog.entitlements.goodwill.priority,
          milli: minutes * MILLI_PER_MINUTE,
          validFrom: at,
          validUntil: validUntil('goodwill', catalog, at, await current(tx, organizationId, at)),
          ref: `goodwill:${randomUUID()}`,
          catalogVersion: catalog.version,
          note: reason,
        });
      });
      await audit({ organizationId, userId: byUserId }, 'billing.goodwill_minutes', { minutes, reason });
      await deps.resumeHeld?.(organizationId);
    },

    async pause(actor, lastDay) {
      const at = now();
      const done = await tenant(actor.organizationId, async (tx) => {
        await lock(tx, actor.organizationId);
        const m = await current(tx, actor.organizationId, at);
        if (!m) throw ApiError.conflict('You don’t have a membership to pause.');
        if (await openPause(tx, m.id, at)) throw ApiError.conflict('Your membership already has a pause. Resume it first.');
        const w = policyOf(sold(m.catalogVersion)).pauseWindow(m, at, lastDay);
        if ('refused' in w) throw ApiError.validation([{ field: 'lastDay', message: w.refused }]);
        await tx.execute(sql`
          insert into membership_pauses (organization_id, membership_id, starts_at, ends_at, days, created_by_user_id)
          values (${actor.organizationId}, ${m.id}, ${w.startsAt.toISOString()}::timestamptz, ${w.endsAt.toISOString()}::timestamptz,
                  ${w.days}, ${actor.userId})
        `);
        await shift(tx, m, w.startsAt, w.days);
        return w;
      });
      await audit(actor, 'billing.membership_paused', { startsAt: done.startsAt.toISOString(), endsAt: done.endsAt.toISOString(), days: done.days });
    },

    async resume(actor) {
      const at = now();
      const days = await tenant(actor.organizationId, async (tx) => {
        await lock(tx, actor.organizationId);
        const m = await current(tx, actor.organizationId, at);
        const p = m && (await openPause(tx, m.id, at));
        if (!m || !p) throw ApiError.conflict('Your membership isn’t paused.');
        // Only whole days count; a pause ended before it began counts none.
        const actual = at < p.startsAt ? 0 : policyOf(sold(m.catalogVersion)).pausedDays(p.startsAt, at);
        await tx.execute(sql`
          update membership_pauses set ended_at = ${at.toISOString()}::timestamptz, days = ${actual} where id = ${p.id}
        `);
        await shift(tx, m, p.startsAt, actual - p.days);
        return actual;
      });
      await audit(actor, 'billing.membership_resumed', { days });
      await deps.resumeHeld?.(actor.organizationId);
    },

    async cancel(actor) {
      const at = now();
      await tenant(actor.organizationId, async (tx) => {
        await lock(tx, actor.organizationId);
        const m = await current(tx, actor.organizationId, at);
        if (!m) throw ApiError.conflict('You don’t have a membership to cancel.');
        await tx.execute(sql`update memberships set cancelled_at = ${at.toISOString()}::timestamptz where id = ${m.id} and cancelled_at is null`);
      });
      await audit(actor, 'billing.membership_cancelled', {});
    },

    async undoCancel(actor) {
      const at = now();
      await tenant(actor.organizationId, async (tx) => {
        await lock(tx, actor.organizationId);
        const m = await current(tx, actor.organizationId, at);
        if (!m?.cancelledAt) throw ApiError.conflict('Your membership isn’t cancelled.');
        await tx.execute(sql`update memberships set cancelled_at = null where id = ${m.id}`);
      });
      await audit(actor, 'billing.membership_cancel_undone', {});
    },

    async summary(organizationId) {
      const at = now();
      return tenant(organizationId, async (tx) => {
        await lock(tx, organizationId);
        const m = await current(tx, organizationId, at);
        const pause = m ? await openPause(tx, m.id, at) : null;
        const live = await tx.execute<{ source: EntitlementSource; membership_id: string | null; valid_until: string | null; remaining: string }>(sql`
          select e.source, e.membership_id, e.valid_until::text, coalesce(sum(l.milli_credits), 0)::text as remaining
          from credit_entitlements e left join credit_ledger l on l.entitlement_id = e.id
          where e.organization_id = ${organizationId} and e.valid_from <= ${at.toISOString()}::timestamptz
            and (e.valid_until is null or e.valid_until > ${at.toISOString()}::timestamptz)
          group by e.id
        `);
        const sources = new Map<EntitlementSource, { minutes: number; validUntil: string | null }>();
        for (const r of live) {
          const s = sources.get(r.source) ?? { minutes: 0, validUntil: r.valid_until };
          s.minutes += Number(r.remaining);
          if (r.valid_until && (!s.validUntil || r.valid_until > s.validUntil)) s.validUntil = r.valid_until;
          sources.set(r.source, s);
        }
        const queued = (await membershipRows(tx, organizationId)).find((r) => r.queued);
        const testLeft = await testSecondsLeft(tx, organizationId);
        const calls = await tx.execute<{ id: string; at: string; job: string | null; kind: string | null; seconds: number | null; used: string | null; source: string | null; practice: boolean }>(sql`
          select vs.id, vs.started_at::text as at, j.title as job, vs.provision_snapshot->>'kind' as kind,
                 coalesce(d.seconds, vs.duration_seconds) as seconds, d.used, d.source,
                 (vs.is_test or s.channel = 'browser') as practice
          from voice_sessions vs
          join agent_sessions s on s.id = vs.session_id and (s.channel = 'phone' or vs.is_test or s.channel = 'browser')
          left join jobs j on j.id = vs.job_id
          left join lateral (
            select (-sum(l.milli_credits))::text as used, max(l.seconds) as seconds,
                   (array_agg(l.source order by l.created_at desc))[1] as source
            from credit_ledger l where l.voice_session_id = vs.id and l.kind in ('debit', 'adjustment')
          ) d on true
          where vs.organization_id = ${organizationId} and not coalesce(j.is_sample, false)
            -- A dial the carrier refused rang nobody: it is no call.
            and vs.provision_snapshot->>'dialRefused' is distinct from 'true'
            -- A practice call shows once it has been billed (a practice call in progress has no figure yet).
            and (not (vs.is_test or s.channel = 'browser') or d.source is not null)
          order by vs.started_at desc limit 20
        `);
        const orders = await tx.execute<{ id: string; description: string; total: string; created_at: string }>(sql`
          select id, description, total_paise::text as total, created_at::text from billing_orders
          where organization_id = ${organizationId} and status = 'awaiting_payment' order by created_at desc
        `);
        const total = await balance(tx, organizationId, at);
        const cycleLeft = live.filter((r) => m && r.membership_id === m.id).reduce((s, r) => s + Number(r.remaining), 0);
        const mc = catalog.membership;
        const policy = policyOf(catalog);
        const plans = offeredPlans(catalog, env);
        return {
          minutesLeft: toMinutes(total),
          heldMinutes: toMinutes(await heldMilli(tx, organizationId)),
          paused: Boolean(pause && pause.startsAt <= at),
          membership: m
            ? {
                id: m.id,
                planId: m.planId,
                plan: m.planLabel,
                termMonths: m.termMonths,
                minutesPerCycle: m.minutesPerCycle,
                startsAt: m.startsAt.toISOString(),
                endsAt: m.endsAt.toISOString(),
                cycle: m.cycleIndex,
                cycles: m.cyclesTotal,
                cycleEndsAt: m.cycleEndsAt.toISOString(),
                cycleMinutesLeft: toMinutes(cycleLeft),
                pauseDaysAllowed: m.pauseDaysAllowed,
                pauseDaysLeft: m.pauseDaysAllowed - m.pauseDaysUsed,
                pause: pause ? { startsAt: pause.startsAt.toISOString(), endsAt: pause.endsAt.toISOString(), active: pause.startsAt <= at } : null,
                cancelled: m.cancelledAt !== null,
                nextPlan: m.nextPlanLabel,
                renewal: queued ? { plan: queued.planLabel, termMonths: queued.termMonths } : null,
                upgrades: upgrades(m),
              }
            : null,
          sources: [...sources].map(([source, s]) => ({ source, minutes: toMinutes(s.minutes), validUntil: s.validUntil ? new Date(s.validUntil).toISOString() : null })),
          offer: {
            catalogVersion: catalog.version,
            plans: plans.map((p) => ({ id: p.id, label: p.label, minutesPerCycle: p.minutesPerCycle, monthlyInr: inr(p.monthlyPaise) })),
            terms: (mc?.terms ?? []).map((t) => ({ months: t.months, discountPercent: t.discountBp / 100, pauseDays: t.pauseDays })),
            prices: plans.flatMap((p) =>
              (mc?.terms ?? []).map((t) => {
                const q = policy.quote(catalog, p, t.months)!;
                return {
                  planId: p.id,
                  months: t.months,
                  taxableInr: inr(q.taxablePaise),
                  gstInr: inr(q.gstPaise),
                  totalInr: inr(q.totalPaise),
                  perMinuteInr: Math.round(q.cyclePaise / p.minutesPerCycle) / 100,
                };
              }),
            ),
            extra: catalog.extraMinutes
              ? {
                  perMinuteInr: inr(catalog.extraMinutes.perMinutePaise),
                  minInr: inr(catalog.extraMinutes.minPaise),
                  needsMembership: 'cycle' in catalog.entitlements.extra.validity,
                }
              : null,
            states: STATE_NAMES,
            gstPercent: catalog.gstRateBp / 100,
            cycleDays: mc?.cycleDays ?? 30,
          },
          orders: orders.map((o) => ({ id: o.id, description: o.description, totalInr: inr(Number(o.total)), createdAt: new Date(o.created_at).toISOString() })),
          selling: { open: sellingOpen(), contactEmail: env.SUPPORT_EMAIL },
          freeTestMinutesLeft: Math.floor(testLeft / 60),
          maxCallMinutes: Math.round((await maxCallSeconds(tx, organizationId)) / 6) / 10,
          calls: calls.map((c) => ({
            voiceSessionId: c.id,
            at: c.at,
            job: c.job,
            kind: !c.kind || c.kind === 'screening' ? ('screening' as const) : c.kind === 'receptionist' ? ('reception' as const) : ('other' as const),
            seconds: c.seconds ?? 0,
            minutesUsed: c.used === null ? 0 : toMinutes(Number(c.used)),
            free: c.source?.includes(':free:') ? c.source.split(':free:')[1]! : null,
            practice: c.practice,
          })),
          invoices: await invoices.list(tx, organizationId),
        };
      });
    },

    async invoice(organizationId, invoiceId) {
      const found = await tenant(organizationId, (tx) => invoices.get(tx, organizationId, invoiceId));
      if (!found) throw ApiError.notFound('Invoice');
      return found;
    },

    async cancelOrder(actor, orderId, by = 'customer') {
      const at = now();
      const did = await tenant(actor.organizationId, async (tx) => {
        await lock(tx, actor.organizationId);
        const rows = await tx.execute<{ status: string }>(sql`
          select status from billing_orders where id = ${orderId} and organization_id = ${actor.organizationId} for update
        `);
        if (!rows[0]) throw ApiError.notFound('Order');
        if (rows[0].status === 'paid') throw ApiError.conflict('That order is paid, so it can’t be cancelled. Minutes for a billing error are added by us.');
        if (rows[0].status === 'void') return false;
        await tx.execute(sql`update billing_orders set status = 'void', cancelled_at = ${at.toISOString()}::timestamptz where id = ${orderId}`);
        return true;
      });
      if (did) await audit(actor, 'billing.order_cancelled', { orderId, by });
    },

    async ledgerRows(organizationId, limit) {
      const rows = await tenant(organizationId, (tx) =>
        tx.execute<{ id: string; at: string; kind: LedgerRow['kind']; milli: string; source: string | null; product: string | null; seconds: number | null; voice_session_id: string | null; note: string | null }>(sql`
          select id, created_at::text as at, kind, milli_credits::text as milli, source, product, seconds, voice_session_id, note
          from credit_ledger where organization_id = ${organizationId}
          order by created_at desc, id desc limit ${Math.min(Math.max(limit, 1), 200)}
        `),
      );
      return rows.map((r) => ({
        id: r.id,
        at: new Date(r.at).toISOString(),
        kind: r.kind,
        minutes: Number(r.milli) / MILLI_PER_MINUTE,
        source: r.source,
        product: r.product,
        seconds: r.seconds,
        voiceSessionId: r.voice_session_id,
        note: r.note,
      }));
    },

    async correct(byUserId, { organizationId, minutes, reason }) {
      if (!Number.isInteger(minutes) || minutes === 0) throw ApiError.validation([{ field: 'minutes', message: 'Give a whole number of minutes, not zero.' }]);
      if (minutes > 0) return service.goodwill(byUserId, { organizationId, minutes, reason });
      const at = now();
      await tenant(organizationId, async (tx) => {
        await lock(tx, organizationId);
        // Taken the way a call is charged: from the minutes that go first. Past zero it becomes a debt.
        for (const p of allocate(-minutes * MILLI_PER_MINUTE, await lots(tx, organizationId, at))) {
          await tx.execute(sql`
            insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, source, note)
            values (${organizationId}, 'adjustment', ${p.entitlementId}, ${-p.milli}, 'correction', ${reason})
          `);
        }
      });
      await audit({ organizationId, userId: byUserId }, 'billing.correction', { minutes, reason });
    },

    async resettle(byUserId, organizationId, voiceSessionId) {
      const before = await tenant(organizationId, (tx) => tx.execute<{ n: string }>(sql`
        select coalesce(sum(milli_credits), 0)::text as n from credit_ledger where voice_session_id = ${voiceSessionId}`));
      await settleCall(organizationId, voiceSessionId);
      const after = await tenant(organizationId, (tx) => tx.execute<{ n: string }>(sql`
        select coalesce(sum(milli_credits), 0)::text as n from credit_ledger where voice_session_id = ${voiceSessionId}`));
      const changed = before[0]?.n !== after[0]?.n;
      await audit({ organizationId, userId: byUserId }, 'billing.call_settled_again', { voiceSessionId, changed });
      return changed;
    },

    sweepStatus: () => readSweepStatus(database, now()),

    async sweep(at) {
      const started = new Date();
      let companies = 0;
      let callsBilled = 0;
      let ordersExpired = 0;
      const failures: string[] = [];
      // organizations is RLS-exempt; each company is then handled under its own context.
      const orgs = await withoutTenantContext(database.db, (tx) => tx.execute<{ id: string }>(sql`select id from organizations`));
      // ponytail: one pass over every company; list only companies with memberships if the count grows large.
      for (const { id } of orgs) {
        companies++;
        try {
          callsBilled += await reconcileCalls(id, at);
          ordersExpired += await expireOrders(id, at);
          await upkeep(id, at);
        } catch (err) {
          // One company's trouble does not stop the rest.
          failures.push(`${id}: ${(err as Error).message}`);
          deps.logger?.warn({ organizationId: id, err: (err as Error).message }, 'credits.sweep_company_failed');
        }
      }
      const error = failures.length ? `${failures.length} of ${companies} companies failed. First: ${failures[0]}`.slice(0, 500) : null;
      await withoutTenantContext(database.db, (tx) => tx.execute(sql`
        insert into billing_sweeps (started_at, ok, companies, calls_billed, orders_expired, error)
        values (${started.toISOString()}::timestamptz, ${error === null}, ${companies}, ${callsBilled}, ${ordersExpired}, ${error})
      `));
      if (callsBilled > 0) deps.logger?.warn({ callsBilled }, 'credits.sweep_billed_missed_calls');
      if (error) throw new Error(error);
      return { callsBilled, ordersExpired };
    },
  };
  return service;

  /** Meter, rate and charge a finished call once; a later figure adjusts. Safe to repeat. */
  async function settleCall(organizationId: string, voiceSessionId: string, figure?: { source: 'bot' | 'carrier'; seconds: number }): Promise<void> {
    const at = now();
    const settled = await tenant(organizationId, async (tx) => {
      await lock(tx, organizationId);
      const rows = await tx.execute<{
        status: string;
        failure_reason: string | null;
        is_test: boolean;
        duration_seconds: number | null;
        channel: string | null;
        is_sample: boolean;
        kind: string | null;
        premium: boolean;
        browser_practice: boolean;
        ran_seconds: number | null;
        free_seconds: number | null;
      }>(sql`
        select vs.status, vs.failure_reason, vs.is_test, vs.duration_seconds, s.channel,
               coalesce(j.is_sample, false) as is_sample, vs.provision_snapshot->>'kind' as kind,
               coalesce((vs.provision_snapshot->>'premium')::boolean, false) as premium,
               (vs.is_test or s.channel = 'browser') and vs.provision_snapshot->>'phoneProvider' is null as browser_practice,
               -- A practice call that never reported its length counts at the time it ran, up to its own longest.
               case when vs.ended_at is null then null
                    else least(extract(epoch from vs.ended_at - vs.started_at),
                               coalesce((vs.provision_snapshot->>'maxCallSeconds')::int, ${await maxCallSeconds(tx, organizationId)}))::int end as ran_seconds,
               vs.free_seconds
        from voice_sessions vs
        left join agent_sessions s on s.id = vs.session_id
        left join jobs j on j.id = vs.job_id
        where vs.id = ${voiceSessionId} and vs.organization_id = ${organizationId}
      `);
      const vs = rows[0];
      if (!vs) return false;
      // Not over yet. The carrier's final word ends a call even before the bot reports.
      if (['pending', 'active'].includes(vs.status) && figure?.source !== 'carrier') return false;

      // Practice (a test call, in the browser or to a phone) is charged like any call, apart from the first free minutes.
      const practice = !vs.is_sample && (vs.is_test || vs.channel === 'browser');
      const carrierBefore = await tx.execute<{ seconds: number | null }>(sql`
        select seconds from credit_ledger
        where voice_session_id = ${voiceSessionId} and source like 'carrier%' order by created_at desc limit 1
      `);
      const carrierSeconds = figure?.source === 'carrier' ? figure.seconds : (carrierBefore[0]?.seconds ?? null);
      let seconds = carrierSeconds ?? figure?.seconds ?? vs.duration_seconds ?? 0;
      if (practice) seconds = Math.max(seconds, vs.ran_seconds ?? 0);
      const source = practice ? 'practice' : carrierSeconds !== null ? 'carrier' : (figure?.source ?? 'bot');

      const usage = meterCall({
        id: voiceSessionId,
        isTest: false,
        channel: 'phone',
        isSample: vs.is_sample,
        kind: vs.kind,
        status: vs.status,
        failureReason: vs.failure_reason,
        seconds,
        premium: vs.premium,
      });
      // Typed chats and the sample job never touch the ledger, and nor does a call that is not one of ours.
      if (!usage || (!practice && (vs.is_test || vs.channel !== 'phone'))) return false;
      const rule = ruleFor(catalog, usage.product);
      if (!rule) {
        deps.logger?.warn({ product: usage.product, voiceSessionId }, 'credits.no_rating_rule');
        return false;
      }
      let { milli, free } = rate(rule, usage);
      if (practice && vs.browser_practice && !free) {
        // The free minutes are shared by every practice call, so they are handed out here, one call at a time under the lock:
        // the first 600 seconds are never charged and what comes after always is, however many calls ran together.
        let given = vs.free_seconds;
        if (given === null) {
          const used = await tx.execute<{ n: number }>(sql`
            select coalesce(sum(free_seconds), 0)::int as n from voice_sessions
            where organization_id = ${organizationId} and free_seconds is not null and id <> ${voiceSessionId}`);
          given = Math.min(Math.ceil(seconds), Math.max(0, catalog.freeTestSeconds - (used[0]?.n ?? 0)));
          await tx.execute(sql`update voice_sessions set free_seconds = ${given} where id = ${voiceSessionId} and organization_id = ${organizationId}`);
        }
        // Over 10 seconds in all, so the part after the free time is charged whatever its own length.
        const charged = { ...usage, qty: Math.max(0, Math.ceil(seconds) - given) };
        ({ milli, free } = charged.qty === 0 ? { milli: 0, free: 'free_practice' } : rate({ ...rule, freeAtOrUnder: 0 }, charged));
      }
      const changed = await charge(tx, organizationId, voiceSessionId, milli, {
        at,
        seconds,
        source: free ? `${source}:free:${free}` : source,
        product: usage.product,
      });
      // The first real call's welcome minutes: practice is not a real call.
      if (!free && !practice) await grantTrial(tx, organizationId, `trial:first-call:${organizationId}`, catalog.trial.firstCallMinutes, at);
      return changed;
    });
    if (settled) await checkLow(organizationId).catch(() => undefined);
  }

  /** Ended phone and practice calls nobody settled (the settle failed or never fired): bill them now. Returns how many. */
  async function reconcileCalls(organizationId: string, at: Date): Promise<number> {
    const missing = (tx: Tx) =>
      tx.execute<{ id: string }>(sql`
        select vs.id from voice_sessions vs
        join agent_sessions s on s.id = vs.session_id and (s.channel = 'phone' or vs.is_test or s.channel = 'browser')
        left join jobs j on j.id = vs.job_id
        where vs.organization_id = ${organizationId} and coalesce(j.is_sample, false) = false
          and vs.status not in ('pending', 'active')
          and vs.created_at > ${new Date(at.getTime() - RECONCILE_DAYS * 86_400_000).toISOString()}::timestamptz
          and not exists (select 1 from credit_ledger l where l.voice_session_id = vs.id and l.kind = 'debit')
      `);
    const ids = await tenant(organizationId, missing);
    if (ids.length === 0) return 0;
    for (const { id } of ids) await settleCall(organizationId, id);
    return ids.length - (await tenant(organizationId, missing)).length;
  }

  /** Orders nobody paid for in ORDER_EXPIRY_DAYS are cancelled. Returns how many. */
  async function expireOrders(organizationId: string, at: Date): Promise<number> {
    const expired = await tenant(organizationId, (tx) =>
      tx.execute<{ id: string }>(sql`
        update billing_orders set status = 'void', cancelled_at = ${at.toISOString()}::timestamptz
        where organization_id = ${organizationId} and status = 'awaiting_payment'
          and created_at < ${new Date(at.getTime() - ORDER_EXPIRY_DAYS * 86_400_000).toISOString()}::timestamptz
        returning id
      `),
    );
    for (const { id } of expired) await audit({ organizationId, userId: null }, 'billing.order_expired', { orderId: id });
    return expired.length;
  }

  /** Cycles roll, pauses that ran their course release held calls, and the renewal and "ended" emails go out. */
  async function upkeep(id: string, at: Date) {
    const state = await tenant(id, async (tx) => {
      await lock(tx, id);
      const m = await current(tx, id, at);
      const ended = await tx.execute<{ id: string }>(sql`
        select id from membership_pauses
        where organization_id = ${id} and ended_at is null and ends_at <= ${at.toISOString()}::timestamptz
      `);
      const all = await membershipRows(tx, id);
      return { m, ended, queued: all.some((r) => r.queued), past: all.filter((r) => !r.queued) };
    });
    // A pause that ran its course: calls held for it go out.
    for (const p of state.ended) if (await once(id, 'pause_over', p.id)) await deps.resumeHeld?.(id);
    const m = state.m;
    if (!m && !state.queued) {
      // The last membership ended and nothing follows it: say so once (not for ones that ended long ago).
      const last = state.past.at(-1);
      if (last && last.endsAt <= at && at.getTime() - last.endsAt.getTime() < 7 * 86_400_000) {
        await noticeOnce(id, 'ended', last.id, {
          kind: 'ended',
          plan: last.planLabel,
          endedOn: istDate(new Date(last.endsAt.getTime() - 1)),
          billingUrl: billingUrl(),
        });
      }
    }
    if (!m || m.cancelledAt || state.queued) return;
    const reminders = sold(m.catalogVersion).membership?.renewalReminderDays ?? [];
    const days = (m.endsAt.getTime() - at.getTime()) / 86_400_000;
    const due = reminders.filter((d) => days <= d).sort((a, b) => a - b)[0];
    if (due === undefined) return;
    await noticeOnce(id, `renew${due}`, `${m.id}:${m.endsAt.toISOString()}`, {
      kind: 'renew',
      plan: m.planLabel,
      endsOn: istDate(new Date(m.endsAt.getTime() - 1)),
      days: Math.ceil(days),
      billingUrl: billingUrl(),
    });
  }
}
