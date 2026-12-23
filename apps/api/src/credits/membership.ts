/**
 * MembershipPolicy: how a membership is priced, paused, upgraded and ended, as a small strategy the
 * catalog selects (`membership.policy`). Pure: dates in, dates and paise out; the service stores them.
 *
 * prepaid_term (Cult-style): a plan bought for 1, 3, 6 or 12 months, paid up front in one payment,
 * never renewed on its own. Each 30-day cycle grants the plan's minutes, which end with the cycle.
 * Days run in India time: a cycle, a membership and a pause each end at midnight IST.
 *
 *   pause    starts at the end of the day it is set and runs to the end of a chosen day. Only whole
 *            paused days count, against the term's allowance. While paused the clock stops: the cycle
 *            and the membership end that many days later, and the cycle's unused minutes wait.
 *   cancel   never refunds and never shortens anything: the membership keeps working to its end date
 *            and is not offered for renewal.
 *   upgrade  to a bigger plan from the next cycle, paying the per-cycle difference for the cycles left.
 */

import { cyclePaise, gstPaise, type Catalog, type MembershipCatalog, type PlanDef, type TermDef } from './catalog.js';

const DAY = 86_400_000;
const IST = 330 * 60_000;

/** Midnight India time at the end of the day `t` falls on. */
export function endOfDayIst(t: Date): Date {
  const local = t.getTime() + IST;
  return new Date(Math.floor(local / DAY) * DAY + DAY - IST);
}

/** End of the India-time calendar day "YYYY-MM-DD". */
export function endOfIstDate(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) + DAY - IST);
}

export const addDays = (t: Date, days: number) => new Date(t.getTime() + days * DAY);

export interface Price {
  taxablePaise: number;
  gstPaise: number;
  totalPaise: number;
}

export function price(c: Catalog, taxablePaise: number): Price {
  const gst = gstPaise(taxablePaise, c.gstRateBp);
  return { taxablePaise, gstPaise: gst, totalPaise: taxablePaise + gst };
}

export interface TermQuote extends Price {
  plan: PlanDef;
  term: TermDef;
  cyclePaise: number;
  cycles: number;
}

export interface MembershipState {
  cycleIndex: number;
  cyclesTotal: number;
  cyclePaise: number;
  minutesPerCycle: number;
  startsAt: Date;
  cycleEndsAt: Date;
  endsAt: Date;
  pauseDaysAllowed: number;
  pauseDaysUsed: number;
  hasNextPlan: boolean;
}

export interface MembershipPolicy {
  quote(c: Catalog, plan: PlanDef, months: number): TermQuote | null;
  /** First cycle's end and the membership's end for a membership starting at `start`. */
  schedule(m: MembershipCatalog, start: Date, cycles: number): { cycleEndsAt: Date; endsAt: Date };
  /** The pause from tonight to the end of `lastDay`, or why it cannot be. */
  pauseWindow(state: MembershipState, at: Date, lastDay: string): { startsAt: Date; endsAt: Date; days: number } | { refused: string };
  /** Whole days paused by `at`. */
  pausedDays(startsAt: Date, at: Date): number;
  upgradeQuote(c: Catalog, state: MembershipState, to: PlanDef, termDiscountBp: number): (Price & { cycles: number; cyclePaise: number }) | { refused: string };
}

export const prepaidTerm: MembershipPolicy = {
  quote(c, plan, months) {
    const term = c.membership?.terms.find((t) => t.months === months);
    if (!term) return null;
    const each = cyclePaise(plan.monthlyPaise, term.discountBp);
    return { plan, term, cyclePaise: each, cycles: months, ...price(c, each * months) };
  },

  schedule(m, start, cycles) {
    return {
      cycleEndsAt: endOfDayIst(addDays(start, m.cycleDays - 1)),
      endsAt: endOfDayIst(addDays(start, m.cycleDays * cycles - 1)),
    };
  },

  pauseWindow(state, at, lastDay) {
    const startsAt = endOfDayIst(at);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay)) return { refused: 'Pick the last day of the pause.' };
    const endsAt = endOfIstDate(lastDay);
    const days = Math.round((endsAt.getTime() - startsAt.getTime()) / DAY);
    if (days < 1) return { refused: 'A pause starts tonight, so its last day must be tomorrow or later.' };
    if (startsAt >= state.endsAt) return { refused: 'Your membership ends tonight, so it can’t be paused.' };
    const left = state.pauseDaysAllowed - state.pauseDaysUsed;
    if (days > left) {
      return { refused: left > 0 ? `You have ${left} pause ${left === 1 ? 'day' : 'days'} left.` : 'You have no pause days left.' };
    }
    return { startsAt, endsAt, days };
  },

  pausedDays(startsAt, at) {
    return Math.max(0, Math.floor((at.getTime() - startsAt.getTime()) / DAY));
  },

  upgradeQuote(c, state, to, termDiscountBp) {
    if (to.minutesPerCycle <= state.minutesPerCycle) return { refused: 'You can only move to a bigger plan during a membership.' };
    if (state.hasNextPlan) return { refused: 'Your plan already changes at the next cycle.' };
    const cycles = state.cyclesTotal - state.cycleIndex;
    if (cycles < 1) return { refused: 'This is the last cycle of your membership. Renew on the bigger plan instead.' };
    const each = cyclePaise(to.monthlyPaise, termDiscountBp);
    return { cycles, cyclePaise: each, ...price(c, Math.max(0, each - state.cyclePaise) * cycles) };
  },
};

/** Policies by the name a catalog gives; one today. */
export const MEMBERSHIP_POLICIES: Record<MembershipCatalog['policy'], MembershipPolicy> = { prepaid_term: prepaidTerm };
