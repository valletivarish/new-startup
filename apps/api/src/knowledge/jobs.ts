/**
 * The knowledge work the DOCUMENT queue carries: index a document, read a website. One handler for both, built the
 * same way in the worker and in the API process (which runs it inline when there is no worker).
 */

import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import type { ObjectStorage } from '@platform/providers';
import type { Logger } from 'pino';

import type { AuditService } from '../audit/audit.service.js';
import type { DocumentJob, JobQueue, WebsiteJob } from '../jobs/queue.js';
import type { SafeFetchRequest, SafeFetchResult } from '../net/safe-fetch.js';
import { createChunker } from './chunker.js';
import { createDocumentProcessor } from './processor.js';
import { purgeSupersededChunks } from './versions.js';
import { createWebsiteImporter, dueWebsites, SYSTEM_USER } from './website.js';

export interface KnowledgeJobsDeps {
  database: Database;
  storage: ObjectStorage;
  logger: Logger;
  audit: Pick<AuditService, 'record'>;
  /** The queue; null when there is no worker, and everything then runs in this process. */
  queue: Pick<JobQueue, 'enqueueDocumentProcessing'> | null;
  safeFetch: (r: SafeFetchRequest) => Promise<SafeFetchResult>;
}

export function createKnowledgeJobs(deps: KnowledgeJobsDeps) {
  const { database, storage, logger, audit, queue, safeFetch } = deps;
  const processDocument = createDocumentProcessor({
    database,
    chunker: createChunker(),
    storage,
    logger,
    onAudit: async (event) => {
      await audit.record({
        organizationId: event.organizationId,
        actorUserId: event.actorUserId,
        eventType: event.eventType,
        resourceType: 'knowledge_document',
        resourceId: event.documentId,
        metadata: event.metadata,
      });
    },
  });
  const index = async (job: DocumentJob) => {
    if (queue) await queue.enqueueDocumentProcessing(job, `knowledge:${job.documentId}:${job.version}`);
    else await processDocument(job);
  };
  const importWebsite = createWebsiteImporter({ database, storage, safeFetch, index, audit, logger });

  return {
    /** What a job on the queue is: a document to index, or a website to read. */
    process: (job: DocumentJob | WebsiteJob) => ('sourceId' in job ? importWebsite(job) : processDocument(job)),

    /**
     * Hourly, on the worker: queue the websites due for their daily or weekly read, and drop the old text a
     * replaced document kept only for calls that were running. One transaction per workspace, like the other sweeps.
     * ponytail: every workspace is visited each hour; a security-definer lookup of the due sites when workspaces are many.
     */
    async sweep(at: Date = new Date()): Promise<{ queued: number; purged: number }> {
      const orgs = await withoutTenantContext(database.db, (tx) => tx.execute<{ id: string }>(sql`select id from organizations`));
      let queued = 0;
      let purged = 0;
      for (const org of orgs) {
        const { due, gone } = await withTenantContext(database.db, { organizationId: org.id, userId: SYSTEM_USER }, async (tx) => ({
          due: await dueWebsites(tx, org.id, at),
          gone: await purgeSupersededChunks(tx, org.id),
        }));
        purged += gone;
        for (const job of due) {
          // One job per site per hour: a second sweep in the same hour is a no-op.
          await (queue
            ? queue.enqueueDocumentProcessing(job, `website:${job.sourceId}:${at.toISOString().slice(0, 13)}`)
            : importWebsite(job));
          queued++;
        }
      }
      return { queued, purged };
    },
  };
}
