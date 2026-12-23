'use client';

import { AssistantPage } from '@/components/assistants/assistant-page';
import { PracticeView } from '@/components/assistants/practice-view';

export default function AssistantPracticePage() {
  return <AssistantPage tab="practice">{(a, can) => <PracticeView a={a} can={can} />}</AssistantPage>;
}
