/**
 * The one gate every outgoing call passes (ADR-013). Dashboard, queue (/v1, link, Zoho, careers page,
 * follow-up) and campaigns all ask it, when a call is requested and again just before the dial.
 *
 * Order: workspace allowed to call; number valid and its country allowed; platform block list; the
 * workspace's opt-out list; consent for this purpose; promotional conditions; calling hours.
 * Limits and minutes come last and stay where the call is inserted (call-limits.ts, credits/): they
 * are counted under a lock there, which a read here could not promise. They are ApiErrors with `resetsAt`.
 *
 * An incoming call is not outgoing: it skips consent, hours and the opt-out list, but not
 * calls_blocked (assertCallsNotBlocked).
 */

import { sql, withoutTenantContext, type Database } from '@platform/db';

import type { CallActor, CallGate, GateAnswer, GateReason, Suppressions } from '../contacts/types.js';
import { createSuppressions } from '../contacts/suppressions.service.js';
import { ApiError } from '../errors.js';
import { toCallE164 } from '../contacts/phone.js';
import { callingWindow, hourLabel, istMidnight, nextCallingTime, windowLabel, type CallingWindow } from './calling-hours.js';
import { createNoopDndChecker, type DndChecker } from './dnd.js';

/**
 * Decision D-1 (founder, open): sales and marketing calls. Closed for everyone until a telecom lawyer
 * confirms. This is the one switch; the four conditions below are real code that runs once it is on:
 *   1. a promotional number registered to the customer (PromotionalRules.hasRegisteredNumber),
 *   2. a do-not-disturb answer of "ok" (unknown is a no),
 *   3. promotional consent (the caller passes `consentedAt` for the promotional purpose),
 *   4. 9 am to 9 pm India time, whatever hours the company set for service calls.
 */
export const PROMOTIONAL_CALLS_OPEN = false;
const PROMOTIONAL_WINDOW: CallingWindow = { startHour: 9, endHour: 21 };

export interface PromotionalRules {
  open: boolean;
  /** ponytail: nothing stores a registered promotional number yet; build it with D-1. Until then: no. */
  hasRegisteredNumber(organizationId: string): Promise<boolean>;
}

export interface CallGateDeps {
  database: Database;
  /** Calling codes we dial, no plus (CALL_COUNTRY_CODES). */
  countryCodes?: readonly string[];
  /** CONSENT_SERVICE_DAYS: how long agreeing to service calls counts. The phone line accepts no older agreement. */
  serviceConsentDays?: number;
  /** CALLING_HOURS_ENFORCED: off only in tests, which run at any hour. */
  hoursEnforced?: boolean;
  /** Asked for promotional calls only. Hiring and other service calls need no do-not-disturb answer. */
  dnd?: DndChecker;
  suppressions?: Pick<Suppressions, 'has'>;
  promotional?: PromotionalRules;
}

/** Null while this company may call; otherwise the answer to give. */
export async function callsBlockedAnswer(database: Database, organizationId: string): Promise<GateAnswer | null> {
  // organizations is RLS-exempt, so no tenant context is needed.
  const rows = await withoutTenantContext(database.db, (tx) =>
    tx.execute<{ blocked: boolean }>(sql`select calls_blocked_at is not null as blocked from organizations where id = ${organizationId}`),
  );
  return rows[0]?.blocked
    ? { ok: false, reason: 'calls_blocked', message: 'Calls from your company are stopped. Contact support to turn them back on.' }
    : null;
}

/** The part an incoming call still obeys. */
export async function assertCallsNotBlocked(database: Database, organizationId: string): Promise<void> {
  const blocked = await callsBlockedAnswer(database, organizationId);
  if (blocked && !blocked.ok) throw gateRefusal(blocked);
}

const no = (reason: GateReason, message: string, until?: Date): GateAnswer =>
  until ? { ok: false, reason, message, until } : { ok: false, reason, message };

/** What a person sees, as the API error their action gets. */
export function gateRefusal(answer: Extract<GateAnswer, { ok: false }>): ApiError {
  const details = { reason: answer.reason, ...(answer.until ? { until: answer.until.toISOString() } : {}) };
  switch (answer.reason) {
    case 'calls_blocked':
      return new ApiError('forbidden', answer.message, undefined, details);
    case 'no_consent':
    case 'consent_expired':
      return new ApiError('consent_required', answer.message, undefined, details);
    case 'invalid_number':
      return new ApiError('validation_failed', answer.message, [{ field: 'phone', message: answer.message }], details);
    default:
      return new ApiError('conflict', answer.message, undefined, details);
  }
}

export function createCallGate(deps: CallGateDeps): CallGate {
  const { database } = deps;
  const countryCodes = deps.countryCodes ?? ['91'];
  const hoursEnforced = deps.hoursEnforced ?? true;
  const consentDays = deps.serviceConsentDays ?? 7;
  const dnd = deps.dnd ?? createNoopDndChecker();
  const suppressions = deps.suppressions ?? createSuppressions(database);
  const promotional: PromotionalRules = deps.promotional ?? {
    open: PROMOTIONAL_CALLS_OPEN,
    hasRegisteredNumber: async () => false,
  };

  async function platformBlocked(e164: string): Promise<boolean> {
    const rows = await withoutTenantContext(database.db, (tx) =>
      tx.execute(sql`select 1 from platform_blocked_numbers where phone = ${e164}`),
    );
    return rows.length > 0;
  }

  return {
    async check(actor: CallActor, call): Promise<GateAnswer> {
      const blocked = await callsBlockedAnswer(database, actor.organizationId);
      if (blocked) return blocked;

      if (!call.phone?.trim()) return no('invalid_number', 'Add a mobile number before calling.');
      const e164 = toCallE164(call.phone);
      if (!e164) {
        return no('invalid_number', 'That mobile number doesn’t look right. Use a 10-digit Indian mobile number, or one that starts with +91.');
      }
      if (!countryCodes.some((c) => e164.startsWith(`+${c}`))) {
        return no('country_not_allowed', 'HRVoice does not call numbers in that country yet.');
      }
      if (await platformBlocked(e164)) {
        return no('platform_blocked_number', 'This number can’t be called from HRVoice.');
      }
      if (await suppressions.has(actor.organizationId, e164)) {
        return no('opted_out', 'This person asked not to be called. Remove the number from the opt-out list only if they say it is fine.');
      }
      if (!call.consentedAt) {
        return no('no_consent', 'Confirm that this person agreed to be called first.');
      }
      // Every route and every kind of call, recruitment included, on purpose (ADR-013 point 5, main BRD ruling 32):
      // our phone line accepts no older agreement. Do not exempt a route here; renew the agreement instead.
      // Counted in India days, so "call me this time next Monday" is still in time on Monday.
      if (call.purpose === 'service' && call.at.getTime() >= istMidnight(call.consentedAt).getTime() + (consentDays + 1) * 86_400_000) {
        return no('consent_expired', `Their agreement to be called ended after ${consentDays} days. Confirm that they still agree.`);
      }

      let hours: CallingWindow | null = null;
      if (call.purpose === 'promotional') {
        if (!promotional.open) {
          return no('promotional_not_allowed', 'Sales and marketing calls are not available yet.');
        }
        if (!(await promotional.hasRegisteredNumber(actor.organizationId))) {
          return no('promotional_not_allowed', 'Sales and marketing calls need a promotional number registered in your company’s name.');
        }
        // Anything but a clear "ok" is a no: an unknown answer is not permission.
        if ((await dnd.check(e164)) !== 'ok') {
          return no('dnd', 'This number is on the national do-not-disturb list.');
        }
        hours = PROMOTIONAL_WINDOW;
      }

      // Test and tooling runs at any hour set CALLING_HOURS_ENFORCED=false; a promotional call never does.
      if (hoursEnforced || hours) {
        const company = await callingWindow(database, actor.organizationId);
        const window = hours
          ? { startHour: Math.max(company.startHour, hours.startHour), endHour: Math.min(company.endHour, hours.endHour) }
          : company;
        if (window.startHour >= window.endHour) {
          return no('promotional_not_allowed', 'Sales and marketing calls can only go out between 9 am and 9 pm India time, which your calling hours do not overlap.');
        }
        const until = nextCallingTime(call.at, window);
        if (until) {
          return no('outside_calling_hours', `Calls go out ${windowLabel(window)}. Try again after ${hourLabel(window.startHour)}.`, until);
        }
      }
      return { ok: true };
    },
  };
}
