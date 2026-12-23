/**
 * A workspace's own call limits (06 O8, O20; main BRD ruling 6). The Owner or an Administrator can lower the calls a day,
 * the calls at once and the longest call, never raise them: only a platform admin can, through the staff screen.
 * The numbers live in org_call_limits, the same row the dial counts against, so a lowered limit holds from the next call
 * (calls already running are not cut).
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../errors.js';
import { DEFAULT_MAX_CALL_SECONDS } from './credits.service.js';

export interface CallLimits {
  callsPerDay: number;
  callsAtOnce: number;
  longestCallSeconds: number;
}

/** The lowest a workspace can set each limit to. */
export const LOWEST: CallLimits = { callsPerDay: 1, callsAtOnce: 1, longestCallSeconds: 60 };

export interface CallLimitsView extends CallLimits {
  /** What the workspace cannot go above: its limits today. Raising them is for our team. */
  ceiling: CallLimits;
  lowest: CallLimits;
}

export type LimitChange = Partial<CallLimits>;

const COLUMN: Record<keyof CallLimits, string> = {
  callsPerDay: 'calls_per_day',
  callsAtOnce: 'max_concurrent',
  longestCallSeconds: 'max_call_seconds',
};
const LABEL: Record<keyof CallLimits, string> = { callsPerDay: 'calls a day', callsAtOnce: 'calls at once', longestCallSeconds: 'the longest call in seconds' };

export interface CallLimitsService {
  get(organizationId: string): Promise<CallLimitsView>;
  /** Lowers the named limits. Refuses a raise, or a value under the lowest, and says which. */
  lower(actor: { organizationId: string; userId: string }, change: LimitChange): Promise<CallLimitsView>;
}

export function createCallLimits(deps: { database: Database; audit: Pick<AuditService, 'record'>; defaultLongestSeconds?: number }): CallLimitsService {
  const fallbackSeconds = deps.defaultLongestSeconds ?? DEFAULT_MAX_CALL_SECONDS;
  type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];
  const tenant = <T>(organizationId: string, userId: string, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(deps.database.db, { organizationId, userId }, fn);

  async function read(tx: Tx, organizationId: string): Promise<CallLimits & { monthlyCap: number | null; storedSeconds: number | null; stored: boolean }> {
    const rows = await tx.execute<{ calls_per_day: number; max_concurrent: number; max_call_seconds: number | null; monthly_cap: number | null }>(sql`
      select calls_per_day, max_concurrent, max_call_seconds, monthly_cap from org_call_limits where organization_id = ${organizationId}`);
    const r = rows[0];
    return {
      callsPerDay: r?.calls_per_day ?? 50,
      callsAtOnce: r?.max_concurrent ?? 3,
      longestCallSeconds: r?.max_call_seconds ?? fallbackSeconds,
      monthlyCap: r?.monthly_cap ?? null,
      storedSeconds: r?.max_call_seconds ?? null,
      stored: Boolean(r),
    };
  }
  const view = (c: CallLimits): CallLimitsView => ({
    callsPerDay: c.callsPerDay,
    callsAtOnce: c.callsAtOnce,
    longestCallSeconds: c.longestCallSeconds,
    ceiling: { callsPerDay: c.callsPerDay, callsAtOnce: c.callsAtOnce, longestCallSeconds: c.longestCallSeconds },
    lowest: LOWEST,
  });

  return {
    async get(organizationId) {
      return view(await tenant(organizationId, '00000000-0000-0000-0000-000000000000', (tx) => read(tx, organizationId)));
    },

    async lower(actor, change) {
      const keys = (Object.keys(change) as (keyof CallLimits)[]).filter((k) => change[k] !== undefined);
      if (keys.length === 0) throw ApiError.validation([{ field: '(body)', message: 'Say which limit to lower.' }]);
      const { before, after } = await tenant(actor.organizationId, actor.userId, async (tx) => {
        // Two people lowering at once take turns, so each is compared with what the other left.
        await tx.execute(sql`select id from organizations where id = ${actor.organizationId} for update`);
        const now = await read(tx, actor.organizationId);
        const problems = keys.flatMap((k) => {
          const v = change[k]!;
          if (!Number.isInteger(v)) return [{ field: k, message: 'Use a whole number.' }];
          if (v > now[k]) return [{ field: k, message: 'Only our team can raise this limit. Contact us.' }];
          if (v < LOWEST[k]) return [{ field: k, message: `The lowest is ${LOWEST[k]}, for ${LABEL[k]}.` }];
          return [];
        });
        if (problems.length > 0) throw ApiError.validation(problems);
        const next = { ...now, ...Object.fromEntries(keys.map((k) => [k, change[k]!])) } as typeof now;
        // The longest call stays "the default" in the row until someone sets it.
        const seconds = change.longestCallSeconds ?? now.storedSeconds;
        await tx.execute(sql`
          insert into org_call_limits (organization_id, calls_per_day, max_concurrent, monthly_cap, max_call_seconds)
          values (${actor.organizationId}, ${next.callsPerDay}, ${next.callsAtOnce}, ${now.monthlyCap}, ${seconds})
          on conflict (organization_id) do update set
            calls_per_day = excluded.calls_per_day, max_concurrent = excluded.max_concurrent,
            max_call_seconds = excluded.max_call_seconds, updated_at = now()`);
        return { before: now, after: next };
      });
      for (const k of keys) {
        if (before[k] === after[k]) continue;
        await deps.audit.record({
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          eventType: 'limits.changed',
          resourceType: 'org_call_limits',
          resourceId: actor.organizationId,
          metadata: { limit: COLUMN[k], old: before[k], new: after[k] },
        });
      }
      return view(after);
    },
  };
}
