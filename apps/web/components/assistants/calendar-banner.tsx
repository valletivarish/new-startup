'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/notice';
import { CONNECTIONS_KEY, getConnections } from '@/components/connections/api';

/** The calendar's state from Connections, for an assistant that books into it. null while unknown, or without permission. */
export function useCalendarState(use: boolean, can: (p: string) => boolean) {
  const q = useQuery({ queryKey: CONNECTIONS_KEY, queryFn: getConnections, enabled: use && can('integrations.read'), staleTime: 30_000 });
  return q.data?.items.find((c) => c.kind === 'calendar') ?? null;
}

/** "Calendar needs attention. Reconnect it." on the assistant's page and its Set up, when it books into a calendar that is not working. */
export function CalendarBanner({ use, can }: { use: boolean; can: (p: string) => boolean }) {
  const cal = useCalendarState(use, can);
  if (!use || (cal?.status !== 'needs_attention' && cal?.status !== 'not_connected')) return null;
  return (
    <Alert
      kind="warning"
      title={cal.status === 'not_connected' ? 'Calendar is not connected.' : (cal.message ?? 'Calendar needs attention. Reconnect it.')}
      action={
        <Button asChild variant="secondary" size="sm">
          <Link href="/settings/connections">Open Connections</Link>
        </Button>
      }
    >
      Until it is {cal.status === 'not_connected' ? 'connected' : 'reconnected'}, this assistant skips booking and offers to take a message.
    </Alert>
  );
}
