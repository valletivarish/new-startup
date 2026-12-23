import { sql, withTenantContext, type Database } from '@platform/db';

import { batched, type ReadinessStep, type StepResult, type ViewerContext } from '../readiness.js';

/** Calls carry the description: saved text of 20+ characters, or a ready file attached to the job. */
export const MIN_DESCRIPTION = 20;

/** How many of each job's attached files are read, and how many are still being read. */
export interface DocCounts {
  docCounts(ctx: ViewerContext, jobIds: readonly string[]): Promise<ReadonlyMap<string, { ready: number; pending: number }>>;
}

/** One query for every job's attached files. */
export const docCountsFrom = (database: Database): DocCounts => ({
  async docCounts(ctx, jobIds) {
    if (jobIds.length === 0) return new Map();
    const rows = await withTenantContext(
      database.db,
      { organizationId: ctx.organizationId, userId: ctx.userId },
      (tx) =>
        tx.execute<{ job_id: string; ready: string; pending: string }>(sql`
          select j.job_id,
                 count(d.id) filter (where d.status = 'ready')::text as ready,
                 count(d.id) filter (where d.status in ('pending', 'processing'))::text as pending
          from job_knowledge_sources j
          join knowledge_sources s on s.id = j.source_id and s.organization_id = j.organization_id
          left join knowledge_documents d
            on d.source_id = s.id and d.organization_id = s.organization_id and d.status <> 'deleted'
          where j.organization_id = ${ctx.organizationId}
            and s.status <> 'archived'
            and j.job_id in (${sql.join(jobIds.map((id) => sql`${id}::uuid`), sql`, `)})
          group by j.job_id
        `),
    );
    return new Map(rows.map((r) => [r.job_id, { ready: Number(r.ready), pending: Number(r.pending) }]));
  },
});

export const descriptionStep = (docs: DocCounts): ReadinessStep => ({
  id: 'description',
  order: 10,
  title: 'Job description',
  blocks: 'test',
  action: { label: 'Add the job description', href: '/jobs/{job}/setup' },
  ...batched(async (jobs, ctx) => {
    const settled = (j: (typeof jobs)[number]) => j.description.trim().length >= MIN_DESCRIPTION || j.hasJdDocs;
    // Only a job with no saved text and no attached text asks about its files.
    const counts = await docs.docCounts(ctx, jobs.filter((j) => !settled(j)).map((j) => j.id));
    return new Map<string, StepResult>(
      jobs.map((j): [string, StepResult] => {
        if (settled(j)) return [j.id, { done: true }];
        const c = counts.get(j.id);
        if (c && c.ready > 0) return [j.id, { done: true }];
        return [
          j.id,
          c && c.pending > 0
            ? {
                done: false,
                detail: 'Your file is still being read.',
                action: { label: 'Check the description file', href: '/jobs/{job}/setup' },
              }
            : { done: false },
        ];
      }),
    );
  }),
});
