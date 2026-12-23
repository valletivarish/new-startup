/**
 * Calls whose carrier callback never arrived. A phone call has a hard cap (the plan's seconds plus a minute),
 * so one still pending or active well past it has ended and nobody told us. Ask the carrier what happened,
 * record why, settle the minutes and fire the call-ended event (once: the event is deduplicated per call).
 */

import { sql, withoutTenantContext, withTenantContext, type Database } from '@platform/db';

import type { PlatformAlerts } from '../observability/platform-alerts.js';
import type { OwnLoopService } from '../providers/own-loop/own-loop.service.js';
import type { Telephony } from './phone-provider.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
/** Longer than the longest call (cap plus ring time), shorter than the quiet expiry. */
export const STUCK_AFTER_SECONDS = 12 * 60;
const PER_COMPANY = 50;

export interface StuckCallsDeps {
  database: Database;
  /** Null when no calling line is connected: only practice calls can be stuck then. */
  carrier: Pick<Telephony, 'getCallOutcome'> | null;
  ownLoop: Pick<OwnLoopService, 'refreshCarrier'>;
  /** Emits the client event; deduplicated per call, so a second path to it is safe. */
  onCallEnded: (organizationId: string, voiceSessionId: string) => Promise<void>;
  logger?: { warn: (obj: object, msg: string) => void };
  /** Told when a call ended with no result from the voice service. */
  alerts?: Pick<PlatformAlerts, 'raise'>;
  stuckAfterSeconds?: number;
}

/** Returns how many calls were resolved. A call the carrier still reports as live is left alone. */
export async function sweepStuckCalls(deps: StuckCallsDeps, at: Date = new Date()): Promise<number> {
  const { database, carrier } = deps;
  const cutoff = new Date(at.getTime() - (deps.stuckAfterSeconds ?? STUCK_AFTER_SECONDS) * 1000).toISOString();
  // organizations is RLS-exempt; each company is then swept under its own context.
  const orgs = await withoutTenantContext(database.db, (tx) => tx.execute<{ id: string }>(sql`select id from organizations`));
  let resolved = 0;
  for (const org of orgs) {
    const tenant = <T>(fn: Parameters<typeof withTenantContext<T>>[2]) =>
      withTenantContext(database.db, { organizationId: org.id, userId: SYSTEM_USER }, fn);
    // A campaign's practice call has no carrier to ask. Open this long, its result is lost (the voice service stopped mid-call):
    // it ends as a fault on our side, or it would hold its place in the campaign for ever.
    const lost = await tenant((tx) =>
      tx.execute<{ id: string }>(sql`
        update voice_sessions set status = 'ended', failure_reason = 'engine_error', ended_at = now()
        where organization_id = ${org.id} and provider = 'own_loop' and is_test and campaign_id is not null
          and status in ('pending', 'active') and external_conversation_id is not null and started_at < ${cutoff}::timestamptz
        returning id`),
    );
    for (const row of lost) {
      await deps.onCallEnded(org.id, row.id).catch((err: unknown) => deps.logger?.warn({ err: (err as Error).message, voiceSessionId: row.id }, 'calls.stuck_session_not_resolved'));
      resolved += 1;
    }
    if (!carrier) continue;
    const stuck = await tenant((tx) =>
      tx.execute<{ id: string; call_id: string; phone_provider: string | null }>(sql`
        select vs.id, vs.external_conversation_id as call_id, vs.provision_snapshot->>'phoneProvider' as phone_provider
        from voice_sessions vs join agent_sessions s on s.id = vs.session_id
        where vs.organization_id = ${org.id} and vs.provider = 'own_loop' and not vs.is_test
          and vs.status in ('pending', 'active') and s.channel = 'phone'
          and vs.external_conversation_id is not null and vs.started_at < ${cutoff}::timestamptz
        order by vs.started_at limit ${PER_COMPANY}`),
    );
    for (const row of stuck) {
      try {
        const outcome = await carrier.getCallOutcome(row.call_id, row.phone_provider);
        if (!outcome.final) continue;
        // Connected and over, yet the voice service never sent its result: the session ends with that reason.
        let ended = false;
        if (outcome.failureReason === null) {
          const done = await tenant((tx) =>
            tx.execute(sql`
              update voice_sessions set status = 'ended', failure_reason = 'engine_error',
                duration_seconds = coalesce(duration_seconds, ${outcome.durationSeconds}),
                ended_at = coalesce(ended_at, now())
              where id = ${row.id} and organization_id = ${org.id} and status in ('pending', 'active')
              returning id`),
          );
          ended = done.length > 0;
          if (ended) void deps.alerts?.raise('engine_error');
        }
        // A failed call: refreshCarrier records the reason and fires the event. Either way it settles the minutes and the carrier's price.
        await deps.ownLoop.refreshCarrier(row.call_id);
        if (ended) await deps.onCallEnded(org.id, row.id);
        resolved += 1;
      } catch (err) {
        deps.logger?.warn({ err: (err as Error).message, voiceSessionId: row.id }, 'calls.stuck_session_not_resolved');
      }
    }
  }
  return resolved;
}
