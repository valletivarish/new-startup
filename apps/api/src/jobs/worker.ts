/**
 * The job worker — a SECOND ENTRYPOINT from the same codebase, not a service
 * (`03_SYSTEM_ARCHITECTURE` §2 process topology). Same modular monolith,
 * separate process, so a long email retry never delays an API request and an
 * API deploy never drops an in-flight job.
 */

import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { pino } from 'pino';
import { createDatabase } from '@platform/db';

import { loadEnv } from '../config.js';
import {
  createJobQueue,
  DOCUMENT_QUEUE,
  EMAIL_QUEUE,
  WEBHOOK_QUEUE,
  type DocumentJob,
  type WebsiteJob,
  type EmailJob,
  type WebhookJob,
} from './queue.js';
import { handleWebhookJob, sweepExpiredDeliveries } from '../integrations/deliver.js';
import { createSafeFetch } from '../net/safe-fetch.js';
import { createNotificationTransport } from '../notifications/create-notification-transport.js';
import { createObjectStorage } from '../knowledge/create-object-storage.js';
import { startTelemetry } from '../observability/telemetry.js';
import { installCrashHandlers } from '../crash-handlers.js';
import { createKnowledgeJobs } from '../knowledge/jobs.js';
import { LOG_REDACT } from '../observability/log-redact.js';
import { createAuditService } from '../audit/audit.service.js';
import { alertIfSweepStale, createPlatformAlerts } from '../observability/platform-alerts.js';
import { createQueuedNotificationProvider } from './queued-notification-provider.js';

const env = loadEnv();

const logger = pino({
  level: env.LOG_LEVEL,
  redact: LOG_REDACT,
  base: { service: 'platform-worker' },
});
installCrashHandlers(logger);

const telemetry = startTelemetry(env, logger);
const database = createDatabase({
  url: env.DATABASE_URL,
  maxConnections: env.DATABASE_POOL_MAX,
  statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
});
const queue = createJobQueue(env.DATABASE_URL, logger);

const transport = createNotificationTransport(env, logger);

await queue.start();

await queue.boss.work<EmailJob>(EMAIL_QUEUE, async (jobs) => {
  for (const job of jobs) {
    await transport.sendEmail({
      to: job.data.to,
      subject: job.data.subject,
      text: job.data.text,
      ...(job.data.html !== undefined ? { html: job.data.html } : {}),
      ...(job.data.replyTo !== undefined ? { replyTo: job.data.replyTo } : {}),
    });
    logger.info({ jobId: job.id, to: job.data.to }, 'jobs.email_sent');
  }
});

// ---------------------------------------------------------------------------
// Knowledge indexing.
//
// The whole point of doing this here: extraction and chunking are
// slow and retryable, so they belong on the worker rather than in a request.
// ---------------------------------------------------------------------------
const audit = createAuditService(database, logger);
const knowledge = createKnowledgeJobs({
  database,
  storage: createObjectStorage(env),
  logger,
  audit,
  queue,
  safeFetch: createSafeFetch({ allowPrivate: env.ACTIONS_ALLOW_PRIVATE }),
});

// One queue, two kinds of job: index a document, or read a website (BRD I3).
// Many small edits to one document queue many jobs for it: take them in batches and index only the newest version of
// each document (the older ones would find the document moved on and do nothing).
await queue.boss.work<DocumentJob | WebsiteJob>(DOCUMENT_QUEUE, { batchSize: 50, pollingIntervalSeconds: 1 }, async (jobs) => {
  const newest = new Map<string, number>();
  for (const { data } of jobs) if ('documentId' in data) newest.set(data.documentId, Math.max(newest.get(data.documentId) ?? 0, data.version));
  for (const job of jobs) {
    if ('documentId' in job.data && job.data.version < (newest.get(job.data.documentId) ?? 0)) continue;
    await knowledge.process(job.data);
  }
});

// Hourly: websites due for their daily or weekly read, and old text no running call needs any more.
const sweepKnowledge = () =>
  knowledge.sweep().catch((err: unknown) => {
    logger.error({ err: (err as Error).message }, 'knowledge.sweep_failed');
  });
void sweepKnowledge();
setInterval(() => void sweepKnowledge(), 60 * 60_000).unref();

// Signed client webhooks, sent through the one outgoing-request guard (the address is checked at every send).
const webhookSend = createSafeFetch({ allowPrivate: env.ACTIONS_ALLOW_PRIVATE });
// A throw makes pg-boss retry with backoff.
// Five side by side, so one customer's slow address does not hold up everyone else's.
await queue.boss.work<WebhookJob>(WEBHOOK_QUEUE, { localConcurrency: 5, pollingIntervalSeconds: 1 }, async (jobs) => {
  for (const job of jobs) await handleWebhookJob(database, job.data, { send: webhookSend, notifications: createQueuedNotificationProvider(queue), webUrl: env.WEB_URL, logger });
});
// Deliveries whose job was lost: sweep at startup, then every 5 min.
const sweepDeliveries = () =>
  sweepExpiredDeliveries(database).catch((err: unknown) => {
    logger.error({ err: (err as Error).message }, 'webhooks.sweep_failed');
  });
void sweepDeliveries();
setInterval(() => void sweepDeliveries(), 5 * 60_000).unref();

// The billing sweep runs in the API process; this separate process notices when it stops and emails the platform admins.
const alerts = createPlatformAlerts({
  notifications: createQueuedNotificationProvider(queue),
  adminEmails: env.PLATFORM_ADMIN_EMAILS.split(',').map((e) => e.trim()).filter(Boolean),
  logger,
});
const watchSweep = () =>
  alertIfSweepStale(database, alerts).catch((err: unknown) => {
    logger.error({ err: (err as Error).message }, 'alerts.sweep_check_failed');
  });
setInterval(() => void watchSweep(), 5 * 60_000).unref();

logger.info('platform-worker started');

// Compose healthcheck: prove this process is alive, not only that Postgres is.
const HEARTBEAT_PATH = '/tmp/platform-worker-heartbeat';
const beat = () => {
  try {
    writeFileSync(HEARTBEAT_PATH, String(Date.now()));
  } catch {
    /* ignore */
  }
};
beat();
setInterval(beat, 10_000);

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'platform-worker shutting down');
  await queue.stop();
  await database.close();
  await telemetry.shutdown();
  process.exit(0);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void shutdown(signal));
}
