'use client';

/** One key's last 7 days: requests, errors, the middle answer time and the route it used last (N10). */

import { useQuery } from '@tanstack/react-query';
import { FlaskConical, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Alert } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { getKeyUsage, scopeList, waitWords, type ApiKey } from '@/lib/developers';
import { toUserMessage } from '@/lib/errors';
import { formatWhen } from '@/lib/format';

const dayName = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

export function KeyUsage({ apiKey, onClose }: { apiKey: ApiKey; onClose: () => void }) {
  const usage = useQuery({ queryKey: ['developer', 'key-usage', apiKey.id], queryFn: () => getKeyUsage(apiKey.id) });
  const u = usage.data;
  const peak = Math.max(1, ...(u?.days.map((d) => d.requests) ?? [1]));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {apiKey.name}
            {apiKey.mode === 'test' ? (
              <StatusBadge tone="neutral" icon={FlaskConical}>Practice</StatusBadge>
            ) : (
              <StatusBadge tone="info" icon={Zap}>Live</StatusBadge>
            )}
          </DialogTitle>
          <DialogDescription>
            <code className="font-mono">{apiKey.prefix}…</code> · can do: {scopeList(apiKey.scopes)}. The last 7 days.
          </DialogDescription>
        </DialogHeader>
        {usage.isError ? (
          <Alert kind="error" title="Couldn’t load this key’s use" action={<Button variant="secondary" size="sm" loading={usage.isFetching} onClick={() => void usage.refetch()}>Retry</Button>}>
            {toUserMessage(usage.error).detail}
          </Alert>
        ) : !u ? (
          <div aria-busy="true"><Skeleton className="h-32 w-full" /><span className="sr-only">Loading</span></div>
        ) : (
          <>
            <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Requests" value={String(u.requests)} />
              <Stat label="Errors" value={String(u.errors)} />
              <Stat label="Median wait" value={waitWords(u.medianWaitMs)} />
            </dl>
            <p className="m-0 text-text-2">
              {u.lastRoute ? (
                <>Last used on <code className="font-mono text-[0.8125rem]">{u.lastRoute}</code>{u.lastRequestAt ? `, ${formatWhen(u.lastRequestAt)}` : ''}.</>
              ) : (
                'This key has not been used in the last 7 days.'
              )}
            </p>
            <table className="w-full border-collapse text-left">
              <caption className="sr-only">Requests and errors for each of the last 7 days</caption>
              <thead>
                <tr className="text-meta text-text-3">
                  <th scope="col" className="py-1 pr-3 font-medium">Day</th>
                  <th scope="col" className="py-1 pr-3 font-medium">Requests</th>
                  <th scope="col" className="py-1 text-right font-medium">Errors</th>
                </tr>
              </thead>
              <tbody>
                {u.days.map((d) => (
                  <tr key={d.day} className="border-t border-border">
                    <th scope="row" className="py-2 pr-3 text-left font-normal text-text-2">{dayName(d.day)}</th>
                    <td className="w-1/2 py-2 pr-3">
                      <span className="flex items-center gap-2">
                        <span aria-hidden className="h-2 rounded-pill bg-primary" style={{ width: `${Math.max(d.requests ? 4 : 0, (d.requests / peak) * 100)}%` }} />
                        <span className="tabular-nums">{d.requests}</span>
                      </span>
                    </td>
                    <td className="py-2 text-right tabular-nums">{d.errors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-card-sm border border-border bg-subtle px-4 py-3">
      <dt className="text-meta text-text-2">{label}</dt>
      <dd className="m-0 mt-1 text-[1.5rem] font-semibold leading-none tabular-nums text-text">{value}</dd>
    </div>
  );
}
