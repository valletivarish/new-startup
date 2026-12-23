/**
 * The published prices and the maths behind the pricing calculator. Rupees, before GST.
 * Matches the billing catalog the app sells from (apps/api/src/credits/catalog.data.ts).
 */

/** Plans: minutes every 30 days and the price of a month. */
export const PLANS = [
  { id: 'starter', label: 'Starter', minutes: 500, price: 2000 },
  { id: 'growth', label: 'Growth', minutes: 2000, price: 7200 },
  { id: 'scale', label: 'Scale', minutes: 5000, price: 17500 },
] as const;
export type Plan = (typeof PLANS)[number];
/** Months a membership can be bought for, the discount and the pause days that come with it. */
export const TERMS = [
  { months: 1, discountPercent: 0, pauseDays: 0 },
  { months: 3, discountPercent: 0, pauseDays: 10 },
  { months: 6, discountPercent: 5, pauseDays: 20 },
  { months: 12, discountPercent: 7, pauseDays: 45 },
] as const;
/** Extra minutes, when a plan's run out: ₹4 each, from ₹1,000. */
export const EXTRA_PER_MINUTE = 4;
export const MIN_EXTRA = 1000;
/** What most screenings take, and the longest a hiring call runs. */
export const TYPICAL_MINUTES = 5;
export const CALL_CAP_MINUTES = 8;
export const GST_PERCENT = 18;
/** A recruiter's own time on a 15-minute phone screen at a ₹3 lakh salary. Our estimate. */
export const RECRUITER_SCREEN_COST = 65;

const whole = (n: number) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);

export type Term = (typeof TERMS)[number];
/** A plan's price for one month when it is bought for this term, after the term's discount. */
export const termPrice = (plan: Plan, term: Term) => Math.round((plan.price * (100 - term.discountPercent)) / 100);

/** A plan's price per minute, to the paisa. */
export const perMinute = (plan: Plan) => Math.round((plan.price / plan.minutes) * 100) / 100;

/** Minutes a month: screenings times the minutes each one takes. */
export const monthlyMinutes = (screenings: number, minutesEach: number) => whole(screenings) * whole(minutesEach);

/**
 * The cheapest way to get `minutes` a month on a membership of this term (one month unless said): a plan,
 * plus extra minutes (bought from ₹1,000) when the plan's aren't enough. Ties go to the bigger plan.
 */
export function planFor(
  minutes: number,
  term: Term = TERMS[0],
): { plan: Plan; extraMinutes: number; total: number } {
  const need = whole(minutes);
  const least = MIN_EXTRA / EXTRA_PER_MINUTE;
  let best: { plan: Plan; extraMinutes: number; total: number } | null = null;
  for (const plan of PLANS) {
    const short = Math.max(0, need - plan.minutes);
    const extraMinutes = short > 0 ? Math.max(short, least) : 0;
    const total = termPrice(plan, term) + extraMinutes * EXTRA_PER_MINUTE;
    if (!best || total <= best.total) best = { plan, extraMinutes, total };
  }
  return best!;
}

/** An amount plus 18% GST, to the nearest rupee. */
export const withGst = (amount: number) => Math.round((amount * (100 + GST_PERCENT)) / 100);

/** What the same screens cost in recruiter time, to the nearest ₹50 so it reads as an estimate. */
export const recruiterTimeEstimate = (calls: number) => Math.round((whole(calls) * RECRUITER_SCREEN_COST) / 50) * 50;

/** ₹ with Indian digit grouping, e.g. ₹1,00,000. */
export const formatInr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
