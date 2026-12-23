'use client';

import { CampaignPage } from '@/components/campaigns/campaign-page';
import { PeopleView } from '@/components/campaigns/people-view';

export default function CampaignPeoplePage() {
  return <CampaignPage tab="people">{(c, can) => <PeopleView c={c} can={can} />}</CampaignPage>;
}
