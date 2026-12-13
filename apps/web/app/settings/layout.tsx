'use client';

/**
 * Settings (spec 7.11, D2): one real route per part of the workspace, so each has its own link.
 * The menu is SETTINGS_SECTIONS filtered by what the person may use; a direct URL to a part
 * they can't use shows the "no access" state instead of the page.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { House, Lock } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ZOHO_STATUS_KEY } from '@/components/settings/connected-systems';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Alert } from '@/components/ui/notice';
import { PageHeader, PageMain } from '@/components/ui/page-header';
import { SkeletonCard, useHeldLoading } from '@/components/ui/skeleton';
import { TAB_LIST, TAB_LIST_FLUSH, TAB_TRIGGER } from '@/components/ui/tabs';
import { getZohoStatus } from '@/lib/connected-systems';
import { toUserMessage } from '@/lib/errors';
import { useOnline } from '@/lib/use-online';
import { visibleSections } from './sections';
import { useSettings } from './use-settings';

const GROUPS = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'you', label: 'You' },
] as const;

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const { me, profile, hasOrg, can } = useSettings();
  const pathname = usePathname();
  const online = useOnline();
  const loading = useHeldLoading(me.isPending);
  // Sources exists only when a hiring system can be connected on this server (or one already is).
  const zoho = useQuery({
    queryKey: ZOHO_STATUS_KEY,
    queryFn: getZohoStatus,
    enabled: hasOrg && can('integrations.read'),
  });
  const sections = visibleSections({
    hasOrg,
    can,
    sourcesAvailable: Boolean(zoho.data?.available || zoho.data?.connection),
  });
  const current = pathname.split('/')[2] ?? '';
  // On a phone the tab row scrolls sideways; bring the open part into view (e.g. after a reload).
  const tabsRef = useRef<HTMLElement>(null);
  const hasTabs = Boolean(profile);
  useEffect(() => {
    const nav = tabsRef.current;
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !tab) return;
    // Just far enough to show it, not centred: centring cut the first tab in half on a phone.
    const n = nav.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    if (t.left < n.left) nav.scrollLeft -= n.left - t.left + 16;
    else if (t.right > n.right) nav.scrollLeft += t.right - n.right + 16;
  }, [current, hasTabs, sections.length]);
  // Wait for the status before judging /settings/sources, so a deep link doesn't flash "no access".
  const waitingOnSources = current === 'sources' && hasOrg && can('integrations.read') && zoho.isPending;

  // With no workspace the app shell shows the no-workspace screen on every part except Your account.

  let body: ReactNode = null;
  if (me.isError) {
    if (!online) body = <ErrorState variant="offline" onRetry={() => void me.refetch()} retrying={me.isFetching} />;
    else {
      const m = toUserMessage(me.error, 'load your settings');
      body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void me.refetch()} retrying={me.isFetching} />;
    }
  } else if (!profile || loading || waitingOnSources || current === '') {
    // Bare /settings is redirected to Company (next.config); never judge it "not shared".
    body = <SkeletonCard />;
  } else if (current === 'sources' && hasOrg && can('integrations.read') && zoho.isError && !zoho.data) {
    // The status request failed: that is not "no access". Say so, and let them retry.
    if (!online) body = <ErrorState variant="offline" onRetry={() => void zoho.refetch()} retrying={zoho.isFetching} />;
    else {
      const m = toUserMessage(zoho.error, 'load your connected systems');
      body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void zoho.refetch()} retrying={zoho.isFetching} />;
    }
  } else if (sections.some((s) => s.slug === current)) {
    body = children;
  } else if (current === 'sources' && hasOrg && can('integrations.read') && zoho.isError) {
    // A failed status check is not "no access": say what happened and let them retry.
    const m = toUserMessage(zoho.error, 'load your connected systems');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void zoho.refetch()} retrying={zoho.isFetching} />;
  } else if (current === 'sources' && hasOrg && can('integrations.read')) {
    body = (
      <EmptyState
        icon={<Lock />}
        title="No hiring system to connect here"
        description="This workspace has none set up to connect."
      />
    );
  } else if (hasOrg) {
    body = (
      <EmptyState
        icon={<Lock />}
        title="This part of Settings isn’t shared with you"
        description="Ask a workspace admin to give you access."
      />
    );
  }

  return (
    <AppShell profile={profile}>
      <PageMain>
        <PageHeader
          title="Settings"
          accent="for your workspace"
        />
        {profile && !hasOrg ? (
          <Alert
            kind="info"
            title="You’re not in a workspace yet"
            action={
              <Button asChild variant="secondary" size="sm">
                <Link href="/jobs">
                  <House aria-hidden strokeWidth={1.5} />
                  Join or create one
                </Link>
              </Button>
            }
          >
            Join one you’ve been invited to, or create your own. Your account settings are below.
          </Alert>
        ) : null}
        {profile ? (
          <div className="md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:items-start md:gap-10">
            {/* Wide screens: a side menu in two groups, the pattern most work apps use for settings. */}
            <nav aria-label="Settings sections" className="sticky top-6 hidden space-y-6 md:block">
              {GROUPS.map((g) => {
                const items = sections.filter((s) => s.group === g.id);
                if (!items.length) return null;
                return (
                  <div key={g.id}>
                    <p className="mb-2 px-3 text-caption font-medium text-text-3">{g.label}</p>
                    <ul className="space-y-0.5">
                      {items.map((s) => (
                        <li key={s.slug}>
                          <Link
                            href={`/settings/${s.slug}`}
                            aria-current={s.slug === current ? 'page' : undefined}
                            className={cn(
                              'flex min-h-9 items-center rounded-input px-3 text-label text-text-2 no-underline transition-colors hover:bg-muted hover:text-text',
                              s.slug === current && 'bg-muted font-medium text-text',
                            )}
                          >
                            {s.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </nav>
            {/* Phones: one row that scrolls sideways. */}
            <nav ref={tabsRef} aria-label="Settings sections" className={cn(TAB_LIST, TAB_LIST_FLUSH, 'mb-2 md:hidden')}>
              {sections.map((s) => (
                <Link
                  key={s.slug}
                  href={`/settings/${s.slug}`}
                  className={TAB_TRIGGER}
                  data-state={s.slug === current ? 'active' : 'inactive'}
                  aria-current={s.slug === current ? 'page' : undefined}
                >
                  {s.label}
                </Link>
              ))}
            </nav>
            <div className="min-w-0 pt-6 md:pt-0">{body}</div>
          </div>
        ) : (
          <div className="pt-6">{body}</div>
        )}
      </PageMain>
    </AppShell>
  );
}
