'use client';

import { useQuery } from '@tanstack/react-query';
import { getSweepStatus } from '../costs-api';

const CARD = 'rounded-card border border-border bg-canvas p-5 sm:p-6';

/** When the billing sweep last ran: it starts renewals, bills calls nobody settled and cancels old unpaid orders. */
export function SweepCard() {
  const sweep = useQuery({ queryKey: ['admin-billing-sweep'], queryFn: getSweepStatus, refetchInterval: 60_000 });
  const last = sweep.data?.sweep;
  const late = !last || last.stale || !last.ok;
  return (
    <section className={CARD} aria-labelledby="sweep-h">
      <h2 id="sweep-h" className="m-0 text-title text-text">
        Billing sweep
      </h2>
      {sweep.isError ? (
        <p className="m-0 mt-1 text-body text-text-2">Couldn’t read the last run.</p>
      ) : !sweep.data ? (
        <p className="m-0 mt-1 text-body text-text-2">Loading…</p>
      ) : (
        <>
          <p className={`m-0 mt-1 text-body ${late ? 'font-medium text-status-danger-text' : 'text-text-2'}`} role={late ? 'alert' : undefined}>
            {!last
              ? 'It has not run yet.'
              : last.stale
                ? `It stopped: the last run was ${new Date(last.lastRunAt).toLocaleString('en-IN')}, more than 3 hours ago.`
                : last.ok
                  ? `Last ran ${new Date(last.lastRunAt).toLocaleString('en-IN')}.`
                  : `Last ran ${new Date(last.lastRunAt).toLocaleString('en-IN')} and some companies failed.`}
          </p>
          {last ? (
            <p className="m-0 mt-1 text-body text-text-2">
              {last.callsBilled} unbilled {last.callsBilled === 1 ? 'call' : 'calls'} billed and {last.ordersExpired} unpaid{' '}
              {last.ordersExpired === 1 ? 'order' : 'orders'} cancelled in that run.{last.error ? ` ${last.error}` : ''}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
