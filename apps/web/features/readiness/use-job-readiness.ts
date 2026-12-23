import { useQuery } from '@tanstack/react-query';
import { getJob, getJobReadiness, type Job, type JobReadiness } from '../../lib/api';
import { fetchJobFunnel } from '../../lib/hiring-people';
import { fromPublicId, toPublicId } from '../../lib/public-id';
import { sampleNextAction } from '../sample/sample-job';
import { callsAreTestOnly, setupGap } from './model';
import { nextAction, type JobCounts, type NextAction } from './next-action';

export const jobReadinessQueryKey = (jobId: string) => ['job-readiness', fromPublicId(jobId) ?? jobId] as const;

/**
 * "Is this job ready, and what is next": the server's answer (GET /jobs/:id/readiness) plus the
 * job's funnel, so the tabs, the Next banner and the job page cannot disagree. `jobId` may be the
 * public or the raw id.
 */
export function useJobReadiness(jobId: string): {
  readiness: JobReadiness | undefined;
  next: NextAction | undefined;
  counts: JobCounts | undefined;
  job: Job | undefined;
  isLoading: boolean;
} {
  const id = fromPublicId(jobId) ?? jobId;
  const job = useQuery({ queryKey: ['job', id], queryFn: () => getJob(id), staleTime: 10_000 });
  const readiness = useQuery({ queryKey: jobReadinessQueryKey(id), queryFn: () => getJobReadiness(id), staleTime: 10_000 });
  // The same per-job funnel the job cards read (GET /hiring/summary): exact, never a capped page.
  const people = useQuery({ queryKey: ['job-funnel', id], queryFn: async () => (await fetchJobFunnel(id)) ?? null, staleTime: 10_000 });
  // null: the summary has no line for this job (the sample job, or no permission to read people): nothing is claimed.
  const funnel = people.data ?? undefined;

  // While either answer is still loading nothing is claimed: no flipping banner.
  // The sample job always points at its test call, like its row on the jobs list does.
  const next = job.data?.isSample
    ? sampleNextAction(job.data)
    : readiness.data && funnel
      ? nextAction(setupGap(readiness.data), funnel, toPublicId(id), callsAreTestOnly(readiness.data))
      : undefined;
  return {
    readiness: readiness.data,
    next,
    counts: funnel,
    job: job.data,
    isLoading: job.isLoading || readiness.isLoading,
  };
}
