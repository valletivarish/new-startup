/**
 * What leaves the system about a person or a job: one candidate with every call (for the person's own data
 * request), and one job's results as a spreadsheet file.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import type { PrivacyActor } from './erase.js';
import { signRecordingLink } from './recording-link.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** Answers keyed by the question as asked (the own loop stores q1.., older calls a slug of the question). */
function answersByLabel(raw: unknown, criteria: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const labels = new Map<string, string>();
  for (const c of Array.isArray(criteria) ? criteria : []) {
    if (c && typeof c === 'object') labels.set(String((c as Record<string, unknown>)['id']), String((c as Record<string, unknown>)['label']));
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const value = typeof v === 'string' ? v : v && typeof v === 'object' ? String((v as Record<string, unknown>)['value'] ?? '') : '';
    if (value.trim()) out[labels.get(k) ?? k] = value.trim();
  }
  return out;
}

export interface AnswerSource {
  results: unknown;
  structured_answers: unknown;
  /** The assistant's questions: [{ key, label }]. */
  fields: unknown;
  /** A hiring call's own questions: [{ id, label }]. */
  criteria: unknown;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function savedAnswers(r: AnswerSource): Record<string, string> {
  const labelOf = new Map<string, string>();
  const order: string[] = [];
  for (const f of Array.isArray(r.fields) ? r.fields : []) {
    const field = obj(f);
    if (typeof field['key'] === 'string') {
      labelOf.set(field['key'], String(field['label'] ?? field['key']));
      order.push(field['key']);
    }
  }
  const saved = obj(obj(r.results)['fields']);
  const out: Record<string, string> = {};
  const put = (label: string, value: string) => {
    if (value.trim() && !(label in out)) out[label] = value.trim();
  };
  for (const key of [...order, ...Object.keys(saved).filter((k) => !order.includes(k))]) {
    if (key in saved) put(labelOf.get(key) ?? key, cellText(saved[key]));
  }
  for (const [label, value] of Object.entries(answersByLabel(r.structured_answers, r.criteria))) put(label, value);
  return out;
}

/** A saved value as one cell. */
const cellText = (v: unknown): string => (v === true ? 'Yes' : v === false ? 'No' : v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export interface ExportedCall {
  id: string;
  startedAt: string;
  endedAt: string | null;
  status: string;
  durationSeconds: number | null;
  outcome: string | null;
  summary: string | null;
  transcript: unknown;
  answers: Record<string, string>;
  fit: unknown;
  /** A link that works for a few minutes; null when no recording is kept or the viewer may not play it. */
  recording: { url: string; expiresAt: string } | null;
}

/** Every call of one candidate, newest last, with what was said and found. */
export async function exportCandidateCalls(
  database: Database,
  actor: PrivacyActor,
  candidateId: string,
  link: { secret: string; apiUrl: string; allowRecording: boolean },
): Promise<ExportedCall[]> {
  return callsOf(database, actor, sql`candidate_id = ${candidateId}`, link, false);
}

async function callsOf(
  database: Database,
  actor: PrivacyActor,
  who: ReturnType<typeof sql>,
  link: { secret: string; apiUrl: string; allowRecording: boolean },
  /** An assistant's saved fields too (Contacts); a hiring call keeps its own questions only. */
  withFields: boolean,
): Promise<ExportedCall[]> {
  const rows = await withTenantContext(database.db, actor, (tx) =>
    tx.execute<{
      id: string;
      started_at: string;
      ended_at: string | null;
      status: string;
      duration_seconds: number | null;
      outcome: string | null;
      summary: string | null;
      transcript: unknown;
      structured_answers: unknown;
      criteria: unknown;
      results: unknown;
      fields: unknown;
      fit: unknown;
      recording_key: string | null;
    }>(sql`
      select v.id, v.started_at::text, v.ended_at::text, v.status, v.duration_seconds, v.outcome, v.summary, v.transcript,
             v.structured_answers, v.provision_snapshot->'evaluationCriteria' as criteria, v.results,
             av.configuration->'fields' as fields, v.fit, v.recording_key
      from voice_sessions v
      left join agent_sessions s on s.id = v.session_id
      left join agent_versions av on av.id = s.agent_version_id
      where v.organization_id = ${actor.organizationId} and (${who})
      order by v.started_at, v.id`),
  );
  return rows.map((r) => ({
    id: r.id,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    status: r.status,
    durationSeconds: r.duration_seconds,
    outcome: r.outcome,
    summary: r.summary,
    transcript: r.transcript,
    answers: withFields
      ? savedAnswers({ results: r.results, structured_answers: r.structured_answers, fields: r.fields, criteria: r.criteria })
      : answersByLabel(r.structured_answers, r.criteria),
    fit: r.fit,
    recording:
      r.recording_key && link.allowRecording
        ? signRecordingLink(link.secret, link.apiUrl, actor.organizationId, r.id)
        : null,
  }));
}

/**
 * One person in Contacts with everything kept about them (G13, K13): their details, what they agreed to, the lists they
 * are on, and every call with its summary, answers, and, for a role that may open them, the transcript and a link to the
 * recording that works for 15 minutes. Without number access there is no phone or email. Null when they are not in this company.
 */
export async function exportContact(
  database: Database,
  actor: PrivacyActor,
  contactId: string,
  allowed: { phone: boolean; transcripts: boolean; recordings: boolean },
  link: { secret: string; apiUrl: string },
) {
  const found = await withTenantContext(database.db, actor, async (tx) => {
    const person = await tx.execute<{
      id: string; name: string; phone: string; email: string | null; language: string | null; time_zone: string | null; tags: string[] | null;
      fields: unknown; source: string; created_at: string; blocked: boolean;
    }>(sql`
      select c.id, c.name, c.phone, c.email, c.language, c.time_zone, c.tags, c.fields, c.source, c.created_at::text,
             exists (select 1 from suppressions s where s.organization_id = c.organization_id and s.phone = c.phone) as blocked
      from contacts c where c.id = ${contactId} and c.organization_id = ${actor.organizationId}`);
    if (!person[0]) return null;
    const consents = await tx.execute<{ purpose: string; granted: boolean; source: string; wording: string | null; at: string }>(sql`
      select purpose, granted, source, wording, created_at::text as at from contact_consents
      where organization_id = ${actor.organizationId} and contact_id = ${contactId} order by created_at, id`);
    const lists = await tx.execute<{ name: string }>(sql`
      select l.name from contact_list_members m join contact_lists l on l.id = m.list_id
      where m.organization_id = ${actor.organizationId} and m.contact_id = ${contactId} order by l.name`);
    return { person: person[0], consents, lists };
  });
  if (!found) return null;
  const p = found.person;
  const calls = await callsOf(
    database,
    actor,
    sql`v.contact_id = ${contactId} or v.candidate_id in (select id from candidates where organization_id = ${actor.organizationId} and contact_id = ${contactId})`,
    { ...link, allowRecording: allowed.recordings },
    true,
  );
  return {
    person: {
      id: p.id,
      name: p.name,
      ...(allowed.phone ? { phone: p.phone, email: p.email } : {}),
      language: p.language,
      timeZone: p.time_zone,
      tags: p.tags ?? [],
      fields: p.fields,
      source: p.source,
      createdAt: p.created_at,
      onDoNotCallList: p.blocked,
    },
    consent: found.consents.map((c) => ({ purpose: c.purpose, granted: c.granted, source: c.source, wording: c.wording, at: c.at })),
    lists: found.lists.map((l) => l.name),
    calls: calls.map((c) => ({ ...c, transcript: allowed.transcripts ? c.transcript : null })),
  };
}

/**
 * A cell safe to open in a spreadsheet: one that starts with = + - @ (or a tab or return) is read as a formula
 * by Excel and Sheets, so it gets a quote in front (a phone number like +91 98765 43210 is left alone), and anything with a comma, quote or line break is quoted.
 */
export function csvCell(value: unknown): string {
  let text = value == null ? '' : String(value);
  if (/^(?:[=@\t\r]|[+-](?![\d\s]+$))/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const FIT_LABEL: Record<string, string> = {
  meets_all: 'Meets all',
  check: 'Needs a look',
  doesnt_meet: 'Doesn’t meet',
};
// The words on screen (apps/web/lib/status-labels.ts).
const DECISION_LABEL: Record<string, string> = { new: 'No decision yet', screening: 'On hold', reviewed: 'Shortlisted', declined: 'Not selected' };
const CALL_LABEL: Record<string, string> = { pending: 'In progress', active: 'In progress', ended: 'Completed', failed: 'Didn’t connect' };

/** One job's results, one row a person: name, mobile (only with `includePhone`), last call, fit, decision, then each answer. */
export async function jobResultsCsv(
  database: Database,
  actor: PrivacyActor,
  jobId: string,
  opts: { includePhone: boolean },
): Promise<{ title: string; csv: string }> {
  const { job, rows } = await withTenantContext(database.db, actor, async (tx: Tx) => {
    const jobs = await tx.execute<{ title: string; screening_questions: unknown }>(sql`
      select title, screening_questions from jobs where id = ${jobId} and organization_id = ${actor.organizationId}`);
    if (!jobs[0]) throw ApiError.notFound('Job');
    const people = await tx.execute<{
      full_name: string;
      phone: string | null;
      status: string;
      answers: unknown;
      criteria: unknown;
      fit: unknown;
      call_status: string | null;
    }>(sql`
      select c.full_name, c.phone, c.screening_status as status,
             a.structured_answers as answers, a.criteria, f.fit, l.status as call_status
      from candidates c
      left join lateral (
        select v.structured_answers, v.provision_snapshot->'evaluationCriteria' as criteria
        from voice_sessions v
        where v.organization_id = c.organization_id and v.job_id = c.job_id and v.candidate_id = c.id
          and v.structured_answers is not null
        order by v.started_at desc nulls last, v.created_at desc limit 1
      ) a on true
      left join lateral (
        select v.fit from voice_sessions v
        where v.organization_id = c.organization_id and v.job_id = c.job_id and v.candidate_id = c.id
          and v.fit is not null
        order by v.started_at desc nulls last, v.created_at desc limit 1
      ) f on true
      left join lateral (
        select v.status from voice_sessions v
        where v.organization_id = c.organization_id and v.job_id = c.job_id and v.candidate_id = c.id
        order by v.started_at desc nulls last, v.created_at desc limit 1
      ) l on true
      where c.organization_id = ${actor.organizationId} and c.job_id = ${jobId}
      order by c.created_at, c.id`);
    return { job: jobs[0], rows: people };
  });

  // The job's questions first, in order; a question only an old call asked comes after them.
  const questions: string[] = [];
  for (const q of Array.isArray(job.screening_questions) ? job.screening_questions : []) {
    const label = q && typeof q === 'object' ? String((q as Record<string, unknown>)['label'] ?? '').trim() : '';
    if (label && !questions.includes(label)) questions.push(label);
  }
  const answered = rows.map((r) => answersByLabel(r.answers, r.criteria));
  for (const a of answered) for (const label of Object.keys(a)) if (!questions.includes(label)) questions.push(label);

  const head = ['Name', ...(opts.includePhone ? ['Mobile'] : []), 'Call', 'Fit', 'Decision', ...questions];
  const lines = [head.map(csvCell).join(',')];
  rows.forEach((r, i) => {
    const overall = r.fit && typeof r.fit === 'object' ? String((r.fit as Record<string, unknown>)['overall'] ?? '') : '';
    lines.push(
      [
        r.full_name,
        ...(opts.includePhone ? [r.phone ?? ''] : []),
        r.call_status ? (CALL_LABEL[r.call_status] ?? r.call_status) : 'Not called',
        FIT_LABEL[overall] ?? 'No fit yet',
        DECISION_LABEL[r.status] ?? r.status,
        ...questions.map((q) => answered[i]?.[q] ?? ''),
      ]
        .map(csvCell)
        .join(','),
    );
  });
  // The byte-order mark lets Excel read names in any script as UTF-8.
  return { title: job.title, csv: `\uFEFF${lines.join('\r\n')}\r\n` };
}
