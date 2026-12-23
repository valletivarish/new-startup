/**
 * Usage in minutes and per-company limits. Minutes come from the credit ledger (credits/): what each
 * call that started in the month was charged, by the second. Practice counts only for what was
 * charged; test and sample calls never.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import { balanceSql } from '../credits/ledger.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const IST_OFFSET_MS = 330 * 60_000;

export interface MonthUsage {
  month: string;
  /** Real phone calls started in the month (outgoing and incoming). */
  callsPlaced: number;
  /** Of those, calls that used minutes (answered by a person, 10 seconds or longer). */
  callsCharged: number;
  minutesUsed: number;
  /** Minutes left now, across free and paid. */
  minutesLeft: number;
}

export interface OrgLimits {
  callsPerDay: number;
  maxConcurrent: number;
  monthlyCap: number | null;
  /** Longest hiring call in minutes; null = the 8-minute default. */
  maxCallMinutes: number | null;
}
export interface UsageService {
  month(organizationId: string, month: string): Promise<MonthUsage>;
  getLimits(organizationId: string): Promise<OrgLimits>;
  setLimits(organizationId: string, limits: OrgLimits): Promise<OrgLimits>;
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export function createUsageService(database: Database): UsageService {
  const tenant = <T>(organizationId: string, fn: Parameters<typeof withTenantContext<T>>[2]) =>
    withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, fn);

  const readLimits = (organizationId: string) =>
    tenant(organizationId, (tx) =>
      tx.execute<Record<string, unknown>>(sql`
        select calls_per_day, max_concurrent, monthly_cap, max_call_seconds
        from org_call_limits where organization_id = ${organizationId}
      `),
    ).then((rows): OrgLimits => {
      const r = rows[0];
      return {
        callsPerDay: r ? Number(r['calls_per_day']) : 50,
        maxConcurrent: r ? Number(r['max_concurrent']) : 3,
        monthlyCap: r ? num(r['monthly_cap']) : null,
        maxCallMinutes: r && r['max_call_seconds'] !== null ? Number(r['max_call_seconds']) / 60 : null,
      };
    });

  return {
    async month(organizationId, month) {
      const [y, m] = month.split('-').map(Number) as [number, number];
      const start = new Date(Date.UTC(y, m - 1, 1) - IST_OFFSET_MS).toISOString();
      const end = new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS).toISOString();
      const rows = await tenant(organizationId, (tx) =>
        tx.execute<{ placed: number; charged: number; used: string; left: string }>(sql`
          select (count(*) filter (where s.channel = 'phone' and not vs.is_test))::int as placed,
                 (count(*) filter (where d.used > 0))::int as charged,
                 coalesce(sum(d.used), 0)::text as used,
                 ${balanceSql(organizationId)}::text as left
          from voice_sessions vs
          join agent_sessions s on s.id = vs.session_id
          left join lateral (
            select -sum(l.milli_credits) as used from credit_ledger l
            where l.voice_session_id = vs.id and l.kind in ('debit', 'adjustment')
          ) d on true
          where vs.organization_id = ${organizationId}
            -- practice past the free minutes is charged too, so it is on the line
            and (d.used > 0 or (s.channel = 'phone' and not vs.is_test))
            and not exists (select 1 from jobs sj where sj.id = vs.job_id and sj.is_sample)
            -- a dial the carrier refused rang nobody: it is no call
            and vs.provision_snapshot->>'dialRefused' is distinct from 'true'
            and vs.started_at >= ${start}::timestamptz and vs.started_at < ${end}::timestamptz
        `),
      );
      const r = rows[0];
      const minutes = (milli: string | undefined) => Math.round(Number(milli ?? 0) / 100) / 10;
      return {
        month,
        callsPlaced: r?.placed ?? 0,
        callsCharged: r?.charged ?? 0,
        minutesUsed: minutes(r?.used),
        minutesLeft: minutes(r?.left),
      };
    },

    getLimits: readLimits,

    async setLimits(organizationId, l) {
      try {
        await tenant(organizationId, (tx) =>
          tx.execute(sql`
            insert into org_call_limits
              (organization_id, calls_per_day, max_concurrent, monthly_cap, max_call_seconds)
            values (${organizationId}, ${l.callsPerDay}, ${l.maxConcurrent}, ${l.monthlyCap},
                    ${l.maxCallMinutes === null ? null : Math.round(l.maxCallMinutes * 60)})
            on conflict (organization_id) do update set
              calls_per_day = excluded.calls_per_day, max_concurrent = excluded.max_concurrent,
              monthly_cap = excluded.monthly_cap, max_call_seconds = excluded.max_call_seconds,
              updated_at = now()
          `),
        );
      } catch (e) {
        // Unknown organization: the foreign key rejects the insert.
        if ((e as { code?: string; cause?: { code?: string } }).cause?.code === '23503' ||
            (e as { code?: string }).code === '23503') throw ApiError.notFound('Organization');
        throw e;
      }
      return readLimits(organizationId);
    },
  };
}
