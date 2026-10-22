import type { JobsService } from '../../jobs.service.js';
import type { ReadinessStep } from '../readiness.js';

/** Calls carry the description: saved text of 20+ characters, or a ready file attached to the job. */
export const MIN_DESCRIPTION = 20;

export const descriptionStep = (jobs: Pick<JobsService, 'listKnowledge'>): ReadinessStep => ({
  id: 'description',
  order: 10,
  title: 'Job description',
  blocks: 'test',
  action: { label: 'Add the job description', href: '/jobs/{job}/setup' },
  async check(job, ctx) {
    if (job.description.trim().length >= MIN_DESCRIPTION || job.hasJdDocs) return { done: true };
    const sources = await jobs.listKnowledge(ctx, job.id);
    if (sources.some((s) => s.readyDocs > 0)) return { done: true };
    return sources.some((s) => s.pendingDocs > 0)
      ? {
          done: false,
          detail: 'Your file is still being read.',
          action: { label: 'Finish setting up the call', href: '/jobs/{job}/setup' },
        }
      : { done: false };
  },
});
