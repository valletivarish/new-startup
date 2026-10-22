/**
 * The readiness model on its own: step ordering, done/blocked states, the viewer context,
 * and the open list. No database: steps are plain objects.
 */
import { describe, expect, it } from 'vitest';

import { ApiError } from '../src/errors.js';
import type { JobRow } from '../src/hiring/jobs.service.js';
import {
  runSteps,
  runStepsForJobs,
  setupGap,
  toReadiness,
  type Blocks,
  type ReadinessStep,
  type ViewerContext,
} from '../src/hiring/readiness/readiness.js';
import { createReadinessService } from '../src/hiring/readiness/readiness.service.js';
import { callingNumberStep, NO_CALLING_NUMBER } from '../src/hiring/readiness/steps/calling-number.js';
import { NOT_A_HIRING_ROLE, purposeStep } from '../src/hiring/readiness/steps/purpose.js';
import { descriptionStep } from '../src/hiring/readiness/steps/description.js';

const job = { id: 'j1', description: '', hasJdDocs: false, agentId: null, voiceEngine: 'elevenlabs_agent' } as unknown as JobRow;
const viewer = (...permissions: string[]): ViewerContext => ({
  organizationId: 'o1',
  userId: 'u1',
  permissions: new Set(permissions),
});

function step(
  id: string,
  order: number,
  blocks: Blocks,
  done: boolean,
  extra: Partial<ReadinessStep> = {},
): ReadinessStep {
  return {
    id,
    order,
    title: id,
    blocks,
    action: { label: `Do ${id}`, href: `/jobs/{job}/${id}` },
    check: async () => ({ done }),
    ...extra,
  };
}

const run = async (steps: ReadinessStep[], ctx = viewer()) => toReadiness(await runSteps(job, steps, ctx));

describe('readiness steps', () => {
  it('come back in order, whatever order they were registered in', async () => {
    const r = await run([step('c', 30, null, true), step('a', 10, 'test', true), step('b', 20, 'phone', true)]);
    expect(r.steps.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('with everything done: both kinds of call are allowed and nothing is next', async () => {
    const r = await run([step('a', 10, 'test', true), step('b', 20, 'phone', true)]);
    expect(r).toMatchObject({ canTestCall: true, canCallForReal: true, nextAction: null });
  });

  it('an unfinished test step blocks test calls and real calls', async () => {
    const r = await run([step('a', 10, 'test', false), step('b', 20, 'phone', true)]);
    expect(r).toMatchObject({ canTestCall: false, canCallForReal: false });
  });

  it('an unfinished phone step blocks real calls only', async () => {
    const r = await run([step('a', 10, 'test', true), step('b', 20, 'phone', false)]);
    expect(r).toMatchObject({ canTestCall: true, canCallForReal: false });
  });

  it('an unfinished step that blocks nothing blocks nothing', async () => {
    const r = await run([step('a', 10, 'test', true), step('p', 20, null, false)]);
    expect(r).toMatchObject({ canTestCall: true, canCallForReal: true });
  });

  it('nextAction is the first unfinished step with an action, in order', async () => {
    const r = await run([step('later', 30, null, false), step('first', 10, 'test', false), step('mid', 20, 'test', false)]);
    expect(r.nextAction).toEqual({ label: 'Do first', href: '/jobs/{job}/first' });
  });

  it('the calling number is a blocker line, never the next action', async () => {
    const r = await run([step('desc', 10, 'test', true), step('number', 20, 'phone', false)]);
    expect(r.nextAction).toBeNull();
    expect(r.steps.find((s) => s.id === 'number')).toMatchObject({ done: false, blocks: 'phone' });
  });

  it('a finished step carries no action; an unfinished one does', async () => {
    const r = await run([step('a', 10, 'test', true), step('b', 20, 'test', false)]);
    expect(r.steps[0]).not.toHaveProperty('action');
    expect(r.steps[1]?.action).toEqual({ label: 'Do b', href: '/jobs/{job}/b' });
  });

  it('a step may swap its own action for the state it is in', async () => {
    const reading = step('description', 10, 'test', false, {
      check: async () => ({ done: false, action: { label: 'Wait for the file', href: '/jobs/{job}/setup' } }),
    });
    const r = await run([reading]);
    expect(r.nextAction).toEqual({ label: 'Wait for the file', href: '/jobs/{job}/setup' });
    expect(r.steps[0]?.action?.label).toBe('Wait for the file');
  });

  it('a new step is just another item in the list: no consumer is edited', async () => {
    const base = [step('a', 10, 'test', true)];
    const withNew = [...base, step('email-connected', 15, 'test', false)];
    const r = await run(withNew);
    expect(r.steps.map((s) => s.id)).toEqual(['a', 'email-connected']);
    expect(r.canTestCall).toBe(false);
    expect(r.nextAction?.label).toBe('Do email-connected');
  });
});

describe('the viewer context', () => {
  it('hides a step from a viewer without its permission', async () => {
    const people = step('people', 30, null, false, { anyPermission: ['candidates.read'] });
    expect((await run([people], viewer('jobs.read'))).steps).toEqual([]);
    expect((await run([people], viewer('jobs.read', 'candidates.read'))).steps.map((s) => s.id)).toEqual(['people']);
  });

  it('never runs a hidden step that blocks nothing, so it cannot touch data the viewer may not read', async () => {
    let ran = false;
    const people = step('people', 30, null, false, {
      anyPermission: ['candidates.read'],
      check: async () => {
        ran = true;
        return { done: false };
      },
    });
    await run([people], viewer('jobs.read'));
    expect(ran).toBe(false);
  });

  it('hides a blocking step the viewer may not see, but the gates still count it', async () => {
    const number = step('number', 40, 'phone', false, { anyPermission: ['calls.initiate'] });
    const r = await run([number], viewer('jobs.read'));
    expect(r.steps).toEqual([]);
    expect(r.canCallForReal).toBe(false);
    expect(r.canTestCall).toBe(true);
  });

  it('an any-of permission list shows the step to either permission', async () => {
    const number = callingNumberStep({ isLineConnected: () => false });
    for (const p of ['calls.initiate', 'agents.test']) {
      expect((await run([number], viewer(p))).steps.map((s) => s.id)).toEqual(['calling-number']);
    }
    expect((await run([number], viewer('jobs.read'))).steps).toEqual([]);
  });

  it('hands the viewer context to every check', async () => {
    const seen: ViewerContext[] = [];
    const s = step('a', 10, 'test', true, {
      check: async (_job, ctx) => {
        seen.push(ctx);
        return { done: true };
      },
    });
    const ctx = viewer('jobs.read');
    await run([s], ctx);
    expect(seen).toEqual([ctx]);
  });
});

describe('the description step', () => {
  const files = (ready: number, pending: number) => ({
    docCounts: async (_ctx: ViewerContext, ids: readonly string[]) => new Map(ids.map((id) => [id, { ready, pending }])),
  });
  const check = (j: Partial<JobRow>, jobs = files(0, 0)) =>
    descriptionStep(jobs).check({ ...job, ...j } as JobRow, viewer());

  it('needs 20 characters of saved text, or a file that is ready', async () => {
    expect((await check({ description: 'too short' })).done).toBe(false);
    expect((await check({ description: 'Run the night shift for the warehouse.' })).done).toBe(true);
    expect((await check({ hasJdDocs: true })).done).toBe(true);
    expect((await check({}, files(1, 0))).done).toBe(true);
  });

  it('says when a file is still being read', async () => {
    expect(await check({}, files(0, 1))).toEqual({
      done: false,
      detail: 'Your file is still being read.',
      action: { label: 'Finish setting up the call', href: '/jobs/{job}/setup' },
    });
  });
});

describe('many jobs at once', () => {
  const jobs = Array.from({ length: 30 }, (_, i) => ({ ...job, id: `j${i}` }) as unknown as JobRow);

  it('asks a batching step once for every job, not once per job', async () => {
    let calls = 0;
    const batched = step('people', 10, null, true, {
      checkMany: async (list) => {
        calls += 1;
        return new Map(list.map((j) => [j.id, { done: j.id !== 'j3' }]));
      },
    });
    const out = await runStepsForJobs(jobs, [batched], viewer());
    expect(calls).toBe(1);
    expect(out.size).toBe(30);
    expect(out.get('j3')?.[0]?.done).toBe(false);
    expect(out.get('j4')?.[0]?.done).toBe(true);
  });

  it('a step that only checks one job still works, once per job', async () => {
    let calls = 0;
    const single = step('a', 10, 'test', true, {
      check: async () => {
        calls += 1;
        return { done: true };
      },
    });
    const out = await runStepsForJobs(jobs, [single], viewer());
    expect(calls).toBe(30);
    expect([...out.values()].every((steps) => steps[0]?.done)).toBe(true);
  });

  it('gives each job the same answer as checking it alone', async () => {
    const mixed = [
      step('desc', 10, 'test', true, { checkMany: async (list) => new Map(list.map((j) => [j.id, { done: j.id === 'j0' }])) }),
      step('number', 20, 'phone', false),
    ];
    const many = await runStepsForJobs(jobs.slice(0, 3), mixed, viewer());
    for (const j of jobs.slice(0, 3)) {
      const alone = await runSteps(j, mixed, viewer());
      expect(many.get(j.id)).toEqual(alone);
    }
  });

  it('never runs a hidden step that blocks nothing, for any job', async () => {
    let ran = 0;
    const hidden = step('people', 30, null, false, {
      anyPermission: ['candidates.read'],
      checkMany: async () => {
        ran += 1;
        return new Map();
      },
    });
    await runStepsForJobs(jobs, [hidden], viewer('jobs.read'));
    expect(ran).toBe(0);
  });

  it('setupGap is the first unfinished step that stops a test call', async () => {
    const r = toReadiness(
      await runSteps(job, [step('people', 5, null, false), step('desc', 10, 'test', false), step('number', 20, 'phone', false)], viewer()),
    );
    expect(setupGap(r)).toEqual({ label: 'Do desc', href: '/jobs/{job}/desc' });
    expect(setupGap(toReadiness(await runSteps(job, [step('desc', 10, 'test', true)], viewer())))).toBeNull();
  });
});

describe('the readiness service gate', () => {
  const svc = (steps: ReadinessStep[]) =>
    createReadinessService({ jobs: { get: async () => job }, steps });

  it('refuses real calls with the existing "not connected" message while the number step is unfinished', async () => {
    const steps = [callingNumberStep({ isLineConnected: () => false })];
    const err = await svc(steps).assertCanCallForReal(viewer(), 'j1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'conflict', status: 409, message: NO_CALLING_NUMBER });
  });

  it('lets real calls through once the number is connected', async () => {
    await expect(
      svc([callingNumberStep({ isLineConnected: () => true })]).assertCanCallForReal(viewer(), 'j1'),
    ).resolves.toBeUndefined();
  });

  it('does not stop an Active job over test-call steps: only phone blockers gate real calls', async () => {
    const steps = [step('description', 10, 'test', false), callingNumberStep({ isLineConnected: () => true })];
    await expect(svc(steps).assertCanCallForReal(viewer(), 'j1')).resolves.toBeUndefined();
  });

  it('asks the line about this job\'s voice engine', async () => {
    const engines: (string | null | undefined)[] = [];
    const s = callingNumberStep({
      isLineConnected: (e) => {
        engines.push(e);
        return true;
      },
    });
    await s.check({ ...job, voiceEngine: 'own_loop_google_voice' } as JobRow, viewer());
    expect(engines).toEqual(['own_loop_google_voice']);
  });
});

describe('purpose step', () => {
  const asJob = (purposeCheck: string | null) => ({ ...job, purposeCheck }) as unknown as JobRow;
  const r = async (purposeCheck: string | null) => toReadiness(await runSteps(asJob(purposeCheck), [purposeStep], viewer()));

  it('a flagged job is not ready for real calls and says why', async () => {
    const out = await r('flagged');
    expect(out.canCallForReal).toBe(false);
    expect(out.steps[0]).toMatchObject({ id: 'purpose', done: false, detail: NOT_A_HIRING_ROLE });
  });

  it('an ok or unchecked job passes and the step is not listed', async () => {
    for (const check of ['ok', null]) {
      const out = await r(check);
      expect(out.canCallForReal).toBe(true);
      expect(out.steps).toEqual([]);
    }
  });
});
