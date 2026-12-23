'use client';

import { CampaignPage } from '@/components/campaigns/campaign-page';
import { CampaignResults } from '@/components/campaigns/results-view';

export default function CampaignResultsPage() {
  return <CampaignPage tab="results">{(campaign, can) => <CampaignResults campaign={campaign} can={can} />}</CampaignPage>;
}
