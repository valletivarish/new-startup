import { sql, withTenantContext, type Database } from '@platform/db';

import { batched, type ReadinessStep } from '../readiness.js';

/** The job has a call setup and it is published, so a call can actually start. */
export const callSetupStep = (database: Database): ReadinessStep => ({
  id: 'call-setup',
  order: 20,
  title: 'Call setup',
  blocks: 'test',
  action: { label: 'Finish setting up the call', href: '/jobs/{job}/setup' },
  ...batched(async (jobs, ctx) => {
    const ids = [...new Set(jobs.flatMap((j) => (j.agentId ? [j.agentId] : [])))];
    const live = new Set<string>();
    if (ids.length > 0) {
      const rows = await withTenantContext(
        database.db,
        { organizationId: ctx.organizationId, userId: ctx.userId },
        (tx) =>
          tx.execute<{ id: string }>(sql`
            select id from agents
            where organization_id = ${ctx.organizationId}
              and id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
              and status = 'published' and current_version_id is not null
          `),
      );
      for (const r of rows) live.add(r.id);
    }
    return new Map(
      jobs.map((j) => [
        j.id,
        !j.agentId
          ? { done: false, detail: 'No call setup is chosen yet.' }
          : live.has(j.agentId)
            ? { done: true }
            : { done: false, detail: 'The call setup is not published yet.' },
      ]),
    );
  }),
});
