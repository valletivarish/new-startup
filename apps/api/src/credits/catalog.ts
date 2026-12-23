/**
 * PlanCatalog: everything a customer can buy and every pricing rule, as versioned data.
 *
 * A price change is a new entry in CATALOGS (catalog.data.ts) with a new `version`, never an edit of
 * an old one: orders, memberships and entitlements record the version they were bought under, so a
 * later change never alters what someone already paid for. The data is checked with zod at start-up,
 * including the floor price per minute (no plan and term may sell a minute below it).
 *
 * What the data drives:
 *   membership     plans, terms, term discounts, pause days, the policy (MembershipPolicy) that runs them
 *   extraMinutes   per-minute top-ups and their minimum
 *   entitlements   for each source of minutes: spend priority (lower first) and validity
 *   trial          free minutes at sign-up and after the first real call
 *   rating         per product, how usage becomes minutes (RatingRule, rating.ts)
 */

import { z } from 'zod';

import { CATALOGS } from './catalog.data.js';

const Int = z.number().int();
const Paise = Int.nonnegative();

/** How long an entitlement's minutes last: a number of days, to the end of the membership cycle, or for ever. */
const Validity = z.union([
  z.object({ days: Int.positive() }).strict(),
  z.object({ cycle: z.literal(true) }).strict(),
  z.object({ never: z.literal(true) }).strict(),
]);

const EntitlementPolicy = z.object({ priority: Int, validity: Validity }).strict();

/** 'general' is a call about any other subject (an assistant); with no rule of its own it is rated as hiring (ruleFor). */
export const PRODUCTS = ['hiring', 'reception', 'support', 'general'] as const;
export type Product = (typeof PRODUCTS)[number];

const RatingRule = z
  .object({
    unit: z.literal('connected_second'),
    /** Units in one minute of credit. */
    unitsPerMinute: Int.positive(),
    /** Usage is rounded up to a multiple of this many units (1 = by the second). */
    roundUpTo: Int.positive(),
    /** Usage at or under this is free. */
    freeAtOrUnder: Int.nonnegative(),
    /** Outcomes that are charged; every other outcome (no answer, busy, voicemail…) is free. */
    chargedOutcomes: z.array(z.string()).min(1),
    /** Premium calls (a dearer voice or listener, see meterCall) use this many credits a minute, in basis points (15000 = 1.5). */
    premiumBp: Int.positive().optional(),
  })
  .strict();
export type RatingRule = z.infer<typeof RatingRule>;

const Plan = z
  .object({
    id: z.string().regex(/^[a-z0-9_]+$/),
    label: z.string().min(1),
    minutesPerCycle: Int.positive(),
    /** Price of one 30-day cycle at the one-month term, before GST. */
    monthlyPaise: Paise,
    /** Offered only while this flag is on. */
    flag: z.literal('CREDITS_BIG_PACK_ENABLED').optional(),
  })
  .strict();

const Term = z
  .object({
    months: Int.positive(),
    /** Off the monthly price, in basis points (500 = 5%). */
    discountBp: Int.min(0).max(5000),
    /** Days the membership can be paused, in total, over the term. */
    pauseDays: Int.nonnegative(),
  })
  .strict();

export const CatalogSchema = z
  .object({
    version: z.string().min(1),
    gstRateBp: Int.nonnegative(),
    membership: z
      .object({
        policy: z.literal('prepaid_term'),
        cycleDays: Int.positive(),
        plans: z.array(Plan).min(1),
        terms: z.array(Term).min(1),
        /** No plan and term may sell a minute for less than this. */
        floorPerMinutePaise: Paise,
        /** Emails this many days before a membership ends (unless cancelled or already renewed). */
        renewalReminderDays: z.array(Int.positive()),
      })
      .strict()
      .nullable(),
    extraMinutes: z.object({ perMinutePaise: Paise, minPaise: Paise }).strict().nullable(),
    entitlements: z
      .object({ trial: EntitlementPolicy, goodwill: EntitlementPolicy, cycle: EntitlementPolicy, extra: EntitlementPolicy })
      .strict(),
    trial: z.object({ signupMinutes: Int.nonnegative(), firstCallMinutes: Int.nonnegative() }).strict(),
    /** Free browser test calls per company, ever, in seconds. */
    freeTestSeconds: Int.nonnegative(),
    /** "Running low" email below this share of the last minutes added. */
    lowShare: z.number().min(0).max(1),
    rating: z.partialRecord(z.enum(PRODUCTS), RatingRule),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (!c.membership) return;
    for (const plan of c.membership.plans) {
      for (const term of c.membership.terms) {
        if (perMinutePaise(cyclePaise(plan.monthlyPaise, term.discountBp), plan.minutesPerCycle) < c.membership.floorPerMinutePaise) {
          ctx.addIssue({
            code: 'custom',
            message: `${plan.id} for ${term.months} months sells a minute below the floor`,
          });
        }
      }
    }
    if (c.entitlements.cycle.validity && !('cycle' in c.entitlements.cycle.validity)) {
      ctx.addIssue({ code: 'custom', message: 'cycle minutes must last to the end of their cycle' });
    }
  });

export type Catalog = z.infer<typeof CatalogSchema>;
export type MembershipCatalog = NonNullable<Catalog['membership']>;
export type PlanDef = MembershipCatalog['plans'][number];
export type TermDef = MembershipCatalog['terms'][number];
export type EntitlementSource = keyof Catalog['entitlements'];

/** One cycle's price after the term discount, in paise. */
export const cyclePaise = (monthlyPaise: number, discountBp: number) => Math.round((monthlyPaise * (10_000 - discountBp)) / 10_000);
export const perMinutePaise = (paise: number, minutes: number) => paise / minutes;
export const gstPaise = (taxablePaise: number, rateBp: number) => Math.round((taxablePaise * rateBp) / 10_000);

const parsed = new Map<string, Catalog>(CATALOGS.map((c) => {
  const catalog = CatalogSchema.parse(c);
  return [catalog.version, catalog];
}));

/** The catalog new purchases are made under: the last entry. */
export function currentCatalog(): Catalog {
  return [...parsed.values()].at(-1)!;
}

/** A catalog by version, for what was bought under it. */
export function catalogVersion(version: string): Catalog {
  const c = parsed.get(version);
  if (!c) throw new Error(`Unknown billing catalog ${version}`);
  return c;
}

/** The rating rule of a product: its own, else the hiring one, so no kind of call is ever left unrated. */
export function ruleFor(c: Catalog, product: Product): RatingRule | undefined {
  return c.rating[product] ?? c.rating.hiring;
}

/** Plans on offer under the feature flags. */
export function offeredPlans(c: Catalog, flags: { CREDITS_BIG_PACK_ENABLED: boolean }): PlanDef[] {
  return (c.membership?.plans ?? []).filter((p) => !p.flag || flags[p.flag]);
}
