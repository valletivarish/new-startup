import type { StageCounts } from '@/components/analytics/charts';
import type { Job, VoiceSession } from '@/lib/api';
import type { UsagePeriod } from '@/lib/usage';

/*
  Example data for the empty Reports page, so a new workspace sees what a month of calls looks
  like. Shown only inside ExamplePreview, labelled as an example; never mixed with real data.
*/

const JOBS = [
  { id: 'example-job-1', title: 'Customer support executive' },
  { id: 'example-job-2', title: 'Inside sales associate' },
  { id: 'example-job-3', title: 'Delivery partner' },
];

const STAGES: Record<string, StageCounts> = {
  'example-job-1': { all: 42, new: 9, screening: 14, reviewed: 15, declined: 4 },
  'example-job-2': { all: 27, new: 6, screening: 8, reviewed: 10, declined: 3 },
  'example-job-3': { all: 18, new: 5, screening: 6, reviewed: 5, declined: 2 },
};

// Calls per day for 30 days, a weekday rhythm; the pattern repeats if the month is longer.
const PER_DAY = [6, 8, 5, 9, 7, 0, 0, 7, 10, 8, 6, 9, 0, 0, 5, 8, 11, 7, 9, 0, 0, 6, 9, 8, 10, 7, 0, 0, 8, 6];
const FAILURES = ['no_answer', 'busy', 'no_answer', 'line_not_connected'];

export function exampleAnalytics(period: UsagePeriod, now = new Date()) {
  const end = Math.min(period.end.getTime(), now.getTime());
  const sessions: VoiceSession[] = [];
  let n = 0;
  for (let day = 0; period.start.getTime() + day * 86_400_000 < end; day += 1) {
    const count = PER_DAY[day % PER_DAY.length]!;
    for (let i = 0; i < count; i += 1, n += 1) {
      const startedAt = new Date(period.start.getTime() + day * 86_400_000 + (4 + i) * 3_600_000).toISOString();
      const failed = n % 4 === 3;
      sessions.push({
        id: `example-call-${n}`,
        status: failed ? 'failed' : 'ended',
        failureReason: failed ? FAILURES[n % FAILURES.length] : null,
        durationSeconds: failed ? 0 : 150 + ((n * 37) % 240),
        startedAt,
        jobId: JOBS[n % JOBS.length]!.id,
      } as VoiceSession);
    }
  }
  const jobs = JOBS.map(
    (j) => ({ ...j, status: 'open', screeningQuestions: [], createdAt: period.start.toISOString() }) as unknown as Job,
  );
  return { sessions, jobs, stages: STAGES };
}
