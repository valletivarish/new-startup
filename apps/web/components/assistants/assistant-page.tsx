'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { PenLine } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { Breadcrumb } from '@/components/ui/breadcrumb';
import { cn } from '@/components/ui/cn';
import { ErrorState } from '@/components/ui/error-state';
import { PageMain } from '@/components/ui/page-header';
import { SkeletonPage, useHeldLoading } from '@/components/ui/skeleton';
import { StatusBadge, StatusTag } from '@/components/ui/state-tag';
import { TAB_LIST, TAB_LIST_FLUSH, TAB_TRIGGER } from '@/components/ui/tabs';
import { toUserMessage } from '@/lib/errors';
import { useMe } from '@/lib/use-me';
import { CalendarBanner } from './calendar-banner';
import { getAssistant, type AssistantDetail } from './assistants-api';
import { DIRECTION_LABEL, NOT_RINGING } from './words';

export type TabKey = 'setup' | 'practice' | 'people' | 'results';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'setup', label: 'Set up' },
  { key: 'practice', label: 'Practice' },
  { key: 'people', label: 'Contacts' },
  { key: 'results', label: 'Results' },
];

export const assistantKey = (id: string) => ['assistant', id] as const;

/** Links, not a tablist: each tab is its own page. Copies JobTabs. */
function AssistantTabs({ id, current }: { id: string; current: TabKey }) {
  return (
    <nav aria-label="Assistant sections">
      <ul role="list" className={cn('m-0 list-none p-0', TAB_LIST, TAB_LIST_FLUSH)}>
        {TABS.map((tab) => {
          const here = tab.key === current;
          return (
            <li key={tab.key} className="shrink-0">
              <Link
                href={`/assistants/${id}/${tab.key}`}
                aria-current={here ? 'page' : undefined}
                data-state={here ? 'active' : 'inactive'}
                className={cn(TAB_TRIGGER, 'whitespace-nowrap')}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Whether calls from this assistant may ring people. Sales and marketing calls stay closed until the legal decision. */
export const rings = (a: AssistantDetail) => (a.published?.configuration ?? a.draft?.configuration)?.callPurpose !== 'promotional';

/**
 * The assistant's header (name, state, tabs), then the tab. "Changes not live yet" is always shown when what is
 * saved differs from what is live. Copies JobPageHeader.
 */
export function AssistantPage({ tab, children }: { tab: TabKey; children: (a: AssistantDetail, can: (permission: string) => boolean) => ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const query = useQuery({ queryKey: assistantKey(id), queryFn: () => getAssistant(id), staleTime: 10_000 });
  const permissions = me.data?.activeOrganization?.permissions;
  const can = (p: string) => permissions?.includes(p) ?? false;
  const loading = useHeldLoading(!query.data && query.isPending);
  const a = query.data;

  let body: ReactNode;
  if (query.isError && !a) {
    const m = toUserMessage(query.error, 'load this assistant');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  } else if (!a || loading || !permissions) {
    body = <SkeletonPage rows={3} />;
  } else {
    body = (
      <>
        <div className="mb-6">
          <Breadcrumb items={[{ label: 'Assistants', href: '/assistants' }, { label: a.name }]} className="mb-2 md:hidden" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="m-0 min-w-0 text-page text-text [overflow-wrap:anywhere]">{a.name}</h1>
            <StatusTag domain="agent" value={a.status} />
            {a.hasUnpublishedChanges && a.status !== 'archived' ? (
              <StatusBadge tone="warning" icon={PenLine}>
                Changes not live yet
              </StatusBadge>
            ) : null}
          </div>
          <p className="m-0 mt-2 min-h-6 text-body text-text-2">
            {DIRECTION_LABEL[a.direction]}
            {a.publishedVersion ? '. It is live.' : '. Not live yet.'}
            {!rings(a) ? ` ${NOT_RINGING}` : ''}
          </p>
          <div className="mt-4">
            <AssistantTabs id={id} current={tab} />
          </div>
        </div>
        {tab !== 'setup' ? <div className="mb-6"><CalendarBanner use={Boolean((a.published?.configuration ?? a.draft?.configuration)?.calendar)} can={can} /></div> : null}
        {children(a, can)}
      </>
    );
  }

  return (
    <AppShell profile={me.data ?? null} breadcrumb={a ? [{ label: 'Assistants', href: '/assistants' }, { label: a.name }] : undefined}>
      <PageMain>{body}</PageMain>
    </AppShell>
  );
}
