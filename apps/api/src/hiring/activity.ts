/**
 * GET /hiring/activity: the home dashboard in three queries.
 *
 *   today     phone calls placed today, people waiting for review, how many of those meet
 *             every requirement, and calls held for later (calling hours or a limit).
 *   daily     phone calls per day for the last 30 days (IST), by how they ended.
 *   pipeline  per draft or open job: people, called, and the fit sort of the latest call.
 *   usage     minutes this month, live calls and today's calls against the deployment limits;
 *             null without usage.read.
 *
 * Test calls and the sample job never count, as on the rest of Home.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { IST_DAY_START } from '../integrations/calling-hours.js';
import type { Actor } from './jobs.service.js';
import { CLASSIFIED } from './summary.js';

export interface DailyCalls {
  day: string;
  answered: number;
  noAnswer: number;
  busy: number;
  notConnected: number;
}

export interface JobPipeline {
  jobId: string;
  jobTitle: string;
  people: number;
  called: number;
  meetsAll: number;
  check: number;
  doesntMeet: number;
}

export interface HiringActivity {
  today: { callsPlaced: number; awaitingReview: number; meetsAll: number; scheduled: number };
  daily: DailyCalls[];
  pipeline: JobPipeline[];
  usage: {
    minutesThisMonth: number;
    liveCalls: number;
    liveCallLimit: number;
    callsToday: number;
    dailyCallLimit: number;
  } | null;
}

const PHONE_CALLS = (org: string) => sql`
  select v.status, v.failure_reason, v.duration_seconds, coalesce(v.started_at, v.created_at) as at
  from voice_sessions v
  join agent_sessions s on s.id = v.session_id
  where v.organization_id = ${org} and s.channel = 'phone' and not v.is_test
    -- Hiring calls only: an assistant's call (no job) has its own Calls and Reports.
    and v.job_id is not null
    and not exists (select 1 from jobs sj where sj.id = v.job_id and sj.is_sample)`;

export async function loadHiringActivity(
  database: Database,
  actor: Actor,
  viewer: { canReadUsage: boolean; liveCallLimit: number; dailyCallLimit: number },
): Promise<HiringActivity> {
  const org = actor.organizationId;
  return withTenantContext(database.db, { organizationId: org, userId: actor.userId }, async (tx) => {
    const [t] = await tx.execute<Record<string, string>>(sql`
      with calls as (${PHONE_CALLS(org)}), k as (${CLASSIFIED(org)})
      select
        (select count(*) from calls where (at at time zone 'Asia/Kolkata')::date
           = (now() at time zone 'Asia/Kolkata')::date)::text as placed_today,
        (select count(*) from k join jobs j on j.id = k.job_id
           where k.queue = 'readyForReview' and j.status in ('draft', 'open'))::text as awaiting,
        (select count(*) from k join jobs j on j.id = k.job_id
           where k.queue = 'readyForReview' and j.status in ('draft', 'open')
             and k.fit->>'overall' = 'meets_all')::text as meets_all,
        -- Hiring calls only: a contact's call (no job) belongs to its own screens.
        (select count(*) from call_requests where organization_id = ${org}
           and status = 'scheduled' and job_id is not null)::text as scheduled,
        (select coalesce(sum(duration_seconds), 0) from calls
           where date_trunc('month', at at time zone 'Asia/Kolkata')
             = date_trunc('month', now() at time zone 'Asia/Kolkata'))::text as seconds_month,
        (select count(*) from calls where status in ('pending', 'active'))::text as live,
        -- Same day boundary the call limit enforces: midnight India time.
        (select count(*) from calls where at >= ${IST_DAY_START})::text as today_limit_count`);

    const daily = await tx.execute<Record<string, string>>(sql`
      with calls as (${PHONE_CALLS(org)}),
      days as (
        select generate_series((now() at time zone 'Asia/Kolkata')::date - 29,
                               (now() at time zone 'Asia/Kolkata')::date, interval '1 day')::date as day
      )
      select d.day::text as day,
        -- They picked up and spoke, so a "call me later" counts as answered, like voicemail.
        count(c.*) filter (where c.status = 'ended' or c.failure_reason = 'callback_requested')::text as answered,
        count(c.*) filter (where c.status = 'failed' and c.failure_reason = 'no_answer')::text as no_answer,
        count(c.*) filter (where c.status = 'failed' and c.failure_reason = 'busy')::text as busy,
        count(c.*) filter (where c.status = 'failed'
          and coalesce(c.failure_reason, '') not in ('no_answer', 'busy', 'callback_requested'))::text as not_connected
      from days d
      left join calls c on (c.at at time zone 'Asia/Kolkata')::date = d.day
      group by d.day order by d.day`);

    const pipeline = await tx.execute<Record<string, string>>(sql`
      select j.id, j.title,
        count(k.id)::text as people,
        count(*) filter (where k.call_status <> 'not_called')::text as called,
        count(*) filter (where k.fit->>'overall' = 'meets_all')::text as meets_all,
        count(*) filter (where k.fit->>'overall' = 'check')::text as fit_check,
        count(*) filter (where k.fit->>'overall' = 'doesnt_meet')::text as doesnt_meet
      from jobs j
      left join (${CLASSIFIED(org)}) k on k.job_id = j.id
      where j.organization_id = ${org} and not j.is_sample and j.status in ('draft', 'open')
      group by j.id, j.title, j.created_at
      order by j.created_at desc`);

    const n = (v: string | undefined) => Number(v) || 0;
    return {
      today: {
        callsPlaced: n(t?.['placed_today']),
        awaitingReview: n(t?.['awaiting']),
        meetsAll: n(t?.['meets_all']),
        scheduled: n(t?.['scheduled']),
      },
      daily: daily.map((r) => ({
        day: String(r['day']),
        answered: n(r['answered']),
        noAnswer: n(r['no_answer']),
        busy: n(r['busy']),
        notConnected: n(r['not_connected']),
      })),
      pipeline: pipeline.map((r) => ({
        jobId: String(r['id']),
        jobTitle: String(r['title']),
        people: n(r['people']),
        called: n(r['called']),
        meetsAll: n(r['meets_all']),
        check: n(r['fit_check']),
        doesntMeet: n(r['doesnt_meet']),
      })),
      usage: viewer.canReadUsage
        ? {
            minutesThisMonth: Math.round(n(t?.['seconds_month']) / 60),
            liveCalls: n(t?.['live']),
            liveCallLimit: viewer.liveCallLimit,
            callsToday: n(t?.['today_limit_count']),
            dailyCallLimit: viewer.dailyCallLimit,
          }
        : null,
    };
  });
}
