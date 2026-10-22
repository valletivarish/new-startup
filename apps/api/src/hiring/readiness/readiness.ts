/**
 * One server answer to "can this job call?". Steps are an open list: a new check is one
 * provider file added to the list in app.module.ts, never a branch in here.
 */
import type { JobRow } from '../jobs.service.js';

/** Who is asking. Providers must filter by it: no step may leak data the viewer can't read. */
export interface ViewerContext {
  readonly organizationId: string;
  readonly userId: string;
  readonly permissions: ReadonlySet<string>;
}

/** What an unfinished step stops: test calls (and so real calls), real phone calls only, or nothing. */
export type Blocks = 'test' | 'phone' | null;

export interface ReadinessStep {
  readonly id: string;
  readonly order: number;
  readonly title: string;
  readonly blocks: Blocks;
  /** Viewers with none of these never see this step; a step that blocks is still counted for the gates. */
  readonly anyPermission?: readonly string[];
  /** Where to go to finish it. `{job}` stands for the job's id in the web URL. */
  readonly action?: { readonly label: string; readonly href: string };
  /** Said when real calls are refused because this step is unfinished (phone blockers only). */
  readonly refusal?: string;
  /** A problem line, not a checklist item: listed only while unfinished. */
  readonly hideWhenDone?: boolean;
  /** The dialler refuses this one itself with its own error, so assertCanCallForReal leaves it out. */
  readonly refusedByDialler?: boolean;
  /**
   * `detail` is plain words with counts at most: never a candidate's name or contact.
   * `action` replaces the step's own when this state needs a different next move.
   */
  check(job: JobRow, ctx: ViewerContext): Promise<StepResult>;
}

export interface StepResult {
  done: boolean;
  detail?: string;
  action?: { label: string; href: string };
}

/** Nest multi-provider token: the array of every ReadinessStep. */
export const READINESS_STEPS = Symbol('READINESS_STEPS');

export interface ReadinessStepResult {
  id: string;
  title: string;
  done: boolean;
  blocks: Blocks;
  detail?: string;
  action?: { label: string; href: string };
}

export interface JobReadiness {
  steps: ReadinessStepResult[];
  nextAction: { label: string; href: string } | null;
  canTestCall: boolean;
  canCallForReal: boolean;
}

export interface EvaluatedStep {
  readonly step: ReadinessStep;
  readonly done: boolean;
  readonly detail?: string;
  readonly action?: { readonly label: string; readonly href: string };
  readonly visible: boolean;
}

/** Runs every step the viewer may see, plus every blocking step (the gates see all of them). */
export async function runSteps(
  job: JobRow,
  steps: readonly ReadinessStep[],
  ctx: ViewerContext,
): Promise<EvaluatedStep[]> {
  const ordered = [...steps].sort((a, b) => a.order - b.order);
  const out: EvaluatedStep[] = [];
  for (const step of ordered) {
    const visible = !step.anyPermission || step.anyPermission.some((p) => ctx.permissions.has(p));
    // A step that blocks nothing and is hidden is never run: it must not touch data the viewer can't read.
    if (!visible && step.blocks === null) continue;
    const r = await step.check(job, ctx);
    out.push({
      step,
      visible,
      done: r.done,
      ...(r.detail ? { detail: r.detail } : {}),
      ...(r.action ? { action: r.action } : {}),
    });
  }
  return out;
}

export function toReadiness(evaluated: readonly EvaluatedStep[]): JobReadiness {
  const open = evaluated.filter((e) => !e.done);
  // The calling number is a blocker line, never the Next nag: answers waiting outrank it.
  const actionOf = (e: EvaluatedStep) => e.action ?? e.step.action;
  const next = evaluated.find((e) => e.visible && !e.done && e.step.blocks !== 'phone' && actionOf(e));
  return {
    steps: evaluated
      .filter((e) => e.visible && !(e.done && e.step.hideWhenDone))
      .map((e) => ({
        id: e.step.id,
        title: e.step.title,
        done: e.done,
        blocks: e.step.blocks,
        ...(e.detail ? { detail: e.detail } : {}),
        ...(!e.done && actionOf(e) ? { action: { ...actionOf(e)! } } : {}),
      })),
    nextAction: next ? { ...actionOf(next)! } : null,
    canTestCall: open.every((e) => e.step.blocks !== 'test'),
    canCallForReal: open.every((e) => e.step.blocks === null),
  };
}
