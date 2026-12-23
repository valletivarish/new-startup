import Link from 'next/link';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { StatusBadge, StatusTag } from '@/components/ui/state-tag';
import { PenLine } from 'lucide-react';
import { formatWhen } from '@/lib/format';
import type { AssistantRow } from './assistants-api';
import { DIRECTION_LABEL, openPath, rowNext } from './words';

/** Every assistant as a row, the way jobs are: who it is, how busy it was, the next step, and its state. */
export function AssistantList({ assistants }: { assistants: AssistantRow[] }) {
  return (
    <ListRows
      aria-label="Assistants"
      columns="minmax(0,2fr) minmax(0,1.1fr) minmax(0,1.3fr) auto"
      header={
        <>
          <span>Assistant</span>
          <span>Last 7 days</span>
          <span>Next step</span>
          <span>State</span>
        </>
      }
    >
      {assistants.map((a) => {
        const next = rowNext(a);
        const calls = a.callsLast7Days === 1 ? '1 call' : `${a.callsLast7Days} calls`;
        const last = formatWhen(a.lastCallAt);
        return (
          <ListRow key={a.id}>
            <ListRowPrimary
              title={a.name}
              meta={DIRECTION_LABEL[a.direction]}
              href={openPath(a)}
            />
            <ListCell className="max-md:hidden">{last ? `${calls}, last ${last}` : 'No calls yet'}</ListCell>
            <ListCell className="text-text">
              {next ? (
                <Link
                  href={next.href}
                  className="relative inline-flex min-h-9 items-center whitespace-nowrap font-medium [@media(pointer:coarse)]:min-h-11 text-text underline-offset-4 hover:text-accent hover:underline"
                >
                  {next.label}
                </Link>
              ) : null}
            </ListCell>
            <ListCell kind="tag" className="items-center gap-2">
              <StatusTag domain="agent" value={a.status} />
              {a.hasUnpublishedChanges && a.status !== 'archived' ? (
                <StatusBadge tone="warning" icon={PenLine}>
                  Changes not live yet
                </StatusBadge>
              ) : null}
            </ListCell>
          </ListRow>
        );
      })}
    </ListRows>
  );
}
