/**
 * Calling again. When a real screening call ends, afterCallEnded() decides in one place
 * whether HRVoice rings the person again: at the time they asked for ("call me at 6"), or after
 * a call nobody answered. Someone who rang us is only rung back when they asked for it. The follow-up is an ordinary call request (source 'follow_up') that
 * goes through the queue and place(), so consent, do-not-disturb, calling hours, limits and
 * minutes still apply. Every call-ended path reaches it through onCallEnded.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { knownZone, localString, zonedInstant } from '../receptionist/zones.js';
import { callingWindow, nextCallingTime, type CallingWindow } from './calling-hours.js';
import type { JobQueue } from '../jobs/queue.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
export const MIN = 60_000;
const DAY = 86_400_000;

/**
 * Waits before ringing again: a busy line, a dropped call or our own fault soon, a ring-out or voicemail later.
 * Campaigns use these same waits (campaigns/retries.ts), so a person is retried at the same pace either way.
 */
export const AUTO_WAIT_MS: Record<string, number> = {
  busy: 30 * MIN,
  network: 30 * MIN,
  no_answer: 180 * MIN,
  voicemail: 180 * MIN,
  // Our fault after the person answered: soon, while they are still near the phone. Once, whatever "call again" is set to.
  engine_error: 30 * MIN,
};
export const CALLBACK_NO_TIME_MS = 120 * MIN;
const CALLBACK_MIN_MS = 5 * MIN;
const CALLBACK_MAX_MS = 7 * DAY;
export const MAX_CALLBACKS = 3;
/** A queue job is made at once only when due within a day; the queue keeps jobs for two. */
const ENQUEUE_AHEAD_MS = DAY;

export type FollowUpReason = 'callback_requested' | 'no_answer' | 'busy' | 'voicemail' | 'network' | 'engine_error';

export interface FollowUp {
  id: string;
  /** ISO time HRVoice will ring. */
  at: string;
  reason: FollowUpReason;
}

type Logger = { error(obj: object, msg: string): void };
type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export interface FollowUps {
  /** Never throws: a follow-up problem must not break the call flow that triggered it. */
  afterCallEnded(organizationId: string, voiceSessionId: string): Promise<void>;
}

/** The wait before a call that has not been answered is tried again, clamped to what HRVoice may promise. */
export function callbackTime(asked: Date | null, now: Date): Date {
  if (!asked || Number.isNaN(asked.getTime())) return new Date(now.getTime() + CALLBACK_NO_TIME_MS);
  const t = Math.min(Math.max(asked.getTime(), now.getTime() + CALLBACK_MIN_MS), now.getTime() + CALLBACK_MAX_MS);
  return new Date(t);
}

/**
 * When a call set for later is placed (BRD 05 J8). The time the person named reaches us as India time ("10 tomorrow" is read as
 * 10:00+05:30); for a person in another zone the same clock reading is taken on their own clock. Then the same limits as any
 * call back (callbackTime), then the next time the company's calling hours allow.
 * ponytail: the company's hours stay on India time for everyone, as nextCallingTime does.
 */
export function callBackAt(asked: Date | null, now: Date, window: CallingWindow, zone: string | null): Date {
  const z = knownZone(zone);
  const theirs = asked && z !== 'Asia/Kolkata' ? zonedInstant(localString(asked, 'Asia/Kolkata'), z) : null;
  const wanted = callbackTime(theirs ?? asked, now);
  return nextCallingTime(wanted, window) ?? wanted;
}

export function createFollowUps(deps: {
  database: Database;
  queue: Pick<JobQueue, 'enqueueCall'> | null;
  now?: () => Date;
  logger?: Logger;
}): FollowUps {
  const { database, queue } = deps;
  const now = deps.now ?? (() => new Date());

  async function decide(organizationId: string, voiceSessionId: string) {
    return withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, async (tx: Tx) => {
      // Two end reports for one call take turns; the unique index is the real guard.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'follow-up:' + voiceSessionId}))`);
      const rows = await tx.execute<{
        failure_reason: string | null;
        callback_at: string | null;
        job_id: string;
        candidate_id: string;
        user_id: string | null;
        times: number;
      }>(sql`
        select vs.failure_reason, vs.callback_at::text, vs.job_id, vs.candidate_id,
               s.started_by_user_id as user_id, o.call_again_times as times
        from voice_sessions vs
        join agent_sessions s on s.id = vs.session_id
        join jobs j on j.id = vs.job_id and j.organization_id = vs.organization_id
        join candidates c on c.id = vs.candidate_id and c.organization_id = vs.organization_id
        join organizations o on o.id = vs.organization_id
        where vs.id = ${voiceSessionId} and vs.organization_id = ${organizationId}
          and vs.status in ('ended', 'failed')
          -- Real screening calls only: not tests, the receptionist or the sample job. A campaign decides its own retries.
          and not vs.is_test and s.channel = 'phone' and vs.campaign_id is null
          and coalesce(vs.provision_snapshot->>'kind', 'screening') = 'screening'
          and (coalesce(vs.provision_snapshot->>'direction', 'outbound') <> 'inbound' or vs.failure_reason = 'callback_requested')
          and not j.is_sample and j.status <> 'closed'
          and c.screening_status not in ('reviewed', 'declined')
      `);
      const vs = rows[0];
      if (!vs?.user_id) return null;
      const reason = vs.failure_reason as FollowUpReason | null;
      if (!reason || (reason !== 'callback_requested' && !(reason in AUTO_WAIT_MS))) return null;

      let attempt = 0;
      if (reason === 'callback_requested') {
        const done = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from call_requests
          where organization_id = ${organizationId} and candidate_id = ${vs.candidate_id}
            and follow_up_reason = 'callback_requested' and status <> 'cancelled'
        `);
        if ((done[0]?.n ?? 0) >= MAX_CALLBACKS) return null;
      } else {
        // The chain so far: this call's own request, found by its call, or the one still being dialled.
        const prev = await tx.execute<{ attempt: number }>(sql`
          select attempt from call_requests
          where organization_id = ${organizationId} and candidate_id = ${vs.candidate_id}
            and (voice_session_id = ${voiceSessionId} or (status = 'placing' and voice_session_id is null))
          order by coalesce(voice_session_id = ${voiceSessionId}, false) desc, created_at desc limit 1
        `);
        const before = prev[0]?.attempt ?? 0;
        if (before >= (reason === 'engine_error' ? 1 : Number(vs.times))) return null;
        attempt = before + 1;
      }

      const t = now();
      const wanted =
        reason === 'callback_requested'
          ? callbackTime(vs.callback_at ? new Date(vs.callback_at) : null, t)
          : new Date(t.getTime() + AUTO_WAIT_MS[reason]!);
      // What the screen shows is what will happen: never a time outside the company's calling hours.
      const at = nextCallingTime(wanted, await callingWindow(database, organizationId)) ?? wanted;
      const soon = at.getTime() - t.getTime() <= ENQUEUE_AHEAD_MS;

      const made = await tx.execute<{ id: string }>(sql`
        insert into call_requests
          (organization_id, job_id, candidate_id, source, is_test, status, not_before,
           requested_by_user_id, follows_voice_session_id, follow_up_reason, attempt, queued_at)
        values (${organizationId}, ${vs.job_id}, ${vs.candidate_id}, 'follow_up', false, 'scheduled',
                ${at.toISOString()}, ${vs.user_id}, ${voiceSessionId}, ${reason}, ${attempt},
                ${soon ? t.toISOString() : null})
        on conflict (follows_voice_session_id) where follows_voice_session_id is not null do nothing
        returning id
      `);
      return made[0] ? { id: made[0].id, userId: vs.user_id, at, soon } : null;
    });
  }

  return {
    async afterCallEnded(organizationId, voiceSessionId) {
      try {
        const made = await decide(organizationId, voiceSessionId);
        // A follow-up days ahead gets its queue job later (sweepFollowUps), past the queue's retention.
        if (made?.soon) {
          await queue?.enqueueCall({ organizationId, userId: made.userId, callRequestId: made.id }, made.at);
        }
      } catch (error) {
        deps.logger?.error(
          { err: (error as Error).message, organizationId, voiceSessionId },
          'calls.follow_up_failed',
        );
      }
    },
  };
}

/**
 * Why a follow-up that has come due is no longer needed, or null. The person was reviewed, already
 * completed a screening, another call is live or newer, or the job closed.
 */
export async function followUpStaleReason(tx: Tx, organizationId: string, callRequestId: string): Promise<string | null> {
  const rows = await tx.execute<{ why: string | null }>(sql`
    select case
      when j.status = 'closed' then 'job_closed'
      when c.screening_status in ('reviewed', 'declined') then 'reviewed'
      when exists (
        select 1 from voice_sessions v join agent_sessions s on s.id = v.session_id
        where v.organization_id = cr.organization_id and v.job_id = cr.job_id and v.candidate_id = cr.candidate_id
          and s.channel = 'phone' and not v.is_test and v.status = 'ended'
          and v.failure_reason is distinct from 'voicemail'
      ) then 'already_screened'
      when exists (
        select 1 from voice_sessions v
        where v.organization_id = cr.organization_id and v.candidate_id = cr.candidate_id and not v.is_test
          -- A call that came later only overtakes an automatic retry; "call me at 6" stands unless it is live or answered (above).
          and ((cr.follow_up_reason is distinct from 'callback_requested' and v.created_at > cr.created_at)
               or (v.status in ('pending', 'active') and v.created_at > now() - interval '10 minutes'))
      ) then 'newer_call'
      when exists (
        select 1 from call_requests o
        where o.organization_id = cr.organization_id and o.candidate_id = cr.candidate_id
          and o.id <> cr.id and o.created_at > cr.created_at and not o.is_test
          and o.status in ('queued', 'scheduled', 'placing')
          -- A time the person asked for is not overtaken by an automatic retry that rings earlier.
          and not (cr.follow_up_reason = 'callback_requested' and o.source = 'follow_up'
                   and o.follow_up_reason <> 'callback_requested')
      ) then 'newer_request'
      when cr.follow_up_reason <> 'callback_requested' and exists (
        select 1 from call_requests o
        where o.organization_id = cr.organization_id and o.candidate_id = cr.candidate_id
          and o.follow_up_reason = 'callback_requested' and o.status in ('queued', 'scheduled')
          and o.not_before > cr.not_before
      ) then 'callback_pending'
    end as why
    from call_requests cr
    join jobs j on j.id = cr.job_id
    join candidates c on c.id = cr.candidate_id
    where cr.id = ${callRequestId} and cr.organization_id = ${organizationId}
  `);
  return rows[0]?.why ?? null;
}

/** The scheduled follow-ups of these people that are still going to happen, newest first per person. */
export async function followUpsFor(
  database: Database,
  actor: { organizationId: string; userId: string },
  candidateIds: readonly string[],
): Promise<Map<string, FollowUp>> {
  const out = new Map<string, FollowUp>();
  if (candidateIds.length === 0) return out;
  await withTenantContext(database.db, actor, async (tx) => {
    const rows = await tx.execute<{ id: string; candidate_id: string; not_before: string; follow_up_reason: FollowUpReason }>(sql`
      select id, candidate_id, not_before::text, follow_up_reason
      from call_requests
      where organization_id = ${actor.organizationId} and source = 'follow_up'
        and status in ('queued', 'scheduled') and not_before is not null
        and candidate_id in (${sql.join(candidateIds.map((id) => sql`${id}::uuid`), sql`, `)})
      order by candidate_id, created_at desc
    `);
    for (const r of rows) {
      if (out.has(r.candidate_id)) continue;
      // One that place() would skip when it comes due (reviewed, already screened, job closed) is not shown as planned.
      if (await followUpStaleReason(tx, actor.organizationId, r.id)) continue;
      // Screens know five reasons; a call that broke on our side reads as "didn't connect" until they learn the sixth.
      out.set(r.candidate_id, {
        id: r.id,
        at: new Date(r.not_before).toISOString(),
        reason: r.follow_up_reason === 'engine_error' ? 'network' : r.follow_up_reason,
      });
    }
  });
  return out;
}

/**
 * People HRVoice has stopped trying: their latest real call did not connect (nobody answered, busy, voicemail, a
 * dropped line) and nothing is waiting to ring them again. Worked out from the calls and requests, so it holds
 * whatever "call again" is set to, and turns off by itself when a new call is queued or the person is reviewed.
 */
export async function notReachedAmong(
  database: Database,
  actor: { organizationId: string; userId: string },
  candidateIds: readonly string[],
): Promise<Set<string>> {
  if (candidateIds.length === 0) return new Set();
  const reasons = Object.keys(AUTO_WAIT_MS);
  const rows = await withTenantContext(database.db, actor, (tx) =>
    tx.execute<{ id: string }>(sql`
      select c.id
      from candidates c
      join lateral (
        select v.status, v.failure_reason, v.duration_seconds
        from voice_sessions v join agent_sessions s on s.id = v.session_id
        where v.organization_id = c.organization_id and v.job_id = c.job_id and v.candidate_id = c.id
          and s.channel = 'phone' and not v.is_test and v.status in ('ended', 'failed', 'pending', 'active')
        order by v.started_at desc nulls last, v.created_at desc
        limit 1
      ) last on true
      where c.organization_id = ${actor.organizationId}
        and c.id in (${sql.join(candidateIds.map((id) => sql`${id}::uuid`), sql`, `)})
        and c.screening_status not in ('reviewed', 'declined')
        and last.status in ('ended', 'failed')
        and last.failure_reason in (${sql.join(reasons.map((r) => sql`${r}`), sql`, `)})
        -- Our own fault after they spoke is not "could not reach": they were reached.
        and not (last.failure_reason = 'engine_error' and coalesce(last.duration_seconds, 0) > 0)
        and not exists (
          select 1 from call_requests o
          where o.organization_id = c.organization_id and o.candidate_id = c.id and not o.is_test
            and o.status in ('queued', 'scheduled', 'placing'))`),
  );
  return new Set(rows.map((r) => r.id));
}

/** Cancel the scheduled follow-up of one person on one job. Returns how many were cancelled. */
export async function cancelFollowUps(
  database: Database,
  actor: { organizationId: string; userId: string },
  jobId: string,
  candidateId: string,
): Promise<number> {
  const rows = await withTenantContext(database.db, actor, (tx) =>
    tx.execute<{ id: string }>(sql`
      update call_requests set status = 'cancelled', updated_at = now()
      where organization_id = ${actor.organizationId} and job_id = ${jobId} and candidate_id = ${candidateId}
        and source = 'follow_up' and status in ('queued', 'scheduled')
      returning id
    `),
  );
  return rows.length;
}
