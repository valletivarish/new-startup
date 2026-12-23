/**
 * What a key does, counted across every server we run (BRD 05 N9, N10).
 *
 *   hit     one upsert on the key's single rate row, inside the tenant transaction auth already opens for the key,
 *           so it adds one statement and no round trip of its own (N9: 600 requests a minute).
 *   record  each answered request adds to an in-memory total; flush() writes one upsert per key and day, so the cost of
 *           N10 is a few statements every couple of seconds, not one per request.
 *   usage   the key's last 7 days for its page.
 *
 * ponytail: a crash loses up to FLUSH_MS of the usage totals (never the rate counts, which are written per request).
 * Upgrade path: write each request's line to the access log and rebuild the totals from it.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';

export const KEY_RATE_LIMIT = 600;
const FLUSH_MS = 2_000;
const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

/** Upper edge, in ms, of the ten wait buckets; the last one holds everything slower than 5 seconds. */
export const WAIT_EDGES = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, Number.POSITIVE_INFINITY] as const;

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export interface KeyRate {
  limit: number;
  remaining: number;
  /** Seconds until the window of 600 starts again. */
  resetSeconds: number;
  /** True once this request is over the limit. */
  limited: boolean;
}

interface Pending {
  organizationId: string;
  apiKeyId: string;
  day: string;
  requests: number;
  errors: number;
  buckets: number[];
  lastRoute: string;
  lastAt: Date;
}

export interface KeyUsage {
  /** The last 7 days, oldest first, today (Asia/Kolkata) last. */
  days: { day: string; requests: number; errors: number }[];
  requests: number;
  errors: number;
  /** The middle answer time in the 7 days, rounded up to the edge of its bucket (5000 means 5 seconds or more). */
  medianWaitMs: number | null;
  lastRoute: string | null;
  lastRequestAt: string | null;
}

/** The day a moment falls on in India, as YYYY-MM-DD. */
const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export function bucketOf(ms: number): number {
  const i = WAIT_EDGES.findIndex((edge) => ms <= edge);
  return i < 0 ? WAIT_EDGES.length - 1 : i;
}

/** The bucket edge that holds the middle of `buckets`; null when nothing was counted. */
export function medianEdge(buckets: readonly number[]): number | null {
  const total = buckets.reduce((s, n) => s + n, 0);
  if (total === 0) return null;
  let seen = 0;
  for (let i = 0; i < buckets.length; i += 1) {
    seen += buckets[i]!;
    if (seen * 2 >= total) return Number.isFinite(WAIT_EDGES[i]) ? WAIT_EDGES[i]! : 5000;
  }
  return 5000;
}

export function createKeyUse(database: Database, opts: { now?: () => Date; limit?: number } = {}) {
  const now = opts.now ?? (() => new Date());
  const limit = opts.limit ?? KEY_RATE_LIMIT;
  const pending = new Map<string, Pending>();
  let flushing: Promise<void> = Promise.resolve();

  async function writeOne(p: Pending): Promise<void> {
    await withTenantContext(database.db, { organizationId: p.organizationId, userId: SYSTEM_USER }, (tx) =>
      tx.execute(sql`
        insert into api_key_use (api_key_id, organization_id, day, requests, errors, wait_buckets, last_route, last_at)
        values (${p.apiKeyId}, ${p.organizationId}, ${p.day}::date, ${p.requests}, ${p.errors},
                array(select jsonb_array_elements_text(${JSON.stringify(p.buckets)}::jsonb)::int),
                ${p.lastRoute}, ${p.lastAt.toISOString()}::timestamptz)
        on conflict (api_key_id, day) do update set
          requests = api_key_use.requests + excluded.requests,
          errors = api_key_use.errors + excluded.errors,
          wait_buckets = array(select a + b from unnest(api_key_use.wait_buckets, excluded.wait_buckets) as t(a, b)),
          last_route = case when excluded.last_at >= coalesce(api_key_use.last_at, '-infinity') then excluded.last_route else api_key_use.last_route end,
          last_at = greatest(excluded.last_at, api_key_use.last_at)`),
    );
  }

  /** Writes what was counted since the last write. Several calls at once take turns; none is lost. */
  function flush(): Promise<void> {
    flushing = flushing.then(async () => {
      const batch = [...pending.values()];
      pending.clear();
      for (const p of batch) {
        try {
          await writeOne(p);
        } catch {
          // Put it back for the next write, unless a newer total for the key already exists.
          const k = `${p.apiKeyId}:${p.day}`;
          const newer = pending.get(k);
          if (!newer) pending.set(k, p);
          else {
            newer.requests += p.requests;
            newer.errors += p.errors;
            newer.buckets = newer.buckets.map((n, i) => n + (p.buckets[i] ?? 0));
          }
        }
      }
    });
    return flushing;
  }

  const timer = setInterval(() => void flush(), FLUSH_MS);
  timer.unref();

  return {
    limit,

    /** Counts one request of the key in this minute. Call inside the key's tenant transaction; check `limited` after it commits. */
    async hit(tx: Tx, organizationId: string, apiKeyId: string): Promise<KeyRate> {
      const rows = await tx.execute<{ requests: number; reset: number }>(sql`
        insert into api_key_rate (api_key_id, organization_id, window_start, requests)
        values (${apiKeyId}, ${organizationId}, date_trunc('minute', now()), 1)
        on conflict (api_key_id) do update set
          requests = case when api_key_rate.window_start = excluded.window_start then api_key_rate.requests + 1 else 1 end,
          window_start = excluded.window_start
        returning requests, extract(epoch from (window_start + interval '1 minute' - now()))::float as reset`);
      const r = rows[0]!;
      const used = Number(r.requests);
      return { limit, remaining: Math.max(0, limit - used), resetSeconds: Math.max(1, Math.ceil(Number(r.reset))), limited: used > limit };
    },

    /** The 429 a limited key gets: `Retry-After` and `X-RateLimit-*` are set from `details` by the guard. */
    refusal(rate: KeyRate): ApiError {
      return new ApiError('rate_limited', `Too many requests. Try again in ${rate.resetSeconds}s`, undefined, {
        retryAfter: rate.resetSeconds,
        limit: rate.limit,
      });
    },

    /** One answered request of a key. `ms` is how long we took to answer. */
    record(organizationId: string, apiKeyId: string, status: number, ms: number, route: string): void {
      const at = now();
      const day = istDay(at);
      const k = `${apiKeyId}:${day}`;
      let p = pending.get(k);
      if (!p) {
        p = { organizationId, apiKeyId, day, requests: 0, errors: 0, buckets: WAIT_EDGES.map(() => 0), lastRoute: route, lastAt: at };
        pending.set(k, p);
      }
      p.requests += 1;
      if (status >= 400) p.errors += 1;
      p.buckets[bucketOf(ms)]! += 1;
      p.lastRoute = route;
      p.lastAt = at;
    },

    flush,

    async usage(organizationId: string, apiKeyId: string): Promise<KeyUsage> {
      await flush();
      const today = now();
      const days = Array.from({ length: 7 }, (_, i) => istDay(new Date(today.getTime() - (6 - i) * 86_400_000)));
      const rows = await withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, (tx) =>
        tx.execute<{ day: string; requests: number; errors: number; wait_buckets: number[]; last_route: string | null; last_at: string | null }>(sql`
          select day::text as day, requests, errors, wait_buckets, last_route, last_at::text as last_at
          from api_key_use
          where organization_id = ${organizationId} and api_key_id = ${apiKeyId}
            and day between ${days[0]!}::date and ${days[6]!}::date`),
      );
      const buckets = WAIT_EDGES.map(() => 0);
      let last: { route: string | null; at: string | null } = { route: null, at: null };
      for (const r of rows) {
        r.wait_buckets.forEach((n, i) => (buckets[i] = (buckets[i] ?? 0) + n));
        if (r.last_at && (!last.at || new Date(r.last_at) > new Date(last.at))) last = { route: r.last_route, at: r.last_at };
      }
      const byDay = new Map(rows.map((r) => [r.day, r]));
      return {
        days: days.map((day) => ({ day, requests: byDay.get(day)?.requests ?? 0, errors: byDay.get(day)?.errors ?? 0 })),
        requests: rows.reduce((s, r) => s + r.requests, 0),
        errors: rows.reduce((s, r) => s + r.errors, 0),
        medianWaitMs: medianEdge(buckets),
        lastRoute: last.route,
        lastRequestAt: last.at ? new Date(last.at).toISOString() : null,
      };
    },

    /** Writes the last totals when the server stops. */
    async onModuleDestroy(): Promise<void> {
      clearInterval(timer);
      await flush();
    },
  };
}

export type KeyUse = ReturnType<typeof createKeyUse>;
