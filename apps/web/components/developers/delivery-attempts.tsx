'use client';

/** Every try at one delivery: when, the answer code, the start of the reply and any error. Send again from here. */

import { useQuery } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Alert } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { listAttempts, type WebhookDelivery } from '@/lib/developers';
import { toUserMessage } from '@/lib/errors';
import { formatWhen } from '@/lib/format';

export function DeliveryAttempts({
  delivery,
  url,
  canResend,
  resending,
  onResend,
  onClose,
}: {
  delivery: WebhookDelivery;
  url: string;
  canResend: boolean;
  resending: boolean;
  onResend: () => void;
  onClose: () => void;
}) {
  const attempts = useQuery({ queryKey: ['developer', 'attempts', delivery.id, delivery.attempts], queryFn: () => listAttempts(delivery.id) });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[min(40rem,calc(100vw-2rem))] overflow-y-auto">
        <DialogHeader>
          <DialogTitle><span className="font-mono text-[1rem]">{delivery.event}</span></DialogTitle>
          <DialogDescription className="break-all">Sent to {url}</DialogDescription>
        </DialogHeader>
        {attempts.isError ? (
          <Alert kind="error" title="Couldn’t load the attempts" action={<Button variant="secondary" size="sm" loading={attempts.isFetching} onClick={() => void attempts.refetch()}>Retry</Button>}>
            {toUserMessage(attempts.error).detail}
          </Alert>
        ) : !attempts.data ? (
          <div aria-busy="true"><Skeleton className="h-20 w-full" /><span className="sr-only">Loading the attempts</span></div>
        ) : attempts.data.attempts.length === 0 ? (
          <p className="m-0 text-text-2">Not tried yet.</p>
        ) : (
          <ol role="list" className="m-0 list-none divide-y divide-border p-0">
            {attempts.data.attempts.map((a) => (
              <li key={a.attempt} className="grid gap-1 py-3">
                <p className="m-0 flex flex-wrap items-baseline gap-x-3 font-medium text-text">
                  <span>Attempt {a.attempt}</span>
                  <span className="text-meta font-normal tabular-nums text-text-3">{formatWhen(a.at)}</span>
                  <span className="tabular-nums">{a.statusCode !== null ? `Answer ${a.statusCode}` : 'Not answered'}</span>
                </p>
                {a.reply ? <p className="m-0 break-words font-mono text-[0.8125rem] text-text-2">{a.reply}</p> : null}
                {a.error ? <p className="m-0 break-words text-meta text-status-danger-text">{a.error}</p> : null}
              </li>
            ))}
          </ol>
        )}
        {canResend ? (
          <DialogFooter>
            <Button variant="secondary" loading={resending} onClick={onResend}>
              <Send aria-hidden strokeWidth={1.5} />
              Send again
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
