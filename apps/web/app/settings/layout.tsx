'use client';

/**
 * Settings (spec 7.11, D2): one real route per part of the company's settings, so each has its own link.
 * The menu is SETTINGS_SECTIONS filtered by what the person may use; a direct URL to a part
 * they can't use shows the "no access" state instead of the page.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, House, Lock } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ZOHO_STATUS_KEY } from '@/components/settings/connected-systems';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Alert } from '@/components/ui/notice';
import { PageHeader, PageMain } from '@/components/ui/page-header';
import { SkeletonCard, useHeldLoading } from '@/components/ui/skeleton';
import { getZohoStatus } from '@/lib/connected-systems';
import { toUserMessage } from '@/lib/errors';
import { useOnline } from '@/lib/use-online';
import { canOpenSources, menuSlugFor, visibleSections } from './sections';
import { useSettings } from './use-settings';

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
  const context = {
    hasOrg,
    can,
    sourcesAvailable: Boolean(zoho.data?.available || zoho.data?.connection),
    // An older answer without the list means every product.
    hasProduct: (id: string) => profile?.activeOrganization?.products?.includes(id) ?? true,
  };
  const sections = visibleSections(context);
  const current = pathname.split('/')[2] ?? '';
  // The hiring-system page has no menu entry: Connections stays open while it is shown.
  const open = menuSlugFor(current);
  // Wait for the status before judging /settings/sources, so a deep link doesn't flash "no access".
  const waitingOnSources = current === 'sources' && hasOrg && can('integrations.read') && zoho.isPending;

  // With no company the app shell shows the no-company screen on every part except Your account.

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
  } else if (sections.some((s) => s.slug === current) || (current === 'sources' && canOpenSources(context))) {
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
        description="Your company has none set up to connect."
      />
    );
  } else if (hasOrg) {
    body = (
      <EmptyState
        icon={<Lock />}
        title="This part of Settings isn’t shared with you"
        description="Ask an admin of your company to give you access."
      />
    );
  }

  const list = (
    <ul className="space-y-0.5">
      {sections.map((s) => (
        <li key={s.slug}>
          <Link
            href={`/settings/${s.slug}`}
            aria-current={s.slug === open ? 'page' : undefined}
            className={cn(
              'flex min-h-11 items-center rounded-input px-3 text-label text-text-2 no-underline transition-colors hover:bg-muted hover:text-text md:min-h-9',
              s.slug === open && 'bg-muted font-medium text-text',
            )}
          >
            {s.label}
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <AppShell profile={profile}>
      <PageMain>
        <PageHeader title="Settings" />
        {profile && !hasOrg ? (
          <Alert
            kind="info"
            title="You’re not in a company yet"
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
            {/* One list. A side menu on wide screens; on a phone it opens from the name of the open part. */}
            <nav aria-label="Settings sections" className="sticky top-6 hidden md:block">
              {list}
            </nav>
            <nav aria-label="Settings sections" className="md:hidden">
              <details key={open} className="group rounded-input border border-border">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-label font-medium text-text">
                  {sections.find((s) => s.slug === open)?.label ?? 'Settings'}
                  <ChevronDown aria-hidden className="size-4 text-text-3 group-open:rotate-180" strokeWidth={1.5} />
                </summary>
                <div className="pb-2">{list}</div>
              </details>
            </nav>
            <div className="min-w-0 pt-4 md:pt-0">{body}</div>
          </div>
        ) : (
          <div className="pt-6">{body}</div>
        )}
      </PageMain>
    </AppShell>
  );
}
