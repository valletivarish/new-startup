'use client';

import { AssistantPage } from '@/components/assistants/assistant-page';
import { SetupView } from '@/components/assistants/setup-view';

export default function AssistantSetupPage() {
  return <AssistantPage tab="setup">{(a, can) => <SetupView a={a} can={can} />}</AssistantPage>;
}
