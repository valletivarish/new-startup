import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { JobReadiness } from '../../lib/api';
import { toPublicId } from '../../lib/public-id';
import { jobReadinessQueryKey, useJobReadiness } from './use-job-readiness';

const JOB = '11111111-1111-4111-8111-111111111111';
const funnel = { total: 4, notCalled: 4, notConnected: 0, toReview: 0, onHold: 0, movedForward: 0 };
const server = (over: Partial<JobReadiness> = {}): JobReadiness => ({
  steps: [],
  nextAction: null,
  canTestCall: true,
  canCallForReal: true,
  ...over,
});

function Probe({ id }: { id: string }) {
  const { next, readiness, counts } = useJobReadiness(id);
  return (
    <p>
      {JSON.stringify({
        next: next?.label ?? null,
        href: next?.href ?? null,
        ready: Boolean(readiness),
        total: counts?.total ?? null,
      })}
    </p>
  );
}

function read(id: string, data: { readiness?: JobReadiness; funnel?: typeof funnel }) {
  const client = new QueryClient();
  if (data.readiness) client.setQueryData(jobReadinessQueryKey(JOB), data.readiness);
  if (data.funnel) client.setQueryData(['job-funnel', JOB], data.funnel);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Probe id={id} />
    </QueryClientProvider>,
  );
  return JSON.parse(html.replace(/<\/?p>/g, '').replace(/&quot;/g, '"')) as Record<string, unknown>;
}

describe('useJobReadiness', () => {
  it('claims nothing while the readiness answer is still loading', () => {
    expect(read(JOB, { funnel })).toMatchObject({ next: null, ready: false, total: 4 });
  });

  it('a server setup gap is the Next action, resolved to the public job id', () => {
    const gap = { label: 'Add the job description', href: '/jobs/{job}/setup' };
    const readiness = server({
      canTestCall: false,
      canCallForReal: false,
      steps: [{ id: 'description', title: 'Job description', done: false, blocks: 'test', action: gap }],
    });
    expect(read(JOB, { readiness, funnel })).toMatchObject({
      next: 'Add the job description',
      href: `/jobs/${toPublicId(JOB)}/setup`,
    });
  });

  it('with setup done, the funnel decides, and real calls being off never says Start calling', () => {
    const readiness = server({
      canCallForReal: false,
      steps: [
        {
          id: 'calling-number',
          title: 'Calling number',
          done: false,
          blocks: 'phone',
          action: { label: 'Set up your calling number', href: '/settings/calling' },
        },
      ],
    });
    expect(read(JOB, { readiness, funnel })).toMatchObject({ next: 'Hear a practice call' });
  });

  it('takes the public id as well as the raw id', () => {
    expect(read(toPublicId(JOB), { readiness: server(), funnel })).toMatchObject({ ready: true, next: 'Start calling' });
  });
});
