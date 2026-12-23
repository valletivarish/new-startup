/**
 * The numbers of Reports (04 L1 to L7, L11, L12, section 4.5), counted in one statement over the same rows and the
 * same condition as the Calls list (calls-list.ts callsBase and callsWhere). The Reports page, the Calls total, the
 * campaign report and the downloads therefore give one number for one filter.
 *
 * Both directions unless a line says outgoing. Practice calls are left out unless asked for, and days are cut in the
 * chosen time zone. A call still on the line is in "calls" and in the result mix as "On the call now", so the bars
 * always add up to the total.
 */

import { sql, type withTenantContext } from '@platform/db';

import { ApiError } from '../errors.js';
import { callsBase, callsWhere, DEFAULT_TZ, isTimeZone, parseWhen, rupeesPerMinute, SYSTEM_RESULTS, type CallFilter } from '../calls/calls-list.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export interface CallCountsFilter {
  organizationId: string;
  /** A day ("2026-12-01", the whole day in `tz`) or a moment. */
  from?: Date | string;
  /** A day is included to its end. */
  to?: Date | string;
  /** Default India. */
  tz?: string;
  agentId?: string;
  agentVersionId?: string;
  campaignId?: string;
  jobId?: string;
  practice?: boolean;
}

export interface CallCounts {
  calls: number;
  incoming: number;
  dialled: number;
  answered: number;
  /** Whole percent, or null when nothing was dialled. */
  answerRate: number | null;
  noAnswer: number;
  busy: number;
  voicemail: number;
  failed: number;
  completed: number;
  /** Whole percent of answered calls (both directions), or null when none were answered. */
  completionRate: number | null;
  /** Answered calls in both directions: what completion, length and conversion divide by. */
  answeredCalls: number;
  averageSeconds: number | null;
  medianSeconds: number | null;
  shortestSeconds: number | null;
  longestSeconds: number | null;
  /** Answered calls by length: up to 10 s, 11 to 20, 21 to 60, 61 to 180, 181 to 300, over 300. */
  lengthSpread: { label: string; count: number }[];
  results: { code: string; label: string; count: number; minutesCharged: number }[];
  goal: { code: string; label: string; count: number; rate: number | null } | null;
  minutesCharged: number;
  /** Null until the workspace has a plan price. */
  rupees: number | null;
  byDay: { day: string; dialled: number; answered: number; incoming: number }[];
}

const ANSWERED = Object.entries(SYSTEM_RESULTS).filter(([, v]) => v.group === 'answered').map(([code]) => code);
const answeredList = sql.join(ANSWERED.map((c) => sql`${c}`), sql`, `);
const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : null);
const MAX_FILLED_DAYS = 400;

/** The calls filter of Reports: the same fields as the Calls list, with days turned into moments in the chosen zone. */
export function reportFilter(f: CallCountsFilter, tz: string): CallFilter {
  const when = (v: Date | string | undefined, end: boolean, field: string) => {
    if (v === undefined || v instanceof Date) return v;
    const d = parseWhen(v, end, tz);
    if (!d) throw ApiError.validation([{ field, message: 'Use a date like 2026-12-23.' }]);
    return d;
  };
  const from = when(f.from, false, 'from');
  const to = when(f.to, true, 'to');
  if (from && to && from >= to) throw ApiError.validation([{ field: 'to', message: 'The end date comes before the start date.' }]);
  return {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(f.agentId ? { assistantId: f.agentId } : {}),
    ...(f.agentVersionId ? { agentVersionId: f.agentVersionId } : {}),
    ...(f.campaignId ? { campaignId: f.campaignId } : {}),
    ...(f.jobId ? { jobId: f.jobId } : {}),
    practice: f.practice ?? false,
  };
}

/** The goal result of the assistant version the numbers are about, if the filter names one (or a campaign does). */
async function goalOf(tx: Tx, f: CallCountsFilter): Promise<{ code: string; label: string } | null> {
  let { agentId, agentVersionId } = f;
  if (!agentId && !agentVersionId && f.campaignId) {
    const c = (await tx.execute<{ agent_id: string | null; agent_version_id: string | null }>(sql`
      select agent_id, agent_version_id from campaigns where id = ${f.campaignId} and organization_id = ${f.organizationId}`))[0];
    agentId = c?.agent_id ?? undefined;
    agentVersionId = c?.agent_version_id ?? undefined;
  }
  if (!agentId && !agentVersionId) return null;
  const row = (await tx.execute<{ code: string | null; label: string | null }>(sql`
    select av.configuration->>'goalOutcome' as code,
           (select o->>'label' from jsonb_array_elements(case when jsonb_typeof(av.configuration->'outcomes') = 'array' then av.configuration->'outcomes' else '[]'::jsonb end) o
            where o->>'code' = av.configuration->>'goalOutcome' limit 1) as label
    from agent_versions av
    ${agentVersionId
      ? sql`where av.id = ${agentVersionId} and av.organization_id = ${f.organizationId}`
      : sql`join agents a on a.current_version_id = av.id where a.id = ${agentId!} and a.organization_id = ${f.organizationId}`}`))[0];
  return row?.code ? { code: row.code, label: row.label ?? row.code } : null;
}

export async function callCounts(tx: Tx, f: CallCountsFilter): Promise<CallCounts> {
  const tz = f.tz ?? DEFAULT_TZ;
  if (!isTimeZone(tz)) throw ApiError.validation([{ field: 'tz', message: 'That time zone is not known. Use a name like Asia/Kolkata.' }]);
  const filter = reportFilter(f, tz);
  const perMinute = await rupeesPerMinute(tx, f.organizationId);
  const goal = await goalOf(tx, f);

  const secs = sql`coalesce(c.duration_seconds, 0)`;
  const isAnswered = sql`c.system_result in (${answeredList})`;
  const out = sql`c.direction = 'out'`;
  const rows = await tx.execute<{ totals: Record<string, number | null>; results: { code: string; label: string | null; n: number; milli: number }[]; days: { day: string; dialled: number; answered: number; incoming: number }[]; goal_count: number; goal_calls: number }>(sql`
    with c as materialized (select * from (${callsBase(f.organizationId)}) c where ${callsWhere(filter, perMinute)})
    select
      (select to_jsonb(t) from (select
         count(*)::int as calls,
         (count(*) filter (where c.direction = 'in'))::int as incoming,
         (count(*) filter (where ${out}))::int as dialled,
         (count(*) filter (where ${out} and ${isAnswered}))::int as answered,
         (count(*) filter (where ${out} and c.system_result = 'no_answer'))::int as no_answer,
         (count(*) filter (where ${out} and c.system_result = 'busy'))::int as busy,
         (count(*) filter (where ${out} and c.system_result = 'voicemail'))::int as voicemail,
         (count(*) filter (where ${out} and c.system_result = 'failed'))::int as failed,
         (count(*) filter (where c.system_result = 'completed'))::int as completed,
         (count(*) filter (where ${isAnswered}))::int as answered_calls,
         (avg(${secs}) filter (where ${isAnswered}))::float8 as average,
         (percentile_cont(0.5) within group (order by ${secs}) filter (where ${isAnswered}))::float8 as median,
         (min(${secs}) filter (where ${isAnswered}))::int as shortest,
         (max(${secs}) filter (where ${isAnswered}))::int as longest,
         (count(*) filter (where ${isAnswered} and ${secs} <= 10))::int as l10,
         (count(*) filter (where ${isAnswered} and ${secs} between 11 and 20))::int as l20,
         (count(*) filter (where ${isAnswered} and ${secs} between 21 and 60))::int as l60,
         (count(*) filter (where ${isAnswered} and ${secs} between 61 and 180))::int as l180,
         (count(*) filter (where ${isAnswered} and ${secs} between 181 and 300))::int as l300,
         (count(*) filter (where ${isAnswered} and ${secs} > 300))::int as lmore,
         coalesce(sum(c.milli), 0)::float8 as milli,
         sum(c.rupees)::float8 as rupees
       from c) t) as totals,
      (select coalesce(jsonb_agg(to_jsonb(r) order by r.n desc, r.code), '[]'::jsonb) from (
         select coalesce(c.outcome, c.system_result, 'in_progress') as code, count(*)::int as n, coalesce(sum(c.milli), 0)::float8 as milli,
                max(case when c.outcome is not null then (
                  select o->>'label' from agent_versions av, jsonb_array_elements(case when jsonb_typeof(av.configuration->'outcomes') = 'array' then av.configuration->'outcomes' else '[]'::jsonb end) o
                  where av.id = c.agent_version_id and o->>'code' = c.outcome limit 1) end) as label
         from c group by 1) r) as results,
      (select coalesce(jsonb_agg(to_jsonb(d) order by d.day), '[]'::jsonb) from (
         select to_char((c.started_at at time zone ${tz})::date, 'YYYY-MM-DD') as day,
                (count(*) filter (where ${out}))::int as dialled,
                (count(*) filter (where ${out} and ${isAnswered}))::int as answered,
                (count(*) filter (where c.direction = 'in'))::int as incoming
         from c group by 1) d) as days,
      (select count(*)::int from c where ${goal ? sql`c.outcome = (select av.configuration->>'goalOutcome' from agent_versions av where av.id = c.agent_version_id)` : sql`false`}) as goal_count,
      (select count(*)::int from c where ${isAnswered} and exists (select 1 from agent_versions av where av.id = c.agent_version_id and coalesce(av.configuration->>'goalOutcome', '') <> '')) as goal_calls`);
  const r = rows[0]!;
  const t = r.totals as Record<string, number>;

  const labelOf = (code: string, own: string | null) =>
    code === 'in_progress' ? 'On the call now' : code === 'completed' ? 'Completed with no result chosen' : Object.hasOwn(SYSTEM_RESULTS, code) ? SYSTEM_RESULTS[code as keyof typeof SYSTEM_RESULTS].label : (own ?? code);
  const milli = t['milli']!;

  return {
    calls: t['calls']!,
    incoming: t['incoming']!,
    dialled: t['dialled']!,
    answered: t['answered']!,
    answerRate: pct(t['answered']!, t['dialled']!),
    noAnswer: t['no_answer']!,
    busy: t['busy']!,
    voicemail: t['voicemail']!,
    failed: t['failed']!,
    completed: t['completed']!,
    completionRate: pct(t['completed']!, t['answered_calls']!),
    answeredCalls: t['answered_calls']!,
    averageSeconds: t['average'] === null ? null : Math.round(t['average']!),
    medianSeconds: t['median'] === null ? null : Math.round(t['median']!),
    shortestSeconds: t['shortest'] ?? null,
    longestSeconds: t['longest'] ?? null,
    lengthSpread: [
      { label: 'Up to 10 seconds', count: t['l10']! },
      { label: '11 to 20 seconds', count: t['l20']! },
      { label: '21 to 60 seconds', count: t['l60']! },
      { label: '1 to 3 minutes', count: t['l180']! },
      { label: '3 to 5 minutes', count: t['l300']! },
      { label: 'Over 5 minutes', count: t['lmore']! },
    ],
    results: r.results.map((x) => ({ code: x.code, label: labelOf(x.code, x.label), count: x.n, minutesCharged: Math.round(x.milli) / 1000 })),
    goal: goal ? { code: goal.code, label: goal.label, count: r.goal_count, rate: pct(r.goal_count, r.goal_calls) } : null,
    minutesCharged: Math.round(milli) / 1000,
    rupees: perMinute === null || t['rupees'] == null ? null : Math.round(t['rupees'] * 100) / 100,
    byDay: fillDays(r.days, filter, tz),
  };
}

/** Days with no calls are shown as zeros when both ends of the period are known (and the period is not huge). */
function fillDays(days: CallCounts['byDay'], f: CallFilter, tz: string): CallCounts['byDay'] {
  if (!f.from || !f.to) return days;
  const key = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
  const first = Date.parse(`${key(f.from)}T00:00:00Z`);
  const last = Date.parse(`${key(new Date(f.to.getTime() - 1))}T00:00:00Z`);
  if (!(last >= first) || (last - first) / 86_400_000 >= MAX_FILLED_DAYS) return days;
  const have = new Map(days.map((d) => [d.day, d]));
  const out: CallCounts['byDay'] = [];
  for (let t = first; t <= last; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push(have.get(day) ?? { day, dialled: 0, answered: 0, incoming: 0 });
  }
  return out;
}
