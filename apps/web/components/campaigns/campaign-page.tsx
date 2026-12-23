'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Ban, CircleCheck, CirclePause, Clock, Lock, PenLine } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { Breadcrumb } from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Alert } from '@/components/ui/notice';
import { PageMain } from '@/components/ui/page-header';
import { SkeletonPage, useHeldLoading, useHydrated } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { TAB_LIST, TAB_LIST_FLUSH, TAB_TRIGGER } from '@/components/ui/tabs';
import { toUserMessage } from '@/lib/errors';
import { useMe } from '@/lib/use-me';
import { CampaignActions } from './campaign-actions';
import { campaignKey, getCampaign, type Campaign, type CampaignState } from './api';
import { ago, STATE_WORD, staleText, statusLine } from './words';

export type TabKey = 'progress' | 'people' | 'results' | 'setup' | 'history';
const TABS: { key: TabKey; label: string; need?: string }[] = [
  { key: 'setup', label: 'Set up' },
  { key: 'progress', label: 'Progress' },
  { key: 'people', label: 'Contacts' },
  { key: 'results', label: 'Results', need: 'analytics.read' },
  { key: 'history', label: 'History' },
];

const LIVE: CampaignState[] = ['running', 'scheduled'];
/** Ask again every 4 seconds while the campaign is going, so a call that ends shows within 5 (H11). Not while the tab is hidden. */
export const POLL_MS = 4000;

const BADGE: Record<CampaignState, { tone: 'neutral' | 'info' | 'success' | 'warning'; icon: Parameters<typeof StatusBadge>[0]['icon'] }> = {
  draft: { tone: 'neutral', icon: PenLine },
  scheduled: { tone: 'info', icon: Clock },
  running: { tone: 'success', icon: 'live' },
  paused: { tone: 'warning', icon: CirclePause },
  finished: { tone: 'neutral', icon: CircleCheck },
  cancelled: { tone: 'neutral', icon: Ban },
};
export function StateBadge({ state }: { state: CampaignState }) {
  return (
    <StatusBadge tone={BADGE[state].tone} icon={BADGE[state].icon}>
      {STATE_WORD[state]}
    </StatusBadge>
  );
}

/** A move or a save was refused because someone else changed the campaign first. Set from anywhere inside the page. */
const StaleContext = createContext<(name: string) => void>(() => {});
export const useReportStale = () => useContext(StaleContext);

/** Seconds since a moment, redrawn each second while it is wanted. */
function useSecondsSince(at: number, on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [on]);
  return (now - at) / 1000;
}

function Tabs({ id, current, can }: { id: string; current: TabKey; can: (p: string) => boolean }) {
  return (
    <nav aria-label="Campaign sections">
      <ul role="list" className={cn('m-0 list-none p-0', TAB_LIST, TAB_LIST_FLUSH)}>
        {TABS.filter((t) => !t.need || can(t.need)).map((tab) => {
          const here = tab.key === current;
          return (
            <li key={tab.key} className="shrink-0">
              <Link href={`/campaigns/${id}/${tab.key}`} aria-current={here ? 'page' : undefined} data-state={here ? 'active' : 'inactive'} className={cn(TAB_TRIGGER, 'whitespace-nowrap')}>
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * The campaign's header (name, state, one plain line, the buttons the server allows, tabs), then the tab. It asks again every
 * 4 seconds while the campaign runs or waits to start; when that fails the last numbers stay, with how old they are.
 * Copies AssistantPage.
 */
export function CampaignPage({ tab, children }: { tab: TabKey; children: (c: Campaign, can: (permission: string) => boolean) => ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const permissions = useHydrated() ? me.data?.activeOrganization?.permissions : undefined;
  const can = (p: string) => permissions?.includes(p) ?? false;
  const query = useQuery({
    queryKey: campaignKey(id),
    queryFn: () => getCampaign(id),
    enabled: Boolean(permissions?.includes('campaigns.read')),
    staleTime: 3_000,
    // A paused campaign still has calls finishing, so it asks until none are on the line.
    refetchInterval: (q) => (q.state.data && (LIVE.includes(q.state.data.state) || q.state.data.counts.calling > 0) ? POLL_MS : false),
  });
  const [stale, setStale] = useState<string | null>(null);
  const loading = useHeldLoading(!query.data && query.isPending);
  const c = query.data;
  const behind = query.isError && c !== undefined;
  const seconds = useSecondsSince(query.dataUpdatedAt, behind);

  let body: ReactNode;
  if (me.isError) {
    const m = toUserMessage(me.error, 'load your account');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void me.refetch()} retrying={me.isFetching} />;
  } else if (permissions && !can('campaigns.read')) {
    body = <EmptyState icon={<Lock />} title="You don’t have access to this" description="Ask the owner of your company." />;
  } else if (query.isError && !c) {
    const m = toUserMessage(query.error, 'load this campaign');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  } else if (!c || loading || !permissions) {
    body = <SkeletonPage rows={3} />;
  } else {
    body = (
      <StaleContext.Provider value={setStale}>
        <div className="mb-6">
          <Breadcrumb items={[{ label: 'Campaigns', href: '/campaigns' }, { label: c.name }]} className="mb-2 md:hidden" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="m-0 min-w-0 text-page text-text [overflow-wrap:anywhere]">{c.name}</h1>
            <StateBadge state={c.state} />
          </div>
          <p className="m-0 mt-2 min-h-6 text-body text-text-2">{statusLine(c)}</p>
          <div className="mt-4">
            <CampaignActions c={c} can={can} onStale={setStale} />
          </div>
          <div className="mt-4">
            <Tabs id={id} current={tab} can={can} />
          </div>
        </div>
        {stale ? (
          <Alert
            className="mb-6"
            kind="warning"
            title="Someone else changed this"
            action={
              <Button type="button" variant="secondary" size="sm" onClick={() => void query.refetch().then(() => setStale(null))}>
                Reload
              </Button>
            }
          >
            {staleText(stale)}
          </Alert>
        ) : null}
        {behind ? (
          <Alert
            className="mb-6"
            kind="warning"
            aria-live="off"
            title="Couldn’t refresh"
            action={
              <Button type="button" variant="secondary" size="sm" loading={query.isFetching} onClick={() => void query.refetch()}>
                Refresh
              </Button>
            }
          >
            {`${ago(seconds)}. The numbers below are from then.`}
          </Alert>
        ) : null}
        {children(c, can)}
      </StaleContext.Provider>
    );
  }

  return (
    <AppShell profile={me.data ?? null} breadcrumb={c ? [{ label: 'Campaigns', href: '/campaigns' }, { label: c.name }] : undefined}>
      <PageMain>{body}</PageMain>
    </AppShell>
  );
}
