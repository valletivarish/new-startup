'use client';

import { AssistantPage } from '@/components/assistants/assistant-page';
import { ResultsView } from '@/components/assistants/results-view';

export default function AssistantResultsPage() {
  return <AssistantPage tab="results">{(a, can) => <ResultsView a={a} can={can} />}</AssistantPage>;
}
