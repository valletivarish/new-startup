/**
 * Knowledge sources and documents.
 *
 * Ingestion is deliberately split: the API request does validation, storage
 * and a `pending` row, then returns. Extraction, chunking and embedding all
 * happen on the pg-boss worker, because a document that takes ten seconds to
 * index must not hold an HTTP request open for ten seconds.
 *
 * The version model is what makes re-indexing safe. A document's live chunks
 * are those whose `document_version` equals its `indexed_version`. Processing
 * writes a new version's chunks first and flips the pointer last, so a failure
 * leaves the previous version serving and never marks a document ready on
 * content it did not successfully index.
 */

import { createHash } from 'node:crypto';
import { sql, withTenantContext, type Database } from '@platform/db';

import type { ObjectStorage } from '@platform/providers';

import { ApiError } from '../errors.js';
import type { AuditService } from '../audit/audit.service.js';
import type { DocumentJob, JobQueue, WebsiteJob } from '../jobs/queue.js';
import { addressProblem } from '../net/safe-fetch.js';
import { validateUpload } from './formats.js';
import { extractDocumentText } from './document-text.js';
import { MAX_QA_ITEMS, QA_CONTENT_TYPE, syncQaDocument } from './qa.js';
import { questionTerms } from './terms.js';
import { PASSAGE_COUNT, searchPassages, type Passage } from './look-up.js';
import { assistantSourceIds } from './sources-for.js';
import { eraseDocumentData } from './versions.js';

export interface Actor {
  readonly organizationId: string;
  readonly userId: string;
}

export const SOURCE_TYPES = ['file', 'text', 'faq', 'url_reference', 'website'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const DOCUMENT_STATUSES = [
  'pending',
  'processing',
  'ready',
  'failed',
  'deleted',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/**
 * Permitted document transitions. Anything else is refused, so a document
 * cannot be marked ready without having been processed.
 */
const DOCUMENT_TRANSITIONS: Readonly<
  Record<DocumentStatus, readonly DocumentStatus[]>
> = {
  pending: ['processing', 'failed', 'deleted'],
  processing: ['ready', 'failed', 'deleted'],
  // A ready document can be re-indexed (back to pending) or removed.
  ready: ['pending', 'processing', 'deleted'],
  failed: ['pending', 'processing', 'deleted'],
  deleted: [],
};

export function canTransitionDocument(
  from: DocumentStatus,
  to: DocumentStatus,
): boolean {
  return DOCUMENT_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface SourceRow {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly type: string;
  readonly status: string;
  readonly documentCount: number;
  readonly createdAt: string;
}

export interface DocumentRow {
  readonly id: string;
  readonly sourceId: string;
  readonly name: string;
  readonly contentType: string;
  readonly byteSize: number;
  readonly status: string;
  readonly version: number;
  readonly indexedVersion: number | null;
  readonly chunkCount: number;
  readonly failureReason: string | null;
  readonly failureCategory: string | null;
  /** The page a website document was read from; null for files and pasted text. */
  readonly url: string | null;
  readonly createdAt: string;
}

export interface VersionRow {
  readonly version: number;
  readonly name: string;
  readonly byteSize: number;
  /** added, replaced, restored, refreshed, edited or reread. */
  readonly change: string;
  readonly restoredFrom: number | null;
  readonly createdAt: string;
  /** This is the text calls use now. */
  readonly live: boolean;
}

export interface QuestionRow {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
}

export interface WebsiteRow {
  readonly sourceId: string;
  readonly url: string;
  readonly scope: 'page' | 'site';
  readonly refresh: 'manual' | 'daily' | 'weekly';
  /** pending, reading, ready or failed. */
  readonly status: string;
  readonly failureReason: string | null;
  readonly pagesRead: number;
  /** Pages left out, each with the reason in plain words. */
  readonly skipped: readonly { url: string; reason: string }[];
  readonly lastReadAt: string | null;
  readonly nextReadAt: string | null;
}

export interface UploadInput {
  name: string;
  contentType: string;
  content: string;
  /** utf8 for pasted text; base64 for PDF / Word / PowerPoint bytes. */
  contentEncoding?: 'utf8' | 'base64';
}

export interface KnowledgeService {
  listSources(actor: Actor): Promise<readonly SourceRow[]>;
  getSource(actor: Actor, sourceId: string): Promise<SourceRow>;
  createSource(
    actor: Actor,
    input: { name: string; description?: string; type?: SourceType },
  ): Promise<{ id: string }>;
  updateSource(
    actor: Actor,
    sourceId: string,
    input: { name?: string; description?: string },
  ): Promise<void>;
  deleteSource(actor: Actor, sourceId: string): Promise<void>;

  listDocuments(actor: Actor, sourceId?: string): Promise<readonly DocumentRow[]>;
  getDocument(actor: Actor, documentId: string): Promise<DocumentRow>;
  createDocument(
    actor: Actor,
    input: {
      sourceId: string;
      name: string;
      contentType: string;
      content: string;
      /** utf8 for pasted text; base64 for PDF / Word / PowerPoint bytes. */
      contentEncoding?: 'utf8' | 'base64';
    },
  ): Promise<{ id: string; status: string; deduplicated: boolean }>;
  deleteDocument(actor: Actor, documentId: string): Promise<void>;
  reindexDocument(actor: Actor, documentId: string): Promise<{ version: number }>;
  renameDocument(actor: Actor, documentId: string, name: string): Promise<void>;

  /** A new version of a document from a new file. The old one stays in the history; calls already running keep it. */
  replaceDocument(actor: Actor, documentId: string, input: UploadInput): Promise<{ version: number; unchanged: boolean }>;
  listVersions(actor: Actor, documentId: string): Promise<readonly VersionRow[]>;
  /** Makes an earlier version the current one again, as a new version. */
  restoreVersion(actor: Actor, documentId: string, version: number): Promise<{ version: number }>;

  listQuestions(actor: Actor, sourceId: string): Promise<readonly QuestionRow[]>;
  addQuestion(actor: Actor, sourceId: string, input: { question: string; answer: string }): Promise<{ id: string }>;
  updateQuestion(actor: Actor, questionId: string, input: { question?: string; answer?: string }): Promise<void>;
  deleteQuestion(actor: Actor, questionId: string): Promise<void>;

  addWebsite(
    actor: Actor,
    input: { name: string; url: string; scope: 'page' | 'site'; refresh: 'manual' | 'daily' | 'weekly' },
  ): Promise<{ id: string }>;
  getWebsite(actor: Actor, sourceId: string): Promise<WebsiteRow>;
  updateWebsite(actor: Actor, sourceId: string, input: { refresh: 'manual' | 'daily' | 'weekly' }): Promise<void>;
  /** Reads the site again now. */
  refreshWebsite(actor: Actor, sourceId: string): Promise<void>;

  /** "Ask your documents": the best three passages, as a call would get them. Nothing found is an empty list. */
  ask(actor: Actor, input: { question: string; agentId?: string; sourceId?: string }): Promise<{ passages: readonly Passage[]; message: string | null }>;
}

type SourceRecord = {
  id: string;
  name: string;
  description: string;
  type: string;
  status: string;
  document_count: string | number;
  created_at: string;
};

type DocumentRecord = {
  id: string;
  source_id: string;
  name: string;
  content_type: string;
  byte_size: number;
  status: string;
  version: number;
  indexed_version: number | null;
  chunk_count: number;
  failure_reason: string | null;
  failure_category: string | null;
  url: string | null;
  created_at: string;
};

function toSource(r: SourceRecord): SourceRow {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    type: r.type,
    status: r.status,
    documentCount: Number(r.document_count),
    createdAt: r.created_at,
  };
}

function toDocument(r: DocumentRecord): DocumentRow {
  return {
    id: r.id,
    sourceId: r.source_id,
    name: r.name,
    contentType: r.content_type,
    byteSize: Number(r.byte_size),
    status: r.status,
    version: Number(r.version),
    indexedVersion: r.indexed_version === null ? null : Number(r.indexed_version),
    chunkCount: Number(r.chunk_count),
    failureReason: r.failure_reason,
    failureCategory: r.failure_category,
    url: r.url,
    createdAt: r.created_at,
  };
}

/**
 * Runs a document through the pipeline when no worker is available.
 *
 * This is NOT a test-only shortcut: it is the same processor the worker
 * calls, invoked inline. A deployment without a worker still indexes
 * documents — more slowly, and in the request — rather than leaving them
 * silently pending forever, which would be the worse failure.
 */
export type InlineProcessor = (job: DocumentJob | WebsiteJob) => Promise<unknown>;

export function createKnowledgeService(
  database: Database,
  audit: AuditService,
  jobs: JobQueue | null,
  storage: ObjectStorage,
  processInline?: InlineProcessor,
  /** Tests and the practice setup (ACTIONS_ALLOW_PRIVATE): lets a website address be http or on a private network. */
  allowPrivate = false,
): KnowledgeService {
  type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

  async function loadSource(
    tx: Tx,
    actor: Actor,
    sourceId: string,
    forUpdate = false,
  ): Promise<{ id: string; status: string }> {
    const rows = await tx.execute<{ id: string; status: string }>(sql`
      select id, status from knowledge_sources
      where id = ${sourceId} and organization_id = ${actor.organizationId}
      ${forUpdate ? sql`for update` : sql``}
    `);
    const source = rows[0];
    // A foreign id and a nonexistent one are indistinguishable.
    if (!source) throw ApiError.notFound('Knowledge source');
    return source;
  }

  async function loadDocument(
    tx: Tx,
    actor: Actor,
    documentId: string,
    forUpdate = false,
  ): Promise<DocumentRecord> {
    const rows = await tx.execute<DocumentRecord>(sql`
      select id, source_id, name, content_type, byte_size, status, version,
             indexed_version, chunk_count, failure_reason, failure_category,
             metadata->>'url' as url, created_at::text
      from knowledge_documents
      where id = ${documentId} and organization_id = ${actor.organizationId}
      ${forUpdate ? sql`for update` : sql``}
    `);
    const doc = rows[0];
    if (!doc || doc.status === 'deleted') {
      throw ApiError.notFound('Document');
    }
    return doc;
  }

  /** Queue processing, or run it inline when there is no worker. */
  async function enqueueProcessing(
    actor: Actor,
    documentId: string,
    version: number,
  ): Promise<void> {
    const job = {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      documentId,
      version,
    };

    if (jobs) {
      await jobs.enqueueDocumentProcessing(
        job,
        // Keyed on document AND version: re-queuing the same version is a
        // no-op, so a double click cannot start two indexing runs.
        `knowledge:${documentId}:${version}`,
      );
      return;
    }
    await processInline?.(job);
  }

  /** Read a website source: queued (keyed by the minute, so a double click is one read), or run here without a worker. */
  async function enqueueWebsite(actor: Actor, sourceId: string): Promise<void> {
    const job = { organizationId: actor.organizationId, actorUserId: actor.userId, sourceId };
    if (jobs) await jobs.enqueueDocumentProcessing(job, `website:${sourceId}:${new Date().toISOString().slice(0, 16)}`);
    else await processInline?.(job);
  }

  const tenant = <T>(actor: Actor, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId: actor.organizationId, userId: actor.userId }, fn);

  /** The bytes of an upload, checked: decoded, a supported type, the right size, and readable. */
  async function prepareUpload(input: UploadInput) {
    const encoding = input.contentEncoding ?? 'utf8';
    let bytes: Uint8Array;
    if (encoding === 'base64') {
      try {
        bytes = Buffer.from(input.content, 'base64');
      } catch {
        throw ApiError.validation([
          {
            field: 'content',
            message: 'The file could not be decoded. Try uploading it again.',
          },
        ]);
      }
      if (bytes.byteLength === 0) {
        throw ApiError.validation([{ field: 'content', message: 'The document is empty.' }]);
      }
    } else {
      bytes = new TextEncoder().encode(input.content);
    }

    // Validation happens BEFORE anything is stored: an unusable document
    // never becomes a row that has to be cleaned up later.
    const contentType = validateUpload({ name: input.name, contentType: input.contentType, bytes });
    // Prove the document yields readable text now rather than discovering
    // it on the worker, where the user is no longer watching.
    await extractDocumentText(contentType, bytes);
    return { bytes, contentType, checksum: createHash('sha256').update(bytes).digest('hex') };
  }

  /** Removes stored files once nothing points at them (after the transaction that dropped the last pointer). */
  async function dropFiles(actor: Actor, keys: readonly string[]): Promise<void> {
    for (const key of keys) await storage.delete(actor.organizationId, key).catch(() => undefined);
  }

  /** Questions go only into a source made for them; the source's type is what the screens key on. */
  async function requireQuestionsSource(tx: Tx, actor: Actor, sourceId: string, source: { id: string; status: string }) {
    const type = (
      await tx.execute<{ type: string }>(sql`select type from knowledge_sources where id = ${sourceId} and organization_id = ${actor.organizationId}`)
    )[0]?.type;
    if (type !== 'faq' || source.status === 'archived') {
      throw ApiError.conflict('Questions and answers can only be added to a questions and answers source.');
    }
  }

  async function loadQuestion(tx: Tx, actor: Actor, questionId: string) {
    const item = (
      await tx.execute<{ source_id: string }>(sql`
        select i.source_id from knowledge_qa_items i
        join knowledge_sources s on s.id = i.source_id and s.organization_id = i.organization_id
        where i.id = ${questionId} and i.organization_id = ${actor.organizationId} and s.status <> 'archived'
        for update of i`)
    )[0];
    if (!item) throw ApiError.notFound('Question');
    return item;
  }

  /** After the pairs changed: the document is read again, and its files and the log follow. Names and counts only. */
  async function afterQuestionChange(
    actor: Actor,
    sourceId: string,
    next: { documentId: string; version: number; storageKeys: string[] } | null,
  ) {
    await audit.record({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      eventType: 'knowledge.questions.changed',
      resourceType: 'knowledge_source',
      resourceId: sourceId,
    });
    if (!next) return;
    await dropFiles(actor, next.storageKeys);
    if (next.version > 0) await enqueueProcessing(actor, next.documentId, next.version);
  }

  return {
    async listSources(actor) {
      const rows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<SourceRecord>(sql`
            select s.id, s.name, s.description, s.type, s.status,
                   s.created_at::text,
                   (select count(*) from knowledge_documents d
                     where d.source_id = s.id
                       and d.organization_id = ${actor.organizationId}
                       and d.status <> 'deleted') as document_count
            from knowledge_sources s
            where s.organization_id = ${actor.organizationId}
              and s.status <> 'archived'
            order by s.created_at desc
          `),
      );
      return rows.map(toSource);
    },

    async getSource(actor, sourceId) {
      const rows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadSource(tx, actor, sourceId);
          return tx.execute<SourceRecord>(sql`
            select s.id, s.name, s.description, s.type, s.status,
                   s.created_at::text,
                   (select count(*) from knowledge_documents d
                     where d.source_id = s.id
                       and d.organization_id = ${actor.organizationId}
                       and d.status <> 'deleted') as document_count
            from knowledge_sources s
            where s.id = ${sourceId} and s.organization_id = ${actor.organizationId}
          `);
        },
      );
      const found = rows[0];
      if (!found) throw ApiError.notFound('Knowledge source');
      return toSource(found);
    },

    async createSource(actor, input) {
      const id = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          try {
            const rows = await tx.execute<{ id: string }>(sql`
              insert into knowledge_sources
                (organization_id, name, description, type, created_by_user_id)
              values (${actor.organizationId}, ${input.name},
                      ${input.description ?? ''}, ${input.type ?? 'text'},
                      ${actor.userId})
              returning id
            `);
            const created = rows[0]?.id;
            if (!created) throw new Error('source insert returned no id');
            return created;
          } catch (error) {
            if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
              throw ApiError.conflict(
                `A knowledge source named "${input.name}" already exists`,
              );
            }
            throw error;
          }
        },
      );

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.source.created',
        resourceType: 'knowledge_source',
        resourceId: id,
        metadata: { name: input.name, type: input.type ?? 'text' },
      });
      return { id };
    },

    async updateSource(actor, sourceId, input) {
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadSource(tx, actor, sourceId, true);
          await tx.execute(sql`
            update knowledge_sources set
              name = coalesce(${input.name ?? null}, name),
              description = coalesce(${input.description ?? null}, description),
              updated_at = now()
            where id = ${sourceId} and organization_id = ${actor.organizationId}
          `);
        },
      );
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.source.updated',
        resourceType: 'knowledge_source',
        resourceId: sourceId,
      });
    },

    async deleteSource(actor, sourceId) {
      const files = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadSource(tx, actor, sourceId, true);
          // Archive rather than hard-delete: agents may reference it, and the
          // audit trail should still resolve the name.
          await tx.execute(sql`
            update knowledge_sources set status = 'archived', updated_at = now()
            where id = ${sourceId} and organization_id = ${actor.organizationId}
          `);
          // Everything its documents hold goes at once: deleted content must not remain retrievable (I11).
          const docs = await tx.execute<{ id: string }>(sql`
            select id from knowledge_documents
            where source_id = ${sourceId} and organization_id = ${actor.organizationId} and status <> 'deleted'`);
          const keys = await eraseDocumentData(tx, actor.organizationId, docs.map((d) => d.id));
          await tx.execute(sql`
            update knowledge_documents set status = 'deleted', indexed_version = null, chunk_count = 0, storage_key = null, updated_at = now()
            where source_id = ${sourceId} and organization_id = ${actor.organizationId} and status <> 'deleted'
          `);
          await tx.execute(sql`delete from knowledge_chunks where source_id = ${sourceId} and organization_id = ${actor.organizationId}`);
          await tx.execute(sql`delete from knowledge_qa_items where source_id = ${sourceId} and organization_id = ${actor.organizationId}`);
          await tx.execute(sql`delete from knowledge_web_sites where source_id = ${sourceId} and organization_id = ${actor.organizationId}`);
          return keys;
        },
      );
      await dropFiles(actor, files);
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.source.deleted',
        resourceType: 'knowledge_source',
        resourceId: sourceId,
      });
    },

    async listDocuments(actor, sourceId) {
      const rows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<DocumentRecord>(sql`
            select id, source_id, name, content_type, byte_size, status, version,
                   indexed_version, chunk_count, failure_reason, failure_category,
                   metadata->>'url' as url, created_at::text
            from knowledge_documents
            where organization_id = ${actor.organizationId}
              and status <> 'deleted'
              ${sourceId ? sql`and source_id = ${sourceId}` : sql``}
            order by created_at desc
            limit 200
          `),
      );
      return rows.map(toDocument);
    },

    async getDocument(actor, documentId) {
      const doc = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadDocument(tx, actor, documentId),
      );
      return toDocument(doc);
    },

    async createDocument(actor, input) {
      const { bytes, contentType, checksum } = await prepareUpload(input);

      const result = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadSource(tx, actor, input.sourceId);

          // Identical content in the same source is the SAME document. A
          // duplicate upload is a no-op, not a second copy to embed twice.
          const existing = await tx.execute<{ id: string; status: string }>(sql`
            select id, status from knowledge_documents
            where source_id = ${input.sourceId}
              and organization_id = ${actor.organizationId}
              and checksum = ${checksum}
              and status <> 'deleted'
          `);
          const duplicate = existing[0];
          if (duplicate) {
            return {
              id: duplicate.id,
              status: duplicate.status,
              deduplicated: true,
              storageKey: null as string | null,
              contentType,
            };
          }

          // The storage key is derived from the checksum, so the same
          // content always lands on the same object and a retry overwrites
          // rather than orphaning.
          const storageKey = `documents/${checksum}`;

          const rows = await tx.execute<{ id: string }>(sql`
            insert into knowledge_documents
              (organization_id, source_id, name, content_type, byte_size,
               checksum, storage_key, status, version, created_by_user_id)
            values (${actor.organizationId}, ${input.sourceId}, ${input.name},
                    ${contentType}, ${bytes.byteLength}, ${checksum},
                    ${storageKey}, 'pending', 1, ${actor.userId})
            returning id
          `);
          const id = rows[0]?.id;
          if (!id) throw new Error('document insert returned no id');
          await tx.execute(sql`
            insert into knowledge_document_versions
              (organization_id, document_id, version, name, content_type, byte_size, checksum, storage_key, change, created_by_user_id)
            values (${actor.organizationId}, ${id}, 1, ${input.name}, ${contentType}, ${bytes.byteLength}, ${checksum},
                    ${storageKey}, 'added', ${actor.userId})
          `);
          return {
            id,
            status: 'pending',
            deduplicated: false,
            storageKey,
            contentType,
          };
        },
      );

      if (!result.deduplicated) {
        // Store the bytes AFTER the row commits: an orphaned object is
        // harmless and reclaimable, whereas a row pointing at content that
        // was never written would fail processing for no good reason.
        if (result.storageKey) {
          await storage.put({
            organizationId: actor.organizationId,
            key: result.storageKey,
            contentType: result.contentType,
            body: bytes,
          });
        }

        await audit.record({
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          eventType: 'knowledge.document.created',
          resourceType: 'knowledge_document',
          resourceId: result.id,
          metadata: {
            sourceId: input.sourceId,
            contentType: result.contentType,
            byteSize: bytes.byteLength,
          },
        });
        await enqueueProcessing(actor, result.id, 1);
      }

      return {
        id: result.id,
        status: result.status,
        deduplicated: result.deduplicated,
      };
    },

    async deleteDocument(actor, documentId) {
      const files = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const doc = await loadDocument(tx, actor, documentId, true);
          // Text, chunks, saved search copies, earlier versions and stored files go in this one transaction:
          // a deleted document must be unretrievable at once, not eventually (I11).
          const keys = await eraseDocumentData(tx, actor.organizationId, [documentId]);
          await tx.execute(sql`
            update knowledge_documents
            set status = 'deleted', indexed_version = null, chunk_count = 0, storage_key = null, updated_at = now()
            where id = ${documentId} and organization_id = ${actor.organizationId}
          `);
          // The questions of a questions source are its document: deleting it clears them.
          if (doc.content_type === QA_CONTENT_TYPE) {
            await tx.execute(sql`delete from knowledge_qa_items where source_id = ${doc.source_id} and organization_id = ${actor.organizationId}`);
          }
          return keys;
        },
      );
      await dropFiles(actor, files);
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.document.deleted',
        resourceType: 'knowledge_document',
        resourceId: documentId,
      });
    },

    async reindexDocument(actor, documentId) {
      const version = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const doc = await loadDocument(tx, actor, documentId, true);
          if (!canTransitionDocument(doc.status as DocumentStatus, 'pending')) {
            throw ApiError.conflict(
              `A document in "${doc.status}" cannot be re-indexed right now`,
            );
          }

          // Bump the version. The live chunks keep serving under the OLD
          // version until the new one succeeds, so re-indexing never creates
          // a window where the document is silently unsearchable.
          const rows = await tx.execute<{ version: number }>(sql`
            update knowledge_documents
            set version = version + 1, status = 'pending',
                failure_reason = null, failure_category = null,
                updated_at = now()
            where id = ${documentId} and organization_id = ${actor.organizationId}
            returning version
          `);
          const next = rows[0]?.version;
          if (next === undefined) throw ApiError.notFound('Document');
          await tx.execute(sql`
            insert into knowledge_document_versions
              (organization_id, document_id, version, name, content_type, byte_size, checksum, storage_key, change, created_by_user_id)
            select organization_id, id, version, name, content_type, byte_size, checksum, storage_key, 'reread', ${actor.userId}
            from knowledge_documents where id = ${documentId} and organization_id = ${actor.organizationId}
            on conflict (document_id, version) do nothing
          `);
          return Number(next);
        },
      );

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.document.reindexed',
        resourceType: 'knowledge_document',
        resourceId: documentId,
        metadata: { version },
      });
      await enqueueProcessing(actor, documentId, version);
      return { version };
    },

    async renameDocument(actor, documentId, name) {
      await tenant(actor, async (tx) => {
        await loadDocument(tx, actor, documentId, true);
        await tx.execute(sql`
          update knowledge_documents set name = ${name}, updated_at = now()
          where id = ${documentId} and organization_id = ${actor.organizationId}`);
      });
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.document.renamed',
        resourceType: 'knowledge_document',
        resourceId: documentId,
      });
    },

    async replaceDocument(actor, documentId, input) {
      const { bytes, contentType, checksum } = await prepareUpload(input);
      const storageKey = `documents/${checksum}`;
      const done = await tenant(actor, async (tx) => {
        const doc = await loadDocument(tx, actor, documentId, true);
        if (doc.content_type === QA_CONTENT_TYPE) {
          throw ApiError.conflict('Questions and answers are changed one by one, not by replacing a file.');
        }
        if (doc.source_id && (await loadSource(tx, actor, doc.source_id)).status === 'archived') throw ApiError.notFound('Document');
        const current = (await tx.execute<{ checksum: string }>(sql`select checksum from knowledge_documents where id = ${documentId}`))[0];
        if (current?.checksum === checksum) return { version: Number(doc.version), unchanged: true };
        const version = Number(doc.version) + 1;
        try {
          await tx.execute(sql`
            update knowledge_documents
            set name = ${input.name}, content_type = ${contentType}, byte_size = ${bytes.byteLength}, checksum = ${checksum},
                storage_key = ${storageKey}, version = ${version}, status = 'pending',
                failure_reason = null, failure_category = null, updated_at = now()
            where id = ${documentId} and organization_id = ${actor.organizationId}`);
        } catch (error) {
          // Another document of this source already holds exactly this file.
          if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
            throw ApiError.conflict('Another document here already has this exact file.');
          }
          throw error;
        }
        await tx.execute(sql`
          insert into knowledge_document_versions
            (organization_id, document_id, version, name, content_type, byte_size, checksum, storage_key, change, created_by_user_id)
          values (${actor.organizationId}, ${documentId}, ${version}, ${input.name}, ${contentType}, ${bytes.byteLength}, ${checksum},
                  ${storageKey}, 'replaced', ${actor.userId})`);
        return { version, unchanged: false };
      });
      if (done.unchanged) return done;
      // The file is stored after the row commits, as for a new document; the old version's file stays for the history.
      await storage.put({ organizationId: actor.organizationId, key: storageKey, contentType, body: bytes });
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.document.replaced',
        resourceType: 'knowledge_document',
        resourceId: documentId,
        metadata: { version: done.version, byteSize: bytes.byteLength },
      });
      await enqueueProcessing(actor, documentId, done.version);
      return done;
    },

    async listVersions(actor, documentId) {
      return tenant(actor, async (tx) => {
        await loadDocument(tx, actor, documentId);
        const rows = await tx.execute<{
          version: number; name: string; byte_size: number; change: string; restored_from: number | null; created_at: string; live: boolean;
        }>(sql`
          select version, name, byte_size, change, restored_from, created_at::text,
                 (live_from is not null and live_until is null) as live
          from knowledge_document_versions
          where document_id = ${documentId} and organization_id = ${actor.organizationId}
          order by version desc`);
        return rows.map((r) => ({
          version: Number(r.version),
          name: r.name,
          byteSize: Number(r.byte_size),
          change: r.change,
          restoredFrom: r.restored_from === null ? null : Number(r.restored_from),
          createdAt: r.created_at,
          live: r.live,
        }));
      });
    },

    async restoreVersion(actor, documentId, version) {
      const done = await tenant(actor, async (tx) => {
        const doc = await loadDocument(tx, actor, documentId, true);
        if (doc.content_type === QA_CONTENT_TYPE) throw ApiError.conflict('Questions and answers have no earlier files to restore.');
        const old = (
          await tx.execute<{ name: string; content_type: string; byte_size: number; checksum: string; storage_key: string | null }>(sql`
            select name, content_type, byte_size, checksum, storage_key from knowledge_document_versions
            where document_id = ${documentId} and organization_id = ${actor.organizationId} and version = ${version}`)
        )[0];
        if (!old?.storage_key) throw ApiError.notFound('Version');
        if (!(await storage.exists(actor.organizationId, old.storage_key))) {
          throw ApiError.conflict('The file of that version is no longer stored, so it cannot be restored.');
        }
        const next = Number(doc.version) + 1;
        try {
          await tx.execute(sql`
            update knowledge_documents
            set name = ${old.name}, content_type = ${old.content_type}, byte_size = ${old.byte_size}, checksum = ${old.checksum},
                storage_key = ${old.storage_key}, version = ${next}, status = 'pending',
                failure_reason = null, failure_category = null, updated_at = now()
            where id = ${documentId} and organization_id = ${actor.organizationId}`);
        } catch (error) {
          if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
            throw ApiError.conflict('Another document here already has this exact file.');
          }
          throw error;
        }
        await tx.execute(sql`
          insert into knowledge_document_versions
            (organization_id, document_id, version, name, content_type, byte_size, checksum, storage_key, change, restored_from, created_by_user_id)
          values (${actor.organizationId}, ${documentId}, ${next}, ${old.name}, ${old.content_type}, ${old.byte_size}, ${old.checksum},
                  ${old.storage_key}, 'restored', ${version}, ${actor.userId})`);
        return next;
      });
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.document.restored',
        resourceType: 'knowledge_document',
        resourceId: documentId,
        metadata: { restoredFrom: version, version: done },
      });
      await enqueueProcessing(actor, documentId, done);
      return { version: done };
    },

    // ---- Questions and answers ---------------------------------------------

    async listQuestions(actor, sourceId) {
      return tenant(actor, async (tx) => {
        await loadSource(tx, actor, sourceId);
        const rows = await tx.execute<{ id: string; question: string; answer: string }>(sql`
          select id, question, answer from knowledge_qa_items
          where source_id = ${sourceId} and organization_id = ${actor.organizationId}
          order by position, created_at, id`);
        return rows.map((r) => ({ id: r.id, question: r.question, answer: r.answer }));
      });
    },

    async addQuestion(actor, sourceId, input) {
      const done = await tenant(actor, async (tx) => {
        const source = await loadSource(tx, actor, sourceId, true);
        await requireQuestionsSource(tx, actor, sourceId, source);
        const count = (await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from knowledge_qa_items where source_id = ${sourceId} and organization_id = ${actor.organizationId}`))[0]?.n ?? 0;
        if (count >= MAX_QA_ITEMS) throw ApiError.validation([{ field: 'question', message: `A source can hold ${MAX_QA_ITEMS} questions.` }]);
        const created = (
          await tx.execute<{ id: string }>(sql`
            insert into knowledge_qa_items (organization_id, source_id, question, answer, position, created_by_user_id)
            values (${actor.organizationId}, ${sourceId}, ${input.question}, ${input.answer}, ${count}, ${actor.userId})
            returning id`)
        )[0]!;
        return { id: created.id, next: await syncQaDocument(tx, actor.organizationId, actor.userId, sourceId) };
      });
      await afterQuestionChange(actor, sourceId, done.next);
      return { id: done.id };
    },

    async updateQuestion(actor, questionId, input) {
      const done = await tenant(actor, async (tx) => {
        const item = await loadQuestion(tx, actor, questionId);
        await tx.execute(sql`
          update knowledge_qa_items
          set question = coalesce(${input.question ?? null}, question), answer = coalesce(${input.answer ?? null}, answer), updated_at = now()
          where id = ${questionId} and organization_id = ${actor.organizationId}`);
        return { sourceId: item.source_id, next: await syncQaDocument(tx, actor.organizationId, actor.userId, item.source_id) };
      });
      await afterQuestionChange(actor, done.sourceId, done.next);
    },

    async deleteQuestion(actor, questionId) {
      const done = await tenant(actor, async (tx) => {
        const item = await loadQuestion(tx, actor, questionId);
        await tx.execute(sql`delete from knowledge_qa_items where id = ${questionId} and organization_id = ${actor.organizationId}`);
        return { sourceId: item.source_id, next: await syncQaDocument(tx, actor.organizationId, actor.userId, item.source_id) };
      });
      await afterQuestionChange(actor, done.sourceId, done.next);
    },

    // ---- Websites ----------------------------------------------------------

    async addWebsite(actor, input) {
      const url = input.url.trim();
      // In production the typed address must be https and public; tests and the practice setup may use a local one.
      const problem = allowPrivate ? (/^https?:\/\//i.test(url) ? null : 'Enter a full address that starts with https://.') : addressProblem(url);
      if (problem) throw ApiError.validation([{ field: 'url', message: problem }]);
      const id = await tenant(actor, async (tx) => {
        try {
          const created = (
            await tx.execute<{ id: string }>(sql`
              insert into knowledge_sources (organization_id, name, description, type, created_by_user_id)
              values (${actor.organizationId}, ${input.name}, '', 'website', ${actor.userId})
              returning id`)
          )[0]!;
          await tx.execute(sql`
            insert into knowledge_web_sites (source_id, organization_id, start_url, scope, refresh, created_by_user_id)
            values (${created.id}, ${actor.organizationId}, ${url}, ${input.scope}, ${input.refresh}, ${actor.userId})`);
          return created.id;
        } catch (error) {
          if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
            throw ApiError.conflict(`A knowledge source named "${input.name}" already exists`);
          }
          throw error;
        }
      });
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.website.added',
        resourceType: 'knowledge_source',
        resourceId: id,
        metadata: { scope: input.scope, refresh: input.refresh },
      });
      await enqueueWebsite(actor, id);
      return { id };
    },

    async getWebsite(actor, sourceId) {
      return tenant(actor, async (tx) => {
        const r = (
          await tx.execute<{
            source_id: string; start_url: string; scope: 'page' | 'site'; refresh: 'manual' | 'daily' | 'weekly'; status: string;
            failure_reason: string | null; pages_read: number; skipped: { url: string; reason: string }[];
            last_read_at: string | null; next_read_at: string | null;
          }>(sql`
            select w.source_id, w.start_url, w.scope, w.refresh, w.status, w.failure_reason, w.pages_read, w.skipped,
                   w.last_read_at::text, w.next_read_at::text
            from knowledge_web_sites w join knowledge_sources s on s.id = w.source_id and s.organization_id = w.organization_id
            where w.source_id = ${sourceId} and w.organization_id = ${actor.organizationId} and s.status <> 'archived'`)
        )[0];
        if (!r) throw ApiError.notFound('Website');
        return {
          sourceId: r.source_id,
          url: r.start_url,
          scope: r.scope,
          refresh: r.refresh,
          status: r.status,
          failureReason: r.failure_reason,
          pagesRead: Number(r.pages_read),
          skipped: r.skipped,
          lastReadAt: r.last_read_at,
          nextReadAt: r.next_read_at,
        };
      });
    },

    async updateWebsite(actor, sourceId, input) {
      await tenant(actor, async (tx) => {
        const rows = await tx.execute(sql`
          update knowledge_web_sites w
          set refresh = ${input.refresh}, updated_at = now(),
              next_read_at = case ${input.refresh}
                when 'daily' then coalesce(last_read_at, now()) + interval '1 day'
                when 'weekly' then coalesce(last_read_at, now()) + interval '7 days'
                else null end
          from knowledge_sources s
          where w.source_id = ${sourceId} and w.organization_id = ${actor.organizationId}
            and s.id = w.source_id and s.organization_id = w.organization_id and s.status <> 'archived'
          returning w.source_id`);
        if (rows.length === 0) throw ApiError.notFound('Website');
      });
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'knowledge.website.updated',
        resourceType: 'knowledge_source',
        resourceId: sourceId,
        metadata: { refresh: input.refresh },
      });
    },

    async refreshWebsite(actor, sourceId) {
      const site = await this.getWebsite(actor, sourceId);
      if (site.status === 'reading') throw ApiError.conflict('This site is being read now. Try again in a few minutes.');
      await enqueueWebsite(actor, sourceId);
    },

    // ---- Ask your documents ------------------------------------------------

    async ask(actor, input) {
      const passages = await tenant(actor, async (tx) => {
        let ids: string[];
        if (input.agentId) {
          const agent = (
            await tx.execute<{ configuration: { knowledge?: { knowledgeSourceId?: string }[] } | null }>(sql`
              select v.configuration from agents a
              join agent_versions v on v.agent_id = a.id and v.organization_id = a.organization_id
              where a.id = ${input.agentId} and a.organization_id = ${actor.organizationId}
              order by (v.id = a.current_version_id) desc, v.created_at desc limit 1`)
          )[0];
          if (!agent) throw ApiError.notFound('Assistant');
          const named = (agent.configuration?.knowledge ?? []).map((k) => k.knowledgeSourceId).filter((id): id is string => typeof id === 'string');
          ids = await assistantSourceIds(tx, actor.organizationId, input.agentId, named);
        } else if (input.sourceId) {
          await loadSource(tx, actor, input.sourceId);
          ids = [input.sourceId];
        } else {
          ids = (
            await tx.execute<{ id: string }>(sql`
              select id from knowledge_sources where organization_id = ${actor.organizationId} and status <> 'archived' order by created_at, id`)
          ).map((r) => r.id);
        }
        return searchPassages(tx, actor.organizationId, ids, questionTerms(input.question));
      });
      return { passages: passages.slice(0, PASSAGE_COUNT), message: passages.length === 0 ? 'Nothing found for that question.' : null };
    },
  };
}
