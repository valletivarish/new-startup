import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Api from './api';
import {
  ApiClientError,
  getHiringSummary,
  listJobs,
  listPeople,
  type HiringQueueItem,
  type HiringSummary,
  type Job,
  type PersonListRow,
} from './api';
import {
  fetchHiringPeople,
  fetchJobsOverview,
  fetchHomeSnapshot,
  formatJobPeopleSummary,
  groupQueueByJob,
  homeQueueOf,
  jobFunnel,
  homeSnapshotFromSummary,
  needsSetup,
  type HomeSnapshot,
  type JobFunnel,
} from './hiring-people';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  getHiringSummary: vi.fn(),
  listJobs: vi.fn(),
  listPeople: vi.fn(),
}));

const job = (id: string, status = 'open'): Job => ({
  id,
  title: `Job ${id}`,
  description: '',
  status,
  agentId: null,
  screeningQuestions: [],
  screeningLanguage: 'en',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  hasJdDocs: true,
});

const row = (id: string, status: string, callStatus: PersonListRow['callStatus'] = 'not_called') => ({ id, status, callStatus });

const person = (id: string, jobId = 'a'): PersonListRow => ({
  candidateId: id,
  fullName: `Person ${id}`,
  jobId,
  jobTitle: `Job ${jobId}`,
  status: 'new',
  callStatus: 'not_called',
  failureReason: null,
  source: 'manual',
});

const failure = (status: number) => new ApiClientError(status, { code: 'http_error', message: '' });

const empty: JobFunnel = { total: 0, notCalled: 0, notConnected: 0, toReview: 0, onHold: 0, movedForward: 0 };

describe('jobFunnel', () => {
  it('sorts people by Home’s rules: called and undecided is to review, never "not called"', () => {
    expect(
      jobFunnel([
        row('1', 'new'),
        row('2', 'new', 'completed'),
        row('3', 'new', 'failed'),
        row('4', 'screening', 'completed'),
        row('5', 'reviewed', 'completed'),
        row('6', 'declined'),
      ]),
    ).toEqual({ total: 6, notCalled: 1, notConnected: 1, toReview: 1, onHold: 1, movedForward: 1 });
  });
});

describe('formatJobPeopleSummary', () => {
  it('leads with a named total, then the parts that wait on you, skipping zeros', () => {
    expect(formatJobPeopleSummary({ ...empty, total: 1, notCalled: 1 })).toBe('1 candidate: 1 not called yet');
    expect(formatJobPeopleSummary({ total: 6, notCalled: 2, notConnected: 0, toReview: 1, onHold: 1, movedForward: 1 })).toBe(
      '6 candidates: 1 ready for review, 2 not called yet, 1 on hold, 1 moved forward',
    );
    expect(formatJobPeopleSummary({ ...empty, total: 2 })).toBe('2 candidates');
    expect(formatJobPeopleSummary(empty)).toBe('No candidates yet');
    expect(formatJobPeopleSummary(empty, { one: 'applicant', many: 'applicants' })).toBe('No applicants yet');
  });
});

describe('unknown funnels (audit H6)', () => {
  it('claims nothing about a job whose people did not load', () => {
    expect(formatJobPeopleSummary(undefined)).toBe('');
  });
});

describe('homeQueueOf', () => {
  it('follows the backend order: review, then didn’t connect, then on hold, then not called', () => {
    expect(homeQueueOf('screening', 'completed')).toBe('readyForReview');
    expect(homeQueueOf('new', 'failed')).toBe('notConnected');
    expect(homeQueueOf('screening', 'not_called')).toBe('onHold');
    expect(homeQueueOf('new', 'not_called')).toBe('notCalled');
    expect(homeQueueOf('new', undefined)).toBe('notCalled');
  });

  it('leaves out decided people and calls in progress', () => {
    expect(homeQueueOf('reviewed', 'completed')).toBeNull();
    expect(homeQueueOf('declined', 'failed')).toBeNull();
    expect(homeQueueOf('new', 'calling')).toBeNull();
  });
});

const summary = (extra: object = {}): HiringSummary => {
  const queue = { total: 0, items: [] };
  return {
    counts: { agents: 1, openJobs: 2, candidates: 7 },
    queues: { readyForReview: queue, notConnected: queue, notCalled: queue, onHold: queue },
    ...extra,
  };
};

describe('homeSnapshotFromSummary', () => {
  it('reads every job and the first open one from the per-job list', () => {
    const snapshot = homeSnapshotFromSummary({
      ...summary(),
      jobs: [
        { jobId: 'd', jobStatus: 'draft' },
        { jobId: 'o', jobStatus: 'open' },
      ],
      totals: { jobs: 3 },
    } as HiringSummary);
    expect(snapshot).toMatchObject({ agents: 1, jobs: 3, openJobs: 2, firstJobId: 'o', candidates: 7 });
  });

  it('falls back to open jobs when the summary has no job list', () => {
    expect(homeSnapshotFromSummary(summary())).toMatchObject({ jobs: 2, firstJobId: null });
  });
});

describe('needsSetup', () => {
  const ready: HomeSnapshot = { agents: 1, jobs: 1, openJobs: 1, firstJobId: 'a', candidates: 1, queues: null };
  it('asks for setup while a job or a candidate is missing, never for an agent', () => {
    expect(needsSetup(ready)).toBe(false);
    expect(needsSetup({ ...ready, agents: 0 })).toBe(false);
    expect(needsSetup({ ...ready, jobs: 0 })).toBe(true);
    expect(needsSetup({ ...ready, candidates: 0 })).toBe(true);
  });
  it('does not treat a number it can’t see as missing', () => {
    expect(needsSetup({ ...ready, agents: null, candidates: null })).toBe(false);
  });
});

describe('groupQueueByJob', () => {
  it('keeps jobs in order of first appearance', () => {
    const item = (jobId: string, candidateId: string) =>
      ({ jobId, jobTitle: `Job ${jobId}`, candidateId, fullName: candidateId }) as HiringQueueItem;
    const groups = groupQueueByJob([item('b', '1'), item('a', '2'), item('b', '3')]);
    expect(groups.map((g) => [g.jobId, g.items.map((i) => i.candidateId)])).toEqual([
      ['b', ['1', '3']],
      ['a', ['2']],
    ]);
  });
});

describe('fetchHomeSnapshot', () => {
  beforeEach(() => vi.resetAllMocks());

  it('is one request: the summary', async () => {
    vi.mocked(getHiringSummary).mockResolvedValue(summary());
    await expect(fetchHomeSnapshot()).resolves.toMatchObject({ candidates: 7 });
    expect(listJobs).not.toHaveBeenCalled();
  });

  it('fails loudly instead of showing zeros (audit H6)', async () => {
    vi.mocked(getHiringSummary).mockRejectedValue(failure(500));
    await expect(fetchHomeSnapshot()).rejects.toBeInstanceOf(ApiClientError);
    expect(listJobs).not.toHaveBeenCalled();
  });
});

const funnelOf = (total: number): JobFunnel => ({ ...empty, total, notCalled: total });
const summaryOfJobs = (n: number): HiringSummary =>
  summary({
    jobs: Array.from({ length: n }, (_, i) => ({
      jobId: `j${i}`,
      jobTitle: `Job ${i}`,
      jobStatus: 'open',
      funnel: i % 2 ? null : funnelOf(i + 1),
    })),
    totals: { jobs: n },
  });
const jobsOf = (n: number) => Array.from({ length: n }, (_, i) => job(`j${i}`));

describe('fetchHiringPeople: a fixed number of requests', () => {
  beforeEach(() => vi.resetAllMocks());

  it.each([1, 30])('makes 2 requests for %i jobs and none per job', async (n) => {
    vi.mocked(listJobs).mockResolvedValue({ jobs: jobsOf(n) });
    vi.mocked(listPeople).mockResolvedValue({ people: [person('1'), person('2', 'j1')], nextCursor: null });
    const { jobs, people, more } = await fetchHiringPeople();
    expect(jobs).toHaveLength(n);
    expect(people).toHaveLength(2);
    expect(more).toBe(false);
    expect(listJobs).toHaveBeenCalledTimes(1);
    expect(listPeople).toHaveBeenCalledTimes(1);
    expect(getHiringSummary).not.toHaveBeenCalled();
  });

  it('passes the search and job to the server and says when there are more people than it loaded', async () => {
    vi.mocked(listJobs).mockResolvedValue({ jobs: jobsOf(1) });
    vi.mocked(listPeople).mockResolvedValue({ people: [person('1')], nextCursor: 'next' });
    const { more } = await fetchHiringPeople(' ada ', 'j0');
    expect(listPeople).toHaveBeenCalledWith({ q: 'ada', jobId: 'j0', limit: 500 });
    expect(more).toBe(true);
  });

  it('fails the load when the people fail to load (audit H6)', async () => {
    vi.mocked(listJobs).mockResolvedValue({ jobs: jobsOf(1) });
    vi.mocked(listPeople).mockRejectedValue(failure(500));
    await expect(fetchHiringPeople()).rejects.toBeInstanceOf(ApiClientError);
  });
});

describe('fetchJobsOverview: a fixed number of requests (audit H8)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.each([1, 30])('makes 2 requests for %i jobs and none per job', async (n) => {
    vi.mocked(getHiringSummary).mockResolvedValue(summaryOfJobs(n));
    vi.mocked(listJobs).mockResolvedValue({ jobs: jobsOf(n) });
    const { jobs, funnels } = await fetchJobsOverview();
    expect(jobs).toHaveLength(n);
    expect(listJobs).toHaveBeenCalledTimes(1);
    expect(getHiringSummary).toHaveBeenCalledTimes(1);
    expect(listPeople).not.toHaveBeenCalled();
    // Jobs whose people can't be read have no funnel (null in the summary).
    expect(Object.keys(funnels)).toHaveLength(Math.ceil(n / 2));
    expect(funnels['j0']).toEqual(funnelOf(1));
  });

  it('shares one summary request with Home when both load together', async () => {
    vi.mocked(getHiringSummary).mockResolvedValue(summaryOfJobs(3));
    vi.mocked(listJobs).mockResolvedValue({ jobs: jobsOf(3) });
    await Promise.all([fetchJobsOverview(), fetchHomeSnapshot()]);
    expect(getHiringSummary).toHaveBeenCalledTimes(1);
  });

  it('fails on a real error rather than guessing', async () => {
    vi.mocked(getHiringSummary).mockRejectedValue(failure(500));
    vi.mocked(listJobs).mockResolvedValue({ jobs: jobsOf(1) });
    await expect(fetchJobsOverview()).rejects.toBeInstanceOf(ApiClientError);
  });
});
