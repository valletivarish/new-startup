import type { Job } from '../../lib/api';
import type { JobFunnel } from '../../lib/hiring-people';
import { toPublicId } from '../../lib/public-id';
import { nextAction, type NextAction } from './next-action';

const NO_PEOPLE = { total: 0, notCalled: 0, notConnected: 0, toReview: 0 };

/**
 * The Next line for a job card. A step still to finish in Set up comes from the server
 * (`job.setupNext`, GET /jobs, from the same readiness steps as the job page); the rest reads
 * the job's funnel, as the job page's banner does. null only for a closed job. Anything we can't
 * know falls back to "Open the job", never to a blank cell.
 */
export function jobCardNext(job: Job, funnel: JobFunnel | undefined, testOnly = false): NextAction | null {
  if (job.status === 'closed') return null;
  const id = toPublicId(job.id);
  if (job.setupNext) return nextAction(job.setupNext, NO_PEOPLE, id);
  if (!funnel) return { label: 'Open the job', href: `/jobs/${id}`, tab: 'people' };
  return nextAction(null, funnel, id, testOnly);
}
