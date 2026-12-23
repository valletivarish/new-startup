/**
 * Questions and answers (BRD I4): a source of its own kind, edited pair by pair.
 *
 * The pairs live in knowledge_qa_items. The source has one hidden document whose content is "whatever the pairs are
 * now": each edit bumps its version and the processor writes one chunk per pair (kind 'qa'), so a pair is searched,
 * versioned, retained for calls in progress and deleted by exactly the code a file is. Search prefers these chunks.
 */

import { createHash } from 'node:crypto';
import { sql, type withTenantContext } from '@platform/db';

import { estimateTokens } from './chunker.js';
import { eraseDocumentData } from './versions.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** The content type of the one document a questions source holds. Uploads cannot claim it (validateUpload refuses it). */
export const QA_CONTENT_TYPE = 'text/x-questions';
export const QA_DOCUMENT_NAME = 'Questions and answers';
export const MAX_QA_ITEMS = 500;

type Item = { question: string; answer: string };

const itemsOf = (tx: Tx, organizationId: string, sourceId: string) =>
  tx.execute<Item>(sql`
    select question, answer from knowledge_qa_items
    where organization_id = ${organizationId} and source_id = ${sourceId}
    order by position, created_at, id`);

/** One chunk per pair: the question is the section (so it is searched too), the pair is the text. */
export async function qaChunks(tx: Tx, organizationId: string, sourceId: string) {
  return (await itemsOf(tx, organizationId, sourceId)).map((q, index) => {
    const content = `Question: ${q.question}\nAnswer: ${q.answer}`;
    return {
      index,
      content,
      section: q.question,
      tokenEstimate: estimateTokens(content),
      page: null,
      kind: 'qa' as const,
    };
  });
}

/**
 * Brings the source's document in line with its pairs. Returns the document and version to process, or null when
 * nothing changed (or when the last pair was deleted: then its chunks go at once, like any deleted document's).
 */
export async function syncQaDocument(
  tx: Tx,
  organizationId: string,
  userId: string,
  sourceId: string,
): Promise<{ documentId: string; version: number; storageKeys: string[] } | null> {
  const items = await itemsOf(tx, organizationId, sourceId);
  const doc = (
    await tx.execute<{ id: string; version: number; checksum: string }>(sql`
      select id, version, checksum from knowledge_documents
      where organization_id = ${organizationId} and source_id = ${sourceId} and content_type = ${QA_CONTENT_TYPE} and status <> 'deleted'
      for update`)
  )[0];

  if (items.length === 0) {
    if (!doc) return null;
    const storageKeys = await eraseDocumentData(tx, organizationId, [doc.id]);
    await tx.execute(sql`
      update knowledge_documents set status = 'deleted', indexed_version = null, chunk_count = 0, updated_at = now()
      where id = ${doc.id} and organization_id = ${organizationId}`);
    return { documentId: doc.id, version: 0, storageKeys };
  }

  const text = JSON.stringify(items);
  const checksum = createHash('sha256').update(text).digest('hex');
  const size = Buffer.byteLength(text);
  if (!doc) {
    const created = (
      await tx.execute<{ id: string }>(sql`
        insert into knowledge_documents (organization_id, source_id, name, content_type, byte_size, checksum, status, version, created_by_user_id)
        values (${organizationId}, ${sourceId}, ${QA_DOCUMENT_NAME}, ${QA_CONTENT_TYPE}, ${size}, ${checksum}, 'pending', 1, ${userId})
        returning id`)
    )[0]!;
    await tx.execute(sql`
      insert into knowledge_document_versions (organization_id, document_id, version, name, content_type, byte_size, checksum, change, created_by_user_id)
      values (${organizationId}, ${created.id}, 1, ${QA_DOCUMENT_NAME}, ${QA_CONTENT_TYPE}, ${size}, ${checksum}, 'added', ${userId})`);
    return { documentId: created.id, version: 1, storageKeys: [] };
  }
  if (doc.checksum === checksum) return null;
  const version = Number(doc.version) + 1;
  await tx.execute(sql`
    update knowledge_documents set version = ${version}, checksum = ${checksum}, byte_size = ${size}, status = 'pending',
           failure_reason = null, failure_category = null, updated_at = now()
    where id = ${doc.id} and organization_id = ${organizationId}`);
  await tx.execute(sql`
    insert into knowledge_document_versions (organization_id, document_id, version, name, content_type, byte_size, checksum, change, created_by_user_id)
    values (${organizationId}, ${doc.id}, ${version}, ${QA_DOCUMENT_NAME}, ${QA_CONTENT_TYPE}, ${size}, ${checksum}, 'edited', ${userId})`);
  return { documentId: doc.id, version, storageKeys: [] };
}
