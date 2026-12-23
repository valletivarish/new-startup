'use client';

import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { PrepareDownload } from '@/components/shared/prepare-download';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/cn';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { toUserMessage } from '@/lib/errors';
import { campaignKey, getPreview, previewFile, previewPeople, type Campaign } from './api';
import { previewKey } from './campaign-actions';
import { NOBODY, phoneText, when } from './words';

/**
 * "480 of 500 will be called", and each reason the others will not be, with its count. Open a reason to see the people in it,
 * and download them. A snapshot with the time it was worked out; it is worked out again at Start.
 */
export function PreviewCard({ c, can, unsaved }: { c: Campaign; can: (permission: string) => boolean; unsaved: boolean }) {
  const preview = useQuery({ queryKey: previewKey(c.id), queryFn: () => getPreview(c.id), staleTime: 5_000 });
  const [open, setOpen] = useState<string | null>(null);
  if (preview.isError && !preview.data) {
    const m = toUserMessage(preview.error, 'count the people');
    return <ErrorState title={m.title} cause={m.detail} onRetry={() => void preview.refetch()} retrying={preview.isFetching} />;
  }
  const p = preview.data;
  if (!p) return <Skeleton className="h-24 w-full" />;
  const rows = [{ code: 'will_call', label: 'Will be called', count: p.willCall }, ...p.reasons];
  return (
    <div className="grid gap-3" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="m-0 text-md font-semibold text-text">{p.people === 0 ? 'No one in these lists yet' : p.willCall === 0 ? NOBODY : `${p.willCall.toLocaleString('en-IN')} of ${p.people.toLocaleString('en-IN')} will be called`}</p>
        <Button type="button" variant="tertiary" size="sm" loading={preview.isFetching} onClick={() => void preview.refetch()}>
          <RefreshCw aria-hidden strokeWidth={1.5} />
          Count again
        </Button>
      </div>
      <p className="m-0 text-meta text-text-3">
        {`Worked out ${when(p.at)}. `}
        {unsaved ? 'You have unsaved changes. Save them to count with them. ' : ''}It is worked out again when you start.
      </p>
      {p.people > 0 ? (
        <ul role="list" className="m-0 list-none divide-y divide-border rounded-card-sm border border-border p-0">
          {rows.map((r) => (
            <li key={r.code}>
              <button
                type="button"
                aria-expanded={open === r.code}
                disabled={r.count === 0}
                onClick={() => setOpen(open === r.code ? null : r.code)}
                className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2 text-left text-body text-text hover:bg-subtle disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <ChevronRight aria-hidden strokeWidth={1.5} className={cn('size-4 shrink-0 text-text-3 transition-transform duration-fast', open === r.code && 'rotate-90')} />
                  <span className="min-w-0">{r.label}</span>
                </span>
                <span className="shrink-0 tabular-nums text-text-2">{r.count.toLocaleString('en-IN')}</span>
              </button>
              {open === r.code ? <ReasonPeople c={c} code={r.code} can={can} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The people of one reason, fifty at a time. Names need access to Contacts; the server leaves them out otherwise. */
function ReasonPeople({ c, code, can }: { c: Campaign; code: string; can: (permission: string) => boolean }) {
  const list = useInfiniteQuery({
    queryKey: [...campaignKey(c.id), 'preview-people', code],
    queryFn: ({ pageParam }) => previewPeople(c.id, { reason: code, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 5_000,
  });
  const people = list.data?.pages.flatMap((x) => x.items) ?? [];
  return (
    <div className="grid gap-3 border-t border-border bg-subtle px-4 py-3">
      {list.isError ? (
        <p role="alert" className="m-0 text-meta text-status-danger-text">
          We couldn’t load these people. Close this and open it again.
        </p>
      ) : !list.data ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <ul role="list" className="m-0 grid max-h-72 list-none gap-1 overflow-y-auto p-0 text-body text-text">
          {people.map((x, i) => (
            <li key={`${x.contactId}-${i}`} className="flex justify-between gap-3">
              <span className="min-w-0 truncate">{x.name ?? 'Name hidden'}</span>
              <span className="shrink-0 tabular-nums text-text-3">{phoneText(x.phone)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-start gap-3">
        {list.hasNextPage ? (
          <Button type="button" variant="secondary" size="sm" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            Show more
          </Button>
        ) : null}
        {can('contacts.export') ? <PrepareDownload request={previewFile(c.id, code)} label="Download these people" /> : null}
      </div>
    </div>
  );
}
