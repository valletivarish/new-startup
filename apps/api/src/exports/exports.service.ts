/**
 * Files people download (G13, K13, H14): contacts, calls, or one campaign's attempts.
 *
 * A small one is made while the person waits. A large one is made by a queue job in batches of a few hundred rows,
 * each written as its own part in object storage, so nothing holds the whole file in memory and a part that is
 * written twice is the same part. The row in data_exports is the only record: it is safe to run the job twice or
 * after a restart (the last one to start owns the parts; the others clean up after themselves), and the file goes
 * 24 hours after it was asked for, or at once when a person is erased.
 *
 * What is in the file depends on what the person who asked may see (phone, transcripts, recording links). It is only
 * given to someone who may see the same.
 */

import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';
import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import type { Permission } from '@platform/permissions';
import type { ObjectStorage } from '@platform/providers';

import type { AuditService } from '../audit/audit.service.js';
import { ContactFilter } from '../contacts/contact-filter.js';
import { ApiError } from '../errors.js';
import { parse } from '../validate.js';
import { callsSource, CallsFilter, toCallFilter } from './calls-source.js';
import { contactsSource, type ContactsRequest } from './contacts-source.js';
import { line, uniqueHeaders, type Holds, type Source, type Tx } from './source.js';

export const EXPORT_QUEUE = 'exports.prepare';
export const KEEP_HOURS = 24;
/** At most this many rows are made while the person waits; more go to the queue. */
const INLINE_ROWS = 500;
/** Rows in one part, and in one database read. */
const BATCH = 500;
const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const CSV = 'text/csv; charset=utf-8';

export type Actor = { organizationId: string; userId: string };
export type Can = (permission: Permission) => boolean;

export interface ExportJob {
  organizationId: string;
  userId: string;
  exportId: string;
}

const Uuid = z.string().uuid();
export const ExportBody = z
  .object({
    kind: z.enum(['contacts', 'calls', 'campaign']),
    ids: z.array(Uuid).min(1).max(5000).optional(),
    listId: Uuid.optional(),
    filter: z.record(z.string(), z.unknown()).optional(),
    campaignId: Uuid.optional(),
    transcripts: z.boolean().optional(),
    recordings: z.boolean().optional(),
  })
  .strict();
export type ExportBody = z.infer<typeof ExportBody>;

/** What is kept on the row: the request as understood, and what the file holds. */
interface Stored {
  contacts?: ContactsRequest;
  calls?: CallsFilter;
  holds: Holds;
  /** How many parts the file is in; set when it is ready. */
  parts?: number;
}

export interface ExportView {
  id: string;
  kind: 'contacts' | 'calls' | 'campaign';
  status: 'preparing' | 'ready' | 'failed';
  rows: number | null;
  fileName: string;
  createdAt: string;
  expiresAt: string;
  /** What is in the file, so the screen can say what was left out for this role. */
  includes: { phone: boolean; transcripts: boolean; recordings: boolean };
  error: string | null;
}

type Row = {
  id: string; kind: ExportView['kind']; status: ExportView['status']; request: Stored; file_name: string; rows: number | null;
  object_key: string | null; created_by_user_id: string | null; created_at: string; expires_at: string;
};

const PERMISSIONS: Record<ExportView['kind'], Permission[]> = {
  contacts: ['contacts.export', 'contacts.read'],
  calls: ['candidates.export', 'calls.read'],
  campaign: ['contacts.export', 'calls.read', 'campaigns.read'],
};
const EVENT: Record<ExportView['kind'], string> = { contacts: 'contacts.exported', calls: 'calls.exported', campaign: 'campaigns.exported' };

const holdsOf = (can: Can, ticked: { transcripts?: boolean | undefined; recordings?: boolean | undefined }): Holds => ({
  phone: can('candidates.read_pii'),
  people: can('contacts.read') || can('candidates.read'),
  transcripts: ticked.transcripts === true && can('calls.read_transcript'),
  recordings: ticked.recordings === true && can('calls.read_recording'),
});

/** What the person may do with this file: the export right for its kind, and a right for everything it holds. */
function mayHave(can: Can, kind: ExportView['kind'], holds: Holds): boolean {
  return (
    PERMISSIONS[kind].every(can) &&
    (!holds.phone || can('candidates.read_pii')) &&
    (!holds.transcripts || can('calls.read_transcript')) &&
    (!holds.recordings || can('calls.read_recording'))
  );
}

const view = (r: Row): ExportView => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  rows: r.rows,
  fileName: r.file_name,
  createdAt: new Date(r.created_at).toISOString(),
  expiresAt: new Date(r.expires_at).toISOString(),
  includes: { phone: r.request.holds.phone, transcripts: r.request.holds.transcripts, recordings: r.request.holds.recordings },
  error: r.status === 'failed' ? 'We could not prepare this file. Ask for it again.' : null,
});

/** The filter as the activity log keeps it: no names, numbers or search words. */
function filterForLog(s: Stored): string {
  const c = s.contacts;
  if (c && 'ids' in c) return JSON.stringify({ selected: c.ids.length });
  if (c && 'listId' in c) return JSON.stringify({ listId: c.listId });
  if (c) return JSON.stringify({ ...c.filter, ...(c.filter.q ? { q: '[search]' } : {}), ...(c.filter.fields ? { fields: Object.keys(c.filter.fields) } : {}) });
  return JSON.stringify({ ...s.calls, ...(s.calls?.q ? { q: '[search]' } : {}) });
}

const partKey = (prefix: string, n: number) => `${prefix}/${String(n).padStart(6, '0')}.csv`;

const fileNameOf = (kind: ExportView['kind']) => `${kind === 'campaign' ? 'campaign-results' : kind}-${new Date().toISOString().slice(0, 10)}.csv`;

export interface ExportsDeps {
  database: Database;
  /** The store recordings use: a bucket in production, local disk in development. */
  storage: ObjectStorage;
  audit: AuditService;
  /** Where the screens' API lives, for recording links. */
  apiUrl: string;
  /** Null (tests, no queue): every file is made while the person waits. */
  boss: PgBoss | null;
}

export function createExports(deps: ExportsDeps) {
  const tenant = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(deps.database.db, { organizationId: a.organizationId, userId: a.userId }, fn);

  /** Deletes parts one after another until one is missing: the count is not needed, so a crashed job leaves nothing behind. */
  async function deleteParts(org: string, prefix: string | null): Promise<void> {
    if (!prefix) return;
    for (let n = 0; n < 1_000_000 && (await deps.storage.exists(org, partKey(prefix, n))); n += 1) {
      await deps.storage.delete(org, partKey(prefix, n));
    }
  }

  async function sourceOf(tx: Tx, org: string, kind: ExportView['kind'], s: Stored): Promise<Source> {
    if (kind === 'contacts') return contactsSource(tx, org, s.contacts!, s.holds, deps.apiUrl);
    return callsSource(tx, org, s.calls ?? {}, s.holds, deps.apiUrl, kind === 'campaign');
  }

  async function load(a: Actor, id: string): Promise<Row | null> {
    if (!Uuid.safeParse(id).success) return null;
    const rows = await tenant(a, (tx) =>
      tx.execute<Row>(sql`
        select id, kind, status, request, file_name, rows, object_key, created_by_user_id, created_at::text, expires_at::text
        from data_exports where id = ${id} and organization_id = ${a.organizationId}`),
    );
    return rows[0] ?? null;
  }

  /** Makes the file. Does nothing for a request that is not waiting any more, so a second run is harmless. */
  async function run(job: ExportJob): Promise<void> {
    const actor: Actor = { organizationId: job.organizationId, userId: job.userId };
    const org = actor.organizationId;
    const row = await load(actor, job.exportId);
    if (!row || row.status !== 'preparing') return;
    const prefix = `exports/${row.id}/${randomUUID()}`;
    // Whoever starts last owns the parts: an earlier run's parts go, and that run finds out at the end and tidies up.
    await deleteParts(org, row.object_key);
    await tenant(actor, (tx) =>
      tx.execute(sql`update data_exports set object_key = ${prefix} where id = ${row.id} and organization_id = ${org} and status = 'preparing'`),
    );

    const source = await tenant(actor, (tx) => sourceOf(tx, org, row.kind, row.request));
    // First pass, without the big text: which answer columns there are. A question that was asked in any call is a column.
    const labels: string[] = [];
    const seen = new Set<string>();
    for (let after: string | null = null; ; ) {
      const recs = await tenant(actor, (tx) => source.fetch(tx, after, BATCH, true));
      for (const r of recs) for (const label of Object.keys(r.answers)) if (!seen.has(label)) {
          seen.add(label);
          labels.push(label);
        }
      if (recs.length < BATCH) break;
      after = recs[recs.length - 1]!.cursor;
    }
    const header = uniqueHeaders([...source.headHeaders, ...labels, ...source.tailHeaders]);

    let rows = 0;
    let parts = 0;
    for (let after: string | null = null; ; ) {
      const recs = await tenant(actor, (tx) => source.fetch(tx, after, BATCH, false));
      if (recs.length === 0 && parts > 0) break;
      // The byte-order mark lets Excel read Hindi and other scripts as UTF-8.
      const text = `${parts === 0 ? `\uFEFF${line(header)}` : ''}${recs.map((r) => line([...r.head, ...labels.map((l) => r.answers[l] ?? ''), ...r.tail])).join('')}`;
      await deps.storage.put({ organizationId: org, key: partKey(prefix, parts), contentType: CSV, body: Buffer.from(text, 'utf8') });
      rows += recs.length;
      parts += 1;
      if (recs.length < BATCH) break;
      after = recs[recs.length - 1]!.cursor;
    }

    const won = await tenant(actor, (tx) =>
      tx.execute(sql`
        update data_exports set status = 'ready', rows = ${rows}, request = request || ${JSON.stringify({ parts })}::jsonb
        where id = ${row.id} and organization_id = ${org} and status = 'preparing' and object_key = ${prefix}
        returning id`),
    );
    if (won.length === 0) {
      // Another run owns the file, or the request was removed (a person was erased) while this ran.
      await deleteParts(org, prefix);
      return;
    }
    await deps.audit.record({
      organizationId: org,
      actorUserId: row.created_by_user_id,
      eventType: EVENT[row.kind],
      resourceType: 'data_export',
      resourceId: row.id,
      metadata: {
        filter: filterForLog(row.request),
        rows,
        transcripts: row.request.holds.transcripts,
        recordings: row.request.holds.recordings,
      },
    });
  }

  function enqueue(job: ExportJob): Promise<unknown> {
    return deps.boss!.send(EXPORT_QUEUE, job as unknown as object, { singletonKey: job.exportId, retryLimit: 5, retryDelay: 15, retryBackoff: true, expireInSeconds: 3600 });
  }

  /** The queue's handler. A job that keeps failing marks the file failed so the screen can say so. */
  async function work(job: ExportJob, retryCount: number, retryLimit: number): Promise<void> {
    try {
      await run(job);
    } catch (err) {
      if (retryCount < retryLimit) throw err;
      const actor = { organizationId: job.organizationId, userId: job.userId };
      const row = await load(actor, job.exportId);
      await deleteParts(job.organizationId, row?.object_key ?? null).catch(() => undefined);
      await tenant(actor, (tx) =>
        tx.execute(sql`update data_exports set status = 'failed' where id = ${job.exportId} and organization_id = ${job.organizationId} and status = 'preparing'`),
      );
    }
  }

  async function get(actor: Actor, can: Can, id: string): Promise<ExportView | null> {
    const row = await load(actor, id);
    // Someone who may not have what is in it is told the same as for a file that is not there.
    if (!row || !mayHave(can, row.kind, row.request.holds)) return null;
    if (new Date(row.expires_at) <= new Date()) throw ApiError.gone('This file has expired. Ask for it again.');
    return view(row);
  }

  return {
    async start(actor: Actor, can: Can, body: ExportBody): Promise<ExportView> {
      if (!PERMISSIONS[body.kind].every(can)) throw ApiError.forbidden('Your role cannot download this.');
      const stored: Stored = { holds: holdsOf(can, body) };
      const given = [body.ids, body.listId, body.kind === 'contacts' ? body.filter : undefined].filter((v) => v !== undefined).length;
      if (body.kind === 'contacts') {
        if (given !== 1) throw ApiError.validation([{ field: 'kind', message: 'Choose people by a selection, a list or a search: one of them.' }]);
        if (body.campaignId) throw ApiError.validation([{ field: 'campaignId', message: 'A campaign goes with kind "campaign".' }]);
        stored.contacts = body.ids ? { ids: body.ids } : body.listId ? { listId: body.listId } : { filter: parse(ContactFilter, body.filter) };
      } else {
        if (body.ids || body.listId) throw ApiError.validation([{ field: 'ids', message: 'Calls are chosen by the Calls filter.' }]);
        if (body.kind === 'campaign') {
          if (!body.campaignId) throw ApiError.validation([{ field: 'campaignId', message: 'Say which campaign.' }]);
          if (body.filter) throw ApiError.validation([{ field: 'filter', message: 'A campaign’s results are every attempt of that campaign.' }]);
          // Every attempt, practice ones too: the campaign page counts them.
          stored.calls = { campaignId: body.campaignId, practice: true };
        } else {
          stored.calls = parse(CallsFilter, { ...body.filter, ...(body.campaignId ? { campaignId: body.campaignId } : {}) });
          // As on the Calls page, searching what was said needs the right to read it.
          if (stored.calls.q && !can('calls.read_transcript')) throw ApiError.forbidden('Your role cannot search what was said on calls.');
          // As on the Calls page, a role without Usage's right ignores the cost filters.
          if (!can('usage.read') && !can('billing.read')) stored.calls = { ...stored.calls, minCost: undefined, maxCost: undefined };
          toCallFilter(stored.calls);
        }
      }

      // Counting first: nothing is saved for a request that cannot be answered (a list or campaign that is not theirs).
      const total = await tenant(actor, async (tx) => {
        if (body.kind === 'campaign') {
          const found = await tx.execute(sql`select 1 from campaigns where id = ${body.campaignId!} and organization_id = ${actor.organizationId}`);
          if (!found[0]) throw ApiError.notFound('Campaign');
        }
        return (await sourceOf(tx, actor.organizationId, body.kind, stored)).count(tx);
      });

      const id = randomUUID();
      await tenant(actor, (tx) =>
        tx.execute(sql`
          insert into data_exports (id, organization_id, kind, request, file_name, created_by_user_id, expires_at)
          values (${id}, ${actor.organizationId}, ${body.kind}, ${JSON.stringify(stored)}::jsonb, ${fileNameOf(body.kind)},
                  (select id from users where id = ${actor.userId}::uuid), now() + make_interval(hours => ${KEEP_HOURS}))`),
      );
      const job: ExportJob = { organizationId: actor.organizationId, userId: actor.userId, exportId: id };
      if (deps.boss && total > INLINE_ROWS) await enqueue(job);
      // While the person waits: a failure is saved as a failed file, not thrown, so the screen shows it like any other.
      else await work(job, 0, 0);
      return (await get(actor, can, id))!;
    },

    get,

    /** The file as a stream of its parts, or null when it is not there for this person. */
    async file(actor: Actor, can: Can, id: string): Promise<{ name: string; kind: ExportView['kind']; rows: number; stream: Readable } | null> {
      const row = await load(actor, id);
      if (!row || !mayHave(can, row.kind, row.request.holds)) return null;
      if (new Date(row.expires_at) <= new Date()) throw ApiError.gone('This file has expired. Ask for it again.');
      if (row.status === 'failed') throw ApiError.gone('This file could not be prepared. Ask for it again.');
      if (row.status !== 'ready' || !row.object_key) throw ApiError.conflict('This file is still being prepared.');
      const prefix = row.object_key;
      const parts = row.request.parts ?? 0;
      // A file that has lost a part is a failed download, not a short file that looks whole.
      if (!(await deps.storage.exists(actor.organizationId, partKey(prefix, 0)))) throw ApiError.gone('This file is no longer available. Ask for it again.');
      async function* chunks() {
        for (let n = 0; n < parts; n += 1) yield Buffer.from(await deps.storage.get(actor.organizationId, partKey(prefix, n)));
      }
      return { name: row.file_name, kind: row.kind, rows: row.rows ?? 0, stream: Readable.from(chunks()) };
    },

    work,

    /**
     * Removes files that are past their 24 hours (or were expired early because a person was erased), and asks the queue
     * again for requests whose job was lost. A file that cannot be deleted keeps its row, so the next sweep tries again.
     *
     * ponytail: one query per company, like the other sweeps; a security-definer list if the number of companies grows large.
     */
    async sweep(now = new Date(), log: { warn(message: string): void } = { warn: () => undefined }): Promise<{ removed: number; resumed: number }> {
      const orgs = await withoutTenantContext(deps.database.db, (tx) => tx.execute<{ id: string }>(sql`select id from organizations`));
      let removed = 0;
      let resumed = 0;
      for (const org of orgs) {
        const actor = { organizationId: org.id, userId: SYSTEM_USER };
        const due = await tenant(actor, (tx) =>
          tx.execute<{ id: string; object_key: string | null; created_by_user_id: string | null; expired: boolean; fresh: boolean }>(sql`
            select id, object_key, created_by_user_id, expires_at <= ${now.toISOString()}::timestamptz as expired,
                   created_at > ${new Date(now.getTime() - 10 * 60_000).toISOString()}::timestamptz as fresh
            from data_exports
            where organization_id = ${org.id} and (expires_at <= ${now.toISOString()}::timestamptz or status = 'preparing')`),
        );
        for (const d of due) {
          if (!d.expired) {
            if (deps.boss && !d.fresh) {
              await enqueue({ organizationId: org.id, userId: d.created_by_user_id ?? SYSTEM_USER, exportId: d.id });
              resumed += 1;
            }
            continue;
          }
          try {
            await deleteParts(org.id, d.object_key);
            await tenant(actor, (tx) => tx.execute(sql`delete from data_exports where id = ${d.id} and organization_id = ${org.id}`));
            removed += 1;
          } catch (err) {
            log.warn(`export ${d.id} could not be deleted yet: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
      return { removed, resumed };
    },
  };
}

export type Exports = ReturnType<typeof createExports>;

/** For a workspace being deleted: every file it has prepared. Throws if one stays. */
export async function deleteExportFiles(database: Database, storage: ObjectStorage, organizationId: string): Promise<void> {
  const rows = await withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, (tx) =>
    tx.execute<{ object_key: string | null }>(sql`select object_key from data_exports where organization_id = ${organizationId}`),
  );
  for (const { object_key: prefix } of rows) {
    if (!prefix) continue;
    for (let n = 0; n < 1_000_000; n += 1) {
      const key = partKey(prefix, n);
      if (!(await storage.exists(organizationId, key))) break;
      await storage.delete(organizationId, key);
    }
  }
}
