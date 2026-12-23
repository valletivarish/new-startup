'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { RealCallsOff } from '@/components/calling/real-calls-off';
import { Alert } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { campaignKey, getChecks, getEstimate, type Campaign } from './api';
import { checksKey } from './campaign-actions';
import { estimateLines } from './words';

/**
 * "Before you start": the server's checks as a list, each failure with its link, then the estimate. Start (in the header) is off until
 * every check passes.
 */
/** The Set up card that fixes each check that has no page of its own. */
const CARD_OF: Record<string, string> = { assistant: 'who', promotional: 'who', people: 'who', hours: 'when', details: 'needs' };

export function BeforeYouStart({ c, can, onOpen }: { c: Campaign; can: (permission: string) => boolean; onOpen: (card: string) => void }) {
  const checks = useQuery({ queryKey: checksKey(c.id), queryFn: () => getChecks(c.id), staleTime: 5_000 });
  const estimate = useQuery({ queryKey: [...campaignKey(c.id), 'estimate'], queryFn: () => getEstimate(c.id), staleTime: 5_000 });
  const lines = estimate.data ? estimateLines(estimate.data) : null;
  return (
    <section aria-labelledby="before-title" className="rounded-card border border-border bg-canvas p-5">
      <h2 id="before-title" className="m-0 text-title font-semibold text-text">
        Before you start
      </h2>
      {checks.isError ? (
        <p role="alert" className="mb-0 mt-3 text-text-2">
          We couldn’t run the checks. Reload the page.
        </p>
      ) : !checks.data ? (
        <Skeleton className="mt-3 h-24 w-full" />
      ) : (
        <>
          <p className="mb-0 mt-1 text-meta text-text-3">{checks.data.ok ? (can('campaigns.run') ? 'You can start.' : '') : 'Fix what is marked, then you can start.'}</p>
          <ul role="list" className="m-0 mt-4 grid list-none gap-3 p-0">
            {/* A passed "first call" check beside the warning below would be two verdicts on the minutes. */}
            {checks.data.checks.filter((k) => !(k.code === 'minutes' && k.ok && lines?.warning)).map((k) => (
              <li key={k.code} className="flex gap-2.5 text-body">
                {k.ok ? (
                  <CircleCheck aria-hidden strokeWidth={1.75} className="mt-0.5 size-4 shrink-0 text-status-success-text" />
                ) : (
                  <TriangleAlert aria-hidden strokeWidth={1.75} className="mt-0.5 size-4 shrink-0 text-status-danger-text" />
                )}
                <span className="min-w-0 text-text">
                  <span className="sr-only">{k.ok ? 'Passed: ' : 'Needs fixing: '}</span>
                  {k.code === 'line' && !k.ok ? <RealCallsOff /> : k.message}
                  {k.fix && !(k.code === 'line' && !k.ok) ? (
                    <>
                      {' '}
                      {/* A link to this very page would do nothing: open the card that holds the answer instead. */}
                      {k.fix.href === `/campaigns/${c.id}` && CARD_OF[k.code] ? (
                        <button type="button" className="inline p-0 text-accent underline underline-offset-4 hover:decoration-2" onClick={() => onOpen(CARD_OF[k.code]!)}>
                          {k.fix.label}
                        </button>
                      ) : (
                        <Link href={k.fix.href}>{k.fix.label}</Link>
                      )}
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {lines && !lines.lines.length ? null : <h3 className="mb-0 mt-6 text-md font-semibold text-text">What it may use</h3>}
      {estimate.isError ? (
        <p className="mb-0 mt-2 text-text-2">We couldn’t work out the estimate. Reload the page.</p>
      ) : !lines ? (
        <Skeleton className="mt-2 h-14 w-full" />
      ) : (
        <div className="mt-2 grid gap-2">
          {lines.lines.map((l) => (
            <p key={l} className="m-0 text-body text-text-2">
              {l}
            </p>
          ))}
          {lines.warning ? <Alert kind="warning">{lines.warning}</Alert> : null}
        </div>
      )}
    </section>
  );
}
