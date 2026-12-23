/**
 * Meter and RatingRule.
 *
 *   meterCall   turns a finished call into a product-agnostic usage event, or null when the call is
 *               never billed at all (test calls, browser calls, the sample job).
 *   rate        turns a usage event into milli-minutes with the product's rule from the catalog.
 *               A new product or unit (WhatsApp, SMS) is a new rule and a new meter, not new ledger code.
 */

import type { Product, RatingRule } from './catalog.js';

/** 1 minute of credit = 1000 milli-minutes. */
export const MILLI_PER_MINUTE = 1000;

export interface UsageEvent {
  product: Product;
  unit: 'connected_second';
  qty: number;
  sessionId: string;
  /** 'connected', or why the call did not connect: voicemail, no_answer, busy, failed, engine_error… */
  outcome: string;
  /** Spoken by a dearer voice or heard by a dearer listener: charged at the rule's premium rate. */
  premium?: boolean;
}

export interface MeteredCall {
  id: string;
  isTest: boolean;
  channel: string | null;
  isSample: boolean;
  kind: string | null;
  status: string;
  failureReason: string | null;
  seconds: number;
  /** Frozen on the call when it was placed: a dearer voice or listener (voice-session isPremiumCall). */
  premium?: boolean;
}

/** The product a call belongs to, from the kind frozen on it: screening (or none) is hiring, any other subject is general. */
export function productOfKind(kind: string | null | undefined): Product {
  if (!kind || kind === 'screening') return 'hiring';
  return kind === 'receptionist' ? 'reception' : 'general';
}

export function meterCall(call: MeteredCall): UsageEvent | null {
  if (call.isTest || call.channel !== 'phone' || call.isSample) return null;
  return {
    product: productOfKind(call.kind),
    unit: 'connected_second',
    qty: Math.max(0, call.seconds),
    sessionId: call.id,
    // Unanswered, busy, a line that failed, or our engine breaking: the company never got the call it paid for.
    // A person who picked up and asked to be called later was reached: the connected time is charged.
    outcome:
      call.failureReason === 'callback_requested'
        ? 'connected'
        : (call.failureReason ?? (call.status === 'failed' ? 'failed' : 'connected')),
    premium: Boolean(call.premium),
  };
}

/** Milli-minutes for an event, and why it is free (null when charged). */
export function rate(rule: RatingRule, event: UsageEvent): { milli: number; free: string | null } {
  if (!rule.chargedOutcomes.includes(event.outcome)) return { milli: 0, free: event.outcome };
  if (event.qty <= rule.freeAtOrUnder) return { milli: 0, free: 'short' };
  const units = Math.ceil(Math.ceil(event.qty) / rule.roundUpTo) * rule.roundUpTo;
  const bp = event.premium ? (rule.premiumBp ?? 10_000) : 10_000;
  return { milli: Math.round((units * MILLI_PER_MINUTE * bp) / (rule.unitsPerMinute * 10_000)), free: null };
}
