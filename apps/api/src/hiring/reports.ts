/**
 * GET /hiring/reports?month=YYYY-MM: what the month's calls added up to, counted in the database, not from a page of calls.
 *
 *   total     calls by how they ended, minutes talked, and why calls did not connect
 *   byDay     calls started on each day of the month (India time)
 *   jobs      the same per job, with where its people are now (stages need candidates.read)
 *
 * Real phone calls only: test calls and the sample job never count, as on Home. The month runs from midnight
 * India time; the range is read through vs_org_started_idx (organization_id, started_at).
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import type { Actor } from './jobs.service.js';

export interface CallCounts {
  total: number;
  /** Ended normally (a "call me later" counts: they picked up). */
  connected: number;
  notConnected: number;
  /** Ringing or on a call right now. */
  inProgress: number;
  minutes: number;
  /** Why calls did not connect, most first. A reason we were not told is null. */
  reasons: { reason: string | null; count: number }[];
}

export interface DayCount {
  day: string;
  calls: number;
}

export interface StageTotals {
  all: number;
  new: number;
  screening: number;
  reviewed: number;
  declined: number;
}

export interface HiringReport {
  month: string;
  total: CallCounts;
  /** Every day of the month, 0 where nothing was called. */
  byDay: DayCount[];
  jobs: { jobId: string; title: string; status: string; calls: CallCounts; byDay: DayCount[]; stages: StageTotals | null }[];
}

/** The month asked for, or this one in India time. Anything but a real YYYY-MM is a 422. */
export function monthOf(value: string | undefined, now: Date = new Date()): { month: string; start: Date; end: Date } {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const month = value ?? `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}`;
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m || Number(m[1]) < 2000 || Number(m[1]) > 2999) throw ApiError.validation([{ field: 'month', message: 'Use a month like 2026-12.' }]);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  return { month, start: new Date(`${month}-01T00:00:00+05:30`), end: new Date(`${next}-01T00:00:00+05:30`) };
}

const empty = (): CallCounts => ({ total: 0, connected: 0, notConnected: 0, inProgress: 0, minutes: 0, reasons: [] });

export async function loadHiringReport(
  database: Database,
  actor: Actor,
  opts: { month?: string; canReadCandidates: boolean; now?: Date },
): Promise<HiringReport> {
  const { month, start, end } = monthOf(opts.month, opts.now);
  const org = actor.organizationId;
  return withTenantContext(database.db, { organizationId: org, userId: actor.userId }, async (tx) => {
    const calls = await tx.execute<{ job_id: string | null; day: string; status: string; failure_reason: string | null; n: string; seconds: string }>(sql`
      select v.job_id, (v.started_at at time zone 'Asia/Kolkata')::date::text as day, v.status, v.failure_reason,
             count(*)::text as n, coalesce(sum(v.duration_seconds), 0)::text as seconds
      from voice_sessions v
      join agent_sessions s on s.id = v.session_id
      where v.organization_id = ${org} and s.channel = 'phone' and not v.is_test
        and v.job_id is not null -- an assistant's call (no job) is not a hiring call
        and v.started_at >= ${start.toISOString()}::timestamptz and v.started_at < ${end.toISOString()}::timestamptz
        and not exists (select 1 from jobs sj where sj.id = v.job_id and sj.is_sample)
      group by 1, 2, 3, 4`);
    const jobs = await tx.execute<{ id: string; title: string; status: string; all: string; st_new: string; screening: string; reviewed: string; declined: string }>(sql`
      select j.id, j.title, j.status,
             count(c.id)::text as "all",
             count(*) filter (where c.screening_status = 'new')::text as st_new,
             count(*) filter (where c.screening_status = 'screening')::text as screening,
             count(*) filter (where c.screening_status = 'reviewed')::text as reviewed,
             count(*) filter (where c.screening_status = 'declined')::text as declined
      from jobs j
      left join candidates c on c.job_id = j.id and c.organization_id = j.organization_id
      where j.organization_id = ${org} and not j.is_sample
      group by j.id, j.title, j.status, j.created_at
      order by j.created_at desc`);

    const days: DayCount[] = [];
    for (let t = start.getTime(); t < end.getTime(); t += 86_400_000) {
      days.push({ day: new Date(t + 330 * 60_000).toISOString().slice(0, 10), calls: 0 });
    }
    const reasonsOf = new Map<string, Map<string | null, number>>();
    const add = (c: CallCounts, key: string, r: (typeof calls)[number]) => {
      const n = Number(r.n);
      c.total += n;
      c.minutes += Number(r.seconds) / 60;
      if (r.status === 'ended' || r.failure_reason === 'callback_requested') c.connected += n;
      else if (r.status === 'failed') {
        c.notConnected += n;
        const m = reasonsOf.get(key) ?? new Map<string | null, number>();
        m.set(r.failure_reason, (m.get(r.failure_reason) ?? 0) + n);
        reasonsOf.set(key, m);
      } else if (r.status === 'pending' || r.status === 'active') c.inProgress += n;
    };

    const total = empty();
    const perJob = new Map<string, { calls: CallCounts; byDay: Map<string, number> }>();
    for (const r of calls) {
      add(total, '', r);
      const d = days.find((x) => x.day === r.day);
      if (d) d.calls += Number(r.n);
      if (!r.job_id) continue;
      const j = perJob.get(r.job_id) ?? { calls: empty(), byDay: new Map<string, number>() };
      perJob.set(r.job_id, j);
      add(j.calls, r.job_id, r);
      j.byDay.set(r.day, (j.byDay.get(r.day) ?? 0) + Number(r.n));
    }
    const finish = (c: CallCounts, key: string): CallCounts => ({
      ...c,
      minutes: Math.round(c.minutes),
      reasons: [...(reasonsOf.get(key) ?? [])].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    });
    const n = (v: string) => Number(v) || 0;
    return {
      month,
      total: finish(total, ''),
      byDay: days,
      jobs: jobs.map((j) => {
        const mine = perJob.get(j.id);
        return {
          jobId: j.id,
          title: j.title,
          status: j.status,
          calls: finish(mine?.calls ?? empty(), j.id),
          byDay: [...(mine?.byDay ?? [])].sort(([a], [b]) => a.localeCompare(b)).map(([day, count]) => ({ day, calls: count })),
          stages: opts.canReadCandidates
            ? { all: n(j.all), new: n(j.st_new), screening: n(j.screening), reviewed: n(j.reviewed), declined: n(j.declined) }
            : null,
        };
      }),
    };
  });
}
