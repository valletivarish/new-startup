'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { campaignKey, getCampaign } from '@/components/campaigns/api';
import { openTab } from '@/components/campaigns/words';
import { PageMain } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';

/** The opening rule: a draft or a scheduled campaign opens on Set up, any other on Progress. */
export default function CampaignOpening() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const c = useQuery({ queryKey: campaignKey(id), queryFn: () => getCampaign(id), staleTime: 10_000 });
  const settled = c.data !== undefined || c.isError;
  useEffect(() => {
    if (settled) router.replace(`/campaigns/${id}/${c.data ? openTab(c.data) : 'setup'}`);
  }, [settled, c.data, id, router]);
  return (
    <AppShell profile={null}>
      <PageMain>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="mt-6 h-40 w-full" />
      </PageMain>
    </AppShell>
  );
}
