/**
 * Cursor pagination — the API convention required by the Phase 1 boundary
 * ("pagination, filtering, sorting conventions").
 *
 * Keyset rather than offset: stable under concurrent inserts, and it does not
 * degrade as the audit trail grows. Every paginated ordering carries `id` as
 * a tiebreaker, so rows sharing a timestamp cannot be skipped or repeated.
 *
 * The cursor is an opaque base64url string. It encodes only values the caller
 * already received, and it is never trusted: a malformed or forged cursor is
 * a validation error, and the tenant filter is applied independently of it.
 */

import { z } from 'zod';
import { ApiError } from './errors.js';

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

export const PaginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  cursor: z.string().max(500).optional(),
});

export type PaginationInput = z.infer<typeof PaginationQuery>;

/** A timestamp as Postgres prints one (2026-10-22 18:19:38.8+00) or as JS does (…T…Z). Not 'yesterday', not SQL. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;

/** The pattern alone lets "2026-13-45 25:61:61Z" through; the database would refuse it with a 500. */
function realTimestamp(v: string): boolean {
  const [y, mo, d] = [+v.slice(0, 4), +v.slice(5, 7), +v.slice(8, 10)];
  const day = new Date(Date.UTC(2000, mo - 1, d));
  day.setUTCFullYear(y);
  const hh = +v.slice(11, 13), mm = +v.slice(14, 16), ss = +v.slice(17, 19);
  const tz = /(?:[+-])(\d{2})(?::?(\d{2}))?$/.exec(v);
  return y >= 1 && mo >= 1 && day.getUTCMonth() === mo - 1 && day.getUTCDate() === d && hh < 24 && mm < 60 && ss < 60 && (!tz || (+tz[1]! < 16 && +(tz[2] ?? 0) < 60)) /* Postgres takes zones up to 15:59 */;
}

export interface Cursor {
  readonly createdAt: string;
  readonly id: string;
}

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): Cursor {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    );
    const result = z
      .object({ createdAt: z.string().regex(TIMESTAMP).refine((v) => realTimestamp(v)), id: z.string().uuid() })
      .safeParse(parsed);
    if (!result.success) throw new Error('shape');
    return result.data;
  } catch {
    throw ApiError.validation([
      { field: 'cursor', message: 'Malformed cursor' },
    ]);
  }
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

/**
 * Trims an over-fetched result set (limit + 1) into a page plus the cursor
 * for the next one. Fetching one extra row is how "is there more?" is
 * answered without a second count query.
 */
export function toPage<T extends { created_at: string; id: string }>(
  rows: readonly T[],
  limit: number,
): Page<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeCursor({ createdAt: last.created_at, id: last.id })
        : null,
  };
}
