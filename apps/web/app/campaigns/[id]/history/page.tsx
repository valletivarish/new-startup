'use client';

import { CampaignPage } from '@/components/campaigns/campaign-page';
import { HistoryView } from '@/components/campaigns/history-view';

export default function CampaignHistoryPage() {
  return <CampaignPage tab="history">{(c, can) => <HistoryView c={c} can={can} />}</CampaignPage>;
}
