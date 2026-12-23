'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Lock, Megaphone, Plus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { CampaignList } from '@/components/campaigns/campaign-list';
import { listCampaigns, type CampaignState } from '@/components/campaigns/api';
import { NewCampaignDialog } from '@/components/campaigns/new-campaign-dialog';
import { STATE_WORD, STATES } from '@/components/campaigns/words';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader, PageMain } from '@/components/ui/page-header';
import { Segmented } from '@/components/ui/segmented';
import { SkeletonPage, SkeletonRows, useHeldLoading, useHydrated } from '@/components/ui/skeleton';
import { toUserMessage } from '@/lib/errors';
import { useMe } from '@/lib/use-me';

/*
  Campaigns: every campaign of the company as a row, newest first, with a filter by state. A company with none sees the
  one sentence and the one button. ?new=<list id> (from a list's "Start a campaign") opens the dialog with that list ticked.
*/

export default function CampaignsPage() {
  return (
    // useSearchParams needs a Suspense boundary.
    <Suspense
      fallback={
        <AppShell profile={null}>
          <PageMain>
            <SkeletonPage rows={4} />
          </PageMain>
        </AppShell>
      }
    >
      <CampaignsInner />
    </Suspense>
  );
}

function CampaignsInner() {
  const router = useRouter();
  const params = useSearchParams();
  const me = useMe();
  // Not before hydration is done: the server drew no buttons yet.
  const permissions = useHydrated() ? me.data?.activeOrganization?.permissions : undefined;
  const can = (p: string) => permissions?.includes(p) ?? false;
  const canRead = can('campaigns.read');
  const canCreate = can('campaigns.create');
  const [state, setState] = useState<CampaignState | 'all'>('all');
  const [creating, setCreating] = useState(() => params.get('new') !== null);
  const [listId] = useState(() => params.get('new') || null);
  // From Contacts, "Call these people": how many were picked.
  const [picked] = useState(() => Number(params.get('picked')) || null);

  const list = useInfiniteQuery({
    queryKey: ['campaigns', { state }],
    queryFn: ({ pageParam }) => listCampaigns({ ...(state === 'all' ? {} : { state }), cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: canRead,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const empty = state === 'all' && list.data !== undefined && items.length === 0;
  const loading = useHeldLoading(me.isPending || (list.isPending && list.fetchStatus !== 'idle'));

  const create = canCreate ? (
    <Button type="button" onClick={() => setCreating(true)}>
      <Plus aria-hidden strokeWidth={1.5} />
      Create a campaign
    </Button>
  ) : undefined;

  let body;
  if (me.isError) {
    const m = toUserMessage(me.error, 'load your account');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void me.refetch()} retrying={me.isFetching} />;
  } else if (loading) {
    body = <SkeletonRows rows={4} />;
  } else if (!canRead) {
    body = <EmptyState icon={<Lock />} title="You don’t have access to this" description="Ask the owner of your company." />;
  } else if (list.isError && !list.data) {
    const m = toUserMessage(list.error, 'load campaigns');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  } else if (empty) {
    body = (
      <EmptyState
        icon={<Megaphone />}
        title="No campaigns yet"
        description="A campaign calls everyone on a list, for example every customer with an order today."
        action={create}
        className="rounded-card border border-border"
      />
    );
  } else if (list.data) {
    body = items.length ? (
      <>
        <CampaignList campaigns={items} />
        {list.hasNextPage ? (
          <div className="flex justify-center">
            <Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              Show more
            </Button>
          </div>
        ) : null}
      </>
    ) : (
      <EmptyState icon={<Megaphone />} title={`No ${STATE_WORD[state as CampaignState].toLowerCase()} campaigns`} description="Choose All to see every campaign." className="rounded-card border border-border" />
    );
  }

  return (
    <AppShell profile={me.data ?? null}>
      <PageMain>
        <PageHeader title="Campaigns" description="A campaign calls everyone on a list." actions={canRead && !empty ? create : undefined} />
        {canRead && list.data && !empty ? (
          <Segmented
            label="Show campaigns"
            collapseBelow="md"
            options={[{ value: 'all', label: 'All' }, ...STATES.map((s) => ({ value: s, label: STATE_WORD[s] }))]}
            value={state}
            onValueChange={(v) => setState(v as CampaignState | 'all')}
          />
        ) : null}
        {body}
        {canCreate ? (
          <NewCampaignDialog
            open={creating}
            onOpenChange={(o) => {
              setCreating(o);
              if (!o && params.get('new') !== null) router.replace('/campaigns');
            }}
            listId={listId}
            picked={picked}
          />
        ) : null}
      </PageMain>
    </AppShell>
  );
}
