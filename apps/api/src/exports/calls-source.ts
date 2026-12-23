/**
 * Calls as a file (K13), and one campaign's attempts (H14). The rows are exactly the Calls list's: the same base
 * and the same condition (callsBase, callsWhere), so a download has as many rows as the list shows in its total.
 */

import { z } from 'zod';
import { sql } from '@platform/db';

import { reasonLabel } from '../campaigns/labels.js';
import { callsBase, callsWhere, DEFAULT_TZ, isTimeZone, parseWhen, rupeesPerMinute, SYSTEM_RESULTS, type CallFilter } from '../calls/calls-list.js';
import { ApiError } from '../errors.js';
import { savedAnswers } from '../privacy/export.js';
import { istStamp, packCursor, transcriptText, unpackCursor, type Holds, type Rec, type Source, type Tx } from './source.js';

const Id = z.string().uuid();
const flag = z.union([z.boolean(), z.enum(['1', 'true', '0', 'false']).transform((v) => v === '1' || v === 'true')]);
const whole = z.coerce.number().int().min(0).max(1_000_000);
const money = z.coerce.number().min(0).max(100_000_000);

/** The Calls page's filter as the screen sends it (days as 2026-12-23, results as a comma list). */
export const CallsFilter = z
  .object({
    from: z.string().trim().min(1).max(40).optional(),
    to: z.string().trim().min(1).max(40).optional(),
    tz: z.string().trim().min(1).max(60).refine(isTimeZone, 'That time zone is not known. Use a name like Asia/Kolkata.').optional(),
    result: z.string().trim().min(1).max(500).optional(),
    assistantId: Id.optional(),
    jobId: Id.optional(),
    campaignId: Id.optional(),
    direction: z.enum(['in', 'out']).optional(),
    reason: z.string().trim().min(1).max(40).optional(),
    minSeconds: whole.optional(),
    maxSeconds: whole.optional(),
    minCost: money.optional(),
    maxCost: money.optional(),
    practice: flag.optional(),
    needsPerson: flag.optional(),
    flagged: flag.optional(),
    assigneeId: Id.optional(),
    q: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type CallsFilter = z.infer<typeof CallsFilter>;

/** The filter in the Calls list's own terms. */
export function toCallFilter(f: CallsFilter): CallFilter {
  const tz = f.tz ?? DEFAULT_TZ;
  const day = (raw: string | undefined, end: boolean, field: string) => {
    if (raw === undefined) return undefined;
    const d = parseWhen(raw, end, tz);
    if (!d) throw ApiError.validation([{ field, message: 'Use a date like 2026-12-23.' }]);
    return d;
  };
  const from = day(f.from, false, 'from');
  const to = day(f.to, true, 'to');
  if (from && to && from >= to) throw ApiError.validation([{ field: 'to', message: 'The end date comes before the start date.' }]);
  return {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(f.result ? { result: f.result.split(',').map((r) => r.trim()).filter(Boolean) } : {}),
    ...(f.assistantId ? { assistantId: f.assistantId } : {}),
    ...(f.jobId ? { jobId: f.jobId } : {}),
    ...(f.campaignId ? { campaignId: f.campaignId } : {}),
    ...(f.direction ? { direction: f.direction } : {}),
    ...(f.reason ? { reason: f.reason } : {}),
    ...(f.minSeconds !== undefined ? { minSeconds: f.minSeconds } : {}),
    ...(f.maxSeconds !== undefined ? { maxSeconds: f.maxSeconds } : {}),
    ...(f.minCost !== undefined ? { minCost: f.minCost } : {}),
    ...(f.maxCost !== undefined ? { maxCost: f.maxCost } : {}),
    ...(f.needsPerson ? { needsPerson: true } : {}),
    ...(f.flagged ? { flagged: true } : {}),
    ...(f.assigneeId ? { assigneeId: f.assigneeId } : {}),
    ...(f.q ? { q: f.q } : {}),
    practice: f.practice ?? false,
  };
}

type Row = {
  id: string; cursor_at: string; at: string; direction: 'in' | 'out'; seconds: number | null; milli: number; system_result: string | null;
  outcome: string | null; failure_reason: string | null; summary: string | null; results: unknown; structured_answers: unknown; criteria: unknown;
  person: string | null; phone: string | null; agent_name: string; campaign_name: string | null; attempt: number | null;
  cfg_fields: unknown; cfg_outcomes: unknown; transcript: unknown; has_recording: boolean | null;
};

export async function callsSource(tx: Tx, org: string, stored: CallsFilter, holds: Holds, apiUrl: string, attempts: boolean): Promise<Source> {
  const perMinute = await rupeesPerMinute(tx, org);
  const where = callsWhere(toCallFilter(stored), perMinute);
  const link = (id: string) => `${apiUrl.replace(/\/$/, '')}/calls/${id}/recording`;

  return {
    headHeaders: [
      'Call id',
      'Date and time (India)',
      ...(attempts ? ['Attempt'] : []),
      'Direction',
      ...(holds.people ? ['Name'] : []),
      ...(holds.phone ? ['Phone'] : []),
      'Assistant',
      'Campaign',
      'Seconds',
      'Minutes charged',
      'Result',
      'Reason it did not connect',
      ...(holds.people ? ['Summary'] : []),
    ],
    tailHeaders: [...(holds.transcripts ? ['Transcript'] : []), ...(holds.recordings ? ['Recording link'] : [])],

    async count(t) {
      return (await t.execute<{ n: number }>(sql`select count(*)::int as n from (${callsBase(org)}) c where ${where}`))[0]?.n ?? 0;
    },

    async fetch(t, after, limit, light) {
      const cur = after ? unpackCursor(after) : null;
      const rows = await t.execute<Row>(sql`
        select c.id, c.cursor_at, c.started_at::text as at, c.direction, c.duration_seconds as seconds, c.milli, c.system_result, c.outcome,
               c.failure_reason, c.summary, c.results, c.structured_answers, c.provision_snapshot->'evaluationCriteria' as criteria,
               coalesce(cand.full_name, ct.name) as person, coalesce(ct.phone, cand.phone) as phone,
               a.name as agent_name, camp.name as campaign_name,
               ${attempts
                 ? sql`(select count(*)::int from voice_sessions p where p.organization_id = ${org} and p.campaign_id = c.campaign_id
                          and p.contact_id = c.contact_id and (p.started_at, p.id) <= (c.started_at, c.id))`
                 : sql`null::int`} as attempt,
               av.configuration->'fields' as cfg_fields, av.configuration->'outcomes' as cfg_outcomes,
               ${holds.transcripts && !light ? sql`vs.transcript` : sql`null::jsonb`} as transcript,
               (vs.recording_key is not null) as has_recording
        from (${callsBase(org)}) c
        join voice_sessions vs on vs.id = c.id and vs.organization_id = ${org}
        left join candidates cand on cand.id = c.candidate_id
        left join contacts ct on ct.id = c.contact_id
        left join agents a on a.id = c.agent_id
        left join campaigns camp on camp.id = c.campaign_id
        left join agent_versions av on av.id = c.agent_version_id
        where ${where} ${cur ? sql`and (c.started_at, c.id) < (${cur[0]}::timestamptz, ${cur[1]}::uuid)` : sql``}
        order by c.started_at desc, c.id desc
        limit ${limit}`);

      return rows.map((r): Rec => {
        const own = Array.isArray(r.cfg_outcomes) ? (r.cfg_outcomes as { code?: string; label?: string }[]).find((o) => o.code === r.outcome) : undefined;
        const system = r.system_result && Object.hasOwn(SYSTEM_RESULTS, r.system_result) ? SYSTEM_RESULTS[r.system_result as keyof typeof SYSTEM_RESULTS].label : '';
        // Same as the Calls list: the assistant's own result when it chose one, else the system's.
        const result = r.outcome ? (own?.label ?? (Object.hasOwn(SYSTEM_RESULTS, r.outcome) ? SYSTEM_RESULTS[r.outcome as keyof typeof SYSTEM_RESULTS].label : r.outcome)) : system;
        return {
          cursor: packCursor(r.cursor_at, r.id),
          head: [
            r.id,
            istStamp(r.at),
            ...(attempts ? [r.attempt ?? ''] : []),
            r.direction === 'in' ? 'Incoming' : 'Outgoing',
            ...(holds.people ? [r.person ?? ''] : []),
            ...(holds.phone ? [r.phone ?? ''] : []),
            r.agent_name,
            r.campaign_name ?? '',
            r.seconds ?? 0,
            r.milli / 1000,
            result,
            r.failure_reason && ['no_answer', 'busy', 'voicemail', 'failed'].includes(r.system_result ?? '') ? reasonLabel(r.failure_reason) : '',
            ...(holds.people ? [r.summary ?? ''] : []),
          ],
          answers: holds.people ? savedAnswers({ results: r.results, structured_answers: r.structured_answers, fields: r.cfg_fields, criteria: r.criteria }) : {},
          tail: [
            ...(holds.transcripts ? [transcriptText(r.transcript)] : []),
            ...(holds.recordings ? [r.has_recording ? link(r.id) : ''] : []),
          ],
        };
      });
    },
  };
}
