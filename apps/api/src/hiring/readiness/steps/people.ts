import { sql, withTenantContext, type Database } from '@platform/db';

import { batched, type ReadinessStep } from '../readiness.js';

/** At least one person is on the job. A count only, and only for viewers who may read candidates. */
export const peopleStep = (database: Database): ReadinessStep => ({
  id: 'people',
  order: 30,
  title: 'People to call',
  blocks: null,
  anyPermission: ['candidates.read'],
  action: { label: 'Add people', href: '/jobs/{job}/people' },
  ...batched(async (jobs, ctx) => {
    const rows = await withTenantContext(
      database.db,
      { organizationId: ctx.organizationId, userId: ctx.userId },
      (tx) =>
        tx.execute<{ job_id: string; n: string }>(sql`
          select job_id, count(*)::text as n from candidates
          where organization_id = ${ctx.organizationId}
            and job_id in (${sql.join(jobs.map((j) => sql`${j.id}::uuid`), sql`, `)})
          group by job_id
        `),
    );
    const counts = new Map(rows.map((r) => [r.job_id, Number(r.n)]));
    return new Map(
      jobs.map((j) => {
        const n = counts.get(j.id) ?? 0;
        return [j.id, { done: n > 0, detail: n === 0 ? 'Nobody has been added yet.' : `${n} ${n === 1 ? 'person' : 'people'} added.` }];
      }),
    );
  }),
});
