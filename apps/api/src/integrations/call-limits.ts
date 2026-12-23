/**
 * Per-company call limits (org_call_limits; defaults 50/day, 3 concurrent, no
 * monthly cap). Counts non-test phone screens. Shared by /v1 and the dashboard.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import { istMidnight } from './calling-hours.js';

/** No user acts here; the nil uuid is the system-actor sentinel tenant-context accepts. */
const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const IST_OFFSET_MS = 330 * 60_000;

/** Midnight IST on the 1st of the IST month containing `t`, shifted by `months`. */
function istMonthStart(t: Date, months = 0): Date {
  const ist = new Date(t.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + months, 1) - IST_OFFSET_MS);
}

/** `waitReason` tells a campaign why one of its people waits (the words are in campaigns/labels.ts). */
function limitReached(message: string, resetsAt: Date, waitReason?: 'at_once' | 'per_day' | 'monthly' | 'campaign_at_once' | 'campaign_per_day' | 'platform'): ApiError {
  return new ApiError('call_limit_reached', message, undefined, {
    resetsAt: resetsAt.toISOString(),
    ...(waitReason ? { waitReason } : {}),
  });
}

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** The company's own limits (org_call_limits) against what it has placed. Throws call_limit_reached with `resetsAt`. */
async function checkCompanyLimits(tx: Tx, organizationId: string, now: Date): Promise<void> {
  const dayStart = istMidnight(now);
  const monthStart = istMonthStart(now);
  const rows = await tx.execute<{
    calls_per_day: number;
    max_concurrent: number;
    monthly_cap: number | null;
    today: number;
    live: number;
    month: number;
  }>(sql`
    select
      coalesce(l.calls_per_day, 50) as calls_per_day,
      coalesce(l.max_concurrent, 3) as max_concurrent,
      l.monthly_cap,
      (count(vs.id) filter (where vs.started_at >= ${dayStart.toISOString()}::timestamptz and vs.provision_snapshot->>'dialRefused' is distinct from 'true'))::int as today,
      (count(vs.id) filter (where vs.status in ('pending', 'active')
        -- A dial that crashed before the carrier answered has no call id; it stops counting after 5 minutes.
        and not (vs.external_conversation_id is null and vs.started_at < ${new Date(now.getTime() - 300_000).toISOString()}::timestamptz)))::int as live,
      (count(vs.id) filter (where vs.started_at >= ${monthStart.toISOString()}::timestamptz and vs.provision_snapshot->>'dialRefused' is distinct from 'true'))::int as month
    from (select ${organizationId}::uuid as organization_id) o
    left join org_call_limits l on l.organization_id = o.organization_id
    left join voice_sessions vs
      on vs.organization_id = o.organization_id and vs.is_test = false
      and exists (
        select 1 from agent_sessions s where s.id = vs.session_id and s.channel = 'phone'
      )
    group by l.calls_per_day, l.max_concurrent, l.monthly_cap
  `);
  const r = rows[0]!;
  if (r.today >= r.calls_per_day) {
    throw limitReached(
      `${r.calls_per_day} ${r.calls_per_day === 1 ? 'call' : 'calls'} today is the limit.`,
      new Date(dayStart.getTime() + 86_400_000),
      'per_day',
    );
  }
  if (r.live >= r.max_concurrent) {
    throw limitReached(
      `${r.max_concurrent} calls are already in progress. Retry when one finishes.`,
      new Date(now.getTime() + 60_000),
      'at_once',
    );
  }
  if (r.monthly_cap != null && r.month >= r.monthly_cap) {
    throw limitReached(`Monthly call cap (${r.monthly_cap}) reached.`, istMonthStart(now, 1), 'monthly');
  }
}

/**
 * A look before the work starts (the dashboard's call check, a queued request). It cannot promise a slot:
 * the dial counts again under a lock (assertWithinLimitsLocked), which is the one that decides.
 */
export async function assertWithinLimits(
  database: Database,
  organizationId: string,
  now: Date,
): Promise<void> {
  await withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, (tx) =>
    checkCompanyLimits(tx, organizationId, now),
  );
}

/**
 * The limits that decide a dial, counted inside the transaction that inserts the call. The company row is
 * locked first (the same lock the minutes reservation takes), so parallel dials of one company take turns
 * and each counts the calls the one before it inserted. The platform-wide cap is counted under one more
 * lock, always taken after the company's, so two lock orders can never meet.
 * ponytail: the platform lock makes every company's dial prepare take turns for a few milliseconds;
 * per-slot rows would remove that if dial volume ever makes it show.
 */
export async function assertWithinLimitsLocked(
  tx: Tx,
  organizationId: string,
  now: Date,
  platformMaxLive: number,
): Promise<void> {
  await tx.execute(sql`select 1 from organizations where id = ${organizationId} for update`);
  await checkCompanyLimits(tx, organizationId, now);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('platform-live-calls'))`);
  const live = (await tx.execute<{ n: number }>(sql`select platform_live_calls() as n`))[0]?.n ?? 0;
  if (live >= platformMaxLive) {
    throw limitReached('Many calls are in progress across HRVoice right now. This one waits and tries again in a minute.', new Date(now.getTime() + 60_000), 'platform');
  }
}

/** Test-key calls are not unlimited: the first minutes are free and they still run our STT/LLM/TTS. */
export const TEST_CALLS_MAX_CONCURRENT = 3;
export const TEST_CALLS_PER_DAY = 100;

// ponytail: check-then-insert, like assertWithinLimits.
export async function assertWithinTestLimits(
  database: Database,
  organizationId: string,
  now: Date,
): Promise<void> {
  const dayStart = istMidnight(now);
  const rows = await withTenantContext(
    database.db,
    { organizationId, userId: SYSTEM_USER },
    (tx) =>
      tx.execute<{ today: number; live: number }>(sql`
        select
          (count(*) filter (where started_at >= ${dayStart.toISOString()}::timestamptz))::int as today,
          (count(*) filter (where status in ('pending', 'active')))::int as live
        from voice_sessions
        where organization_id = ${organizationId} and is_test = true
      `),
  );
  const r = rows[0]!;
  const reached = (message: string, resetsAt: Date) =>
    new ApiError('test_call_limit_reached', message, undefined, { resetsAt: resetsAt.toISOString() });
  if (r.today >= TEST_CALLS_PER_DAY) {
    throw reached(
      `Daily test call limit (${TEST_CALLS_PER_DAY}) reached.`,
      new Date(dayStart.getTime() + 86_400_000),
    );
  }
  if (r.live >= TEST_CALLS_MAX_CONCURRENT) {
    throw reached(
      `${TEST_CALLS_MAX_CONCURRENT} test calls are already in progress. Retry when one finishes.`,
      new Date(now.getTime() + 60_000),
    );
  }
}


/** A call is live while it rings or talks; a dial that crashed before the carrier answered stops counting after 5 minutes. */
const LIVE_SESSION = (now: Date) => sql`status in ('pending', 'active')
  and not (external_conversation_id is null and started_at < ${new Date(now.getTime() - 300_000).toISOString()}::timestamptz)`;

/**
 * A campaign's own limits (BRD 03 section 4.2), counted inside the dial's transaction under the company lock, so
 * lowering them while it runs, or two ticks at once, can never put more calls on the line than the campaign allows.
 * Throws call_limit_reached with `resetsAt` and `waitReason`: the campaign holds the person, it never refuses them.
 */
export async function assertCampaignLimitsLocked(
  tx: Tx,
  campaign: { id: string; callsAtOnce: number; callsPerDay: number | null },
  now: Date,
): Promise<void> {
  const dayStart = istMidnight(now);
  const r = (
    await tx.execute<{ live: number; today: number }>(sql`
      select (count(*) filter (where ${LIVE_SESSION(now)}))::int as live,
             (count(*) filter (where started_at >= ${dayStart.toISOString()}::timestamptz and provision_snapshot->>'dialRefused' is distinct from 'true'))::int as today
      from voice_sessions where campaign_id = ${campaign.id} and started_at > ${new Date(now.getTime() - 86_400_000 * 2).toISOString()}::timestamptz`)
  )[0]!;
  if (campaign.callsPerDay != null && r.today >= campaign.callsPerDay) {
    throw limitReached(`${campaign.callsPerDay} calls today is this campaign's limit.`, new Date(dayStart.getTime() + 86_400_000), 'campaign_per_day');
  }
  if (r.live >= campaign.callsAtOnce) {
    throw limitReached(`${campaign.callsAtOnce} calls are already in progress for this campaign.`, new Date(now.getTime() + 30_000), 'campaign_at_once');
  }
}

/**
 * The practice line has the company's at-once number too (switch T9, and workspaces with no calling line): practice
 * calls are counted apart from real ones, under the same lock.
 */
export async function assertPracticeAtOnceLocked(tx: Tx, organizationId: string, now: Date): Promise<void> {
  const r = (
    await tx.execute<{ live: number; max: number }>(sql`
      select (select count(*)::int from voice_sessions where organization_id = ${organizationId} and is_test and ${LIVE_SESSION(now)}) as live,
             coalesce((select max_concurrent from org_call_limits where organization_id = ${organizationId}), 3)::int as max`)
  )[0]!;
  if (r.live >= r.max) {
    throw limitReached(`${r.max} practice calls are already in progress.`, new Date(now.getTime() + 30_000), 'at_once');
  }
}
