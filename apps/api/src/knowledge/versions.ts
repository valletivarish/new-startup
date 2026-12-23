/**
 * What a document keeps besides its current text: earlier versions (I8) and the clean-up when it is deleted (I11).
 *
 * A version's chunks are searched only while it is the live one, or by a call that began while it was (the search
 * takes the call's start time). So the chunks of the version before stay until no call is running, then go.
 */

import { sql, type withTenantContext } from '@platform/db';

import { pgArray } from './pg-array.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** A call longer than this is a stuck one: it no longer holds old text back. */
const LONGEST_CALL_MINUTES = 30;

/** Removes the chunks of versions that are not the live one, unless a call that may still be reading them is running. */
export async function purgeSupersededChunks(tx: Tx, organizationId: string, documentId?: string): Promise<number> {
  const gone = await tx.execute(sql`
    delete from knowledge_chunks c using knowledge_documents d
    where c.organization_id = ${organizationId} and d.id = c.document_id and d.organization_id = c.organization_id
      and c.document_version < d.indexed_version
      ${documentId ? sql`and c.document_id = ${documentId}` : sql``}
      and not exists (
        select 1 from voice_sessions v
        where v.organization_id = ${organizationId} and v.status = 'active'
          and v.started_at > now() - make_interval(mins => ${LONGEST_CALL_MINUTES}))
    returning c.id`);
  return gone.length;
}

/**
 * Deletes everything a set of documents holds except the document rows themselves (kept, marked deleted, so the
 * activity log still resolves their names): chunks, saved search copies, versions, and the stored files nobody else
 * uses. Returns the storage keys to remove once the transaction has committed.
 */
export async function eraseDocumentData(tx: Tx, organizationId: string, documentIds: readonly string[]): Promise<string[]> {
  if (documentIds.length === 0) return [];
  const ids = sql.join(documentIds.map((id) => sql`${id}::uuid`), sql`, `);
  // Search copies (cached embeddings) are keyed by the text's hash, so only hashes no other chunk still uses go.
  const hashes = await tx.execute<{ content_hash: string }>(sql`
    delete from knowledge_chunks where organization_id = ${organizationId} and document_id in (${ids})
    returning content_hash`);
  const used = hashes.map((h) => h.content_hash).filter((h): h is string => Boolean(h));
  if (used.length > 0) {
    await tx.execute(sql`
      delete from embedding_cache e
      where e.organization_id = ${organizationId} and e.content_hash = any(${pgArray([...new Set(used)])}::text[])
        and not exists (select 1 from knowledge_chunks c where c.organization_id = ${organizationId} and c.content_hash = e.content_hash)`);
  }
  const keys = await tx.execute<{ storage_key: string }>(sql`
    delete from knowledge_document_versions where organization_id = ${organizationId} and document_id in (${ids})
    returning storage_key`);
  const own = [...new Set(keys.map((k) => k.storage_key).filter((k): k is string => Boolean(k)))];
  const docKeys = await tx.execute<{ storage_key: string }>(sql`
    select storage_key from knowledge_documents where organization_id = ${organizationId} and id in (${ids}) and storage_key is not null`);
  const all = [...new Set([...own, ...docKeys.map((k) => k.storage_key)])];
  if (all.length === 0) return [];
  // A stored file is shared by documents with identical bytes: it stays while any other document or version still points at it.
  const stillUsed = await tx.execute<{ storage_key: string }>(sql`
    select storage_key from knowledge_document_versions where organization_id = ${organizationId} and storage_key = any(${pgArray(all)}::text[])
    union
    select storage_key from knowledge_documents
    where organization_id = ${organizationId} and status <> 'deleted' and id not in (${ids}) and storage_key = any(${pgArray(all)}::text[])`);
  const keep = new Set(stillUsed.map((r) => r.storage_key));
  return all.filter((k) => !keep.has(k));
}
