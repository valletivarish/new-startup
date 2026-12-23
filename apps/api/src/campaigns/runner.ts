/**
 * The campaign runner (docs/platform/build-r3.md, "How a campaign runs"; BRD 03 sections 4.3 to 4.7).
 *
 * A campaign never dials. Every 15 seconds, and at once after Start, Resume, Retry, Cancel and the end of a campaign call,
 * the runner serves each running campaign in one transaction under that campaign's row lock (`for update skip locked`, so two
 * processes never serve one campaign together):
 *
 *   1. settle the people whose call has ended (retries.ts: done, a time to try again, not connected, left out)
 *   2. pause it when something stops it (out of minutes, budget, assistant, workspace, line, 5 system errors in a row)
 *   3. finish it when nobody is left to call
 *   4. otherwise take as many people as it has free slots, mark them `calling`, and insert their call_requests
 *
 * The queue jobs are made after the commit. If the process stops between the commit and the jobs, the next pass finds the
 * requests with no job and queues them again. The database is the only list of who is next: a restart carries on from the rows.
 * The dial itself (campaigns/dial.ts) asks the gate, the limits and the person claim again, because only that moment is exact.
 */

import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import type { NotificationProvider } from '@platform/providers';

import type { CreditsService } from '../credits/credits.service.js';
import { ApiError } from '../errors.js';
import { DEFAULT_CALLING_WINDOW, hourLabel, istMidnight, nextOpening } from '../integrations/calling-hours.js';
import type { CallJob, JobQueue } from '../jobs/queue.js';
import { reasonLabel } from './labels.js';
import { NO_SWITCHES, type PracticeSwitches, type SwitchState } from './practice-switches.js';
import { isSystemError, settle, type EndedCall, type Settled } from './retries.js';
import { changeState } from './states.js';
import { runChecks } from './checks.js';
import { budgetUsage } from './dial.js';
import { loadCampaign, type CampaignRow, type PauseReason, type Tx } from './types.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
/** In the API process, as the build plan says. */
export const TICK_MS = 15_000;
/** Five calls in a row that fail on our side pause a campaign (BRD 4.3, proposed). */
export const SYSTEM_ERRORS_TO_PAUSE = 5;
/** A request with no queue job after this long is queued again. */
const LOST_JOB_MS = 60_000;
/** A person marked calling with no request at all (a crash cannot cause it: both are one transaction) is put back after this. */
const STUCK_CALLING_MS = 120_000;

export interface RunnerDeps {
  database: Database;
  /** Null: nothing is queued (tests drive place() themselves); the rows are still written. */
  queue: Pick<JobQueue, 'enqueueCall'> | null;
  now?: () => Date;
  switches?: Pick<PracticeSwitches, 'read'>;
  /** Whether a real phone line is connected (telephony.isConfigured()). Without one a campaign runs only on the practice line. */
  lineConnected?: () => boolean;
  /**
   * assertCanDial: throws out_of_minutes or membership_paused. practiceLeft: the practice line runs on the free practice
   * minutes, then the company's own. Unwired: minutes are not checked here (the dial still does).
   */
  credits?: Pick<CreditsService, 'assertCanDial' | 'practiceLeft'>;
  notifications?: Pick<NotificationProvider, 'sendEmail'>;
  /** A campaign finished: tells the endpoints that chose `campaign.finished` (05 J2). Must not throw. */
  onFinished?: (organizationId: string, campaignId: string, counts: Record<string, number>) => Promise<void>;
  webUrl?: string;
  logger?: { warn(obj: object, msg: string): void; error(obj: object, msg: string): void };
  intervalMs?: number;
  /** A request with no queue job is queued again after this long (tests set 0). */
  lostJobMs?: number;
  /** A person marked calling with no request is put back after this long (tests set 0). */
  stuckMs?: number;
}

export interface TickReport {
  /** Campaigns looked at, and requests made, in this pass. */
  campaigns: number;
  requests: number;
  /** Campaigns another process held; they are that process's to serve. */
  skipped: number;
}

export interface CampaignRunner {
  tick(at?: Date): Promise<TickReport>;
  /** Look at this campaign now, whatever its state: after Start, Resume, Retry and Cancel. Never throws. */
  nudge(organizationId: string, campaignId: string): Promise<void>;
  /** A call ended: settle the person and fill the free slot at once. Never throws. */
  afterCallEnded(organizationId: string, voiceSessionId: string): Promise<void>;
  start(): void;
  stop(): void;
}

interface Job extends CallJob {
  readonly requestId: string;
}

/** What one campaign pass leaves for after the commit. */
interface Served {
  jobs: Job[];
  emails: (() => Promise<void>)[];
  requests: number;
}

const NOTHING: Served = { jobs: [], emails: [], requests: 0 };

export function createCampaignRunner(deps: RunnerDeps): CampaignRunner {
  const { database } = deps;
  const clock = deps.now ?? (() => new Date());
  const switches = deps.switches ?? { read: async () => NO_SWITCHES };
  let timer: NodeJS.Timeout | null = null;
  let ticking = false;

  const tenant = <T>(organizationId: string, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, fn);

  // ---- settle the people whose call has ended --------------------------------------------------------------------

  async function reconcile(tx: Tx, c: CampaignRow, sw: SwitchState, now: Date): Promise<number> {
    const rows = await tx.execute<{
      id: string; contact_id: string | null; tries: number; extra: number; callbacks: number; stuck: boolean;
      request_id: string | null; request_status: string | null; request_reason: string | null; voice_session_id: string | null;
      session_status: string | null; failure_reason: string | null; callback_at: string | null; stopped: boolean;
    }>(sql`
      select p.id, p.contact_id, p.tries, p.extra, p.callbacks,
             p.updated_at < ${new Date(now.getTime() - (deps.stuckMs ?? STUCK_CALLING_MS)).toISOString()}::timestamptz as stuck,
             r.id as request_id, r.status as request_status, r.reason as request_reason, r.voice_session_id,
             vs.status as session_status, vs.failure_reason, vs.callback_at::text,
             coalesce(vs.id is not null and exists (select 1 from suppressions s where s.voice_session_id = vs.id), false) as stopped
      from campaign_people p
      left join lateral (
        select id, status, reason, voice_session_id from call_requests
        where campaign_person_id = p.id order by created_at desc limit 1
      ) r on true
      left join voice_sessions vs on vs.id = r.voice_session_id
      where p.campaign_id = ${c.id} and p.state = 'calling'
      order by vs.ended_at nulls last, p.position`);
    let streak = c.systemErrorsInRow;
    let settled = 0;
    for (const p of rows) {
      const call: EndedCall = {
        requestStatus: p.request_status,
        requestReason: p.request_reason,
        sessionStatus: p.session_status,
        failureReason: p.failure_reason,
        callbackAt: p.callback_at ? new Date(p.callback_at) : null,
        stopped: p.stopped,
      };
      let out: Settled | { kind: 'again' };
      if (p.contact_id === null) out = { kind: 'skipped', reason: 'deleted', usedTry: false };
      else if (p.request_id === null) out = p.stuck ? { kind: 'again' } : { kind: 'live' };
      else out = settle(call, { tries: p.tries, extra: p.extra, callbacks: p.callbacks }, { extraTries: c.extraTries, cancelled: c.state === 'cancelled' }, now, sw.waitFactor);
      if (out.kind === 'live') continue;

      if (out.kind === 'again') {
        await tx.execute(sql`
          -- A retry with no time is never picked: due now.
          update campaign_people set state = case when tries > 0 or callbacks > 0 then 'retry' else 'waiting' end,
            next_at = case when tries > 0 or callbacks > 0 then ${now.toISOString()}::timestamptz else null end, updated_at = now()
          where id = ${p.id} and state = 'calling'`);
        settled++;
        continue;
      }
      const retry = out.kind === 'retry' ? out : null;
      const done = await tx.execute(sql`
        update campaign_people set
          state = ${out.kind}, reason = ${out.kind === 'done' ? null : out.reason},
          tries = tries + ${out.usedTry ? 1 : 0}, callbacks = callbacks + ${retry?.callback ? 1 : 0},
          next_at = ${retry ? retry.at.toISOString() : null}::timestamptz,
          last_voice_session_id = coalesce(${p.voice_session_id}::uuid, last_voice_session_id), updated_at = now()
        where id = ${p.id} and state = 'calling' returning id`);
      if (done.length === 0) continue;
      settled++;
      streak = isSystemError(call) ? streak + 1 : 0;
    }
    if (streak !== c.systemErrorsInRow) {
      await tx.execute(sql`update campaigns set system_errors_in_row = ${streak} where id = ${c.id}`);
      c.systemErrorsInRow = streak;
    }
    return settled;
  }

  // ---- cancel ----------------------------------------------------------------------------------------------------

  /** Calls waiting to dial and retries are removed; people not yet called are "Not called: campaign cancelled". Calls on the line finish. */
  async function cascadeCancel(tx: Tx, c: CampaignRow): Promise<void> {
    await tx.execute(sql`
      update call_requests set status = 'cancelled', reason = 'cancelled', updated_at = now()
      where campaign_id = ${c.id} and status in ('queued', 'scheduled')`);
    await tx.execute(sql`
      update campaign_people set state = 'skipped', reason = 'cancelled', next_at = null, updated_at = now()
      where campaign_id = ${c.id} and state in ('waiting', 'retry')`);
  }

  // ---- pauses ----------------------------------------------------------------------------------------------------

  async function pause(tx: Tx, c: CampaignRow, reason: PauseReason, served: Served): Promise<void> {
    const r = await changeState(tx, { organizationId: c.organizationId, campaignId: c.id, to: 'paused', by: 'system', reason });
    if (r.already) return;
    const revision = r.campaign.revision;
    // One email, to the person who started it. Sent after the commit; the key makes a repeat harmless.
    const to = c.startedByUserId ?? c.createdByUserId;
    if (to && deps.notifications) {
      served.emails.push(async () => {
        const who = (await withoutTenantContext(database.db, (t) => t.execute<{ email: string }>(sql`select email::text as email from users where id = ${to}`)))[0];
        if (!who) return;
        const link = deps.webUrl ? `\n\n${deps.webUrl.replace(/\/+$/, '')}/campaigns/${c.id}` : '';
        await deps.notifications!.sendEmail({
          to: who.email,
          subject: `Campaign “${c.name}” is paused`,
          text: `${reasonLabel(reason)}${link}`,
          idempotencyKey: `campaign-paused:${c.id}:${revision}`,
        });
      });
    }
  }

  /** Why the campaign cannot place calls at all right now, or null. Cheap checks first. */
  async function stopReason(tx: Tx, c: CampaignRow, practice: boolean, now: Date, needMinutes: boolean): Promise<PauseReason | null> {
    const org = (await tx.execute<{ blocked: boolean }>(sql`select calls_blocked_at is not null as blocked from organizations where id = ${c.organizationId}`))[0];
    if (org?.blocked) return 'workspace_suspended';
    const agent = c.agentId ? (await tx.execute<{ status: string }>(sql`select status from agents where id = ${c.agentId} and organization_id = ${c.organizationId}`))[0] : undefined;
    if (!agent || agent.status !== 'published') return 'assistant_unavailable';
    if (!practice) {
      if (deps.lineConnected && !deps.lineConnected()) return 'line_disconnected';
      if (c.callingNumberId) {
        const n = (await tx.execute<{ agent_id: string | null }>(sql`
          select agent_id from calling_numbers where id = ${c.callingNumberId} and organization_id = ${c.organizationId} and status = 'active'`))[0];
        if (!n || (n.agent_id && n.agent_id !== c.agentId)) return 'line_disconnected';
      }
    }
    if (c.systemErrorsInRow >= SYSTEM_ERRORS_TO_PAUSE) return 'system_errors';
    if (c.budgetMinutes !== null && (await budgetUsage(tx, c.id, now)).used >= c.budgetMinutes * 60) return 'budget_reached';
    if (needMinutes && practice && deps.credits) {
      const left = await deps.credits.practiceLeft(tx, c.organizationId);
      if (left.freeSeconds + left.paidSeconds <= 0) return 'out_of_minutes';
    }
    if (needMinutes && !practice && deps.credits) {
      try {
        await deps.credits.assertCanDial(c.organizationId, now);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'out_of_minutes') return 'out_of_minutes';
        if (e instanceof ApiError && e.code === 'membership_paused') return 'workspace_suspended';
        throw e;
      }
    }
    return null;
  }

  // ---- free slots ------------------------------------------------------------------------------------------------

  /** The company's own limits less what is live or on its way: the most a campaign may take now (BRD 4.6 items 1 to 3). */
  async function workspaceFree(tx: Tx, c: CampaignRow, practice: boolean, now: Date): Promise<{ free: number; limit: number }> {
    const r = (
      await tx.execute<{ max: number; per_day: number; live: number; flying: number; today: number }>(sql`
        select coalesce(l.max_concurrent, 3)::int as max, coalesce(l.calls_per_day, 50)::int as per_day,
          (select count(*)::int from voice_sessions v
            where v.organization_id = ${c.organizationId} and v.is_test = ${practice} and v.status in ('pending', 'active')
              and not (v.external_conversation_id is null and v.started_at < ${new Date(now.getTime() - 300_000).toISOString()}::timestamptz)
              and exists (select 1 from agent_sessions s where s.id = v.session_id and s.channel = 'phone')) as live,
          (select count(*)::int from call_requests q
            where q.organization_id = ${c.organizationId} and q.source = 'campaign' and q.is_test = ${practice}
              and q.status in ('queued', 'scheduled', 'placing') and q.voice_session_id is null) as flying,
          (select count(*)::int from voice_sessions v
            where v.organization_id = ${c.organizationId} and not v.is_test
              and v.provision_snapshot->>'dialRefused' is distinct from 'true'
              and v.started_at >= ${istMidnight(now).toISOString()}::timestamptz) as today
        from (select 1) x left join org_call_limits l on l.organization_id = ${c.organizationId}`)
  )[0]!;
    // The day's number counts real calls only: the practice line has no daily number of its own here.
    const dayLeft = practice ? Number.POSITIVE_INFINITY : r.per_day - r.today - r.flying;
    return { free: Math.max(0, Math.min(r.max - r.live - r.flying, dayLeft)), limit: r.max };
  }

  async function ownFree(tx: Tx, c: CampaignRow, now: Date): Promise<number> {
    const r = (
      await tx.execute<{ calling: number; today: number }>(sql`
        select (select count(*)::int from campaign_people where campaign_id = ${c.id} and state = 'calling') as calling,
               (select count(*)::int from voice_sessions where campaign_id = ${c.id} and provision_snapshot->>'dialRefused' is distinct from 'true' and started_at >= ${istMidnight(now).toISOString()}::timestamptz) as today`)
    )[0]!;
    const day = c.callsPerDay === null ? Number.POSITIVE_INFINITY : c.callsPerDay - r.today;
    return Math.max(0, Math.min(c.callsAtOnce - r.calling, day));
  }

  // ---- take the next people --------------------------------------------------------------------------------------

  /** Where the person's own clock is inside the campaign's days and hours (H8, H9: their time zone, India time with none). */
  const openFor = (c: CampaignRow, now: Date) => {
    const local = sql`(${now.toISOString()}::timestamptz at time zone coalesce(ct.time_zone, 'Asia/Kolkata'))`;
    const days = sql`array[${sql.join(c.days.map((d) => sql`${d}::int`), sql`, `)}]`;
    return c.startHour === null || c.endHour === null
      ? sql`extract(dow from ${local})::int = any(${days})`
      : sql`(extract(dow from ${local})::int = any(${days}) and extract(hour from ${local})::int >= ${c.startHour}::int and extract(hour from ${local})::int < ${c.endHour}::int)`;
  };

  // ponytail: people in other time zones are filtered by SQL after the order; a list that is mostly outside their hours makes the pick scan
  // past them. A stored "next time they may be called" per person would make it a plain index read.
  async function pick(tx: Tx, c: CampaignRow, now: Date, n: number): Promise<{ id: string; contact_id: string; reason: string | null }[]> {
    const at = now.toISOString();
    // Someone another campaign is calling right now waits for it (one person, one call); the dial checks again under the lock.
    const free = sql`not exists (select 1 from campaign_people o where o.organization_id = p.organization_id and o.contact_id = p.contact_id and o.state = 'calling' and o.campaign_id <> p.campaign_id)`;
    // A retry that is due, and people held for a rule whose time has come, first; then the people never tried, in order.
    const due = await tx.execute<{ id: string; contact_id: string; reason: string | null; state: string; position: number }>(sql`
      select p.id, p.contact_id, p.reason, p.state, p.position
      from campaign_people p join contacts ct on ct.id = p.contact_id
      where p.campaign_id = ${c.id} and p.state in ('waiting', 'retry') and p.next_at is not null and p.next_at <= ${at}::timestamptz
        and ${openFor(c, now)} and ${free}
      order by (p.state = 'retry') desc, p.next_at, p.position limit ${n}`);
    const fresh = await tx.execute<{ id: string; contact_id: string; reason: string | null; state: string; position: number }>(sql`
      select p.id, p.contact_id, p.reason, p.state, p.position
      from campaign_people p join contacts ct on ct.id = p.contact_id
      where p.campaign_id = ${c.id} and p.state = 'waiting' and p.next_at is null
        and ${openFor(c, now)} and ${free}
      order by p.position limit ${n}`);
    const retries = due.filter((p) => p.state === 'retry');
    const rest = [...due.filter((p) => p.state !== 'retry'), ...fresh].sort((a, b) => a.position - b.position);
    return [...retries, ...rest].slice(0, n);
  }

  async function take(tx: Tx, c: CampaignRow, practice: boolean, now: Date, n: number, served: Served): Promise<void> {
    const people = await pick(tx, c, now, n);
    if (people.length === 0) return;
    const userId = c.startedByUserId ?? c.createdByUserId;
    if (!userId) return;
    const marked = await tx.execute<{ id: string; contact_id: string; reason: string | null }>(sql`
      update campaign_people set state = 'calling', next_at = null,
        -- A call back the person asked for is remembered on the request below; any other old reason is no longer true.
        reason = case when reason = 'callback_requested' then reason else null end, updated_at = now()
      where id in (${sql.join(people.map((p) => sql`${p.id}::uuid`), sql`, `)}) and state in ('waiting', 'retry')
      returning id, contact_id, reason`);
    for (const p of marked) {
      const callback = p.reason === 'callback_requested';
      // The unique index on a person's open request makes a second insert here impossible.
      const made = await tx.execute<{ id: string }>(sql`
        insert into call_requests
          (organization_id, agent_id, contact_id, purpose, source, is_test, status, requested_by_user_id, campaign_id, campaign_person_id, follow_up_reason)
        values (${c.organizationId}, ${c.agentId}, ${p.contact_id}, ${c.purpose}, 'campaign', ${practice}, 'queued',
                (select id from users where id = ${userId}), ${c.id}, ${p.id}, ${callback ? 'callback_requested' : null})
        on conflict (campaign_person_id) where campaign_person_id is not null and status in ('queued', 'scheduled', 'placing') do nothing
        returning id`);
      if (made[0]) {
        served.jobs.push({ organizationId: c.organizationId, userId, callRequestId: made[0].id, requestId: made[0].id });
        served.requests++;
      }
    }
    await tx.execute(sql`update campaigns set last_served_at = ${now.toISOString()}::timestamptz where id = ${c.id}`);
  }

  /** A request saved but never queued (the process stopped between the two): queued again. */
  async function lostJobs(tx: Tx, c: CampaignRow, served: Served): Promise<void> {
    const rows = await tx.execute<{ id: string; user_id: string }>(sql`
      select id, requested_by_user_id as user_id from call_requests
      where campaign_id = ${c.id} and status in ('queued', 'scheduled') and queued_at is null and requested_by_user_id is not null
        and not_before is null and created_at < now() - make_interval(secs => ${(deps.lostJobMs ?? LOST_JOB_MS) / 1000})`);
    const known = new Set(served.jobs.map((j) => j.requestId));
    for (const r of rows) if (!known.has(r.id)) served.jobs.push({ organizationId: c.organizationId, userId: r.user_id, callRequestId: r.id, requestId: r.id });
  }

  // ---- one campaign ----------------------------------------------------------------------------------------------

  async function serve(tx: Tx, organizationId: string, campaignId: string, remaining: number, real: Date, nudged: boolean): Promise<Served | null> {
    // Another process has it: it is theirs to serve.
    const lock = await tx.execute(sql`select id from campaigns where id = ${campaignId} and organization_id = ${organizationId} for update skip locked`);
    if (lock.length === 0) return null;
    let c = await loadCampaign(tx, organizationId, campaignId);
    if (!c) return NOTHING;
    const served: Served = { jobs: [], emails: [], requests: 0 };
    const sw = await switches.read(organizationId);
    const now = sw.pretendNow ?? real;
    const practice = c.isTest || sw.practiceOnly;

    if (c.state === 'cancelled') {
      await cascadeCancel(tx, c);
      await reconcile(tx, c, sw, now);
      return served;
    }
    if (c.state === 'paused') {
      // Calls on the line finish and save their results while it is paused; nobody new is taken.
      if (nudged) await reconcile(tx, c, sw, now);
      return served;
    }
    if (c.state === 'scheduled') {
      if (!c.startsAt || c.startsAt.getTime() > now.getTime()) return served;
      // The start time: the checks run again; passing starts it, failing pauses it with the reason (BRD 4.3).
      const checks = await runChecks(tx, c, now);
      if (checks.ok) await changeState(tx, { organizationId, campaignId, to: 'running', by: 'system' });
      else {
        // Name the first thing that failed when it has its own words (out of minutes, workspace stopped...), else the general reason.
        const failed = checks.checks.find((k) => !k.ok)?.code ?? '';
        const named: Record<string, PauseReason> = { minutes: 'out_of_minutes', workspace: 'workspace_suspended', assistant: 'assistant_unavailable', line: 'line_disconnected' };
        await pause(tx, c, named[failed] ?? 'checks_failed', served);
      }
      c = (await loadCampaign(tx, organizationId, campaignId))!;
      if (c.state !== 'running') return served;
    }
    if (c.state !== 'running') return served;

    // The end date: people not yet called are "Not called: end date reached"; calls on the line finish.
    const ended = c.endsAt !== null && c.endsAt.getTime() <= now.getTime();
    if (ended) {
      await tx.execute(sql`
        update call_requests set status = 'cancelled', reason = 'end_date', updated_at = now()
        where campaign_id = ${c.id} and status in ('queued', 'scheduled')`);
      await tx.execute(sql`
        update campaign_people set state = 'skipped', reason = 'end_date', next_at = null, updated_at = now()
        where campaign_id = ${c.id} and state in ('waiting', 'retry')`);
    }

    await reconcile(tx, c, sw, now);

    // ponytail: a person erased while waiting stays "waiting" (never picked) until the campaign has nothing else to do; sweeping them each pass would scan every waiting row.
    // Anyone left: calling, a retry or a person waiting. A person erased meanwhile has no one to call and is counted out at the end.
    const left = (
      await tx.execute<{ calling: boolean; queued: boolean }>(sql`
        select exists (select 1 from campaign_people where campaign_id = ${c.id} and state = 'calling') as calling,
               exists (select 1 from campaign_people where campaign_id = ${c.id} and state in ('waiting', 'retry') and contact_id is not null) as queued`)
    )[0]!;
    if (!left.calling && !left.queued) {
      await tx.execute(sql`
        update campaign_people set state = 'skipped', reason = 'deleted', next_at = null, updated_at = now()
        where campaign_id = ${c.id} and state in ('waiting', 'retry')`);
      await changeState(tx, { organizationId, campaignId, to: 'finished', by: 'system' });
      if (deps.onFinished) {
        // The six counts of 05 section 4.4, read in the same transaction so they match what finished.
        const rows = await tx.execute<{ state: string; n: number }>(sql`select state, count(*)::int as n from campaign_people where campaign_id = ${c.id} group by state`);
        const n = (state: string) => rows.find((r) => r.state === state)?.n ?? 0;
        const counts = { waiting: n('waiting'), callingNow: n('calling'), willRetry: n('retry'), done: n('done'), didntConnect: n('no_connect'), skipped: n('skipped') };
        served.emails.push(() => deps.onFinished!(organizationId, campaignId, counts));
      }
      return served;
    }
    if (ended) return served;

    // Nothing to place if every slot is taken: look at the stops only when a call could go out.
    const own = await ownFree(tx, c, now);
    if (left.queued) {
      const why = await stopReason(tx, c, practice, now, own > 0);
      if (why) {
        await pause(tx, c, why, served);
        return served;
      }
    }
    // The calls on the line could use up the budget: wait for one to end (it gives back what it did not use).
    if (own <= 0 || !left.queued || (await budgetHeld(tx, c, now))) {
      await lostJobs(tx, c, served);
      return served;
    }
    const ws = await workspaceFree(tx, c, practice, now);
    // The company's free slots go one campaign at a time: each of the workspace's campaigns still to be served takes an equal part, at least one.
    const slots = Math.min(own, ws.free, Math.max(1, Math.ceil(ws.free / Math.max(1, remaining))));
    if (slots > 0) await take(tx, c, practice, now, slots, served);
    await lostJobs(tx, c, served);
    return served;
  }

  /** Jobs and emails after the commit: the rows are the truth, so a failure here is found again next pass. */
  async function after(organizationId: string, served: Served): Promise<void> {
    for (const j of served.jobs) {
      try {
        await deps.queue?.enqueueCall({ organizationId: j.organizationId, userId: j.userId, callRequestId: j.callRequestId });
        await tenant(organizationId, (tx) => tx.execute(sql`update call_requests set queued_at = now() where id = ${j.requestId}`));
      } catch (err) {
        deps.logger?.warn({ err: (err as Error).message, callRequestId: j.requestId }, 'campaigns.enqueue_failed');
      }
    }
    for (const send of served.emails) await send().catch((err: unknown) => deps.logger?.warn({ err: (err as Error).message }, 'campaigns.email_failed'));
  }

  async function serveOne(organizationId: string, campaignId: string, remaining: number, real: Date, nudged: boolean): Promise<Served | null> {
    const served = await tenant(organizationId, (tx) => serve(tx, organizationId, campaignId, remaining, real, nudged));
    if (served) await after(organizationId, served);
    return served;
  }

  const runner: CampaignRunner = {
    async tick(at) {
      const real = at ?? clock();
      // Every scheduled campaign comes back, whatever its time: the practice clock (switch T4) may be ahead of ours,
      // so each is judged against its own workspace's clock in serve().
      // ponytail: that is one lock and one read per scheduled campaign per pass; filter on the start time in campaigns_running if they number in the thousands.
      const ids = await withoutTenantContext(database.db, (tx) =>
        tx.execute<{ running_org: string; running_campaign: string }>(sql`
          select running_org, running_campaign from campaigns_running(${new Date(real.getTime() + 61 * 86_400_000).toISOString()}::timestamptz)`),
      );
      // The workspace's free slots are shared out one at a time: each campaign of a workspace may take its turn's share.
      const perOrg = new Map<string, string[]>();
      for (const r of ids) perOrg.set(r.running_org, [...(perOrg.get(r.running_org) ?? []), r.running_campaign]);
      const report: TickReport = { campaigns: 0, requests: 0, skipped: 0 };
      for (const [org, list] of perOrg) {
        for (const [i, id] of list.entries()) {
          try {
            const served = await serveOne(org, id, list.length - i, real, false);
            if (!served) report.skipped++;
            else {
              report.campaigns++;
              report.requests += served.requests;
            }
          } catch (err) {
            // One broken campaign must not stop the others.
            deps.logger?.error({ err: (err as Error).message, campaignId: id }, 'campaigns.serve_failed');
          }
        }
      }
      return report;
    },

    async nudge(organizationId, campaignId) {
      try {
        await serveOne(organizationId, campaignId, 1, clock(), true);
      } catch (err) {
        deps.logger?.error({ err: (err as Error).message, campaignId }, 'campaigns.nudge_failed');
      }
    },

    async afterCallEnded(organizationId, voiceSessionId) {
      try {
        const rows = await tenant(organizationId, (tx) =>
          tx.execute<{ campaign_id: string | null }>(sql`select campaign_id from voice_sessions where id = ${voiceSessionId} and organization_id = ${organizationId}`),
        );
        const id = rows[0]?.campaign_id;
        if (id) await runner.nudge(organizationId, id);
      } catch (err) {
        deps.logger?.error({ err: (err as Error).message, voiceSessionId }, 'campaigns.call_end_failed');
      }
    },

    start() {
      if (timer) return;
      const pass = () => {
        // A slow pass is never joined by the next: the lock would only make it wait.
        if (ticking) return;
        ticking = true;
        runner.tick().catch((err: unknown) => deps.logger?.error({ err: (err as Error).message }, 'campaigns.tick_failed')).finally(() => {
          ticking = false;
        });
      };
      timer = setInterval(pass, deps.intervalMs ?? TICK_MS);
      timer.unref();
      pass();
    },

    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
  return runner;
}

// ---- why it is waiting -------------------------------------------------------------------------------------------

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "today 3 pm", "tomorrow 9 am", "Monday 10 am": India time, the way the screens say it. */
export function istWhen(t: Date, now: Date): string {
  const ist = (d: Date) => new Date(d.getTime() + 330 * 60_000);
  const a = ist(t);
  const days = Math.round((istMidnight(t).getTime() - istMidnight(now).getTime()) / 86_400_000);
  const day = days <= 0 ? 'today' : days === 1 ? 'tomorrow' : DAY_NAMES[a.getUTCDay()]!;
  const h = a.getUTCHours();
  const m = a.getUTCMinutes();
  const clock = m === 0 ? hourLabel(h) : `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
  return `${day} ${clock}`;
}

/** The minutes used and held by calls on the line are at the budget: no new call until one ends. */
async function budgetHeld(tx: Tx, c: CampaignRow, now: Date): Promise<boolean> {
  if (c.budgetMinutes === null) return false;
  const b = await budgetUsage(tx, c.id, now);
  return b.held > 0 && b.used + b.held >= c.budgetMinutes * 60;
}

/**
 * Why the next call is not placed yet, from the runner's own rules: calling days and hours, the day's number, a free slot, or
 * people held for a time. `limitedByWorkspace` is the company's at-once limit when that is what holds it back.
 */
export async function waiting(
  tx: Tx,
  c: CampaignRow,
  now: Date,
): Promise<{ nextCallAt: Date | null; waitingText: string | null; limitedByWorkspace: number | null }> {
  const none = { nextCallAt: null, waitingText: null, limitedByWorkspace: null };
  if (c.state !== 'running') return none;
  const ws = (
    await tx.execute<{ start: number; end: number; max: number }>(sql`
      select o.calling_start_hour::int as start, o.calling_end_hour::int as "end", coalesce(l.max_concurrent, 3)::int as max
      from organizations o left join org_call_limits l on l.organization_id = o.id where o.id = ${c.organizationId}`)
  )[0];
  const opens = nextOpening(now, { days: c.days, startHour: c.startHour, endHour: c.endHour }, ws ? { startHour: ws.start, endHour: ws.end } : DEFAULT_CALLING_WINDOW);
  if (opens) return { nextCallAt: opens, waitingText: `Waiting for calling hours. Next calls ${istWhen(opens, now)}, India time.`, limitedByWorkspace: null };

  const r = (
    await tx.execute<{ calling: number; today: number; due: boolean; next: string | null; live: number }>(sql`
      select (select count(*)::int from campaign_people where campaign_id = ${c.id} and state = 'calling') as calling,
             (select count(*)::int from voice_sessions where campaign_id = ${c.id} and provision_snapshot->>'dialRefused' is distinct from 'true' and started_at >= ${istMidnight(now).toISOString()}::timestamptz) as today,
             exists (select 1 from campaign_people where campaign_id = ${c.id} and ((state = 'waiting' and next_at is null) or (state in ('waiting', 'retry') and next_at <= ${now.toISOString()}::timestamptz))) as due,
             (select min(next_at)::text from campaign_people where campaign_id = ${c.id} and state in ('waiting', 'retry') and next_at > ${now.toISOString()}::timestamptz) as next,
             (select count(*)::int from voice_sessions v where v.organization_id = ${c.organizationId} and v.is_test = ${c.isTest} and v.status in ('pending', 'active')) as live`)
  )[0]!;
  if (c.callsPerDay !== null && r.today >= c.callsPerDay) {
    const tomorrow = new Date(istMidnight(now).getTime() + 86_400_000);
    return { nextCallAt: tomorrow, waitingText: `Reached today’s limit of ${c.callsPerDay} calls. Next calls tomorrow.`, limitedByWorkspace: null };
  }
  if (r.due && r.calling > 0 && (r.calling >= c.callsAtOnce || (await budgetHeld(tx, c, now)))) return { nextCallAt: null, waitingText: 'Calling now. The next call starts when one ends.', limitedByWorkspace: null };
  if (r.due && ws && r.live >= ws.max) return { nextCallAt: null, waitingText: `Waiting for a free line: your company allows ${ws.max} ${ws.max === 1 ? 'call' : 'calls'} at once.`, limitedByWorkspace: ws.max };
  if (!r.due && r.next) {
    const at = new Date(r.next);
    return { nextCallAt: at, waitingText: `Next call ${istWhen(at, now)}, India time.`, limitedByWorkspace: null };
  }
  return none;
}
