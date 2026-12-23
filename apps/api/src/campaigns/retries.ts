/**
 * What becomes of a person when their call ends (BRD 03 section 4.5), and Retry on a finished campaign (H12).
 *
 * One pure decision, settle(): the call's own rows in, the person's next state out. The waits are the ones single calls
 * use (integrations/follow-ups.ts): a campaign never reads its own table of them. A campaign call never also makes a
 * single follow-up (follow-ups skip campaign calls), and the call back a person asks for is made here, once.
 */

import { sql } from '@platform/db';

import { AUTO_WAIT_MS, MAX_CALLBACKS, callbackTime } from '../integrations/follow-ups.js';
import type { By, CampaignRow, Tx } from './types.js';

/** How a call ended, as the rows say it: the person's latest request, and the call it made. */
export interface EndedCall {
  requestStatus: string | null;
  requestReason: string | null;
  sessionStatus: string | null;
  failureReason: string | null;
  callbackAt: Date | null;
  /** The person said "stop calling me" on this call. */
  stopped: boolean;
}

export interface PersonNow {
  tries: number;
  /** Tries given by hand with Retry, on top of the campaign's own. */
  extra: number;
  callbacks: number;
}

export type Settled =
  /** Still going: nothing to decide yet. */
  | { kind: 'live' }
  | { kind: 'done'; usedTry: boolean }
  | { kind: 'retry'; reason: string; at: Date; usedTry: boolean; callback: boolean }
  | { kind: 'no_connect' | 'skipped'; reason: string; usedTry: boolean };

/** Why a person was left out without a call: a gate answer that is final, or the campaign's end date. */
const LEFT_OUT = new Set([
  'no_consent', 'consent_expired', 'opted_out', 'calls_blocked', 'platform_blocked_number', 'country_not_allowed', 'dnd', 'promotional_not_allowed', 'end_date',
]);

/** Our side failed: counted towards the 5 in a row that pause a campaign (BRD 4.3). A busy or ringing-out line is not. */
export const isSystemError = (call: EndedCall): boolean =>
  call.failureReason === 'engine_error' ||
  (call.sessionStatus === null && call.requestStatus === 'failed' && !['invalid_number', 'not_found'].includes(call.requestReason ?? ''));

/**
 * Decide the person's next state. `waitFactor` shortens the waits in the practice setup (switch T1); `cancelled` means the
 * campaign was cancelled: calls on the line finish and are not retried.
 */
export function settle(
  call: EndedCall,
  person: PersonNow,
  campaign: Pick<CampaignRow, 'extraTries'> & { cancelled?: boolean },
  now: Date,
  waitFactor = 1,
): Settled {
  const retryable = (reason: string): Settled => {
    // Total calls to a person = 1 + extra tries, and this call is one of them.
    const allowed = 1 + campaign.extraTries + person.extra;
    if (campaign.cancelled || person.tries + 1 >= allowed) return { kind: 'no_connect', reason, usedTry: true };
    const wait = (AUTO_WAIT_MS[reason] ?? AUTO_WAIT_MS['network']!) / waitFactor;
    return { kind: 'retry', reason, at: new Date(now.getTime() + wait), usedTry: true, callback: false };
  };

  if (call.sessionStatus === null) {
    // The request ended without a call.
    switch (call.requestStatus) {
      case 'cancelled':
        return { kind: 'skipped', reason: call.requestReason === 'opted_out' || call.requestReason === 'end_date' ? call.requestReason : 'cancelled', usedTry: false };
      case 'skipped':
        return { kind: 'skipped', reason: LEFT_OUT.has(call.requestReason ?? '') ? call.requestReason! : 'failed', usedTry: false };
      case 'failed':
        if (call.requestReason === 'invalid_number') return { kind: 'no_connect', reason: 'invalid_number', usedTry: false };
        if (call.requestReason === 'not_found') return { kind: 'skipped', reason: 'deleted', usedTry: false };
        // Our side broke before the person was reached: counts as a try, so a fault that never clears still ends.
        return retryable('engine_error');
      default:
        return { kind: 'live' };
    }
  }
  if (call.sessionStatus === 'pending' || call.sessionStatus === 'active') return { kind: 'live' };

  if (call.stopped) return { kind: 'skipped', reason: 'opted_out', usedTry: true };
  switch (call.failureReason) {
    case null:
      // Answered. A call that failed with no reason is a dropped line.
      return call.sessionStatus === 'failed' ? retryable('network') : { kind: 'done', usedTry: true };
    case 'callback_requested':
      // A call back asked for is not an extra try: it has its own limit of 3 a person.
      if (person.callbacks >= MAX_CALLBACKS || campaign.cancelled) return { kind: 'done', usedTry: false };
      return { kind: 'retry', reason: 'callback_requested', at: callbackTime(call.callbackAt, now), usedTry: false, callback: true };
    case 'no_answer':
    case 'busy':
    case 'voicemail':
    case 'engine_error':
      return retryable(call.failureReason);
    case 'line_not_connected':
      return { kind: 'no_connect', reason: 'unreachable', usedTry: true };
    case 'carrier_blocked':
      return { kind: 'no_connect', reason: 'carrier_blocked', usedTry: true };
    case 'invalid_number':
      return { kind: 'no_connect', reason: 'invalid_number', usedTry: true };
    default:
      return retryable('network');
  }
}

/** Reasons that can never be chosen for another try: the number is wrong, or the person said stop (H12). */
export const NOT_RETRYABLE = ['invalid_number', 'opted_out'] as const;

/**
 * Retry on a finished campaign: each person who did not connect for one of these reasons gets one more try, whatever
 * their earlier count. Returns how many. Invalid numbers and people who opted out are never picked, even if named.
 */
export async function retryPeople(tx: Tx, campaign: Pick<CampaignRow, 'id' | 'organizationId'>, reasons: readonly string[], _by: By): Promise<number> {
  const chosen = reasons.filter((r) => !(NOT_RETRYABLE as readonly string[]).includes(r));
  if (chosen.length === 0) return 0;
  const rows = await tx.execute<{ id: string }>(sql`
    update campaign_people set state = 'retry', next_at = now(), extra = extra + 1, reason = null, updated_at = now()
    where campaign_id = ${campaign.id} and organization_id = ${campaign.organizationId}
      and state = 'no_connect' and reason in (${sql.join(chosen.map((r) => sql`${r}`), sql`, `)})
      and contact_id is not null
    returning id`);
  return rows.length;
}
