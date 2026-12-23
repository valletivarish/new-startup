'use client';

/** One imported website: how the read is going, what was read and skipped, when it is read again. */

import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Clock, Globe, Hourglass, RotateCw, Trash2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { messageText, plainServerText, toUserMessage } from '@/lib/errors';
import { formatWhen } from '@/lib/format';
import type { KnowledgeDocument, KnowledgeSource } from '@/lib/api';
import { getWebsite, refreshWebsite, setWebsiteRefresh, type Refresh } from './api';
import { REFRESH_WORDS, websiteStateWords } from './words';

const STATE = {
  pending: { tone: 'neutral', icon: Clock },
  reading: { tone: 'info', icon: Hourglass },
  ready: { tone: 'success', icon: CircleCheck },
  failed: { tone: 'danger', icon: TriangleAlert },
} as const;

export function WebsiteCard({
  source,
  pages,
  canUpdate,
  canRefresh,
  canDelete,
  onRemove,
  onChanged,
}: {
  source: KnowledgeSource;
  pages: (KnowledgeDocument & { url?: string | null })[];
  canUpdate: boolean;
  canRefresh: boolean;
  canDelete: boolean;
  onRemove: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const queryClient = useQueryClient();
  const key = ['knowledge', 'website', source.id];
  // A read starts in the background: keep looking for a little while after asking for one.
  const watchUntil = useRef(0);
  const site = useQuery({
    queryKey: key,
    queryFn: () => getWebsite(source.id),
    // While it is being read, look again every few seconds.
    refetchInterval: (q) => (q.state.data?.status === 'pending' || q.state.data?.status === 'reading' || Date.now() < watchUntil.current ? 2500 : false),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const w = site.data;
  const reading = w?.status === 'pending' || w?.status === 'reading';

  async function refreshNow() {
    setBusy(true);
    setError(null);
    try {
      await refreshWebsite(source.id);
      watchUntil.current = Date.now() + 20_000;
      toast.success('Reading your website again.');
      await queryClient.invalidateQueries({ queryKey: key });
      await onChanged();
    } catch (e) {
      setError(messageText(toUserMessage(e, 'read your website again')));
    } finally {
      setBusy(false);
    }
  }

  async function changeRefresh(next: Refresh) {
    setError(null);
    try {
      await setWebsiteRefresh(source.id, next);
      toast.success(next === 'manual' ? 'It will only be read again when you ask.' : `It will be read again ${REFRESH_WORDS[next].toLowerCase()}.`);
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (e) {
      setError(messageText(toUserMessage(e, 'change how often it is read')));
    }
  }

  const state = w ? STATE[w.status] : null;
  return (
    <section aria-labelledby={`site-${source.id}`} className="rounded-card border border-border bg-canvas p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`site-${source.id}`} className="m-0 flex items-center gap-2 text-title font-semibold text-text">
            <Globe aria-hidden strokeWidth={1.5} className="size-5 shrink-0 text-text-3" />
            <span className="break-words">{source.name}</span>
          </h3>
          {w ? (
            <p className="mb-0 mt-1 break-all text-meta text-text-3">
              {w.url} · {w.scope === 'site' ? 'The whole site' : 'This page only'}
            </p>
          ) : null}
        </div>
        {w && state ? (
          <StatusBadge tone={state.tone} icon={state.icon}>
            {websiteStateWords(w)}
          </StatusBadge>
        ) : null}
      </div>

      <p role="status" className="sr-only">
        {w && reading ? websiteStateWords(w) : ''}
      </p>

      {site.isError ? (
        <Alert
          kind="error"
          className="mt-4"
          title="Couldn’t load this website"
          action={<Button variant="secondary" size="sm" loading={site.isFetching} onClick={() => void site.refetch()}>Retry</Button>}
        >
          {toUserMessage(site.error).detail}
        </Alert>
      ) : !w ? (
        <div aria-busy="true" className="mt-4"><Skeleton className="h-16 w-full" /><span className="sr-only">Loading</span></div>
      ) : (
        <>
          {w.status === 'failed' ? (
            <Alert kind="error" className="mt-4" title="We couldn’t read this website">
              {plainServerText(w.failureReason) ?? 'Check the address, then read it again.'}
            </Alert>
          ) : null}
          {error ? <Alert kind="error" className="mt-4">{error}</Alert> : null}
          <dl className="m-0 mt-4 grid gap-x-8 gap-y-3 text-text-2 sm:grid-cols-3">
            <div>
              <dt className="text-meta text-text-3">Pages read</dt>
              <dd className="m-0 tabular-nums">{w.pagesRead}</dd>
            </div>
            <div>
              <dt className="text-meta text-text-3">Last read</dt>
              <dd className="m-0">{w.lastReadAt ? formatWhen(w.lastReadAt) : 'Not yet'}</dd>
            </div>
            <div>
              <dt className="text-meta text-text-3">Read again</dt>
              <dd className="m-0">{w.refresh === 'manual' ? 'Only when you ask' : w.nextReadAt ? formatWhen(w.nextReadAt) : REFRESH_WORDS[w.refresh]}</dd>
            </div>
          </dl>

          <div className="mt-4 flex flex-wrap items-end gap-3">
            {canUpdate ? (
              <Field label="Read it again" className="w-44">
                <Select value={w.refresh} onChange={(e) => void changeRefresh(e.target.value as Refresh)}>
                  {(Object.keys(REFRESH_WORDS) as Refresh[]).map((r) => (
                    <option key={r} value={r}>{REFRESH_WORDS[r]}</option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {canRefresh ? (
              <Button variant="secondary" loading={busy} disabled={reading} onClick={() => void refreshNow()}>
                <RotateCw aria-hidden strokeWidth={1.5} />
                Refresh now
              </Button>
            ) : null}
            {canDelete ? (
              <Button variant="quiet" onClick={onRemove}>
                <Trash2 aria-hidden strokeWidth={1.5} />
                Remove website
              </Button>
            ) : null}
          </div>

          {w.skipped.length > 0 ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-label font-medium text-text">
                Pages skipped ({w.skipped.length})
              </summary>
              <ul role="list" className="m-0 mt-2 list-none divide-y divide-border p-0">
                {w.skipped.map((s) => (
                  <li key={s.url} className="py-2">
                    <span className="block break-all text-text">{s.url}</span>
                    <span className="block text-meta text-text-3">{plainServerText(s.reason) ?? s.reason}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          {pages.length > 0 ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-label font-medium text-text">Pages read ({pages.length})</summary>
              <ul role="list" className="m-0 mt-2 list-none divide-y divide-border p-0">
                {pages.map((p) => (
                  <li key={p.id} className="py-2">
                    <span className="block break-all text-text">{p.url ?? p.name}</span>
                    <span className="block text-meta text-text-3">
                      {p.status === 'ready' ? 'Ready' : p.status === 'failed' ? 'Couldn’t read it' : 'Processing'}
                      {p.byteSize > 0 ? ` · ${Math.max(1, Math.round(p.byteSize / 1024))} KB` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}
