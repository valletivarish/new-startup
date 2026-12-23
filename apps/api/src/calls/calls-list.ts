/**
 * The Calls page's reads (04_CALLS_AND_REPORTS K1, K8, K12): every call of the workspace in one list, one call with
 * its result and its cost, and the month's minutes per assistant. Hiring, reception, assistants, incoming and
 * practice calls are all voice_sessions; practice is hidden unless asked for. The sample job's calls are not calls.
 *
 * The result is the closed list of 04 section 4.4, worked out here from the call's own rows and never stored by the
 * list. Minutes and rupees are what the ledger charged, so the lines add up to the Billing figure to the second.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];
type Frag = ReturnType<typeof sql>;

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const IST_OFFSET_MS = 330 * 60_000;
export const PAGE_SIZE = 50;
const MAX_PAGE = 100;

export type ResultGroup = 'answered' | 'not_answered' | 'failed';

/** Section 4.4, in the customer's words. Each code belongs to exactly one group (ruling 18). */
export const SYSTEM_RESULTS = {
  no_answer: { label: "Didn't connect, rang out", group: 'not_answered' },
  busy: { label: "Didn't connect, line busy", group: 'not_answered' },
  voicemail: { label: "Didn't connect, voicemail", group: 'not_answered' },
  failed: { label: "Didn't connect, call failed", group: 'failed' },
  asked_to_stop: { label: 'Asked not to be called', group: 'answered' },
  callback_requested: { label: 'Asked to be called later', group: 'answered' },
  needs_person: { label: 'Needs you', group: 'answered' },
  no_reply: { label: 'Call ended, no reply', group: 'answered' },
  unclear: { label: 'Call ended, unclear answers', group: 'answered' },
  timed_out: { label: 'Call ended, time limit', group: 'answered' },
  step_failed: { label: 'Call ended, a step failed', group: 'answered' },
  completed: { label: 'Completed', group: 'answered' },
  short: { label: 'Short call', group: 'answered' },
} as const satisfies Record<string, { label: string; group: ResultGroup }>;
export type SystemResult = keyof typeof SYSTEM_RESULTS;
const isSystemResult = (c: string): c is SystemResult => Object.hasOwn(SYSTEM_RESULTS, c);
/** The words for a call's final result: the system's, or the assistant's own label for its own result. */
export const resultLabel = (code: string, own: string | null): string => (isSystemResult(code) ? SYSTEM_RESULTS[code].label : (own ?? code.replace(/_/g, ' ')));

/** Why a call did not connect (04 section 4.3), as shown beside its result. */
const REASON_LABELS: Record<string, string> = {
  no_answer: "Didn't connect, rang out",
  busy: "Didn't connect, line busy",
  voicemail: "Didn't connect, voicemail",
  line_not_connected: "Didn't connect, number not reachable",
  invalid_number: "Didn't connect, number can't be called",
  carrier_blocked: "Didn't connect, blocked by the carrier",
  network: "Didn't connect, call dropped",
  unknown: "Didn't connect, reason unknown",
  engine_error: "Didn't connect, our side",
  callback_requested: 'Asked to be called later',
};

/** Codes a filter on the pseudo-result "didnt_connect" stands for: not answered, or failed. */
const DIDNT_CONNECT: SystemResult[] = ['no_answer', 'busy', 'voicemail', 'failed'];

/**
 * The system result of a call. The first line that fits wins (04 section 4.4). Needs `vs` (voice_sessions).
 * `results.systemResult` is written by saveCallResult (silence, time limit) and after the call (asked for a person);
 * the step endings (unclear, step_failed) come with steps.
 */
export const SYSTEM_RESULT_SQL = sql`case
  when vs.status in ('pending', 'active') then null
  when vs.failure_reason in ('no_answer', 'busy', 'voicemail') then vs.failure_reason
  -- A call that ends with a call back is stored as failed too, so that it is rung again; it was answered.
  when (vs.status = 'failed' and vs.failure_reason is distinct from 'callback_requested') or vs.failure_reason in ('line_not_connected', 'invalid_number', 'carrier_blocked', 'network', 'unknown', 'engine_error') then 'failed'
  when exists (select 1 from suppressions sp where sp.voice_session_id = vs.id and sp.organization_id = vs.organization_id) then 'asked_to_stop'
  -- Before the call back: someone who asked for a person still needs one, whatever time was agreed (E13).
  when vs.results->>'systemResult' = 'needs_person' then 'needs_person'
  -- A change in the company's own system or calendar that may or may not have happened is for a person to check (05 section 5).
  when jsonb_path_exists(vs.results, '$.toolRuns[*] ? (@.outcome == "not_confirmed")') then 'needs_person'
  when vs.failure_reason = 'callback_requested' then 'callback_requested'
  when vs.results->>'systemResult' in ('no_reply', 'unclear', 'timed_out', 'step_failed') then vs.results->>'systemResult'
  when coalesce(vs.duration_seconds, 0) >= 20 and exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(vs.transcript) = 'array' then vs.transcript else '[]'::jsonb end) t
    where t->>'role' = 'user' and btrim(coalesce(t->>'message', '')) <> ''
  ) then 'completed'
  else 'short'
end`;

/** The plan price of one minute (without GST), or null before the workspace has a membership. */
export async function rupeesPerMinute(tx: Tx, organizationId: string): Promise<number | null> {
  const rows = await tx.execute<{ rate: string | null }>(sql`
    select (cycle_paise::numeric / 100 / nullif(minutes_per_cycle, 0))::text as rate from memberships
    where organization_id = ${organizationId} and starts_at is not null order by starts_at desc limit 1`);
  return rows[0]?.rate ? Number(rows[0].rate) : null;
}

/** The plan price of one minute in force when the call `vs` started (the earliest plan when it predates them all): the price is frozen on the call when it is charged (credits/ledger.ts charge), and older calls fall back to the plan row. */
export const RATE_AT_CALL = sql`coalesce((vs.provision_snapshot->>'ratePerMinute')::float8, (
  select (m.cycle_paise::numeric / 100 / nullif(m.minutes_per_cycle, 0))::float8 from memberships m
  where m.organization_id = vs.organization_id and m.starts_at is not null
  order by (m.starts_at > vs.started_at), case when m.starts_at <= vs.started_at then m.starts_at end desc, m.starts_at limit 1))`;

/** Every call of the workspace with its system result, direction and what the ledger charged. Reports count over this too. */
export const callsBase = (organizationId: string) => sql`
  select vs.id, vs.started_at, to_char(vs.started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at, vs.ended_at, vs.status, vs.failure_reason, vs.duration_seconds, vs.job_id, vs.candidate_id,
         vs.contact_id, vs.campaign_id, vs.outcome, vs.summary, vs.results, vs.structured_answers, vs.provision_snapshot,
         (vs.transcript is not null and jsonb_typeof(vs.transcript) = 'array' and jsonb_array_length(vs.transcript) > 0) as has_transcript,
         s.agent_id, s.agent_version_id,
         ${SYSTEM_RESULT_SQL} as system_result,
         case when vs.provision_snapshot->>'direction' = 'inbound' then 'in' else 'out' end as direction,
         (vs.is_test or s.channel = 'browser') as practice,
         coalesce(d.milli, 0)::int as milli, d.seconds as charged_seconds, d.source as charge_source,
         -- To the paisa on each call, so the lines add up to every total built from them.
         round((coalesce(d.milli, 0) / 1000.0 * ${RATE_AT_CALL})::numeric, 2)::float8 as rupees
  from voice_sessions vs
  join agent_sessions s on s.id = vs.session_id
  left join jobs sj on sj.id = vs.job_id
  left join lateral (
    select -sum(l.milli_credits) as milli, max(l.seconds) as seconds, (array_agg(l.source order by l.created_at desc))[1] as source
    from credit_ledger l where l.voice_session_id = vs.id and l.kind in ('debit', 'adjustment')
  ) d on true
  -- A dial the carrier refused (a rate limit) rang nobody: it is no call, and uses no allowance.
  where vs.organization_id = ${organizationId} and not coalesce(sj.is_sample, false)
    and vs.provision_snapshot->>'dialRefused' is distinct from 'true'
  -- A practice call whose stream never came in 20 seconds never started: it is no call (and uses no minutes: credits practiceFigures).
    and not (vs.status = 'pending' and vs.ended_at is null and (vs.is_test or s.channel = 'browser') and vs.provision_snapshot->>'phoneProvider' is null and vs.started_at < now() - interval '20 seconds')`;

/** The assistant's outcomes of the call's own version, as rows (code, label, flag). */
export const OUTCOMES_OF = sql`jsonb_array_elements(case when jsonb_typeof(av.configuration->'outcomes') = 'array' then av.configuration->'outcomes' else '[]'::jsonb end)`;

/** Text typed into a search box, made safe for LIKE: the characters % and _ and the escape itself match only themselves. */
const likeOf = (q: string) => `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

/**
 * The one set of rules for which calls count (04 section 4.5): the Calls list, its total, Reports, the campaign report
 * and the downloads all use it, so the same filter gives the same number. Over `callsBase(...)` aliased `c`.
 * Practice calls are left out unless asked for. `perMinute` is only needed for a cost filter.
 */
export function callsWhere(f: CallFilter, perMinute: number | null = null): Frag {
  const c: Frag[] = [];
  // A campaign's own page counts its practice calls, so the lists and reports of that campaign do too.
  if (!f.practice && !f.campaignId) c.push(sql`not c.practice`);
  if (f.from) c.push(sql`c.started_at >= ${f.from.toISOString()}::timestamptz`);
  if (f.to) c.push(sql`c.started_at < ${f.to.toISOString()}::timestamptz`);
  if (f.result?.length) {
    const codes = f.result.flatMap((r) => (r === 'didnt_connect' ? DIDNT_CONNECT : [r]));
    const list = sql.join(codes.map((r) => sql`${r}`), sql`, `);
    // Either one: "Completed" also finds a finished call the assistant called "Wants to reschedule".
    c.push(sql`(c.system_result in (${list}) or c.outcome in (${list}))`);
  }
  if (f.assistantId) c.push(sql`c.agent_id = ${f.assistantId}`);
  if (f.agentVersionId) c.push(sql`c.agent_version_id = ${f.agentVersionId}`);
  if (f.campaignId) c.push(sql`c.campaign_id = ${f.campaignId}`);
  if (f.jobId) c.push(sql`c.job_id = ${f.jobId}`);
  if (f.direction) c.push(sql`c.direction = ${f.direction}`);
  if (f.reason) c.push(sql`c.failure_reason = ${f.reason}`);
  if (f.minSeconds !== undefined) c.push(sql`coalesce(c.duration_seconds, 0) >= ${f.minSeconds}`);
  if (f.maxSeconds !== undefined) c.push(sql`coalesce(c.duration_seconds, 0) <= ${f.maxSeconds}`);
  // Cost is in rupees when the plan price is known, else in minutes.
  const cost = perMinute === null ? sql`(c.milli / 1000.0)` : sql`c.rupees`;
  if (f.minCost !== undefined) c.push(sql`${cost} >= ${f.minCost}`);
  if (f.maxCost !== undefined) c.push(sql`${cost} <= ${f.maxCost}`);
  if (f.needsPerson) {
    // Asked for a person, or an assistant result marked "callback wanted" (01 M6), until someone marks the call reviewed.
    c.push(sql`(c.system_result = 'needs_person' or exists (
      select 1 from agent_versions av, ${OUTCOMES_OF} o
      where av.id = c.agent_version_id and o->>'code' = c.outcome and o->>'flag' = 'callback_wanted'))`);
    c.push(sql`not exists (select 1 from call_reviews rv where rv.voice_session_id = c.id and rv.reviewed_at is not null)`);
  }
  if (f.flagged) c.push(sql`exists (select 1 from call_reviews rv where rv.voice_session_id = c.id and rv.flagged)`);
  if (f.assigneeId) c.push(sql`exists (select 1 from call_reviews rv where rv.voice_session_id = c.id and rv.assignee_user_id = ${f.assigneeId})`);
  if (f.q) {
    // ponytail: a scan of the workspace's transcripts and summaries (about 0.3 s at 50,000 calls); a text index when search gets slow.
    const like = likeOf(f.q);
    c.push(sql`(c.summary ilike ${like} or exists (
      select 1 from voice_sessions tv, jsonb_array_elements(case when jsonb_typeof(tv.transcript) = 'array' then tv.transcript else '[]'::jsonb end) t
      where tv.id = c.id and t->>'message' ilike ${like}))`);
  }
  return c.length ? sql.join(c, sql` and `) : sql`true`;
}

export interface CallFilter {
  from?: Date;
  to?: Date;
  result?: string[];
  assistantId?: string;
  jobId?: string;
  direction?: 'in' | 'out';
  reason?: string;
  minSeconds?: number;
  maxSeconds?: number;
  minCost?: number;
  maxCost?: number;
  practice?: boolean;
  /** One version of the assistant (Reports, comparing two versions). */
  agentVersionId?: string;
  campaignId?: string;
  /** Only calls on the Needs a person list: until reviewed (04 K11). */
  needsPerson?: boolean;
  flagged?: boolean;
  assigneeId?: string;
  /** A word in the transcript or summary. The caller checks calls.read_transcript first. */
  q?: string;
}

export interface CallLine {
  id: string;
  startedAt: string;
  endedAt: string | null;
  direction: 'in' | 'out';
  practice: boolean;
  /** Null: nobody (an unknown caller, or the person was deleted). */
  who: { kind: 'candidate' | 'contact'; id: string; name: string; phone: string | null } | null;
  assistant: { id: string; name: string; version: number | null; kind: 'hiring' | 'reception' | 'assistant' };
  job: { id: string; title: string } | null;
  /** Null while the call is on the line. */
  systemResult: { code: SystemResult; label: string; group: ResultGroup } | null;
  /** The final result: the assistant's own when it chose one, else the system result. */
  result: { code: string; label: string; group: ResultGroup | null; flag: 'callback_wanted' | 'follow_up' | null } | null;
  reason: string | null;
  reasonLabel: string | null;
  live: boolean;
  connectedSeconds: number;
  minutesCharged: number;
  milliMinutes: number;
  /** Null when the workspace has no plan price yet. */
  rupees: number | null;
  /** Why a call cost nothing: short, free_practice, voicemail, ... Null when charged. */
  free: string | null;
  campaignId: string | null;
  /** On the Needs a person list now: asked for a person, or a callback wanted, and nobody has marked it reviewed. */
  needsPerson: boolean;
  /** The actions (and calendar changes) of this call that ended "Not confirmed": a person should check them. */
  notConfirmed: string[];
  review: CallReview | null;
}

/** What people marked on the call (04 K11). The call's own result never changes. */
export interface CallReview {
  flagged: boolean;
  note: string | null;
  assignee: { id: string; name: string } | null;
  reviewedAt: string | null;
  reviewedBy: { id: string; name: string } | null;
}

export interface CallPage {
  items: CallLine[];
  total: number;
  nextCursor: string | null;
}

export interface CallDetail extends CallLine {
  summary: string | null;
  /** What the call saved, by field key (recruitment answers by question id). */
  answers: Record<string, unknown>;
  /** What the assistant did on the call. Arguments only with calls.read_transcript. */
  /**
   * A web action's run also says how it ended (outcome: done, failed, denied, not_confirmed, too_slow), how long it took,
   * the customer system's HTTP status and one plain reason when it did not work (J14).
   */
  actions: { name: string; status: string; at: string; ms?: number; outcome?: string; reason?: string; httpStatus?: number; arguments?: Record<string, unknown> }[];
  /** Times the assistant booked, moved or cancelled in the calendar (practice ones marked). */
  calendar: { kind: string; when: string; practice: boolean }[];
  premium: boolean;
  hasTranscript: boolean;
}

export interface UsageLine {
  assistantId: string;
  name: string;
  calls: number;
  seconds: number;
  milliMinutes: number;
  minutesCharged: number;
  rupees: number | null;
}

export interface UsageMonth {
  month: string;
  calls: number;
  seconds: number;
  milliMinutes: number;
  minutesCharged: number;
  rupees: number | null;
  rupeesPerMinute: number | null;
  assistants: UsageLine[];
}

const minutes = (milli: number) => Math.round(milli) / 1000;
const maskPhone = (p: string | null) => (p ? `••••${p.replace(/\D/g, '').slice(-4)}` : null);

/** The time zone Calls and Reports cut days in unless the person chooses another. */
export const DEFAULT_TZ = 'Asia/Kolkata';

/** Whether `tz` is a time zone name this server knows. */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The moment local midnight starts `day` (year, month 1-12, day) in `tz`; daylight-saving changes are followed. */
function zonedMidnight(y: number, mo: number, da: number, tz: string): Date {
  const wall = Date.UTC(y, mo - 1, da);
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
        .formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]),
    ) as Record<string, number>;
    return Date.UTC(p['year']!, p['month']! - 1, p['day']!, p['hour']!, p['minute']!, p['second']!) - Math.floor(t / 1000) * 1000;
  };
  // The offset at the guess may differ from the offset at midnight itself when a change falls in between: use it twice.
  const first = wall - offsetAt(wall);
  return new Date(wall - offsetAt(first));
}

/** A date alone is a whole day in `tz` (India by default); a full time is that moment. */
export function parseWhen(raw: string, end: boolean, tz: string = DEFAULT_TZ): Date | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (day) {
    const [y, mo, da] = [Number(day[1]), Number(day[2]), Number(day[3])];
    const check = new Date(Date.UTC(y, mo - 1, da));
    // 31 February is not a day: it would roll over into March.
    if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== da) return null;
    const at = new Date(Date.UTC(y, mo - 1, da + (end ? 1 : 0)));
    return zonedMidnight(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate(), tz);
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** `startedAt` is the database's own text (to the microsecond): a rounded time would repeat or skip calls at a page's edge. */
export function encodeCursor(startedAt: string, id: string): string {
  return Buffer.from(`${startedAt}|${id}`).toString('base64url');
}
function decodeCursor(raw: string): { at: string; id: string } {
  const [at, id] = Buffer.from(raw, 'base64url').toString().split('|');
  if (!at || !id || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$/.test(at) || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw ApiError.validation([{ field: 'cursor', message: 'That page link is not valid. Start again from the first page.' }]);
  }
  return { at, id };
}

export interface CallsList {
  list(organizationId: string, filter: CallFilter, page: { cursor?: string; limit?: number }, opts: { fullPhone: boolean; people: boolean }): Promise<CallPage>;
  get(organizationId: string, callId: string, opts: { fullPhone: boolean; people: boolean; arguments: boolean }): Promise<CallDetail | null>;
  /** The transcript, for the route that checks calls.read_transcript and writes the log. */
  transcript(organizationId: string, callId: string): Promise<{ role: string; message: string; at?: number }[] | null>;
  usage(organizationId: string, month: string): Promise<UsageMonth>;
  /** Every result and reason the Calls filter can offer: the system's own and the ones this workspace's assistants write. */
  choices(organizationId: string): Promise<CallChoices>;
}

export interface CallChoices {
  results: { code: string; label: string; kind: 'system' | 'assistant'; group: ResultGroup | null; assistants: string[] }[];
  reasons: { code: string; label: string }[];
}

export function createCallsList(database: Database): CallsList {
  const tenant = <T>(organizationId: string, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, fn);

  type Row = {
    id: string; started_at: string; cursor_at: string; ended_at: string | null; status: string; failure_reason: string | null; duration_seconds: number | null;
    job_id: string | null; candidate_id: string | null; contact_id: string | null; outcome: string | null; summary: string | null;
    results: Record<string, unknown> | null; structured_answers: Record<string, unknown> | null; provision_snapshot: Record<string, unknown> | null;
    has_transcript: boolean; agent_id: string; agent_version_id: string | null; system_result: string | null; direction: 'in' | 'out';
    practice: boolean; milli: number; rupees: number | null; charged_seconds: number | null; charge_source: string | null;
    candidate_name: string | null; candidate_phone: string | null; contact_name: string | null; contact_phone: string | null;
    job_title: string | null; agent_name: string; version: number | null; outcome_label: string | null; outcome_flag: string | null;
    campaign_id: string | null;
    review_flagged: boolean | null; review_note: string | null; review_assignee_id: string | null; review_assignee_name: string | null;
    review_reviewed_at: string | null; review_reviewed_by_id: string | null; review_reviewed_by_name: string | null;
  };

  /** The rows of `source` (a CTE named c) with who, assistant, job and the assistant's own result label. */
  const decorated = (from: Frag) => sql`
    select c.*, cand.full_name as candidate_name, cand.phone as candidate_phone, ct.name as contact_name, ct.phone as contact_phone,
           j.title as job_title, a.name as agent_name, av.version,
           (select o->>'label' from jsonb_array_elements(case when jsonb_typeof(av.configuration->'outcomes') = 'array' then av.configuration->'outcomes' else '[]'::jsonb end) o
            where o->>'code' = c.outcome limit 1) as outcome_label,
           (select o->>'flag' from jsonb_array_elements(case when jsonb_typeof(av.configuration->'outcomes') = 'array' then av.configuration->'outcomes' else '[]'::jsonb end) o
            where o->>'code' = c.outcome limit 1) as outcome_flag,
           rv.flagged as review_flagged, rv.note as review_note, rv.assignee_user_id as review_assignee_id, au.name as review_assignee_name,
           rv.reviewed_at as review_reviewed_at, rv.reviewed_by_user_id as review_reviewed_by_id, ru.name as review_reviewed_by_name
    from (${from}) c
    left join call_reviews rv on rv.voice_session_id = c.id
    left join users au on au.id = rv.assignee_user_id
    left join users ru on ru.id = rv.reviewed_by_user_id
    left join candidates cand on cand.id = c.candidate_id
    left join contacts ct on ct.id = c.contact_id
    left join jobs j on j.id = c.job_id
    left join agents a on a.id = c.agent_id
    left join agent_versions av on av.id = c.agent_version_id`;

  /** `people` false (a role with no access to people): no name, summary or answers, only the call itself. */
  function toLine(r: Row, fullPhone: boolean, people: boolean): CallLine {
    const sys = r.system_result && isSystemResult(r.system_result) ? r.system_result : null;
    const systemResult = sys ? { code: sys, ...SYSTEM_RESULTS[sys] } : null;
    const final = r.outcome ?? sys;
    const finalIsSystem = final !== null && isSystemResult(final);
    const kind = (r.provision_snapshot?.['kind'] as string | undefined) ?? 'screening';
    const person = r.candidate_id && r.candidate_name !== null
      ? { kind: 'candidate' as const, id: r.candidate_id, name: r.candidate_name, phone: r.candidate_phone }
      : r.contact_id && r.contact_name !== null
        ? { kind: 'contact' as const, id: r.contact_id, name: r.contact_name, phone: r.contact_phone }
        : null;
    const charged = r.milli;
    return {
      id: r.id,
      startedAt: new Date(r.started_at).toISOString(),
      endedAt: r.ended_at ? new Date(r.ended_at).toISOString() : null,
      direction: r.direction,
      practice: r.practice,
      who: people && person ? { ...person, phone: fullPhone ? person.phone : maskPhone(person.phone) } : null,
      assistant: {
        id: r.agent_id,
        name: r.agent_name,
        version: r.version,
        kind: kind === 'screening' ? 'hiring' : kind === 'receptionist' ? 'reception' : 'assistant',
      },
      job: r.job_id && r.job_title !== null ? { id: r.job_id, title: r.job_title } : null,
      systemResult,
      result: final === null ? null : { code: final, label: resultLabel(final, r.outcome_label), group: finalIsSystem ? SYSTEM_RESULTS[final].group : (systemResult?.group ?? null), flag: !finalIsSystem && (r.outcome_flag === 'callback_wanted' || r.outcome_flag === 'follow_up') ? r.outcome_flag : null },
      reason: r.failure_reason,
      reasonLabel: r.failure_reason ? (REASON_LABELS[r.failure_reason] ?? null) : null,
      live: r.status === 'pending' || r.status === 'active',
      connectedSeconds: r.system_result && ['no_answer', 'busy', 'voicemail', 'failed'].includes(r.system_result) ? 0 : (r.duration_seconds ?? 0),
      minutesCharged: minutes(charged),
      milliMinutes: charged,
      rupees: r.rupees === null ? null : Math.round(Number(r.rupees) * 100) / 100,
      free: r.charge_source?.includes(':free:') ? r.charge_source.split(':free:')[1]! : null,
      campaignId: r.campaign_id,
      notConfirmed: [
        ...new Set(
          (Array.isArray(r.results?.['toolRuns']) ? (r.results!['toolRuns'] as Record<string, unknown>[]) : [])
            .filter((t) => t['outcome'] === 'not_confirmed')
            .map((t) => String(t['name'] ?? '')),
        ),
      ],
      needsPerson: (r.system_result === 'needs_person' || r.outcome_flag === 'callback_wanted') && !r.review_reviewed_at,
      review: r.review_flagged === null
        ? null
        : {
            flagged: r.review_flagged,
            note: r.review_note,
            assignee: r.review_assignee_id && r.review_assignee_name !== null ? { id: r.review_assignee_id, name: r.review_assignee_name } : null,
            reviewedAt: r.review_reviewed_at ? new Date(r.review_reviewed_at).toISOString() : null,
            reviewedBy: r.review_reviewed_by_id && r.review_reviewed_by_name !== null ? { id: r.review_reviewed_by_id, name: r.review_reviewed_by_name } : null,
          },
    };
  }

  return {
    async list(organizationId, filter, page, opts) {
      const limit = Math.min(Math.max(Math.trunc(page.limit ?? PAGE_SIZE), 1), MAX_PAGE);
      const cursor = page.cursor ? decodeCursor(page.cursor) : null;
      return tenant(organizationId, async (tx) => {
        const perMinute = await rupeesPerMinute(tx, organizationId);
        const where = callsWhere(filter, perMinute);
        const filtered = (extra: Frag[]) =>
          sql`select * from (${callsBase(organizationId)}) c where ${where}${extra.length ? sql` and ${sql.join(extra, sql` and `)}` : sql``}`;
        const total = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from (${filtered([])}) t`))[0]?.n ?? 0;
        const after = cursor ? [sql`(c.started_at, c.id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`] : [];
        const rows = await tx.execute<Row>(sql`
          select * from (${decorated(sql`${filtered(after)} order by c.started_at desc, c.id desc limit ${limit + 1}`)}) p
          order by p.started_at desc, p.id desc`);
        const more = rows.length > limit;
        const items = rows.slice(0, limit).map((r) => toLine(r, opts.fullPhone, opts.people));
        const last = rows[limit - 1];
        return { items, total, nextCursor: more && last ? encodeCursor(last.cursor_at, last.id) : null };
      });
    },

    async get(organizationId, callId, opts) {
      if (!/^[0-9a-f-]{36}$/i.test(callId)) return null;
      return tenant(organizationId, async (tx) => {
        const rows = await tx.execute<Row>(sql`
          ${decorated(sql`select * from (${callsBase(organizationId)}) c where c.id = ${callId}`)}`);
        const r = rows[0];
        if (!r) return null;
        const runs = Array.isArray(r.results?.['toolRuns']) ? (r.results!['toolRuns'] as Record<string, unknown>[]) : [];
        const fields = r.results?.['fields'];
        return {
          ...toLine(r, opts.fullPhone, opts.people),
          summary: opts.people ? r.summary : null,
          answers: !opts.people ? {} : { ...(r.structured_answers ?? {}), ...(fields && typeof fields === 'object' ? (fields as Record<string, unknown>) : {}) },
          actions: runs.map((t) => ({
            name: String(t['name'] ?? ''),
            status: String(t['status'] ?? ''),
            at: String(t['at'] ?? ''),
            ...(typeof t['ms'] === 'number' ? { ms: t['ms'] } : {}),
            ...(typeof t['outcome'] === 'string' ? { outcome: t['outcome'] } : {}),
            ...(typeof t['reason'] === 'string' ? { reason: t['reason'] } : {}),
            ...(typeof t['httpStatus'] === 'number' ? { httpStatus: t['httpStatus'] } : {}),
            ...(opts.arguments && t['arguments'] && typeof t['arguments'] === 'object' ? { arguments: t['arguments'] as Record<string, unknown> } : {}),
          })),
          sources: (Array.isArray(r.results?.['sources']) ? (r.results!['sources'] as Record<string, unknown>[]) : []).map((x) => ({
            documentId: String(x['documentId'] ?? ''),
            document: String(x['document'] ?? ''),
            page: typeof x['page'] === 'number' ? x['page'] : null,
            at: String(x['at'] ?? ''),
          })),
          calendar: (Array.isArray(r.results?.['calendar']) ? (r.results!['calendar'] as Record<string, unknown>[]) : []).map((x) => ({
            kind: String(x['kind'] ?? ''),
            when: String(x['when'] ?? ''),
            practice: x['practice'] === true,
          })),
          premium: r.provision_snapshot?.['premium'] === true,
          hasTranscript: r.has_transcript,
        };
      });
    },

    async transcript(organizationId, callId) {
      if (!/^[0-9a-f-]{36}$/i.test(callId)) return null;
      const rows = await tenant(organizationId, (tx) =>
        tx.execute<{ transcript: unknown }>(sql`
          select vs.transcript from voice_sessions vs
          where vs.id = ${callId} and vs.organization_id = ${organizationId}`),
      );
      if (!rows[0]) return null;
      const t = rows[0].transcript;
      return Array.isArray(t)
        ? t.map((x: Record<string, unknown>) => ({
            role: x['role'] === 'user' ? 'person' : 'assistant',
            message: String(x['message'] ?? ''),
            ...(typeof x['timeInCallSecs'] === 'number' ? { at: x['timeInCallSecs'] } : {}),
          }))
        : [];
    },

    async choices(organizationId) {
      const mine = await tenant(organizationId, (tx) =>
        tx.execute<{ code: string; label: string; assistants: string[] }>(sql`
          select o->>'code' as code, (array_agg(o->>'label' order by av.version desc))[1] as label,
                 array_agg(distinct a.name order by a.name) as assistants
          from agent_versions av
          join agents a on a.id = av.agent_id, ${OUTCOMES_OF} o
          where av.organization_id = ${organizationId} and o->>'code' is not null and o->>'label' is not null
          group by o->>'code' order by o->>'code'`),
      );
      const system = [
        { code: 'didnt_connect', label: "Didn't connect", group: 'not_answered' as const },
        // The step endings are offered once steps exist (04 section 4.4).
        ...Object.entries(SYSTEM_RESULTS).filter(([code]) => code !== 'unclear' && code !== 'step_failed').map(([code, v]) => ({ code, ...v })),
      ].map((r) => ({ ...r, kind: 'system' as const, assistants: [] as string[] }));
      return {
        results: [
          ...system,
          ...mine.filter((m) => !isSystemResult(m.code)).map((m) => ({ code: m.code, label: m.label, kind: 'assistant' as const, group: null, assistants: m.assistants })),
        ],
        // In the filter every line is already under "Why it didn't connect", so the repeated start goes; a call back request did connect.
        reasons: Object.entries(REASON_LABELS)
          .filter(([code]) => code !== 'callback_requested')
          .map(([code, label]) => {
            const short = code === 'engine_error' ? 'Problem on our side' : label.replace(/^Didn't connect, /, '');
            return { code, label: short.charAt(0).toUpperCase() + short.slice(1) };
          }),
      };
    },

    async usage(organizationId, month) {
      const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
      if (!m) throw ApiError.validation([{ field: 'month', message: 'Use a month like 2026-12.' }]);
      const start = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1) - IST_OFFSET_MS).toISOString();
      const end = new Date(Date.UTC(Number(m[1]), Number(m[2]), 1) - IST_OFFSET_MS).toISOString();
      return tenant(organizationId, async (tx) => {
        const perMinute = await rupeesPerMinute(tx, organizationId);
        // One row per call that was billed, in the month it started: the same attribution as the Billing line.
        // A call that cost nothing (free practice, under 10 seconds) adds no minutes, so it is not counted as charged.
        const rows = await tx.execute<{ agent_id: string; name: string; calls: number; seconds: number; milli: string; rupees: string | null }>(sql`
          select s.agent_id, a.name, sum(round((d.milli / 1000.0 * ${RATE_AT_CALL})::numeric, 2))::text as rupees, (count(*) filter (where d.milli > 0))::int as calls, coalesce(sum(d.seconds), 0)::int as seconds, coalesce(sum(d.milli), 0)::text as milli
          from voice_sessions vs
          join agent_sessions s on s.id = vs.session_id
          join agents a on a.id = s.agent_id
          left join jobs sj on sj.id = vs.job_id
          join lateral (
            select -sum(l.milli_credits) as milli, max(l.seconds) as seconds from credit_ledger l
            where l.voice_session_id = vs.id and l.kind in ('debit', 'adjustment') having count(*) > 0
          ) d on true
          where vs.organization_id = ${organizationId} and not coalesce(sj.is_sample, false)
            and vs.started_at >= ${start}::timestamptz and vs.started_at < ${end}::timestamptz
          group by s.agent_id, a.name order by sum(d.milli) desc, a.name`);
        const assistants = rows.map((r): UsageLine => ({
          assistantId: r.agent_id,
          name: r.name,
          calls: r.calls,
          seconds: r.seconds,
          milliMinutes: Number(r.milli),
          minutesCharged: minutes(Number(r.milli)),
          rupees: r.rupees === null ? null : Math.round(Number(r.rupees) * 100) / 100,
        }));
        const milli = assistants.reduce((s, a) => s + a.milliMinutes, 0);
        return {
          month,
          calls: assistants.reduce((s, a) => s + a.calls, 0),
          seconds: assistants.reduce((s, a) => s + a.seconds, 0),
          milliMinutes: milli,
          minutesCharged: minutes(milli),
          rupees: perMinute === null ? null : Math.round(assistants.reduce((t, a) => t + (a.rupees ?? 0), 0) * 100) / 100,
          rupeesPerMinute: perMinute,
          assistants,
        };
      });
    },
  };
}
