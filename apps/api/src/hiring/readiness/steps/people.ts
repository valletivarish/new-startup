import { sql, withTenantContext, type Database } from '@platform/db';

import type { ReadinessStep } from '../readiness.js';

/** At least one person is on the job. A count only, and only for viewers who may read candidates. */
export const peopleStep = (database: Database): ReadinessStep => ({
  id: 'people',
  order: 30,
  title: 'People to call',
  blocks: null,
  anyPermission: ['candidates.read'],
  action: { label: 'Add people', href: '/jobs/{job}/people' },
  async check(job, ctx) {
    const rows = await withTenantContext(
      database.db,
      { organizationId: ctx.organizationId, userId: ctx.userId },
      (tx) =>
        tx.execute<{ n: string }>(sql`
          select count(*)::text as n from candidates
          where job_id = ${job.id} and organization_id = ${ctx.organizationId}
        `),
    );
    const n = Number(rows[0]?.n ?? 0);
    return { done: n > 0, detail: n === 0 ? 'Nobody has been added yet.' : `${n} ${n === 1 ? 'person' : 'people'} added.` };
  },
});
