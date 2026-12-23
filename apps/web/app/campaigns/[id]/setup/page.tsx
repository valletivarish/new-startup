'use client';

import { CampaignPage } from '@/components/campaigns/campaign-page';
import { SetupView } from '@/components/campaigns/setup-view';

export default function CampaignSetupPage() {
  return <CampaignPage tab="setup">{(c, can) => <SetupView c={c} can={can} />}</CampaignPage>;
}
