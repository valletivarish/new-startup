import type { JobFunnel } from '../../lib/hiring-people';

export type JobTabKey = 'setup' | 'people' | 'review';
export type JobStatus = 'draft' | 'open' | 'closed';
export interface NextAction {
  label: string;
  href: string;
  tab: JobTabKey;
}
/** The per-job funnel from GET /hiring/summary: the one source for the card, the banner and the tabs. */
export type JobCounts = Pick<JobFunnel, 'total' | 'notCalled' | 'notConnected' | 'toReview'>;

/** Nobody has an answer to read: Review is empty. Exact, whatever the size of the job. */
export function noAnswersYet(counts: JobCounts | undefined): boolean {
  return counts !== undefined && counts.toReview === 0;
}

export const ALL_CAUGHT_UP = 'All caught up';

/** A Draft job opens on Set up, every other job on People. Stateless: no cookie, no memory. */
export const openingTab = (status: JobStatus | string): 'setup' | 'people' => (status === 'draft' ? 'setup' : 'people');

/** The server's `{job}` stands for the job's id in the URL. */
export function resolveHref(href: string, jobId: string): string {
  return href.replace('{job}', jobId);
}

/**
 * The one thing to do next on a job, in priority order. `setup` is the first unfinished step that
 * stops a test call, from the server's readiness (null when there is none); the rest reads the
 * job's funnel. `jobId` is the id used in URLs; `testOnly`: real calls are off.
 */
export function nextAction(
  setup: { label: string; href: string } | null,
  counts: JobCounts,
  jobId = '',
  testOnly = false,
): NextAction {
  const to = (label: string, tab: JobTabKey): NextAction => ({ label, href: `/jobs/${jobId}/${tab}`, tab });
  if (setup) return { label: setup.label, href: resolveHref(setup.href, jobId), tab: 'setup' };
  if (counts.total === 0) return to('Add people', 'people');
  if (counts.toReview > 0) return to(`Review ${counts.toReview} ${counts.toReview === 1 ? 'answer' : 'answers'}`, 'review');
  if (counts.notConnected > 0) {
    return to(`Retry ${counts.notConnected} ${counts.notConnected === 1 ? 'call' : 'calls'} that didn’t connect`, 'people');
  }
  // While real calls are off nothing starts: say what does happen.
  if (counts.notCalled > 0) return to(testOnly ? 'Hear a practice call' : 'Start calling', 'people');
  return to(ALL_CAUGHT_UP, 'people');
}
