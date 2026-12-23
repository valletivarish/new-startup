'use client';

import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { SkeletonRows } from '@/components/ui/skeleton';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { toUserMessage } from '@/lib/errors';
import { campaignKey, getHistory, type Campaign } from './api';
import { reasonsText, valueText, when } from './words';

/** History: every change of state and setting, oldest first as the server gives it, with who made it. It cannot be edited. */
export function HistoryView({ c }: { c: Campaign; can: (permission: string) => boolean }) {
  const history = useQuery({ queryKey: [...campaignKey(c.id), 'history'], queryFn: () => getHistory(c.id), staleTime: 5_000 });
  if (history.isError && !history.data) {
    const m = toUserMessage(history.error, 'load the history');
    return <ErrorState title={m.title} cause={m.detail} onRetry={() => void history.refetch()} retrying={history.isFetching} />;
  }
  if (!history.data) return <SkeletonRows rows={4} />;
  if (history.data.items.length === 0) return <EmptyState icon={<History />} title="Nothing yet" description="Every change to this campaign is listed here, with who made it." className="rounded-card border border-border" />;
  return (
    <ListRows
      aria-label="History"
      columns="minmax(0,1.6fr) minmax(0,1fr) minmax(0,1.8fr) minmax(0,1.1fr)"
      header={
        <>
          <span>What happened</span>
          <span>Who</span>
          <span>Change</span>
          <span>When</span>
        </>
      }
    >
      {history.data.items.map((h, i) => (
        <ListRow key={`${h.at}-${i}`}>
          <ListRowPrimary title={h.field && h.field !== 'State' ? `${h.event}: ${h.field}` : h.event} meta={reasonsText(h.reason) ?? undefined} wrapMeta />
          <ListCell>{h.who}</ListCell>
          <ListCell className="text-text">{h.oldValue !== null || h.newValue !== null ? `${valueText(h.field, h.oldValue)} → ${valueText(h.field, h.newValue)}` : ''}</ListCell>
          <ListCell>{when(h.at)}</ListCell>
        </ListRow>
      ))}
    </ListRows>
  );
}
