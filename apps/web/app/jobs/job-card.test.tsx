import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { jobCardNext } from '../../features/readiness/job-card-next';
import type { JobCounts } from '../../features/readiness/next-action';
import type { Job } from '../../lib/api';
import { toPublicId } from '../../lib/public-id';
import { JobCard } from './job-card';

const base: Job = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Warehouse supervisor',
  description: '',
  status: 'draft',
  agentId: null,
  screeningQuestions: [],
  screeningLanguage: 'en',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  hasJdDocs: false,
};
const id = toPublicId(base.id);
const contact = { one: 'person', many: 'people' };
const render = (job: Job, counts: JobCounts, live: boolean) => {
  const next = jobCardNext(job, {
    agents: [{ id: 'a1', status: live ? 'published' : 'draft' }],
    funnel: { ...counts, onHold: 0, movedForward: 0 },
  });
  return renderToStaticMarkup(<JobCard job={job} funnel={undefined} next={next} contact={contact} />);
};

describe('JobCard', () => {
  it('sends a Draft job with no description to Set up', () => {
    const html = render(base, { total: 0, notCalled: 0, notConnected: 0, toReview: 0 }, false);
    expect(html).toContain('Next:');
    expect(html).toContain('Add the job description');
    expect(html).toContain(`href="/jobs/${id}/setup"`);
  });

  it('sends an Active job with undecided answers to Review', () => {
    const job = { ...base, status: 'open', description: 'Run the night shift, 20 people.', agentId: 'a1' };
    const html = render(job, { total: 6, notCalled: 1, notConnected: 0, toReview: 2 }, true);
    expect(html).toContain('Review 2 answers');
    expect(html).toContain(`href="/jobs/${id}/review"`);
  });

  it('the title opens the tab the job opens on, not the redirecting /jobs/<id>', () => {
    const draft = renderToStaticMarkup(<JobCard job={base} funnel={undefined} next={null} contact={contact} />);
    expect(draft).toContain(`href="/jobs/${id}/setup"`);
    const open = renderToStaticMarkup(<JobCard job={{ ...base, status: 'open' }} funnel={undefined} next={null} contact={contact} />);
    expect(open).toContain(`href="/jobs/${id}/people"`);
    expect(open).not.toContain(`href="/jobs/${id}"`);
  });

  it('marks the Sample job, offers a test call and a one-tap delete', () => {
    const sample = { ...base, status: 'open', isSample: true };
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <JobCard job={sample} funnel={undefined} next={null} contact={contact} />
      </QueryClientProvider>,
    );
    expect(html).toContain('>Sample<');
    expect(html).toContain('Next:');
    expect(html).toContain('Hear a test call');
    expect(html).toContain(`href="/jobs/${id}/people"`);
    expect(html).toContain('Delete the sample job');
    expect(html).toContain('One sample person');
  });

  it('a real job has no Sample tag and no delete', () => {
    const html = renderToStaticMarkup(<JobCard job={{ ...base, status: 'open' }} funnel={undefined} next={null} contact={contact} />);
    expect(html).not.toContain('>Sample<');
    expect(html).not.toContain('Delete the sample job');
  });

  it('shows no Next line for a closed job', () => {
    const html = renderToStaticMarkup(<JobCard job={base} funnel={undefined} next={null} contact={contact} />);
    expect(html).not.toContain('Next:');
  });
});
