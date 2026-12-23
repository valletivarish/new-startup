import type { Job } from '../../lib/api';
import { toPublicId } from '../../lib/public-id';
import type { NextAction } from '../readiness/next-action';

export const SAMPLE_NEXT_LABEL = 'Hear a practice call';

/** The Sample job's Next line: its one sample person is on People, with a test call in the browser. */
export function sampleNextAction(job: Job): NextAction {
  return { label: SAMPLE_NEXT_LABEL, href: `/jobs/${toPublicId(job.id)}/people`, tab: 'people' };
}

/** Reports count real hiring only: the Sample job is a demo. */
export const forReports = (jobs: readonly Job[]): Job[] => jobs.filter((job) => !job.isSample);
