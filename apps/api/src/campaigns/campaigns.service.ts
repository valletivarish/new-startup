/**
 * Campaigns for the screens and the API (BRD 03 section H, docs/platform/build-r3.md "Routes").
 *
 * The server decides what a person may do: every campaign it returns lists the settings that can be edited and the buttons that
 * apply, so the screens hold no rules. A campaign places calls only through call_requests (the runner's job); everything here
 * is the setting up, the moves between states, and the numbers on the page.
 *
 * Start copies the people in the same transaction that changes the state (states.changeState `before`), so two presses give one
 * start and one "already", and the number the person confirmed is the number that is called.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { callsBase, OUTCOMES_OF, resultLabel, SYSTEM_RESULT_SQL } from '../calls/calls-list.js';
import { csvCell } from '../privacy/export.js';
import { ApiError } from '../errors.js';
import { decodeCursor, encodeCursor } from '../pagination.js';
import { DEFAULT_CALLING_WINDOW, hourLabel } from '../integrations/calling-hours.js';
import { runChecks, lineStatus, type ChecksResult } from './checks.js';
import { estimate, type Estimate } from './estimate.js';
import { eventLabel, fieldLabel, noConnectLabel, pauseText, reasonLabel } from './labels.js';
import { previewQuery, neededDetails, previewSummary, type PreviewDeps, type PreviewSummary } from './preview.js';
import { availableActions, changeState, editableSettings, lockCampaign, record } from './states.js';
import {
  CAMPAIGN_COLUMNS,
  dateOf,
  loadCampaign,
  toRow,
  type By,
  type Raw,
  type CampaignRow,
  type PeopleCounts,
  type Setting,
  type Tx,
} from './types.js';

type Actor = { organizationId: string; userId: string };

/** The settings of a campaign as a person sends them. */
export interface CampaignSettings {
  name: string;
  agentId: string;
  listIds: string[];
  leaveOutListIds: string[];
  details: Record<string, string>;
  startsAt: Date | null;
  endsAt: Date | null;
  days: number[];
  startHour: number | null;
  endHour: number | null;
  callsAtOnce: number;
  callsPerDay: number | null;
  extraTries: number;
  budgetMinutes: number | null;
  callingNumberId: string | null;
}

export interface WaitingAnswer {
  nextCallAt: Date | null;
  waitingText: string | null;
  limitedByWorkspace: number | null;
}

export interface CampaignsDeps {
  database: Database;
  now: () => Date;
  preview?: PreviewDeps;
  creditsEnforced?: boolean;
  /** The runner is asked to look at a campaign at once after Start, Resume, Retry and Cancel. */
  nudge?: (organizationId: string, campaignId: string) => void | Promise<void>;
  /** Runner: why the next call is not placed yet (campaigns/runner.ts). */
  waiting?: (tx: Tx, campaign: CampaignRow, now: Date) => Promise<WaitingAnswer>;
  /** Runner: one more try for the people with these reasons (campaigns/retries.ts). */
  retryPeople?: (tx: Tx, campaign: CampaignRow, reasons: string[], by: By) => Promise<number>;
  /** Reports: the numbers of GET /reports/calls for one campaign (reports/counts.ts). */
  callCounts?: (tx: Tx, filter: { organizationId: string; campaignId: string; practice?: boolean }) => Promise<object>;
}

export interface CampaignView {
  id: string;
  name: string;
  state: string;
  pauseReason: string | null;
  pauseText: string | null;
  revision: number;
  assistant: { id: string; name: string; versionNumber: number | null; latestVersionNumber: number | null; status: string } | null;
  purpose: string;
  lists: { id: string; name: string; count: number }[];
  leaveOut: { id: string; name: string; count: number }[];
  details: Record<string, string>;
  startsAt: string | null;
  endsAt: string | null;
  days: number[];
  startHour: number | null;
  endHour: number | null;
  callsAtOnce: number;
  callsPerDay: number | null;
  extraTries: number;
  budgetMinutes: number | null;
  callingNumber: { id: string; number: string } | null;
  practice: boolean;
  createdAt: string;
  createdByName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  counts: PeopleCounts;
  percentDone: number;
  minutesUsed: number;
  nextCallAt: string | null;
  waitingText: string | null;
  minutesLeftEstimate: number | null;
  limitedByWorkspace: number | null;
  editable: readonly Setting[];
  actions: readonly string[];
}

const MAX_AHEAD_MS = 60 * 86_400_000;
/** The reasons a person may ask to be tried again (BRD 4.5, H12). Opted out, invalid, blocked and cancelled people never are. */
export const RETRYABLE = ['no_answer', 'busy', 'voicemail', 'network', 'engine_error', 'unreachable', 'carrier_blocked'] as const;

const uuids = (ids: readonly string[]) => sql`array[${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}]::uuid[]`;
const last4 = (phone: string) => `••••${phone.slice(-4)}`;
const smallints = (n: readonly number[]) => sql`array[${sql.join(n.map((x) => sql`${x}`), sql`, `)}]::smallint[]`;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const invalid = (field: string, message: string) => ApiError.validation([{ field, message }]);

/** The agent of a campaign: what it is called, whether it can be used, which purpose it calls for. */
async function agentInfo(tx: Tx, organizationId: string, agentId: string) {
  const rows = await tx.execute<{ id: string; name: string; status: string; current_version_id: string | null; configuration: { callPurpose?: string | null } | null }>(sql`
    select a.id, a.name, a.status, a.current_version_id,
           (select v.configuration from agent_versions v where v.agent_id = a.id
            order by (v.id = a.current_version_id) desc, v.version desc limit 1) as configuration
    from agents a where a.id = ${agentId} and a.organization_id = ${organizationId}`);
  const a = rows[0];
  if (!a) throw invalid('agentId', 'Choose one of your assistants.');
  if (a.status === 'archived' || a.status === 'paused') throw invalid('agentId', `“${a.name}” is ${a.status}. Choose another assistant.`);
  return { id: a.id, name: a.name, status: a.status, currentVersionId: a.current_version_id, purpose: (a.configuration?.callPurpose === 'promotional' ? 'promotional' : 'service') as 'service' | 'promotional' };
}

/** What a workspace allows, for the limits a campaign must stay inside. */
async function workspace(tx: Tx, organizationId: string) {
  const r = (
    await tx.execute<{ start: number; end: number; tries: number; at_once: number | null; per_day: number | null }>(sql`
      select o.calling_start_hour::int as start, o.calling_end_hour::int as "end", o.call_again_times::int as tries,
             l.max_concurrent as at_once, l.calls_per_day as per_day
      from organizations o left join org_call_limits l on l.organization_id = o.id where o.id = ${organizationId}`)
  )[0];
  return {
    startHour: r?.start ?? DEFAULT_CALLING_WINDOW.startHour,
    endHour: r?.end ?? DEFAULT_CALLING_WINDOW.endHour,
    tries: r?.tries ?? 2,
    atOnce: r?.at_once ?? 3,
    perDay: r?.per_day ?? 50,
  };
}

/** The lists a campaign names must be this workspace's, and no list can be both called and left out. */
async function checkLists(tx: Tx, organizationId: string, listIds: string[], leaveOut: string[]) {
  const all = [...listIds, ...leaveOut];
  if (new Set(all).size !== all.length) throw invalid('listIds', 'A list can’t be called and left out at the same time.');
  if (all.length === 0) return;
  const found = await tx.execute<{ id: string }>(sql`select id from contact_lists where organization_id = ${organizationId} and id = any(${uuids(all)})`);
  if (found.length !== all.length) throw invalid('listIds', 'Choose lists from your own Contacts.');
}

/** Rules that need the workspace; the shape of each value was checked at the door. */
async function checkSettings(tx: Tx, organizationId: string, s: Partial<CampaignSettings>, now: Date, startsAtChanged: boolean) {
  const ws = await workspace(tx, organizationId);
  if (s.startHour != null && s.endHour != null && (s.startHour < ws.startHour || s.endHour > ws.endHour)) {
    throw invalid('startHour', `Choose hours inside your company’s calling hours (${hourLabel(ws.startHour)} to ${hourLabel(ws.endHour)} India time).`);
  }
  if (s.callsAtOnce != null && s.callsAtOnce > ws.atOnce) throw invalid('callsAtOnce', `Calls at once can’t be more than your company’s limit of ${ws.atOnce}.`);
  if (s.callsPerDay != null && s.callsPerDay > ws.perDay) throw invalid('callsPerDay', `Calls per day can’t be more than your company’s limit of ${ws.perDay}.`);
  if (startsAtChanged && s.startsAt) {
    if (s.startsAt.getTime() < now.getTime()) throw invalid('startsAt', 'Choose a start that is not in the past.');
    if (s.startsAt.getTime() > now.getTime() + MAX_AHEAD_MS) throw invalid('startsAt', 'Choose a start within the next 60 days.');
  }
  if (s.endsAt && s.endsAt.getTime() <= now.getTime()) throw invalid('endsAt', 'Choose an end date in the future.');
  if (s.endsAt && s.startsAt && s.endsAt.getTime() <= s.startsAt.getTime()) throw invalid('endsAt', 'The end date must be after the start.');
  if (s.callingNumberId) {
    const n = await tx.execute(sql`select 1 from calling_numbers where id = ${s.callingNumberId} and organization_id = ${organizationId} and status = 'active'`);
    if (n.length === 0) throw invalid('callingNumberId', 'Choose one of your calling lines.');
  }
  return ws;
}

export function createCampaigns(deps: CampaignsDeps) {
  const { database } = deps;
  const tenant = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);
  const by = (a: Actor): By => ({ userId: a.userId });

  /** Everything the screens show about these campaigns, found with a handful of queries for the whole page. */
  async function present(tx: Tx, organizationId: string, rows: readonly CampaignRow[]): Promise<CampaignView[]> {
    if (rows.length === 0) return [];
    const ids = uuids(rows.map((r) => r.id));
    const agentIds = [...new Set(rows.flatMap((r) => (r.agentId ? [r.agentId] : [])))];
    const numberIds = [...new Set(rows.flatMap((r) => (r.callingNumberId ? [r.callingNumberId] : [])))];
    const userIds = [...new Set(rows.flatMap((r) => (r.createdByUserId ? [r.createdByUserId] : [])))];
    const [lists, counts, agents, numbers, users, usage] = await Promise.all([
      tx.execute<{ campaign_id: string; list_id: string; leave_out: boolean; name: string; n: number }>(sql`
        select cl.campaign_id, cl.list_id, cl.leave_out, l.name, (select count(*)::int from contact_list_members m where m.list_id = l.id) as n
        from campaign_lists cl join contact_lists l on l.id = cl.list_id
        where cl.organization_id = ${organizationId} and cl.campaign_id = any(${ids}) order by lower(l.name)`),
      tx.execute<{ campaign_id: string; state: string; n: number }>(sql`
        select campaign_id, state, count(*)::int as n from campaign_people
        where organization_id = ${organizationId} and campaign_id = any(${ids}) group by campaign_id, state`),
      agentIds.length
        ? tx.execute<{ id: string; name: string; status: string; latest: number | null }>(sql`
            select a.id, a.name, a.status, (select v.version from agent_versions v where v.id = a.current_version_id) as latest
            from agents a where a.organization_id = ${organizationId} and a.id = any(${uuids(agentIds)})`)
        : [],
      numberIds.length
        ? tx.execute<{ id: string; number: string }>(sql`select id, number from calling_numbers where organization_id = ${organizationId} and id = any(${uuids(numberIds)})`)
        : [],
      userIds.length ? tx.execute<{ id: string; name: string }>(sql`select id, name from users where id = any(${uuids(userIds)})`) : [],
      // Minutes charged and the pace of the calls, from the one counting every page shares (calls/calls-list.ts).
      tx.execute<{ campaign_id: string; milli: number; ended: number; avg_seconds: number | null; used_seconds: number }>(sql`
        select c.campaign_id, coalesce(sum(c.milli), 0)::float as milli,
               -- The practice line charges nothing: its minutes are the connected seconds the budget counts (dial.ts budgetUsage).
               coalesce(sum(c.duration_seconds) filter (where c.duration_seconds > 10 and (c.failure_reason is null or c.failure_reason = 'callback_requested')), 0)::int as used_seconds,
               (count(*) filter (where c.ended_at is not null))::int as ended,
               (avg(c.duration_seconds) filter (where c.ended_at is not null))::float as avg_seconds
        from (${callsBase(organizationId)}) c where c.campaign_id = any(${ids}) group by c.campaign_id`),
    ]);
    const versions = rows.some((r) => r.agentVersionId)
      ? await tx.execute<{ id: string; version: number }>(sql`select id, version from agent_versions where organization_id = ${organizationId} and id = any(${uuids(rows.flatMap((r) => (r.agentVersionId ? [r.agentVersionId] : [])))})`)
      : [];
    const now = deps.now();

    return Promise.all(
      rows.map(async (c) => {
        const mine = counts.filter((x) => x.campaign_id === c.id);
        const n = (state: string) => mine.find((x) => x.state === state)?.n ?? 0;
        const people: PeopleCounts = {
          people: mine.reduce((s, x) => s + x.n, 0),
          waiting: n('waiting'), calling: n('calling'), retry: n('retry'), done: n('done'), noConnect: n('no_connect'), skipped: n('skipped'),
        };
        // People left out are never called: they are not part of the work to finish.
        const toCall = people.people - people.skipped;
        const agent = agents.find((a) => a.id === c.agentId);
        const pacing = usage.find((p) => p.campaign_id === c.id);
        const remaining = people.waiting + people.retry + people.calling;
        const wait: WaitingAnswer =
          deps.waiting && (c.state === 'running' || c.state === 'scheduled' || c.state === 'paused')
            ? await deps.waiting(tx, c, now)
            : { nextCallAt: null, waitingText: null, limitedByWorkspace: null };
        return {
          id: c.id,
          name: c.name,
          state: c.state,
          pauseReason: c.pauseReason,
          pauseText: pauseText(c.pauseReason),
          revision: c.revision,
          assistant: agent
            ? { id: agent.id, name: agent.name, versionNumber: versions.find((v) => v.id === c.agentVersionId)?.version ?? null, latestVersionNumber: agent.latest, status: agent.status }
            : null,
          purpose: c.purpose,
          lists: lists.filter((l) => l.campaign_id === c.id && !l.leave_out).map((l) => ({ id: l.list_id, name: l.name, count: l.n })),
          leaveOut: lists.filter((l) => l.campaign_id === c.id && l.leave_out).map((l) => ({ id: l.list_id, name: l.name, count: l.n })),
          details: c.details,
          startsAt: iso(c.startsAt),
          endsAt: iso(c.endsAt),
          days: c.days,
          startHour: c.startHour,
          endHour: c.endHour,
          callsAtOnce: c.callsAtOnce,
          callsPerDay: c.callsPerDay,
          extraTries: c.extraTries,
          budgetMinutes: c.budgetMinutes,
          callingNumber: numbers.find((x) => x.id === c.callingNumberId) ?? null,
          practice: c.isTest,
          createdAt: c.createdAt.toISOString(),
          createdByName: users.find((u) => u.id === c.createdByUserId)?.name ?? null,
          startedAt: iso(c.startedAt),
          finishedAt: iso(c.finishedAt),
          counts: people,
          percentDone: toCall === 0 ? (c.state === 'finished' ? 100 : 0) : Math.round(((people.done + people.noConnect) / toCall) * 100),
          minutesUsed: c.isTest ? Math.round(((pacing?.used_seconds ?? 0) / 60) * 10) / 10 : Math.round(((pacing?.milli ?? 0) / 1000) * 10) / 10,
          nextCallAt: iso(wait.nextCallAt),
          waitingText: wait.waitingText,
          // Once 10 calls of this campaign have ended: what is left, at the pace it has had, with its calls at once working side by side.
          // not shown while the next call waits for a later time (a try again or calling hours); the page says "about".
          minutesLeftEstimate:
            pacing && pacing.ended >= 10 && pacing.avg_seconds != null && c.state === 'running' && !(wait.nextCallAt && wait.nextCallAt.getTime() > now.getTime())
              ? Math.round((remaining * pacing.avg_seconds) / Math.max(1, c.callsAtOnce) / 60)
              : null,
          limitedByWorkspace: wait.limitedByWorkspace,
          editable: editableSettings(c.state),
          actions: availableActions(c.state),
        };
      }),
    );
  }

  async function viewOne(tx: Tx, organizationId: string, id: string): Promise<CampaignView> {
    const row = await loadCampaign(tx, organizationId, id);
    if (!row) throw ApiError.notFound('Campaign');
    return (await present(tx, organizationId, [row]))[0]!;
  }

  /** Writes the six lists of a campaign anew. */
  async function writeLists(tx: Tx, c: Pick<CampaignRow, 'id' | 'organizationId'>, listIds: string[], leaveOut: string[]) {
    await tx.execute(sql`delete from campaign_lists where campaign_id = ${c.id} and organization_id = ${c.organizationId}`);
    const rows = [...listIds.map((l) => ({ l, o: false })), ...leaveOut.map((l) => ({ l, o: true }))];
    if (rows.length === 0) return;
    await tx.execute(sql`
      insert into campaign_lists (organization_id, campaign_id, list_id, leave_out)
      values ${sql.join(rows.map((r) => sql`(${c.organizationId}, ${c.id}, ${r.l}::uuid, ${r.o})`), sql`, `)}`);
  }

  /**
   * The people of a campaign, copied in calling order: those who will be called wait, everyone else is skipped with the reason.
   * The extra copy of a person in two lists is kept as a skipped row with no person (the table keeps one row per person), so the
   * rows add up to the preview. Returns how many wait.
   */
  async function copyPeople(tx: Tx, c: CampaignRow, now: Date): Promise<number> {
    const needed = await neededDetails(tx, c);
    await tx.execute(sql`delete from campaign_people where campaign_id = ${c.id} and organization_id = ${c.organizationId}`);
    await tx.execute(sql`
      insert into campaign_people (organization_id, campaign_id, contact_id, position, state, reason)
      select ${c.organizationId}, ${c.id}, case when q.reason = 'in_more_than_one_list' then null else q.contact_id end, q.pos,
             case when q.reason is null then 'waiting' else 'skipped' end, q.reason
      from (${previewQuery(c, now, needed, deps.preview)}) q`);
    const waiting = await tx.execute<{ n: number }>(sql`select count(*)::int as n from campaign_people where campaign_id = ${c.id} and state = 'waiting'`);
    return waiting[0]!.n;
  }

  /** The check that Start, a scheduled start and Resume all pass; throws 422 with every check when one fails. */
  async function assertChecks(tx: Tx, c: CampaignRow, now: Date, skip: readonly string[] = []): Promise<ChecksResult> {
    const result = await runChecks(tx, c, now);
    const failed = result.checks.filter((x) => !x.ok && !skip.includes(x.code));
    if (failed.length > 0) {
      const first = failed[0]!;
      throw new ApiError('checks_failed', first.message, undefined, { checks: result.checks });
    }
    return result;
  }

  /** The published version of an assistant right now: the one a campaign saves at Start. */
  async function publishedVersion(tx: Tx, c: CampaignRow) {
    if (!c.agentId) throw invalid('agentId', 'Choose an assistant.');
    const a = await agentInfo(tx, c.organizationId, c.agentId);
    if (a.status !== 'published' || !a.currentVersionId) throw new ApiError('checks_failed', `“${a.name}” isn’t live yet. Make it live to use it.`);
    return { versionId: a.currentVersionId, purpose: a.purpose };
  }

  /** A state move asked for by a person, from the states the button exists in. */
  const fromStates = (c: CampaignRow, ...states: CampaignRow['state'][]) => {
    if (!states.includes(c.state)) throw new ApiError('conflict', `This can’t be done while the campaign is ${c.state}.`);
  };

  async function nudge(a: Actor, id: string) {
    try {
      await deps.nudge?.(a.organizationId, id);
    } catch {
      // The runner looks again by itself every 15 seconds.
    }
  }

  async function previewPeopleOf(
      a: Actor,
      id: string,
      q: { reason?: string; cursor?: string; limit: number | null },
      fullNumbers: boolean,
    ) {
      return tenant(a, async (tx) => {
        const c = await mustLoad(tx, a, id);
        const needed = await neededDetails(tx, c);
        const query = previewQuery(c, deps.now(), needed, deps.preview);
        const reason = q.reason === undefined ? sql`true` : q.reason === 'will_call' ? sql`q.reason is null` : sql`q.reason = ${q.reason}`;
        const pos = q.cursor ? positionOf(q.cursor) : 0;
        const rows = await tx.execute<{ contact_id: string; pos: number; reason: string | null; name: string; phone: string }>(sql`
          select q.contact_id, q.pos, q.reason, c.name, c.phone
          from (${query}) q join contacts c on c.id = q.contact_id and c.organization_id = ${a.organizationId}
          where ${reason} and q.pos > ${pos} order by q.pos ${q.limit ? sql`limit ${q.limit + 1}` : sql``}`);
        const total = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from (${query}) q where ${reason}`))[0]!.n;
        const more = q.limit !== null && rows.length > q.limit;
        const page = more ? rows.slice(0, q.limit!) : rows;
        return {
          items: page.map((r) => ({
            contactId: r.contact_id,
            name: r.name,
            phone: fullNumbers ? r.phone : last4(r.phone),
            reason: r.reason,
            reasonLabel: r.reason ? reasonLabel(r.reason) : 'Will be called',
          })),
          total,
          nextCursor: more ? positionCursor(page[page.length - 1]!.pos) : null,
        };
      });
    }

  return {
    present,

    async create(a: Actor, input: Partial<CampaignSettings> & Pick<CampaignSettings, 'name' | 'agentId' | 'listIds'>): Promise<CampaignView> {
      const now = deps.now();
      return tenant(a, async (tx) => {
        const ws = await checkSettings(tx, a.organizationId, input, now, true);
        await checkLists(tx, a.organizationId, input.listIds, input.leaveOutListIds ?? []);
        const agent = await agentInfo(tx, a.organizationId, input.agentId);
        const rows = await tx.execute<{ id: string }>(sql`
          insert into campaigns (organization_id, name, agent_id, purpose, starts_at, ends_at, days, start_hour, end_hour,
            calls_at_once, calls_per_day, extra_tries, budget_minutes, details, calling_number_id, created_by_user_id, changed_by_user_id)
          values (${a.organizationId}, ${input.name}, ${agent.id}, ${agent.purpose}, ${iso(input.startsAt ?? null)}::timestamptz, ${iso(input.endsAt ?? null)}::timestamptz,
            ${smallints(input.days ?? [0, 1, 2, 3, 4, 5, 6])}, ${input.startHour ?? null}, ${input.endHour ?? null},
            ${input.callsAtOnce ?? Math.min(2, ws.atOnce)}, ${input.callsPerDay ?? null}, ${input.extraTries ?? ws.tries}, ${input.budgetMinutes ?? null},
            ${JSON.stringify(input.details ?? {})}::jsonb, ${input.callingNumberId ?? null}::uuid, ${a.userId}::uuid, ${a.userId}::uuid)
          returning id`);
        const id = rows[0]!.id;
        await writeLists(tx, { id, organizationId: a.organizationId }, input.listIds, input.leaveOutListIds ?? []);
        await tx.execute(sql`
          insert into audit_events (organization_id, actor_user_id, event_type, resource_type, resource_id, metadata)
          values (${a.organizationId}, ${a.userId}::uuid, 'campaigns.created', 'campaign', ${id}, '{}'::jsonb)`);
        return viewOne(tx, a.organizationId, id);
      });
    },

    async list(a: Actor, q: { state?: string; limit: number; cursor?: string }): Promise<{ items: CampaignView[]; total: number; nextCursor: string | null }> {
      const after = q.cursor ? decodeCursor(q.cursor) : null;
      return tenant(a, async (tx) => {
        const filter = q.state ? sql`and state = ${q.state}` : sql``;
        const total = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from campaigns where organization_id = ${a.organizationId} ${filter}`))[0]!.n;
        const rows = await tx.execute<Raw>(sql`
          select ${CAMPAIGN_COLUMNS} from campaigns
          where organization_id = ${a.organizationId} ${filter}
            ${after ? sql`and (created_at, id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
          order by created_at desc, id desc limit ${q.limit + 1}`);
        const more = rows.length > q.limit;
        const page = more ? rows.slice(0, q.limit) : rows;
        const last = page[page.length - 1];
        const items = await present(tx, a.organizationId, page.map(toRow));
        return { items, total, nextCursor: more && last ? encodeCursor({ createdAt: String(last['created_at']), id: last['id'] as string }) : null };
      });
    },

    get: (a: Actor, id: string) => tenant(a, (tx) => viewOne(tx, a.organizationId, id)),

    /** Changes settings, only the ones the state allows. A stale revision is refused and nothing is written. */
    async update(a: Actor, id: string, patch: Partial<CampaignSettings> & { revision: number; willCall?: number }): Promise<CampaignView> {
      const now = deps.now();
      const { revision, willCall, ...changes } = patch;
      return tenant(a, async (tx) => {
        const c = await lockCampaign(tx, a.organizationId, id, revision);
        const editable = editableSettings(c.state);
        const asked = (Object.keys(changes) as Setting[]).filter((k) => changes[k] !== undefined);
        for (const k of asked) {
          if (!editable.includes(k)) {
            throw new ApiError('conflict', c.state === 'cancelled' ? 'A cancelled campaign can’t be changed.' : `${fieldLabel(k)} can’t be changed while the campaign is ${c.state}.`, [
              { field: k, message: `Not editable while ${c.state}.` },
            ]);
          }
        }
        const before = await campaignLists(tx, c);
        if (changes.listIds || changes.leaveOutListIds) {
          await checkLists(tx, a.organizationId, changes.listIds ?? before.listIds, changes.leaveOutListIds ?? before.leaveOutListIds);
        }
        if (changes.listIds !== undefined && changes.listIds.length === 0) throw invalid('listIds', 'Choose at least one list.');
        // Hours and dates are judged together with the half that did not change.
        const startHour = changes.startHour === undefined ? c.startHour : changes.startHour;
        const endHour = changes.endHour === undefined ? c.endHour : changes.endHour;
        if ((startHour === null) !== (endHour === null) || (startHour !== null && endHour !== null && startHour >= endHour)) {
          throw invalid('startHour', 'Choose a first hour that is before the last hour.');
        }
        const endsAt = changes.endsAt === undefined ? c.endsAt : changes.endsAt;
        const startsAt = changes.startsAt === undefined ? c.startsAt : changes.startsAt;
        if (endsAt && startsAt && endsAt.getTime() <= startsAt.getTime()) throw invalid('endsAt', 'The end date must be after the start.');
        const hoursChanged = changes.startHour !== undefined || changes.endHour !== undefined;
        await checkSettings(
          tx,
          a.organizationId,
          {
            ...changes,
            ...(hoursChanged ? { startHour, endHour } : {}),
            // The start is only compared with the end date; an old start is not "in the past" again.
            startsAt: null,
          },
          now,
          false,
        );
        if (changes.startsAt) {
          if (changes.startsAt.getTime() < now.getTime()) throw invalid('startsAt', 'Choose a start that is not in the past.');
          if (changes.startsAt.getTime() > now.getTime() + MAX_AHEAD_MS) throw invalid('startsAt', 'Choose a start within the next 60 days.');
        }

        // Old and new, in words, for History.
        const lines: { field: string; oldValue: string; newValue: string }[] = [];
        const note = (field: string, o: unknown, n: unknown) => {
          const fmt = (v: unknown) => (v == null ? 'none' : v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
          if (fmt(o) !== fmt(n)) lines.push({ field, oldValue: fmt(o), newValue: fmt(n) });
        };
        const set: ReturnType<typeof sql>[] = [];
        if (changes.name !== undefined) { note('name', c.name, changes.name); set.push(sql`name = ${changes.name}`); }
        if (changes.startsAt !== undefined) { note('startsAt', c.startsAt, changes.startsAt); set.push(sql`starts_at = ${iso(changes.startsAt)}::timestamptz`); }
        if (changes.endsAt !== undefined) { note('endsAt', c.endsAt, changes.endsAt); set.push(sql`ends_at = ${iso(changes.endsAt)}::timestamptz`); }
        if (changes.days !== undefined) { note('days', c.days, changes.days); set.push(sql`days = ${smallints(changes.days)}`); }
        if (changes.startHour !== undefined) { note('startHour', c.startHour, changes.startHour); set.push(sql`start_hour = ${changes.startHour}`); }
        if (changes.endHour !== undefined) { note('endHour', c.endHour, changes.endHour); set.push(sql`end_hour = ${changes.endHour}`); }
        if (changes.callsAtOnce !== undefined) { note('callsAtOnce', c.callsAtOnce, changes.callsAtOnce); set.push(sql`calls_at_once = ${changes.callsAtOnce}`); }
        if (changes.callsPerDay !== undefined) { note('callsPerDay', c.callsPerDay, changes.callsPerDay); set.push(sql`calls_per_day = ${changes.callsPerDay}`); }
        if (changes.extraTries !== undefined) { note('extraTries', c.extraTries, changes.extraTries); set.push(sql`extra_tries = ${changes.extraTries}`); }
        if (changes.budgetMinutes !== undefined) { note('budgetMinutes', c.budgetMinutes, changes.budgetMinutes); set.push(sql`budget_minutes = ${changes.budgetMinutes}`); }
        if (changes.details !== undefined) { note('details', c.details, changes.details); set.push(sql`details = ${JSON.stringify(changes.details)}::jsonb`); }
        if (changes.callingNumberId !== undefined) { note('callingNumberId', c.callingNumberId, changes.callingNumberId); set.push(sql`calling_number_id = ${changes.callingNumberId}::uuid`); }
        let moved = false;
        if (changes.agentId !== undefined && changes.agentId !== c.agentId) {
          const agent = await agentInfo(tx, a.organizationId, changes.agentId);
          note('agentId', c.agentId, agent.name);
          set.push(sql`agent_id = ${agent.id}::uuid`, sql`purpose = ${agent.purpose}`);
          // A running or scheduled campaign uses the version saved at Start: a new assistant is saved the same way.
          if (c.state === 'scheduled' || c.state === 'paused') {
            if (agent.status !== 'published' || !agent.currentVersionId) throw invalid('agentId', `“${agent.name}” isn’t live yet. Make it live to use it.`);
            set.push(sql`agent_version_id = ${agent.currentVersionId}::uuid`);
          }
          moved = true;
        }
        const listsChanged = changes.listIds !== undefined || changes.leaveOutListIds !== undefined;
        if (listsChanged) {
          note('listIds', before.listNames, changes.listIds ? await listNames(tx, a.organizationId, changes.listIds) : before.listNames);
          note('leaveOutListIds', before.leaveOutNames, changes.leaveOutListIds ? await listNames(tx, a.organizationId, changes.leaveOutListIds) : before.leaveOutNames);
        }

        if (lines.length === 0 && !listsChanged && !moved) return viewOne(tx, a.organizationId, id);
        set.push(sql`revision = revision + 1`, sql`changed_by_user_id = ${a.userId}::uuid`, sql`changed_at = now()`);
        await tx.execute(sql`update campaigns set ${sql.join(set, sql`, `)} where id = ${id} and organization_id = ${a.organizationId}`);
        if (listsChanged) await writeLists(tx, c, changes.listIds ?? before.listIds, changes.leaveOutListIds ?? before.leaveOutListIds);
        const next = (await loadCampaign(tx, a.organizationId, id))!;
        for (const l of lines) {
          await record(tx, c, by(a), { event: 'setting', field: l.field, oldValue: l.oldValue, newValue: l.newValue }, {
            type: 'campaigns.updated',
            metadata: { field: l.field, old: l.oldValue.slice(0, 200), new: l.newValue.slice(0, 200) },
          });
        }
        // A scheduled campaign already holds its people: a new assistant, list or detail means a new count.
        if (c.state === 'scheduled' && (listsChanged || moved || changes.details !== undefined)) {
          const waiting = await copyPeople(tx, next, now);
          if (willCall !== undefined && waiting !== willCall) throw new ApiError('count_changed', `The count changed to ${waiting}.`, undefined, { willCall: waiting });
        }
        return viewOne(tx, a.organizationId, id);
      });
    },

    async remove(a: Actor, id: string): Promise<void> {
      await tenant(a, async (tx) => {
        const c = await lockCampaign(tx, a.organizationId, id);
        if (c.state !== 'draft') throw new ApiError('conflict', 'Only a draft can be deleted.');
        await tx.execute(sql`delete from campaigns where id = ${id} and organization_id = ${a.organizationId}`);
        await tx.execute(sql`
          insert into audit_events (organization_id, actor_user_id, event_type, resource_type, resource_id, metadata)
          values (${a.organizationId}, ${a.userId}::uuid, 'campaigns.deleted', 'campaign', ${id}, '{}'::jsonb)`);
      });
    },

    async duplicate(a: Actor, id: string): Promise<CampaignView> {
      return tenant(a, async (tx) => {
        const c = await loadCampaign(tx, a.organizationId, id);
        if (!c) throw ApiError.notFound('Campaign');
        // Not copied: lists, leave-out lists, start time, people.
        const rows = await tx.execute<{ id: string }>(sql`
          insert into campaigns (organization_id, name, agent_id, purpose, days, start_hour, end_hour, calls_at_once, calls_per_day,
            extra_tries, budget_minutes, details, calling_number_id, ends_at, created_by_user_id, changed_by_user_id)
          values (${a.organizationId}, ${`Copy of ${c.name}`.slice(0, 100)}, ${c.agentId}::uuid, ${c.purpose},
            ${smallints(c.days)}, ${c.startHour}, ${c.endHour}, ${c.callsAtOnce}, ${c.callsPerDay},
            ${c.extraTries}, ${c.budgetMinutes}, ${JSON.stringify(c.details)}::jsonb, ${c.callingNumberId}::uuid,
            ${null}::timestamptz, ${a.userId}::uuid, ${a.userId}::uuid)
          returning id`);
        await tx.execute(sql`
          insert into audit_events (organization_id, actor_user_id, event_type, resource_type, resource_id, metadata)
          values (${a.organizationId}, ${a.userId}::uuid, 'campaigns.created', 'campaign', ${rows[0]!.id}, ${JSON.stringify({ copiedFrom: id })}::jsonb)`);
        return viewOne(tx, a.organizationId, rows[0]!.id);
      });
    },

    // ---- The numbers before Start ----

    previewOf: (a: Actor, id: string): Promise<PreviewSummary> =>
      tenant(a, async (tx) => previewSummary(tx, await mustLoad(tx, a, id), deps.now(), deps.preview)),

    checksOf: (a: Actor, id: string): Promise<ChecksResult> =>
      tenant(a, async (tx) => runChecks(tx, await mustLoad(tx, a, id), deps.now())),

    estimateOf: (a: Actor, id: string): Promise<Estimate> =>
      tenant(a, async (tx) => estimate(tx, await mustLoad(tx, a, id), deps.now(), { ...deps.preview, ...(deps.creditsEnforced !== undefined ? { creditsEnforced: deps.creditsEnforced } : {}) })),

    /** The people of one reason of the preview ('will_call': everyone who will be called), a page at a time or all of them. */
    previewPeopleOf,

    /** The same people as a file. Phone numbers only for those who may see them. */
    async previewCsv(a: Actor, id: string, reason: string | undefined, fullNumbers: boolean): Promise<{ csv: string; rows: number }> {
      const all = await previewPeopleOf(a, id, { ...(reason !== undefined ? { reason } : {}), limit: null }, fullNumbers);
      const head = ['Name', ...(fullNumbers ? ['Mobile'] : []), 'Reason'];
      const lines = [head.map(csvCell).join(',')];
      for (const p of all.items) lines.push([p.name, ...(fullNumbers ? [p.phone] : []), p.reasonLabel].map(csvCell).join(','));
      return { csv: `\uFEFF${lines.join('\r\n')}\r\n`, rows: all.items.length };
    },

    // ---- Moves ----

    /** Start now, or at `at`. One transaction: checks, the count the person saw, the saved version, the people, the state. */
    async start(a: Actor, id: string, input: { revision: number; willCall: number; at?: Date; practice?: boolean }) {
      const now = deps.now();
      const result = await tenant(a, async (tx) => {
        const r = await changeState(tx, {
          organizationId: a.organizationId,
          campaignId: id,
          to: input.at ? 'scheduled' : 'running',
          by: by(a),
          revision: input.revision,
          before: async (c) => {
            fromStates(c, 'draft', 'scheduled');
            if (input.at) {
              if (input.at.getTime() < now.getTime()) throw invalid('at', 'Choose a start that is not in the past.');
              if (input.at.getTime() > now.getTime() + MAX_AHEAD_MS) throw invalid('at', 'Choose a start within the next 60 days.');
              if (c.endsAt && c.endsAt.getTime() <= input.at.getTime()) throw invalid('at', 'The start must be before the end date.');
            }
            // The checks come first, so a person is told every thing that is wrong in the words of the checks.
            await assertChecks(tx, { ...c, startsAt: input.at ?? null }, now);
            const version = await publishedVersion(tx, c);
            const next: CampaignRow = { ...c, agentVersionId: version.versionId, purpose: version.purpose, startsAt: input.at ?? null };
            const waiting = await copyPeople(tx, next, now);
            if (waiting !== input.willCall) throw new ApiError('count_changed', `The count changed to ${waiting}.`, undefined, { willCall: waiting });
            return { agentVersionId: version.versionId, purpose: version.purpose, isTest: input.practice === true || lineStatus() !== 'live', startsAt: input.at ?? null };
          },
        });
        return { ...r, view: await viewOne(tx, a.organizationId, id) };
      });
      if (!result.already && result.campaign.state === 'running') await nudge(a, id);
      return { already: result.already === true, campaign: result.view };
    },

    async unschedule(a: Actor, id: string, revision: number) {
      return tenant(a, async (tx) => {
        const r = await changeState(tx, {
          organizationId: a.organizationId, campaignId: id, to: 'draft', by: by(a), revision,
          before: async (c) => { fromStates(c, 'scheduled'); },
        });
        // Back to a draft holds no people: Start copies them again, with the count the person then sees.
        if (!r.already) await tx.execute(sql`delete from campaign_people where campaign_id = ${id} and organization_id = ${a.organizationId}`);
        return { already: r.already === true, campaign: await viewOne(tx, a.organizationId, id) };
      });
    },

    async pause(a: Actor, id: string, revision: number) {
      return tenant(a, async (tx) => {
        const r = await changeState(tx, { organizationId: a.organizationId, campaignId: id, to: 'paused', by: by(a), revision, before: async (c) => { fromStates(c, 'running'); } });
        return { already: r.already === true, campaign: await viewOne(tx, a.organizationId, id) };
      });
    },

    async resume(a: Actor, id: string, input: { revision: number; useLatestVersion?: boolean }) {
      const now = deps.now();
      const result = await tenant(a, async (tx) => {
        const r = await changeState(tx, {
          organizationId: a.organizationId, campaignId: id, to: 'running', by: by(a), revision: input.revision,
          before: async (c) => {
            fromStates(c, 'paused');
            const latest = input.useLatestVersion ? await publishedVersion(tx, c) : null;
            await assertChecks(tx, latest ? { ...c, agentVersionId: latest.versionId, purpose: latest.purpose } : c, now);
            return latest ? { agentVersionId: latest.versionId, purpose: latest.purpose } : undefined;
          },
        });
        if (!r.already && input.useLatestVersion) {
          await record(tx, r.campaign, by(a), { event: 'setting', field: 'version', newValue: 'Latest published version' }, { type: 'campaigns.updated', metadata: { field: 'version' } });
        }
        return { ...r, view: await viewOne(tx, a.organizationId, id) };
      });
      if (!result.already) await nudge(a, id);
      return { already: result.already === true, campaign: result.view };
    },

    /** Cancel is final: calls waiting to dial and retries are removed, people not yet called are "Not called: campaign cancelled". */
    async cancel(a: Actor, id: string, revision: number) {
      const result = await tenant(a, async (tx) => {
        const r = await changeState(tx, { organizationId: a.organizationId, campaignId: id, to: 'cancelled', by: by(a), revision, before: async (c) => { fromStates(c, 'scheduled', 'running', 'paused'); } });
        if (!r.already) {
          // A call that is ringing or answered runs on and saves its result; nothing else for this campaign is dialled.
          await tx.execute(sql`
            update call_requests set status = 'cancelled', reason = 'cancelled', updated_at = now()
            where campaign_id = ${id} and organization_id = ${a.organizationId} and status in ('queued', 'scheduled')`);
          await tx.execute(sql`
            update campaign_people p set state = 'skipped', reason = 'cancelled', next_at = null, updated_at = now()
            where p.campaign_id = ${id} and p.organization_id = ${a.organizationId}
              and (p.state in ('waiting', 'retry')
                or (p.state = 'calling' and not exists (select 1 from call_requests r where r.campaign_person_id = p.id and r.status = 'placing')
                    and not exists (select 1 from call_requests r join voice_sessions vs on vs.id = r.voice_session_id
                                    where r.campaign_person_id = p.id and vs.status in ('pending', 'active'))))`);
        }
        return { ...r, view: await viewOne(tx, a.organizationId, id) };
      });
      if (!result.already) await nudge(a, id);
      return { already: result.already === true, campaign: result.view };
    },

    /** One more try for each person with a chosen reason; the campaign is Running again with only them. */
    async retry(a: Actor, id: string, input: { revision: number; reasons: string[] }) {
      if (!deps.retryPeople) throw new ApiError('service_unavailable', 'Trying again is not available right now.');
      const retryPeople = deps.retryPeople;
      const now = deps.now();
      const result = await tenant(a, async (tx) => {
        const r = await changeState(tx, {
          organizationId: a.organizationId, campaignId: id, to: 'running', by: by(a), revision: input.revision, reason: input.reasons.join(', '),
          before: async (c) => {
            fromStates(c, 'finished');
            // Past the end date the next pass would skip them all: refuse, leaving their reasons as they are.
            if (c.endsAt && c.endsAt.getTime() <= now.getTime()) throw new ApiError('conflict', 'This campaign has passed its end date, so no one can be tried again.');
            // Nobody is waiting yet: the people are made ready right after this.
            await assertChecks(tx, c, now, ['people']);
          },
        });
        if (r.already) return { already: true, people: 0, view: await viewOne(tx, a.organizationId, id) };
        const people = await retryPeople(tx, r.campaign, input.reasons, by(a));
        // Nobody to try again: nothing is changed, not even the state.
        if (people === 0) throw new ApiError('conflict', 'No one with those reasons can be tried again.');
        // changeState wrote the one activity line, with the reasons.
        return { already: false, people, view: await viewOne(tx, a.organizationId, id) };
      });
      if (!result.already) await nudge(a, id);
      return { already: result.already, campaign: result.view, people: result.people };
    },

    // ---- What happened ----

    async people(a: Actor, id: string, q: { state?: string; reason?: string; cursor?: string; limit: number }, fullNumbers: boolean) {
      return tenant(a, async (tx) => {
        const c = await mustLoad(tx, a, id);
        const needed = await neededDetails(tx, c);
        // Which of the details the assistant needs this person has no value for now; none left when it was filled in since.
        const missing = needed.length
          ? sql`(select string_agg(lower(coalesce((select f.label from contact_fields f where f.organization_id = ${a.organizationId} and lower(f.key) = k.key limit 1), replace(k.key, '_', ' '))), ' or ')
                 from unnest(array[${sql.join(needed.map((k) => sql`${k}`), sql`, `)}]::text[]) as k(key)
                 where p.reason = 'missing_detail' and not exists (select 1 from jsonb_each_text(c.fields) f where lower(f.key) = k.key and btrim(f.value) <> ''))`
          : sql`null::text`;
        const after = q.cursor ? peopleCursor(q.cursor) : null;
        const filter = sql`p.campaign_id = ${id} and p.organization_id = ${a.organizationId}
          ${q.state ? sql`and p.state = ${q.state}` : sql``} ${q.reason ? sql`and p.reason = ${q.reason}` : sql``}`;
        const total = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from campaign_people p where ${filter}`))[0]!.n;
        const rows = await tx.execute<{ id: string; contact_id: string | null; name: string | null; phone: string | null; state: string; reason: string | null; tries: number; next_at: string | null; last_call: string | null; result: string | null; result_label: string | null; summary: string | null; missing: string | null; position: number }>(sql`
          select p.id, ${missing} as missing, p.contact_id, c.name, c.phone, p.state, p.reason, p.tries, p.next_at::text as next_at, p.last_voice_session_id as last_call,
                 coalesce(vs.outcome, ${SYSTEM_RESULT_SQL}) as result, vs.summary, p.position,
                 (select o->>'label' from ${OUTCOMES_OF} o where o->>'code' = vs.outcome limit 1) as result_label
          from campaign_people p
          left join contacts c on c.id = p.contact_id and c.organization_id = p.organization_id
          left join voice_sessions vs on vs.id = p.last_voice_session_id
          left join agent_sessions s on s.id = vs.session_id
          left join agent_versions av on av.id = s.agent_version_id
          where ${filter} ${after ? sql`and (p.position, p.id) > (${after.p}, ${after.id}::uuid)` : sql``}
          order by p.position, p.id limit ${q.limit + 1}`);
        const more = rows.length > q.limit;
        const page = more ? rows.slice(0, q.limit) : rows;
        const last = page[page.length - 1];
        return {
          items: page.map((r) => ({
            contactId: r.contact_id,
            name: r.name,
            phone: r.phone ? (fullNumbers ? r.phone : last4(r.phone)) : null,
            state: r.state,
            reason: r.reason,
            reasonLabel: r.missing ? `No ${r.missing} saved` : r.state === 'no_connect' ? noConnectLabel(r.reason, r.tries) : reasonLabel(r.reason),
            tries: r.tries,
            nextAt: dateOf(r.next_at)?.toISOString() ?? null,
            lastCallId: r.last_call,
            lastResult: r.last_call && r.result ? resultLabel(r.result, r.result_label) : null,
            // One line of what was said, for the people page; the controller drops it for roles that cannot read call summaries.
            lastSummary: r.summary ? r.summary.replace(/\s+/g, ' ').trim().slice(0, 160) : null,
          })),
          total,
          nextCursor: more && last ? Buffer.from(JSON.stringify({ p: last.position, id: last.id }), 'utf8').toString('base64url') : null,
        };
      });
    },

    async peopleReasons(a: Actor, id: string) {
      return tenant(a, async (tx) => {
        await mustLoad(tx, a, id);
        const items = await tx.execute<{ state: string; reason: string; count: number }>(sql`
          select state, reason, count(*)::int as count from campaign_people
          where campaign_id = ${id} and organization_id = ${a.organizationId} and state in ('no_connect', 'skipped') and reason is not null
          group by state, reason order by count desc, reason`);
        return { items: [...items] };
      });
    },

    async history(a: Actor, id: string) {
      return tenant(a, async (tx) => {
        await mustLoad(tx, a, id);
        const rows = await tx.execute<{ at: string; who: string | null; by_system: boolean; event: string; field: string | null; old_value: string | null; new_value: string | null; reason: string | null }>(sql`
          select h.at::text as at, u.name as who, h.by_system, h.event, h.field, h.old_value, h.new_value, h.reason
          from campaign_history h left join users u on u.id = h.actor_user_id
          where h.campaign_id = ${id} and h.organization_id = ${a.organizationId} order by h.at, h.id`);
        return {
          items: rows.map((r) => ({
            at: dateOf(r.at)!.toISOString(),
            who: r.by_system || !r.who ? 'System' : r.who,
            event: eventLabel(r.event),
            field: r.field ? fieldLabel(r.field) : null,
            oldValue: r.field === 'state' ? stateWord(r.old_value) : unquote(r.old_value),
            newValue: r.field === 'state' ? stateWord(r.new_value) : unquote(r.new_value),
            reason: r.reason,
          })),
        };
      });
    },

    async report(a: Actor, id: string) {
      if (!deps.callCounts) throw new ApiError('service_unavailable', 'Reports are not available right now.');
      const callCounts = deps.callCounts;
      return tenant(a, async (tx) => {
        const view = await viewOne(tx, a.organizationId, id);
        // A campaign on the practice line is counted as practice, like every other page does.
        const numbers = await callCounts(tx, { organizationId: a.organizationId, campaignId: id, practice: view.practice });
        return { campaignId: id, people: view.counts, minutesUsed: view.minutesUsed, ...numbers };
      });
    },
  };

  // Dates saved before this was fixed carry JSON quote marks.
  function unquote(v: string | null) { return v && /^"\d{4}-.*"$/.test(v) ? v.slice(1, -1) : v; }

  async function mustLoad(tx: Tx, a: Actor, id: string): Promise<CampaignRow> {
    const c = await loadCampaign(tx, a.organizationId, id);
    if (!c) throw ApiError.notFound('Campaign');
    return c;
  }
}

export type CampaignsService = ReturnType<typeof createCampaigns>;

const stateWord = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function peopleCursor(cursor: string): { p: number; id: string } {
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { p?: unknown; id?: unknown };
    if (typeof c.p === 'number' && Number.isInteger(c.p) && typeof c.id === 'string' && /^[0-9a-f-]{36}$/i.test(c.id)) return { p: c.p, id: c.id };
  } catch {
    // falls through to the error below
  }
  throw invalid('cursor', 'Malformed cursor');
}

const positionCursor = (pos: number) => Buffer.from(JSON.stringify({ pos }), 'utf8').toString('base64url');
function positionOf(cursor: string): number {
  try {
    const p = (JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { pos?: unknown }).pos;
    if (typeof p === 'number' && Number.isInteger(p) && p >= 0) return p;
  } catch {
    // falls through to the error below
  }
  throw invalid('cursor', 'Malformed cursor');
}

async function listNames(tx: Tx, organizationId: string, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx.execute<{ name: string }>(sql`select name from contact_lists where organization_id = ${organizationId} and id = any(${uuids(ids)}) order by lower(name)`);
  return rows.map((r) => r.name);
}

async function campaignLists(tx: Tx, c: Pick<CampaignRow, 'id' | 'organizationId'>) {
  const rows = await tx.execute<{ list_id: string; leave_out: boolean; name: string }>(sql`
    select cl.list_id, cl.leave_out, l.name from campaign_lists cl join contact_lists l on l.id = cl.list_id
    where cl.campaign_id = ${c.id} and cl.organization_id = ${c.organizationId} order by lower(l.name)`);
  const pick = (o: boolean) => rows.filter((r) => r.leave_out === o);
  return {
    listIds: pick(false).map((r) => r.list_id),
    leaveOutListIds: pick(true).map((r) => r.list_id),
    listNames: pick(false).map((r) => r.name),
    leaveOutNames: pick(true).map((r) => r.name),
  };
}

