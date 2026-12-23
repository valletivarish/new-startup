/**
 * Webhook delivery: one signed POST per attempt, sent through net/safe-fetch (the address is checked at every send,
 * no redirect is followed). pg-boss owns the retry schedule; handleWebhookJob throws on a failed attempt so the job
 * retries, and gives up (status `failed`) after 13 tries or once the row is 24 h old. Every attempt is kept (N7). An
 * endpoint whose deliveries fail five times in a row is paused and its owner is told once (N8).
 */

import { createHmac } from 'node:crypto';
import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import type { NotificationProvider } from '@platform/providers';

import type { WebhookJob } from '../jobs/queue.js';
import { createSafeFetch, type SafeFetchFailure } from '../net/safe-fetch.js';

export type DeliveryRow = {
  id: string;
  url: string;
  secret: string;
  event: string;
  payload: unknown;
};

export interface DeliveryOutcome {
  ok: boolean;
  statusCode?: number;
  error?: string;
  /** The first part of the reply, for the attempt list. */
  reply?: string;
}

export type SendFn = ReturnType<typeof createSafeFetch>;

/** Hex HMAC-SHA256(secret, "<t>.<raw body>") — the `v1=` part of HRVoice-Signature. */
export function signPayload(secret: string, t: number, body: string): string {
  return createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
}

const WHY: Record<SafeFetchFailure, string> = {
  bad_address: 'The address cannot be used',
  not_public: 'The address is not public',
  redirect: 'The address redirected',
  timed_out: 'Timed out',
  unreachable: 'Could not connect',
  too_large: 'The reply was too large',
};
/** How much of a reply is kept for the attempt list. */
const REPLY_CHARS = 200;
/** A customer's reply is theirs: kept short, and never as control characters. */
// eslint-disable-next-line no-control-regex
const excerpt = (b: Buffer) => b.subarray(0, 1024).toString('utf8').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, REPLY_CHARS);

export async function deliverOnce(row: DeliveryRow, send: SendFn, now: Date = new Date()): Promise<DeliveryOutcome> {
  const body = JSON.stringify(row.payload);
  const t = Math.floor(now.getTime() / 1000);
  const res = await send({
    url: row.url,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'HRVoice-Signature': `t=${t},v1=${signPayload(row.secret, t, body)}`,
      'HRVoice-Event': row.event,
      'HRVoice-Delivery': row.id,
    },
    body,
    timeoutMs: 10_000,
    maxBytes: 1_048_576,
  });
  if (!res.ok) return { ok: false, error: WHY[res.reason] };
  const reply = excerpt(res.body);
  return res.status >= 200 && res.status < 300
    ? { ok: true, statusCode: res.status, reply }
    : { ok: false, statusCode: res.status, error: `HTTP ${res.status}`, reply };
}

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const MAX_AGE_MS = 24 * 3_600_000;
/** 1 attempt + retryLimit 12. */
const MAX_ATTEMPTS = 13;

/** The fifth failed delivery in a row pauses the endpoint (05 N8). */
export const FAILED_IN_A_ROW_LIMIT = 5;

export interface DeliveryDeps {
  /** The one outgoing-request guard; default refuses every private address. */
  send?: SendFn;
  now?: Date;
  /** Tells the owner when an endpoint is paused. Without it the pause still happens. */
  notifications?: Pick<NotificationProvider, 'sendEmail'> | null;
  webUrl?: string;
  logger?: { warn(obj: object, msg: string): void };
}

type Tenant = <T>(fn: Parameters<typeof withTenantContext<T>>[2]) => Promise<T>;

/** A delivery ended in failure: count it, and on the fifth in a row pause the endpoint and tell the owner once. */
async function failedForGood(tenant: Tenant, job: WebhookJob, row: DeliveryRow & { endpoint_id: string }, deps: DeliveryDeps) {
  const paused = await tenant(async (tx) => {
    const found = await tx.execute<{ failed_in_a_row: number; paused_at: string | null }>(sql`
      select failed_in_a_row, paused_at::text from webhook_endpoints
      where id = ${row.endpoint_id} and organization_id = ${job.organizationId} for update`);
    const e = found[0];
    if (!e) return false;
    const count = e.failed_in_a_row + 1;
    const pause = count >= FAILED_IN_A_ROW_LIMIT && !e.paused_at;
    await tx.execute(sql`
      update webhook_endpoints set failed_in_a_row = ${count}, paused_at = ${pause ? sql`now()` : sql`paused_at`}
      where id = ${row.endpoint_id} and organization_id = ${job.organizationId}`);
    return pause;
  });
  if (!paused || !deps.notifications) return;
  try {
    const owners = await tenant((tx) =>
      tx.execute<{ email: string }>(sql`
        select u.email::text as email
        from organization_memberships m
        join roles r on r.id = m.role_id and r.organization_id is null and r.key = 'owner'
        join users u on u.id = m.user_id
        where m.organization_id = ${job.organizationId} and m.status = 'active'`),
    );
    const settings = `${(deps.webUrl ?? '').replace(/\/+$/, '')}/settings/advanced`;
    for (const { email } of owners) {
      await deps.notifications.sendEmail({
        to: email,
        subject: 'A webhook address was paused',
        text:
          `HRVoice could not deliver to ${new URL(row.url).host} five times in a row, so we stopped sending to it.\n\n` +
          'Nothing more will be sent there until you turn it back on. Check that the address is working, then resume it' +
          (deps.webUrl ? ` in Settings: ${settings}` : ' in Settings') +
          '.',
        idempotencyKey: `webhook-paused:${row.endpoint_id}:${job.deliveryId}:${email}`,
      });
    }
  } catch (err) {
    deps.logger?.warn({ err: (err as Error).message }, 'webhooks.pause_email_failed');
  }
}

/** The WEBHOOK_QUEUE handler. Throws after a failed attempt that should be retried. */
export async function handleWebhookJob(database: Database, job: WebhookJob, deps: DeliveryDeps = {}): Promise<void> {
  const now = deps.now ?? new Date();
  const send = deps.send ?? createSafeFetch({ allowPrivate: false });
  const tenant: Tenant = (fn) => withTenantContext(database.db, { organizationId: job.organizationId, userId: SYSTEM_USER }, fn);
  const rows = await tenant((tx) =>
    tx.execute<DeliveryRow & { endpoint_id: string; status: string; attempts: number; created_at: string; disabled: boolean; paused: boolean }>(sql`
      select d.id, d.endpoint_id, d.event, d.payload, d.status, d.attempts, d.created_at::text,
             e.url, e.secret, e.disabled_at is not null as disabled, e.paused_at is not null as paused
      from webhook_deliveries d join webhook_endpoints e on e.id = d.endpoint_id
      where d.id = ${job.deliveryId} and d.organization_id = ${job.organizationId}
    `),
  );
  const row = rows[0];
  if (!row || row.status !== 'pending') return;

  const fail = (error: string) =>
    tenant((tx) =>
      tx.execute(sql`
        update webhook_deliveries set status = 'failed', last_error = ${error}
        where id = ${row.id} and organization_id = ${job.organizationId} and status = 'pending'
      `),
    );
  if (row.disabled) return void (await fail('endpoint_deleted'));
  // Paused after this one was queued: it is not sent, and it is not counted against the endpoint again.
  if (row.paused) return void (await fail('endpoint_paused'));
  if (now.getTime() - Date.parse(row.created_at) > MAX_AGE_MS) {
    return void (await fail('expired'));
  }

  const out = await deliverOnce(row, send, now);
  const attempts = row.attempts + 1;
  // Fail now rather than trusting a later job: the last retry, or past the 24 h window.
  const giveUp =
    !out.ok &&
    (attempts >= MAX_ATTEMPTS || now.getTime() - Date.parse(row.created_at) > MAX_AGE_MS);
  await tenant(async (tx) => {
    await tx.execute(sql`
      update webhook_deliveries set
        status = ${out.ok ? 'delivered' : giveUp ? 'failed' : 'pending'},
        attempts = ${attempts},
        last_status_code = ${out.statusCode ?? null},
        last_error = ${out.error ?? null},
        delivered_at = ${out.ok ? sql`now()` : sql`null`}
      where id = ${row.id} and organization_id = ${job.organizationId} and status = 'pending'
    `);
    await tx.execute(sql`
      insert into webhook_delivery_attempts (organization_id, delivery_id, attempt, at, status_code, reply, error)
      values (${job.organizationId}, ${row.id}, ${attempts}, ${now.toISOString()}::timestamptz, ${out.statusCode ?? null},
              ${out.reply ?? null}, ${out.error ?? null})
      on conflict (delivery_id, attempt) do nothing`);
    // An answer from the endpoint ends a bad run.
    if (out.ok) {
      await tx.execute(sql`
        update webhook_endpoints set failed_in_a_row = 0
        where id = ${row.endpoint_id} and organization_id = ${job.organizationId} and failed_in_a_row > 0`);
    }
  });
  if (giveUp) await failedForGood(tenant, job, row, deps);
  if (!out.ok && !giveUp) throw new Error(`webhook delivery failed: ${out.error ?? 'unknown'}`);
}

/**
 * Backstop for jobs pg-boss lost (reaped, enqueue failed): pending rows older
 * than 25 h become `failed` / `expired`. Runs every 5 minutes in the worker.
 */
export async function sweepExpiredDeliveries(database: Database, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 25 * 3_600_000).toISOString();
  // organizations is RLS-exempt; each org is then swept under its own context.
  const orgs = await withoutTenantContext(database.db, (tx) =>
    tx.execute<{ id: string }>(sql`select id from organizations`),
  );
  let swept = 0;
  // ponytail: one transaction per org, like sweepStuckPlacing; a security-definer function if org count grows large.
  for (const org of orgs) {
    const rows = await withTenantContext(
      database.db,
      { organizationId: org.id, userId: SYSTEM_USER },
      (tx) =>
        tx.execute(sql`
          update webhook_deliveries set status = 'failed', last_error = 'expired'
          where organization_id = ${org.id} and status = 'pending'
            and created_at < ${cutoff}::timestamptz
          returning id
        `),
    );
    swept += rows.length;
  }
  return swept;
}
