/**
 * The billing sweep leaves a row in billing_sweeps each time it runs. The admin screen shows the last
 * one and /health reads it, so a sweep that stopped (the API process down, a crash on every run) is
 * seen instead of quietly leaving calls unbilled and renewals unstarted.
 */

import { sql, withoutTenantContext, type Database } from '@platform/db';

/** A sweep runs hourly; three hours without one is a fault. */
export const STALE_AFTER_MS = 3 * 3_600_000;

export interface SweepStatus {
  lastRunAt: string;
  ok: boolean;
  callsBilled: number;
  ordersExpired: number;
  error: string | null;
  /** The last run is older than three hours. */
  stale: boolean;
}

export async function readSweepStatus(database: Database, now = new Date()): Promise<SweepStatus | null> {
  const rows = await withoutTenantContext(database.db, (tx) =>
    tx.execute<{ finished_at: string; ok: boolean; calls_billed: number; orders_expired: number; error: string | null }>(sql`
      select finished_at::text, ok, calls_billed, orders_expired, error from billing_sweeps order by finished_at desc limit 1
    `),
  );
  const r = rows[0];
  if (!r) return null;
  const at = new Date(r.finished_at);
  return {
    lastRunAt: at.toISOString(),
    ok: r.ok,
    callsBilled: r.calls_billed,
    ordersExpired: r.orders_expired,
    error: r.error,
    stale: now.getTime() - at.getTime() > STALE_AFTER_MS,
  };
}
