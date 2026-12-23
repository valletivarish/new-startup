'use client';

import { AssistantPage } from '@/components/assistants/assistant-page';
import { PeopleView } from '@/components/assistants/people-view';

export default function AssistantPeoplePage() {
  return <AssistantPage tab="people">{(a, can) => <PeopleView a={a} can={can} />}</AssistantPage>;
}
