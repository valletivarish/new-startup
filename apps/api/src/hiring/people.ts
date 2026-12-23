import { sql, withTenantContext, type Database } from '@platform/db';

import { decodeCursor, encodeCursor } from '../pagination.js';
import { followUpsFor, notReachedAmong, type FollowUp } from '../integrations/follow-ups.js';
import type { Actor } from './jobs.service.js';

/** One person on one job, as the People page and search list them. */
export interface PersonRow {
  candidateId: string;
  fullName: string;
  jobId: string;
  jobTitle: string;
  status: string;
  /** not_called | calling | completed | failed, from the latest phone call (as the job's list derives it). */
  callStatus: string;
  /** Why the latest call didn't connect, when known. */
  failureReason: string | null;
  source: string;
  /** The call HRVoice has scheduled to this person (a callback they asked for, or another try), or null. */
  followUp: FollowUp | null;
  /** HRVoice tried the last time it will and did not reach them: the person needs a human, not another call. */
  notReached: boolean;
  /** Only when the viewer holds candidates.read_pii. */
  phone?: string | null;
}

export const PEOPLE_DEFAULT_LIMIT = 200;
export const PEOPLE_MAX_LIMIT = 500;

/**
 * GET /people: everyone on the workspace's open jobs, newest first, in one query however many
 * jobs there are. `q` matches a name, the job title, and (with `includePhone`) the mobile number;
 * `jobId` narrows to one job, closed or not.
 */
export async function listPeople(
  database: Database,
  actor: Actor,
  opts: { q?: string; jobId?: string; limit?: number; cursor?: string; includePhone: boolean },
): Promise<{ people: PersonRow[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(opts.limit ?? PEOPLE_DEFAULT_LIMIT, 1), PEOPLE_MAX_LIMIT);
  const after = opts.cursor ? decodeCursor(opts.cursor) : null;
  const term = opts.q?.trim().replace(/[%_\\]/g, '') ?? '';
  const like = term ? `%${term}%` : null;

  const page = await withTenantContext(
    database.db,
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const rows = await tx.execute<{
        id: string;
        job_id: string;
        job_title: string;
        full_name: string;
        status: string;
        source: string;
        phone: string | null;
        call_status: string;
        failure_reason: string | null;
        created_at: string;
      }>(sql`
        select c.id, c.job_id, j.title as job_title, c.full_name, c.screening_status as status,
               c.source, c.phone, c.created_at::text,
               case when vs.status = 'ended' then 'completed'
                    when vs.status = 'failed' then 'failed'
                    when vs.status in ('pending', 'active') then 'calling'
                    else 'not_called' end as call_status,
               vs.failure_reason
        from candidates c
        join jobs j on j.id = c.job_id and j.organization_id = c.organization_id
        left join lateral (
          select v.status, v.failure_reason
          from voice_sessions v
          join agent_sessions s on s.id = v.session_id
          where v.organization_id = c.organization_id and v.job_id = c.job_id
            and v.candidate_id = c.id and s.channel = 'phone'
          order by v.started_at desc nulls last, v.created_at desc
          limit 1
        ) vs on true
        where c.organization_id = ${actor.organizationId}
          ${opts.jobId ? sql`and c.job_id = ${opts.jobId}::uuid` : sql`and j.status <> 'closed'`}
          ${
            like
              ? sql`and (c.full_name ilike ${like} or j.title ilike ${like}
                         ${opts.includePhone ? sql`or coalesce(c.phone, '') ilike ${like}` : sql``})`
              : sql``
          }
          ${after ? sql`and (c.created_at, c.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
        order by c.created_at desc, c.id desc
        limit ${limit + 1}
      `);

      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return {
        people: page.map((r) => ({
          candidateId: r.id,
          fullName: r.full_name,
          jobId: r.job_id,
          jobTitle: r.job_title,
          status: r.status,
          callStatus: r.call_status,
          failureReason: r.failure_reason,
          source: r.source,
          followUp: null as FollowUp | null,
          notReached: false,
          ...(opts.includePhone ? { phone: r.phone } : {}),
        })),
        nextCursor: rows.length > limit && last ? encodeCursor({ createdAt: last.created_at, id: last.id }) : null,
      };
    },
  );
  const ids = page.people.map((p) => p.candidateId);
  const [scheduled, gaveUp] = await Promise.all([followUpsFor(database, actor, ids), notReachedAmong(database, actor, ids)]);
  return {
    ...page,
    people: page.people.map((p) => ({ ...p, followUp: scheduled.get(p.candidateId) ?? null, notReached: gaveUp.has(p.candidateId) })),
  };
}

export interface SourceCount {
  source: string;
  count: number;
  /** When the newest person from this source arrived. */
  lastAt: string;
}

/**
 * GET /people/sources: how many people came from each source and when the last one arrived. People,
 * not arrivals (one person per phone per job), and never the sample job's. `jobId` narrows to one job.
 */
export async function countSources(
  database: Database,
  actor: Actor,
  opts: { jobId?: string },
): Promise<{ sources: SourceCount[] }> {
  return withTenantContext(
    database.db,
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const rows = await tx.execute<{ source: string; n: string; last_at: string }>(sql`
        select c.source, count(*)::text as n, max(c.created_at)::text as last_at
        from candidates c
        join jobs j on j.id = c.job_id and j.organization_id = c.organization_id
        where c.organization_id = ${actor.organizationId} and not j.is_sample
          ${opts.jobId ? sql`and c.job_id = ${opts.jobId}::uuid` : sql``}
        group by c.source
        order by count(*) desc, c.source`);
      return { sources: rows.map((r) => ({ source: r.source, count: Number(r.n), lastAt: r.last_at })) };
    },
  );
}
