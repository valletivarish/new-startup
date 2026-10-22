import { ApiError } from '../../errors.js';
import type { JobRow, JobsService } from '../jobs.service.js';
import {
  runSteps,
  runStepsForJobs,
  toReadiness,
  type JobReadiness,
  type ReadinessStep,
  type ViewerContext,
} from './readiness.js';

export interface ReadinessService {
  /** 404 for a job outside the viewer's company. */
  forJob(ctx: ViewerContext, jobId: string): Promise<JobReadiness>;
  /** Many of the viewer's company's jobs at once: one pass per step, not one per job. */
  forJobs(ctx: ViewerContext, jobs: readonly JobRow[]): Promise<Map<string, JobReadiness>>;
  /**
   * Refuses a real phone call while a step that blocks phone calls is unfinished (409, the
   * existing "not connected" message). Description and call setup are not re-checked here:
   * an Active job that already calls keeps calling. They gate test calls and activation.
   */
  assertCanCallForReal(ctx: ViewerContext, jobId: string): Promise<void>;
}

export function createReadinessService(deps: {
  jobs: Pick<JobsService, 'get'>;
  steps: readonly ReadinessStep[];
}): ReadinessService {
  return {
    async forJob(ctx, jobId) {
      const job = await deps.jobs.get(ctx, jobId);
      return toReadiness(await runSteps(job, deps.steps, ctx));
    },
    async forJobs(ctx, jobs) {
      const evaluated = await runStepsForJobs(jobs, deps.steps, ctx);
      return new Map([...evaluated].map(([id, steps]) => [id, toReadiness(steps)]));
    },
    async assertCanCallForReal(ctx, jobId) {
      const job = await deps.jobs.get(ctx, jobId);
      const phoneOnly = deps.steps.filter((s) => s.blocks === 'phone' && !s.refusedByDialler);
      const undone = (await runSteps(job, phoneOnly, ctx)).find((e) => !e.done);
      if (undone) throw ApiError.conflict(undone.step.refusal ?? 'This job cannot place phone calls yet.');
    },
  };
}
