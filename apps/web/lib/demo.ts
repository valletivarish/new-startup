/** The live demo on the home page: one press, no form, and the three public routes behind it. */

import { call } from './api';
import type { CallFit } from './api';

/** The job HRVoice made up on the call, from what the visitor named. */
export interface DemoJob {
  company: string;
  title: string;
  city: string;
  facts: { label: string; text: string }[];
}

export type DemoResult =
  | { state: 'talking' | 'writing' | 'failed'; job: DemoJob | null }
  | {
      state: 'ready';
      job: DemoJob | null;
      summary: string | null;
      fit: CallFit | null;
      answers: { question: string; answer: string | null }[];
      turns: { role: 'assistant' | 'person'; message: string; at: number | null }[];
    };

export const demoStatus = () => call<{ open: boolean; message: string | null }>('/backend/public/demo');
export const startDemo = () =>
  call<{ id: string; streamUrl: string }>('/backend/public/demo', {
    method: 'POST',
    body: '{}',
    signal: AbortSignal.timeout(15_000), // a server that never answers must not hold the page
  });
export const demoResult = (id: string) => call<DemoResult>(`/backend/public/demo/${id}`);
