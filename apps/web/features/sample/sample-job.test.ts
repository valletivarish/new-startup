import { describe, expect, it } from 'vitest';
import type { Job } from '../../lib/api';
import { toPublicId } from '../../lib/public-id';
import { forReports, sampleNextAction } from './sample-job';

const job = (over: Partial<Job>): Job => ({
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Real role',
  description: '',
  status: 'open',
  agentId: null,
  screeningQuestions: [],
  screeningLanguage: 'en',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  hasJdDocs: false,
  ...over,
});

describe('the Sample job in the web app', () => {
  it('its Next line says "Hear a practice call" and opens People, where the sample person is', () => {
    const sample = job({ isSample: true });
    expect(sampleNextAction(sample)).toEqual({
      label: 'Hear a practice call',
      href: `/jobs/${toPublicId(sample.id)}/people`,
      tab: 'people',
    });
  });

  it('Reports leave the Sample job out and keep every other job', () => {
    const jobs = [job({ id: 'a', isSample: true }), job({ id: 'b' }), job({ id: 'c', isSample: false })];
    expect(forReports(jobs).map((j) => j.id)).toEqual(['b', 'c']);
  });
});
