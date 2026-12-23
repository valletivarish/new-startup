/**
 * What the new /v1 routes (assistants, people, campaigns, calls) share: who is asking, paging, and the practice rule.
 *
 * A practice key (nx_test_) sees and makes only practice things; a live key sees none of them (BRD 05 N11).
 * What a practice key makes is listed in api_practice_objects (ids only), so no existing table changes and the
 * screens keep showing everything the workspace has. Every read of one of these objects goes through `inRealm`.
 */

import { sql, type withTenantContext } from '@platform/db';
import { z } from 'zod';

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { ApiError } from '../errors.js';
import { decodeCursor, encodeCursor } from '../pagination.js';

export type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export type PracticeKind = 'agent' | 'contact' | 'list' | 'campaign';

export interface V1Actor {
  organizationId: string;
  userId: string;
  apiKeyId: string | null;
  /** The key is a practice key: fake line, no cost, practice objects only. */
  practice: boolean;
  has(permission: string): boolean;
}

export function v1Actor(req: RequestWithAuth): V1Actor {
  const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
  const perms = ctx.organization.permissions as ReadonlySet<string>;
  return {
    organizationId: ctx.organization.organizationId,
    userId: ctx.userId,
    apiKeyId: ctx.apiKey?.id ?? null,
    practice: ctx.apiKey?.mode === 'test',
    has: (p) => perms.has(p),
  };
}

/** A query value: text without a NUL byte, which the database cannot store or compare. */
const noNul = (v: string) => !v.includes('\0');
export const queryText = (max: number) => z.string().max(max).refine(noNul, 'Remove the null character.');

/** `limit` 1 to 100 (default 20) and an opaque `cursor`, the same on every list. */
export const V1Page = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(500).optional(),
});

export const pageAfter = (cursor: string | undefined) => (cursor ? decodeCursor(cursor) : null);

/** Trims limit + 1 rows into a page; `created` is the row's created_at text as the database prints it (never cut to milliseconds: rows of one batch share a time). */
export function pageOf<T extends { id: string }>(rows: readonly T[], limit: number, created: (row: T) => string) {
  const more = rows.length > limit;
  const shown = more ? rows.slice(0, limit) : rows;
  const last = shown[shown.length - 1];
  return { items: shown, nextCursor: more && last ? encodeCursor({ createdAt: created(last), id: last.id }) : null };
}

/** SQL that is true for the objects this key may see: practice ones for a practice key, all the others for a live key. */
export function inRealm(kind: PracticeKind, practice: boolean, idColumn: string) {
  const made = sql`exists (select 1 from api_practice_objects po where po.kind = ${kind} and po.object_id = ${sql.raw(idColumn)})`;
  return practice ? made : sql`not ${made}`;
}

export async function markPractice(tx: Tx, organizationId: string, kind: PracticeKind, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.execute(sql`
    insert into api_practice_objects (organization_id, kind, object_id)
    select ${organizationId}::uuid, ${kind}, x::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) x
    on conflict do nothing`);
}

/** Which of `ids` (rows of `table`, one workspace) are in this key's realm. */
export async function idsInRealm(tx: Tx, a: Pick<V1Actor, 'organizationId' | 'practice'>, kind: PracticeKind, table: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await tx.execute<{ id: string }>(sql`
    select t.id from ${sql.raw(table)} t
    where t.organization_id = ${a.organizationId} and t.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid[])
      and ${inRealm(kind, a.practice, 't.id')}`);
  return new Set(rows.map((r) => r.id));
}

/** A foreign id, a missing one and one from the other realm look the same (BRD 05 section 5). */
export async function assertInRealm(tx: Tx, a: V1Actor, kind: PracticeKind, table: string, id: string, what: string): Promise<void> {
  if (!(await idsInRealm(tx, a, kind, table, [id])).has(id)) throw ApiError.notFound(what);
}

export const iso = (v: unknown): string | null => (v == null ? null : new Date(String(v)).toISOString());

/**
 * The app's own refusals, in the codes the public API documents: a failed check list is `validation_failed`, a change
 * made under us is `conflict`. Everything else passes through unchanged.
 */
export function publicError(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  switch (error.code) {
    case 'publish_blocked':
    case 'checks_failed':
      return new ApiError('validation_failed', error.message, error.fields, error.details);
    case 'stale_revision':
    case 'count_changed':
      return new ApiError('conflict', error.message, undefined, { ...error.details, reason: error.code });
    default:
      return error;
  }
}

export async function withPublicErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw publicError(error);
  }
}
