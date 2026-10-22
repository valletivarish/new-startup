import { sql, withTenantContext, type Database } from '@platform/db';

import type { ReadinessStep } from '../readiness.js';

/** The job has a call setup and it is published, so a call can actually start. */
export const callSetupStep = (database: Database): ReadinessStep => ({
  id: 'call-setup',
  order: 20,
  title: 'Call setup',
  blocks: 'test',
  action: { label: 'Finish setting up the call', href: '/jobs/{job}/setup' },
  async check(job, ctx) {
    if (!job.agentId) return { done: false, detail: 'No call setup is chosen yet.' };
    const rows = await withTenantContext(
      database.db,
      { organizationId: ctx.organizationId, userId: ctx.userId },
      (tx) =>
        tx.execute<{ status: string; current_version_id: string | null }>(sql`
          select status, current_version_id from agents
          where id = ${job.agentId} and organization_id = ${ctx.organizationId}
        `),
    );
    const live = rows[0]?.status === 'published' && rows[0].current_version_id !== null;
    return live ? { done: true } : { done: false, detail: 'The call setup is not published yet.' };
  },
});
