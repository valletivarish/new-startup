'use client';

import { CampaignPage } from '@/components/campaigns/campaign-page';
import { ProgressView } from '@/components/campaigns/progress-view';

export default function CampaignProgressPage() {
  return <CampaignPage tab="progress">{(c, can) => <ProgressView c={c} can={can} />}</CampaignPage>;
}
