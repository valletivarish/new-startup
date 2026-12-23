/**
 * The documents that ride in a call's prompt, and what didn't make it.
 *
 * A call gets the job description, then the job's own documents, then the company documents,
 * each with its own character budget, so a long company handbook can never push out the job
 * description. Whatever is cut (too long) or skipped (still being read, failed) is reported as
 * an issue so HR can see it on the job's Set up page.
 */

import { sql, type withTenantContext } from '@platform/db';

export const JD_PROMPT_MAX = 20_000;
export const JOB_DOCS_PROMPT_MAX = 20_000;
export const COMPANY_DOCS_PROMPT_MAX = 12_000;
/** A hard stop on rows read for one budget; far above what any budget can use. */
const CHUNK_ROW_LIMIT = 2000;

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export interface KnowledgeIssue {
  /** Document name HR recognises. */
  readonly document: string;
  readonly reason: 'too_long' | 'processing' | 'failed';
  readonly scope: 'job' | 'company';
}

const inList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/** Sources that belong to the company: not archived and not attached to any job. */
export async function loadCompanySourceIds(tx: Tx, organizationId: string): Promise<string[]> {
  const rows = await tx.execute<{ source_id: string }>(sql`
    select s.id as source_id
    from knowledge_sources s
    where s.organization_id = ${organizationId}
      and s.status <> 'archived'
      and not exists (
        select 1 from job_knowledge_sources j
        where j.source_id = s.id and j.organization_id = s.organization_id
      )
  `);
  return rows.map((r) => r.source_id);
}

/**
 * Saving the job description in the dashboard also files it as `job-description.txt`. The job's own
 * description is already first in the prompt, so for a job's sources that copy is left out (and not
 * reported) whenever the job has a description. Files HR uploaded under any other name stay.
 */
const AUTO_JD_COPY = sql`
  and not (
    d.name = 'job-description.txt' and d.content_type = 'text/plain'
    and exists (
      select 1 from job_knowledge_sources jks
      join jobs j on j.id = jks.job_id and j.organization_id = jks.organization_id
      where jks.source_id = d.source_id and jks.organization_id = d.organization_id
        and length(btrim(j.description)) > 0
    )
  )`;

/** Ready chunks of these sources joined by document name, up to `maxChars`, plus what was left out. */
export async function loadPromptKnowledge(
  tx: Tx,
  organizationId: string,
  sourceIds: readonly string[],
  maxChars: number,
  scope: KnowledgeIssue['scope'],
  /** Rows read at most; a caller that only needs a few thousand characters need not read thousands of rows. */
  rowLimit = CHUNK_ROW_LIMIT,
  /** An assistant's documents go in its own order (I7), not by name. Job prompts keep theirs. */
  inListOrder = false,
): Promise<{ content: string; issues: KnowledgeIssue[] }> {
  if (sourceIds.length === 0) return { content: '', issues: [] };
  const first = (column: string) => (inListOrder ? sql`array_position(array[${inList(sourceIds)}], ${sql.raw(column)}), ` : sql``);

  const docs = await tx.execute<{ id: string; name: string; status: string; chunks: number }>(sql`
    select d.id, d.name, d.status, count(c.id)::int as chunks
    from knowledge_documents d
    left join knowledge_chunks c
      on c.document_id = d.id
     and c.organization_id = d.organization_id
     and c.document_version = d.indexed_version
    where d.organization_id = ${organizationId}
      and d.source_id in (${inList(sourceIds)})
      and d.status <> 'deleted'
      ${scope === 'job' ? AUTO_JD_COPY : sql``}
    group by d.id, d.name, d.status
    order by ${first('d.source_id')} d.name
  `);
  const chunkRows = await tx.execute<{ document_id: string; content: string; document_name: string }>(sql`
    select c.document_id, c.content, d.name as document_name
    from knowledge_chunks c
    join knowledge_documents d
      on d.id = c.document_id
     and d.organization_id = c.organization_id
    where c.organization_id = ${organizationId}
      and d.status = 'ready'
      and d.indexed_version = c.document_version
      and c.source_id in (${inList(sourceIds)})
      ${scope === 'job' ? AUTO_JD_COPY : sql``}
    order by ${first('c.source_id')} d.name, c.chunk_index
    limit ${rowLimit}
  `);

  const parts: string[] = [];
  const included = new Map<string, number>();
  let total = 0;
  for (const row of chunkRows) {
    const block = `## ${row.document_name}\n${row.content.trim()}`;
    if (total + block.length > maxChars) break;
    parts.push(block);
    total += block.length;
    included.set(row.document_id, (included.get(row.document_id) ?? 0) + 1);
  }

  const issues: KnowledgeIssue[] = [];
  for (const d of docs) {
    if (d.status === 'failed') issues.push({ document: d.name, reason: 'failed', scope });
    else if (d.status !== 'ready') issues.push({ document: d.name, reason: 'processing', scope });
    else if ((included.get(d.id) ?? 0) < d.chunks) issues.push({ document: d.name, reason: 'too_long', scope });
  }
  return { content: parts.join('\n\n'), issues };
}

/**
 * What a call placed now would leave out for this job: job description past its limit, job
 * documents past their budget, company documents past theirs, and any document not ready.
 */
export async function jobKnowledgeIssues(
  tx: Tx,
  organizationId: string,
  jobId: string,
  description: string,
): Promise<KnowledgeIssue[]> {
  const jobSources = await tx.execute<{ source_id: string }>(sql`
    select j.source_id
    from job_knowledge_sources j
    join knowledge_sources s on s.id = j.source_id and s.organization_id = j.organization_id
    where j.job_id = ${jobId} and j.organization_id = ${organizationId} and s.status <> 'archived'
  `);
  const company = await loadCompanySourceIds(tx, organizationId);
  const job = await loadPromptKnowledge(tx, organizationId, jobSources.map((r) => r.source_id), JOB_DOCS_PROMPT_MAX, 'job');
  const comp = await loadPromptKnowledge(tx, organizationId, company, COMPANY_DOCS_PROMPT_MAX, 'company');
  const jd: KnowledgeIssue[] =
    description.length > JD_PROMPT_MAX
      ? [{ document: 'the job description', reason: 'too_long', scope: 'job' }]
      : [];
  // Documents past the prompt budget are searched during the call (I6), not left out: only the ones still being read, or failed, are worth a warning.
  const kept = (i: KnowledgeIssue) => i.reason !== 'too_long';
  return [...jd, ...job.issues.filter(kept), ...comp.issues.filter(kept)];
}
