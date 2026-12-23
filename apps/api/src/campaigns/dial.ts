/**
 * The dial of a campaign call: what place() does for a request with source 'campaign' (BRD 03 section 4.3 "Pause", 4.5, 4.6).
 *
 * The runner decided who is next, a while ago; this is the moment that is exact. It asks again, just before the carrier:
 * is the campaign still running, is it before the end date, is the person's own clock inside the campaign's hours, is the
 * budget left. Then the one dial (calls/agent-calls.service.ts) asks the gate, the limits, the minutes and the person claim
 * under one lock. Every "not now" is a wait, never a refusal: the request is taken back and the person goes back to waiting,
 * with a time, and no try is used. The unique index on a person's open request stays free, so the runner can pick them again.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import type { AgentCalls, CallActor, CallPurpose } from '../contacts/types.js';
import { currentCatalog, ruleFor } from '../credits/catalog.js';
import { ApiError } from '../errors.js';
import { nextCampaignOpening } from '../integrations/calling-hours.js';
import type { CallJob, JobQueue } from '../jobs/queue.js';
import { MIN_GAP_MS } from './person-claim.js';
import { NO_SWITCHES, type PracticeSwitches } from './practice-switches.js';
import { loadCampaign, type Tx } from './types.js';

/** The request the queue worker picked up (call-requests.service.ts). */
export interface CampaignRequest {
  id: string;
  agent_id: string | null;
  contact_id: string | null;
  purpose: CallPurpose;
  campaign_id: string | null;
  campaign_person_id: string | null;
  follow_up_reason: string | null;
}

type Finish = (a: CallActor, id: string, status: string, fields?: { reason?: string; notBefore?: Date; voiceSessionId?: string }) => Promise<void>;

export interface CampaignDialerDeps {
  database: Database;
  queue: Pick<JobQueue, 'enqueueCall'> | null;
  agentCalls?: AgentCalls;
  now: () => Date;
  switches?: Pick<PracticeSwitches, 'read'>;
}

/** Why a person waits that a screen explains by name (labels.ts); the others (a limit, minutes) are the campaign's, not theirs. */
const PERSON_WAITS = new Set(['on_a_call', 'called_recently', 'called_three_times_today']);
/** The gate said no for good, or until a time (calling hours). Mirrors the single-call path. */
const GATE_REASONS = new Set([
  'invalid_number', 'country_not_allowed', 'platform_blocked_number', 'opted_out', 'no_consent', 'consent_expired',
  'promotional_not_allowed', 'dnd', 'outside_calling_hours',
]);
const RECHECK_MS = 60_000;
/** Dials the carrier may refuse for one person before a try is counted (the single-call path's DIAL_TRIES). */
const LINE_TRIES = 3;

/**
 * Seconds a campaign has used and holds, in charged seconds, the same minutes the customer is billed (a premium voice such as
 * Anika is 1.5 minutes a minute). `used`: what the ledger charged for its finished calls over 10 connected seconds (shorter
 * ones are free; before the charge is written the connected seconds at the call's rate, and on the practice line, which charges
 * nothing, the connected seconds). `held`: the longest length of each call still going at that rate (BRD 4.7).
 * Used and held together at the budget: no new call starts, but the campaign waits, because the calls on the line rarely last
 * their longest. Used alone at the budget: it pauses. A call left "pending" with no carrier call for 5 minutes was never
 * placed and holds nothing.
 */
export async function budgetUsage(tx: Tx, campaignId: string, now: Date): Promise<{ used: number; held: number }> {
  const bp = ruleFor(currentCatalog(), 'hiring')?.premiumBp ?? 10_000;
  const rate = sql`(case when (vs.provision_snapshot->>'premium') = 'true' and not vs.is_test then ${bp} else 10000 end) / 10000.0`;
  const r = (
    await tx.execute<{ used: number; held: number }>(sql`
      select coalesce(sum(case when vs.is_test then vs.duration_seconds else coalesce(l.milli * 0.06, vs.duration_seconds * ${rate}) end)
               filter (where vs.duration_seconds > 10 and (vs.failure_reason is null or vs.failure_reason = 'callback_requested')), 0)::float8 as used,
             coalesce(sum(coalesce((vs.provision_snapshot->>'maxCallSeconds')::int, 0) * ${rate})
               filter (where vs.status in ('pending', 'active')
                 and not (vs.status = 'pending' and vs.external_conversation_id is null and vs.started_at < ${new Date(now.getTime() - 5 * 60_000).toISOString()}::timestamptz)), 0)::float8 as held
      from voice_sessions vs
      left join lateral (
        select -sum(x.milli_credits) as milli from credit_ledger x where x.voice_session_id = vs.id and x.kind in ('debit', 'adjustment') having count(*) > 0
      ) l on true
      where vs.campaign_id = ${campaignId}`)
  )[0]!;
  return { used: Math.round(r.used), held: Math.round(r.held) };
}

export function createCampaignDialer(deps: CampaignDialerDeps) {
  const { database } = deps;
  const switches = deps.switches ?? { read: async () => NO_SWITCHES };
  const tenant = <T>(a: CallActor, fn: (tx: Tx) => Promise<T>) => withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);

  /** Take the request back and put the person back where they were, with a time. One step: nothing is left half done. */
  async function release(a: CallActor, row: CampaignRequest, reason: string | null, until: Date, requestReason = 'held'): Promise<void> {
    await tenant(a, async (tx) => {
      const back = await tx.execute(sql`
        update call_requests set status = 'cancelled', reason = ${requestReason}, updated_at = now()
        where id = ${row.id} and organization_id = ${a.organizationId} and status = 'placing' returning id`);
      if (back.length === 0) return;
      await tx.execute(sql`
        update campaign_people set
          state = case when tries > 0 or callbacks > 0 then 'retry' else 'waiting' end,
          -- A call back the person asked for stays one: the gap and the daily cap do not hold it.
          reason = case when reason = 'callback_requested' then reason else ${reason} end,
          next_at = ${until.toISOString()}::timestamptz, updated_at = now()
        where id = ${row.campaign_person_id} and organization_id = ${a.organizationId} and state = 'calling'`);
    });
  }

  return {
    async place(a: CallActor, row: CampaignRequest, job: CallJob, finish: Finish): Promise<void> {
      const id = row.id;
      const sw = await switches.read(a.organizationId);
      const at = sw.pretendNow ?? deps.now();

      // Switch T7: hold what is asked before the release time, and let it all go at that same instant.
      if (sw.releaseAt && at.getTime() < sw.releaseAt.getTime()) {
        await finish(a, id, 'scheduled', { notBefore: sw.releaseAt });
        await deps.queue?.enqueueCall(job, new Date(Date.now() + (sw.releaseAt.getTime() - at.getTime())));
        return;
      }

      const c = row.campaign_id ? await tenant(a, (tx) => loadCampaign(tx, a.organizationId, row.campaign_id!)) : null;
      const person = row.campaign_person_id
        ? (
            await tenant(a, (tx) =>
              tx.execute<{ state: string; time_zone: string | null }>(sql`
                select p.state, ct.time_zone from campaign_people p left join contacts ct on ct.id = p.contact_id
                where p.id = ${row.campaign_person_id} and p.organization_id = ${a.organizationId}`),
            )
          )[0]
        : undefined;
      // Nothing to place any more: the campaign or the person is gone, or already settled by a cancel or the end date.
      if (!c || !person || person.state !== 'calling' || !row.contact_id || !row.agent_id) {
        return finish(a, id, 'cancelled', { reason: 'cancelled' });
      }
      if (c.state === 'cancelled') return finish(a, id, 'cancelled', { reason: 'cancelled' });
      // Paused (or anything but running): held, not deleted. Resume calls them in their original order.
      if (c.state !== 'running') return release(a, row, 'campaign_paused', at);
      if (c.endsAt && c.endsAt.getTime() <= at.getTime()) return finish(a, id, 'skipped', { reason: 'end_date' });

      // The campaign's days and hours on the person's own clock (India time with no zone). The company's hours are the gate's.
      const opens = nextCampaignOpening(at, { days: c.days, startHour: c.startHour, endHour: c.endHour }, person.time_zone ?? 'Asia/Kolkata');
      if (opens) return release(a, row, 'outside_calling_hours', opens);
      if (c.budgetMinutes !== null) {
        const b = await tenant(a, (tx) => budgetUsage(tx, c.id, at));
        if (b.used + b.held >= c.budgetMinutes * 60) return release(a, row, null, new Date(at.getTime() + RECHECK_MS));
      }
      if (!deps.agentCalls) return finish(a, id, 'failed', { reason: 'agent_calls_unavailable' });

      try {
        const placed = await deps.agentCalls.dial(a, {
          agentId: row.agent_id,
          contactId: row.contact_id,
          purpose: row.purpose,
          now: at,
          campaign: {
            id: c.id,
            startedAt: c.startedAt,
            agentVersionId: c.agentVersionId,
            callsAtOnce: c.callsAtOnce,
            callsPerDay: c.callsPerDay,
            details: c.details,
            practice: c.isTest || sw.practiceOnly,
            callingNumberId: c.callingNumberId,
            callback: row.follow_up_reason === 'callback_requested',
            gapMs: MIN_GAP_MS / sw.waitFactor,
          },
        });
        await finish(a, id, 'placed', { voiceSessionId: placed.voiceSessionId });
      } catch (error) {
        if (!(error instanceof ApiError)) return finish(a, id, 'failed', { reason: 'internal' });
        const d = error.details ?? {};
        const until = typeof d['resetsAt'] === 'string' ? d['resetsAt'] : typeof d['until'] === 'string' ? d['until'] : null;
        // A limit, or another call to the person: wait for it. Nothing is refused and no try is used.
        if (error.code === 'call_limit_reached' && until) {
          const why = typeof d['waitReason'] === 'string' && PERSON_WAITS.has(d['waitReason']) ? d['waitReason'] : null;
          return release(a, row, why, new Date(until));
        }
        const gate = d['reason'];
        // The company's calls are blocked: held, not deleted. The runner pauses the campaign; Resume calls them.
        if (gate === 'calls_blocked') return release(a, row, null, new Date(at.getTime() + RECHECK_MS));
        if (typeof gate === 'string' && GATE_REASONS.has(gate)) {
          if (until) return release(a, row, 'outside_calling_hours', new Date(until));
          return finish(a, id, gate === 'invalid_number' ? 'failed' : 'skipped', { reason: gate });
        }
        // Out of minutes, or the company paused: the runner pauses the campaign at its next pass; this person waits.
        if (error.code === 'out_of_minutes' || error.code === 'membership_paused') {
          return release(a, row, null, new Date(at.getTime() + RECHECK_MS));
        }
        // The carrier certainly did not take the call (a rate limit, say): wait and dial again, no try used.
        // The single-call path gives up after the same number of tries: a line that never answers must not hold the person for ever.
        if (error.code === 'phone_line_unavailable') {
          const held = await tenant(a, (tx) =>
            tx.execute<{ n: number }>(sql`
              select count(*)::int as n from call_requests
              where campaign_person_id = ${row.campaign_person_id} and organization_id = ${a.organizationId} and reason = 'line_unavailable'
                -- Refusals in a row: a call that went through (or a try already counted) starts the count again.
                and created_at > coalesce((select max(p.created_at) from call_requests p
                  where p.campaign_person_id = ${row.campaign_person_id} and p.organization_id = ${a.organizationId} and p.status in ('placed', 'failed')), '-infinity')`),
          );
          if ((held[0]?.n ?? 0) + 1 >= LINE_TRIES) return finish(a, id, 'failed', { reason: error.code });
          return release(a, row, null, new Date(at.getTime() + 30 * 60_000), 'line_unavailable');
        }
        // Anything else on our side: a failed try, counted towards the 5 in a row.
        return finish(a, id, 'failed', { reason: error.code });
      }
    },
  };
}
