/**
 * Abuse limits on incoming calls, counted in Postgres so every API process agrees.
 *
 *   per caller per company per hour   one number cannot ring a company's line over and over
 *   per company per day               a company's line cannot be run up by many numbers
 *
 * A call that passes is recorded; one that does not is not (a caller who keeps ringing does not extend their own wait).
 * The company is found the way the call itself is: a company number, an assigned number, or a candidate we called.
 * A caller we cannot tie to a company opens no call but still costs a carrier leg, so they get the per-caller
 * limit too, counted across all companies.
 * ponytail: that count lives in this process (and is lost on restart); move it to a table if the API runs on several instances.
 */

import { sql, withoutTenantContext, withTenantContext, type Database } from '@platform/db';

import { phoneDigits } from '../organizations/company-phone.js';

export const INCOMING_PER_CALLER_HOUR = 5;
export const INCOMING_PER_COMPANY_DAY = 300;
/** What a caller over a limit hears. Never claims to be a person. */
export const TOO_MANY_CALLS_LINE = 'We can’t take this call right now. Please try again later.';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

/**
 * Callers no company owns, and the calls they made this hour. Bounded: when full, expired entries go, then the oldest caller
 * still under the limit; a caller over the limit is never pushed out. If every entry is over the limit, new callers are refused.
 * ponytail: an attacker with 10,000 numbers each over the limit can refuse every new untied caller for an hour (they cost nothing
 * to us this way); a table with a per-carrier prefix cap would fix it.
 */
const UNTIED_MAX = 10_000;
const HOUR_MS = 3_600_000;

export interface IncomingGuard {
  /** False: the caller is over a limit and no call should be opened. */
  allow(call: { from: string; to: string; forwardedFrom?: string }): Promise<boolean>;
}

export function createIncomingGuard(
  database: Database,
  limits: { perCallerHour: number; perCompanyDay: number; untiedMax?: number } = {
    perCallerHour: INCOMING_PER_CALLER_HOUR,
    perCompanyDay: INCOMING_PER_COMPANY_DAY,
  },
): IncomingGuard {
  const untiedMax = limits.untiedMax ?? UNTIED_MAX;
  const untied = new Map<string, { start: number; count: number }>();
  /** Counts a call from someone no company owns; false once they are over the hourly limit. */
  function untiedAllowed(caller: string): boolean {
    const t = Date.now();
    let w = untied.get(caller);
    if (!w || t - w.start >= HOUR_MS) {
      if (untied.size >= untiedMax) {
        for (const [k, v] of untied) if (t - v.start >= HOUR_MS) untied.delete(k);
        // Oldest first (Map keeps insertion order); a caller over the limit keeps their count.
        for (const [k, v] of untied) {
          if (v.count < limits.perCallerHour) {
            untied.delete(k);
            break;
          }
        }
        if (untied.size >= untiedMax) return false;
      }
      w = { start: t, count: 0 };
      untied.delete(caller);
      untied.set(caller, w);
    }
    // A caller over the limit does not extend their own wait.
    if (w.count >= limits.perCallerHour) return false;
    w.count += 1;
    return true;
  }

  return {
    async allow(call) {
      const caller = phoneDigits(call.from);
      const called = phoneDigits(call.to);
      if (!caller || !called) return true;
      const forwarded = (call.forwardedFrom && phoneDigits(call.forwardedFrom)) || '';

      const found = await withoutTenantContext(database.db, async (tx) => {
        const own = await tx.execute<{ organization_id: string }>(sql`
          select organization_id from incoming_call_org(${called}, ${forwarded}, true)`);
        if (own[0]) return own[0].organization_id;
        const ten = caller.slice(-10);
        if (!/^[0-9]{10}$/.test(ten)) return null;
        const match = await tx.execute<{ organization_id: string }>(sql`
          select organization_id from incoming_call_match(${called}, ${ten}, ${forwarded})`);
        return match[0]?.organization_id ?? null;
      });
      if (!found) return untiedAllowed(caller);

      return withTenantContext(database.db, { organizationId: found, userId: SYSTEM_USER }, async (tx) => {
        // One company's counts are read and written one call at a time.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`incoming:${found}`}))`);
        const rows = await tx.execute<{ caller: number; company: number }>(sql`
          select count(*) filter (where caller_phone = ${caller} and created_at > now() - interval '1 hour')::int as caller,
                 count(*) filter (where created_at > now() - interval '1 day')::int as company
          from incoming_call_attempts
          where organization_id = ${found} and created_at > now() - interval '1 day'`);
        const n = rows[0] ?? { caller: 0, company: 0 };
        if (n.caller >= limits.perCallerHour || n.company >= limits.perCompanyDay) return false;
        await tx.execute(sql`
          insert into incoming_call_attempts (organization_id, caller_phone) values (${found}, ${caller})`);
        // Only the last day is ever read.
        await tx.execute(sql`
          delete from incoming_call_attempts where organization_id = ${found} and created_at < now() - interval '2 days'`);
        return true;
      });
    },
  };
}
