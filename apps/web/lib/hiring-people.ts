'use client';

import { useQuery } from '@tanstack/react-query';
import {
  getHiringSummary,
  getJob,
  listJobCandidates,
  listJobs,
  listPeople,
  type HiringQueueItem,
  type HiringSummary,
  type Job,
  type Me,
  type PersonListRow,
} from '../lib/api';
import { meetsAllFirst } from '../components/candidates/fit';

/** A person on a job, as the People page and search list them (GET /people). */
export type HiringPerson = PersonListRow;

/** Where a job's people stand, by Home's queues. "Not moving forward" counts only toward the total. */
export interface JobFunnel {
  total: number;
  /** No decision and never called. */
  notCalled: number;
  /** No decision, and their last call didn't connect. */
  notConnected: number;
  /** No decision, and their call ended: answers to read. */
  toReview: number;
  onHold: number;
  movedForward: number;
}

/** The job's people in one funnel, by the same rules as Home's queues. */
export function jobFunnel(rows: readonly { status: string; callStatus?: string | null }[]): JobFunnel {
  const funnel: JobFunnel = { total: rows.length, notCalled: 0, notConnected: 0, toReview: 0, onHold: 0, movedForward: 0 };
  for (const row of rows) {
    if (row.status === 'reviewed') funnel.movedForward += 1;
    else if (row.status === 'screening') funnel.onHold += 1;
    const queue = homeQueueOf(row.status, row.callStatus);
    if (queue === 'notCalled') funnel.notCalled += 1;
    else if (queue === 'notConnected') funnel.notConnected += 1;
    else if (queue === 'readyForReview' && row.status === 'new') funnel.toReview += 1;
  }
  return funnel;
}

type Noun = { one: string; many: string };
const CANDIDATE: Noun = { one: 'candidate', many: 'candidates' };
const counted = (n: number, noun: Noun) => `${n} ${n === 1 ? noun.one : noun.many}`;

/**
 * Jobs list: who is on the job, as a count and the named parts that wait on you. '' when the
 * funnel is unknown (people not loaded, or no permission to read them): never "No candidates
 * yet" for a job whose people we couldn't see (audit H6). `noun`: the use case's contact words.
 */
export function formatJobPeopleSummary(funnel: JobFunnel | undefined, noun: Noun = CANDIDATE): string {
  if (!funnel) return '';
  if (funnel.total === 0) return `No ${noun.many} yet`;
  const parts = [
    funnel.toReview > 0 ? `${funnel.toReview} ready for review` : '',
    funnel.notCalled > 0 ? `${funnel.notCalled} not called yet` : '',
    funnel.onHold > 0 ? `${funnel.onHold} on hold` : '',
    funnel.movedForward > 0 ? `${funnel.movedForward} moved forward` : '',
  ].filter(Boolean);
  return parts.length ? `${counted(funnel.total, noun)}: ${parts.join(', ')}` : counted(funnel.total, noun);
}


/** People rows fetched at once; with more, the page says so and asks for a search or a job. */
export const PEOPLE_PAGE_SIZE = 500;

export interface HiringPeopleSnapshot {
  jobs: Job[];
  people: HiringPerson[];
  /** True when more people match than were loaded. */
  more: boolean;
}

/**
 * Each job's funnel from the summary: one request however many jobs there are. A job whose
 * people the viewer can't read has none.
 */
async function fetchFunnels(): Promise<Record<string, JobFunnel>> {
  const { jobs } = await loadSummary();
  const funnels: Record<string, JobFunnel> = {};
  for (const entry of jobs ?? []) if (entry.funnel) funnels[entry.jobId] = { notConnected: 0, ...entry.funnel };
  return funnels;
}

/**
 * One job's funnel from the summary: exact however many people it has. undefined: not readable. The summary leaves the sample job out on purpose (it must not count in the workspace's
 * numbers), so its own page counts its one person here.
 */
export async function fetchJobFunnel(jobId: string): Promise<JobFunnel | undefined> {
  const listed = (await fetchFunnels())[jobId];
  if (listed) return listed;
  try {
    if (!(await getJob(jobId)).isSample) return undefined;
    return jobFunnel((await listJobCandidates(jobId)).candidates);
  } catch {
    return undefined;
  }
}

/** The jobs list: every job and its funnel in two requests, whether there is one job or a hundred. */
export async function fetchJobsOverview(): Promise<{ jobs: Job[]; funnels: Record<string, JobFunnel> }> {
  const [{ jobs }, funnels] = await Promise.all([listJobs(), fetchFunnels()]);
  return { jobs, funnels };
}

/**
 * The People page and search: the jobs and the people on the open ones, two requests however many
 * jobs there are. `jobId` narrows to one job.
 */
export async function fetchHiringPeople(q?: string, jobId?: string): Promise<HiringPeopleSnapshot> {
  const [{ jobs }, page] = await Promise.all([
    listJobs(),
    listPeople({ q: q?.trim() || undefined, jobId, limit: PEOPLE_PAGE_SIZE }),
  ]);
  return { jobs, people: page.people, more: page.nextCursor !== null };
}

export const hiringPeopleQueryKey = ['hiring-people'] as const;

/** The Jobs page: jobs and funnels only, a fixed number of requests. */
export function useJobsOverview(enabled = true) {
  return useQuery({
    queryKey: [...hiringPeopleQueryKey, { overview: true }],
    queryFn: fetchJobsOverview,
    enabled,
    staleTime: 30_000,
  });
}

export function useHiringPeople(enabled = true, q = '') {
  const trimmed = q.trim();
  return useQuery({
    queryKey: [...hiringPeopleQueryKey, trimmed],
    queryFn: () => fetchHiringPeople(trimmed || undefined),
    enabled,
    staleTime: 30_000,
  });
}

// --- Home ------------------------------------------------------------------------------------

/** People Home lists per queue, as GET /hiring/summary returns them. `total` is always the true count. */
export const HOME_QUEUE_LIMIT = 8;

export type HomeQueueKey = keyof HiringSummary['queues'];
export type HomeQueue = HiringSummary['queues'][HomeQueueKey];

/** Home in one shape, whichever backend answered. null means this person can't see that number. */
export interface HomeSnapshot {
  /** Agents that aren't archived. */
  agents: number | null;
  /** Jobs in any status. */
  jobs: number;
  openJobs: number;
  /** Where "Add candidates" goes: the first open job, else the first job. */
  firstJobId: string | null;
  candidates: number | null;
  /** Without permission to read candidates, the summary keeps real totals with no items. */
  queues: Record<HomeQueueKey, HomeQueue> | null;
}

/**
 * The one queue a person sits in, checked in the backend's order (MIGRATION_STATUS.md,
 * GET /hiring/summary). null: decided, or a call in progress.
 */
export function homeQueueOf(stage: string, callStatus: string | null | undefined): HomeQueueKey | null {
  if (stage === 'reviewed' || stage === 'declined') return null;
  if (callStatus === 'completed') return 'readyForReview';
  if (callStatus === 'failed') return 'notConnected';
  if (stage === 'screening') return 'onHold';
  return stage === 'new' && (callStatus ?? 'not_called') === 'not_called' ? 'notCalled' : null;
}

export function homeSnapshotFromSummary(summary: HiringSummary): HomeSnapshot {
  const jobs = summary.jobs ?? [];
  const first = jobs.find((job) => job.jobStatus === 'open') ?? jobs[0];
  return {
    agents: summary.counts.agents,
    // Without the job list, open jobs is the count we have.
    jobs: summary.totals?.jobs ?? (summary.jobs ? jobs.length : summary.counts.openJobs),
    openJobs: summary.counts.openJobs,
    firstJobId: first?.jobId ?? null,
    candidates: summary.counts.candidates,
    queues: {
      ...summary.queues,
      readyForReview: { ...summary.queues.readyForReview, items: meetsAllFirst(summary.queues.readyForReview.items) },
    },
  };
}

/** Setup isn't finished: no agent, no job or no candidates yet. A number we can't see doesn't count as missing. */
export function needsSetup(snapshot: HomeSnapshot): boolean {
  return snapshot.agents === 0 || snapshot.jobs === 0 || snapshot.candidates === 0;
}

/** Queue items under their job, jobs in order of first appearance. */
export function groupQueueByJob(items: readonly HiringQueueItem[]) {
  const groups = new Map<string, { jobId: string; jobTitle: string; items: HiringQueueItem[] }>();
  for (const item of items) {
    const group = groups.get(item.jobId) ?? { jobId: item.jobId, jobTitle: item.jobTitle, items: [] };
    group.items.push(item);
    groups.set(item.jobId, group);
  }
  return [...groups.values()];
}

let summaryInFlight: Promise<HiringSummary> | null = null;
/** GET /hiring/summary, shared by whatever asks while one is on its way (Home and the jobs list load together). */
function loadSummary(): Promise<HiringSummary> {
  summaryInFlight ??= getHiringSummary().finally(() => {
    summaryInFlight = null;
  });
  return summaryInFlight;
}

/** Home's numbers: one request, GET /hiring/summary. */
export async function fetchHomeSnapshot(): Promise<HomeSnapshot> {
  return homeSnapshotFromSummary(await loadSummary());
}

/** Invalidate after anything that moves a person between queues (a call placed, a decision). */
export const homeQueryKey = ['home'] as const;

/** Home's numbers for the active workspace. Waits until the profile says the person can read jobs. */
export function useHomeSnapshot(profile: Me | null | undefined) {
  const org = profile?.activeOrganization ?? null;
  const permissions = org?.permissions ?? [];
  return useQuery({
    queryKey: [...homeQueryKey, org?.id ?? null],
    queryFn: fetchHomeSnapshot,
    enabled: permissions.includes('jobs.read'),
    // Coming back to the tab is when a recruiter expects new results.
    refetchOnWindowFocus: true,
  });
}
