import type { ReadinessStep } from '../readiness.js';

export const NOT_A_HIRING_ROLE =
  "This job doesn't look like a hiring role, so HRVoice won't call candidates for it. Edit the job or contact support.";

/** A job the purpose check flagged (hiring/job-purpose.ts) can't place real calls, so it is never "Ready". */
export const purposeStep: ReadinessStep = {
  id: 'purpose',
  order: 5,
  title: 'Hiring role',
  blocks: 'phone',
  hideWhenDone: true,
  action: { label: 'Edit the job', href: '/jobs/{job}/setup' },
  // The dialler refuses a flagged job with the 403 job_purpose error.
  refusedByDialler: true,
  async check(job) {
    return job.purposeCheck === 'flagged' ? { done: false, detail: NOT_A_HIRING_ROLE } : { done: true };
  },
};
