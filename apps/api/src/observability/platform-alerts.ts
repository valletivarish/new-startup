/**
 * An email to the platform admins (PLATFORM_ADMIN_EMAILS) when something is failing on our side,
 * through the same notification queue as every other email. One email per kind per hour, in plain
 * words with how many times it happened and what to do.
 *
 * ponytail: the hour and the count live in this process (a restart can send one more). Move them to a table if
 * a second API instance makes the repeats noisy.
 */

import type { NotificationProvider } from '@platform/providers';

import type { Database } from '@platform/db';

import { readSweepStatus } from '../credits/sweep-status.js';

export type AlertKind = 'engine_error' | 'voice_supplier' | 'billing_sweep_stale';

const HOUR_MS = 3_600_000;

/** Which part of a call failed over to a backup, in words an admin can act on. */
export type SupplierPart = 'listening' | 'thinking' | 'speaking';

const WORDS: Record<AlertKind, (n: number, detail: string) => { subject: string; text: string }> = {
  engine_error: (n) => ({
    subject: 'HRVoice: calls are failing on our side',
    text:
      `${n} call${n === 1 ? '' : 's'} ended because our voice service failed (engine error) since the last alert.\n\n` +
      'What to do: open the voice service log, find the error, and restart the voice service if it is stuck. ' +
      'People who were called will be rung again once, automatically.',
  }),
  voice_supplier: (n, detail) => ({
    subject: 'HRVoice: a voice supplier is failing',
    text:
      `${n} call${n === 1 ? '' : 's'} moved to a backup since the last alert (${detail}). Callers were not cut off, but the main one is failing.\n\n` +
      'What to do: check the supplier account for a spent credit, a limit or an outage, and top it up or raise the limit. ' +
      'If nothing is done, the backup carries on, at a different quality and cost.',
  }),
  billing_sweep_stale: (n) => ({
    subject: 'HRVoice: the billing sweep has stopped',
    text:
      `The billing sweep has not run for about ${n} hour${n === 1 ? '' : 's'}. Until it runs, finished calls may stay unbilled and renewals may not start.\n\n` +
      'What to do: check that the API service is running and read its log for "credits.sweep_failed". Restarting the API service starts a sweep at once.',
  }),
};

export interface PlatformAlerts {
  /** Counts one more event of this kind; sends the email when none went out for it in the last hour. Never throws. */
  raise(kind: AlertKind, detail?: { count?: number; text?: string; /** The count is a level (hours stale), not an event to add up. */ level?: boolean }): Promise<void>;
}

export function createPlatformAlerts(deps: {
  notifications: Pick<NotificationProvider, 'sendEmail'>;
  adminEmails: readonly string[];
  now?: () => Date;
  logger?: { warn(obj: object, msg: string): void };
}): PlatformAlerts {
  const now = deps.now ?? (() => new Date());
  const state = new Map<AlertKind, { lastSentAt: number; lastWarnedAt: number; pending: number; details: Set<string> }>();
  return {
    async raise(kind, detail = {}) {
      try {
        const t = now().getTime();
        const s = state.get(kind) ?? { lastSentAt: 0, lastWarnedAt: 0, pending: 0, details: new Set<string>() };
        state.set(kind, s);
        s.pending = detail.level ? (detail.count ?? 1) : s.pending + (detail.count ?? 1);
        if (detail.text) s.details.add(detail.text);
        if (t - s.lastSentAt < HOUR_MS) return;
        if (deps.adminEmails.length === 0) {
          // The count is kept: the next raise with an address set still tells them how many. Logged once an hour.
          if (t - s.lastWarnedAt >= HOUR_MS) {
            s.lastWarnedAt = t;
            deps.logger?.warn({ kind }, 'alerts.no_admin_emails');
          }
          return;
        }
        const { subject, text } = WORDS[kind](s.pending, [...s.details].join(', ') || 'a supplier');
        const bucket = Math.floor(t / HOUR_MS);
        // The hour is taken before the sends, so raises that arrive while they run only add to the count.
        const taken = { lastSentAt: s.lastSentAt, pending: s.pending, details: [...s.details] };
        s.lastSentAt = t;
        s.pending = 0;
        s.details.clear();
        // Each admin on their own: one bad address must not silence the others.
        const sent = await Promise.allSettled(
          deps.adminEmails.map((to) => deps.notifications.sendEmail({ to, subject, text, idempotencyKey: `alert:${kind}:${bucket}:${to}` })),
        );
        if (sent.every((r) => r.status === 'rejected')) {
          // Nobody got it: the hour is not used up, and the count goes back.
          s.lastSentAt = taken.lastSentAt;
          s.pending += taken.pending;
          for (const d of taken.details) s.details.add(d);
          throw (sent[0] as PromiseRejectedResult).reason;
        }
      } catch (err) {
        deps.logger?.warn({ kind, err: (err as Error).message }, 'alerts.send_failed');
      }
    },
  };
}

/** Raises billing_sweep_stale when the last sweep is over three hours old. Returns whether it is stale. */
export async function alertIfSweepStale(database: Database, alerts: PlatformAlerts, at: Date = new Date()): Promise<boolean> {
  const sweep = await readSweepStatus(database, at);
  if (!sweep?.stale) return false;
  await alerts.raise('billing_sweep_stale', { count: Math.max(3, Math.floor((at.getTime() - new Date(sweep.lastRunAt).getTime()) / HOUR_MS)), level: true });
  return true;
}
