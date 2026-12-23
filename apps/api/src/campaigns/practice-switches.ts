/**
 * The practice-setup switches (BRD 03 section 4.10), the four the runner honours:
 *
 *   T1  short waits       retry waits and delays run in seconds: divided by a factor the tester sets
 *   T4  pretend time      the clock for hours, start times, end dates and daily counts reads a time the tester sets
 *   T7  start together    calls requested before the release time are held, then all start at that instant
 *   T9  practice line     campaign calls go only to the practice line
 *
 * Each applies to one named workspace and turns itself off after 8 hours. In production none can be turned on, the
 * runner never reads them, and the API refuses to start if any is set. None can weaken the gate: they change time,
 * pace and where a call goes, never consent, opt-out or minutes.
 */

import { sql, withPlatformAdminContext, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import { z } from 'zod';

import type { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../errors.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
export const SWITCH_IDS = ['T1', 'T4', 'T7', 'T9'] as const;
export type SwitchId = (typeof SWITCH_IDS)[number];
/** Proposed (BRD 4.10): a forgotten switch must not stay on. */
export const SWITCH_HOURS = 8;

const Iso = z.string().datetime({ offset: true });
export const SwitchValue = {
  T1: z.object({ factor: z.number().int().min(2).max(3600) }).strict(),
  T4: z.object({ at: Iso }).strict(),
  T7: z.object({ releaseAt: Iso }).strict(),
  T9: z.object({}).strict(),
} as const;

/** What is on for one workspace now. */
export interface SwitchState {
  /** Waits are divided by this; 1 when T1 is off. */
  waitFactor: number;
  /** The pretend time of T4, or null. */
  pretendNow: Date | null;
  /** T7: requests before this are held until it. */
  releaseAt: Date | null;
  /** T9: only the practice line. */
  practiceOnly: boolean;
}

export const NO_SWITCHES: SwitchState = { waitFactor: 1, pretendNow: null, releaseAt: null, practiceOnly: false };

export interface SwitchRow {
  organizationId: string;
  switch: SwitchId;
  value: Record<string, unknown>;
  setAt: string;
  expiresAt: string;
}

export interface PracticeSwitches {
  /** What is on for this workspace. In production always nothing, without reading the database. */
  read(organizationId: string): Promise<SwitchState>;
  /** The time this workspace's calls and counts read: the pretend time when T4 is on, else `real`. */
  clock(organizationId: string, real: Date): Promise<Date>;
  list(adminId: string, organizationId: string): Promise<SwitchRow[]>;
  set(adminId: string, input: { organizationId: string; switch: SwitchId; value: unknown }): Promise<SwitchRow>;
  clear(adminId: string, organizationId: string, id: SwitchId): Promise<void>;
}

export function createPracticeSwitches(deps: { database: Database; production: boolean; audit?: Pick<AuditService, 'record'> }): PracticeSwitches {
  const { database, production } = deps;
  const admin = <T>(adminId: string, fn: Parameters<typeof withPlatformAdminContext<T>>[2]) => withPlatformAdminContext(database.db, adminId, fn);
  const refuse = () => ApiError.forbidden('Practice switches do not exist in this setup.');

  const toRow = (r: { organization_id: string; switch: string; value: Record<string, unknown>; set_at: string; expires_at: string }): SwitchRow => ({
    organizationId: r.organization_id,
    switch: r.switch as SwitchId,
    value: r.value,
    setAt: new Date(r.set_at).toISOString(),
    expiresAt: new Date(r.expires_at).toISOString(),
  });

  const note = (adminId: string, organizationId: string, event: string, id: SwitchId, value: unknown) =>
    deps.audit?.record({
      organizationId,
      actorUserId: null,
      eventType: event,
      resourceType: 'practice_switch',
      resourceId: organizationId,
      // "System: practice": the change is the practice setup's, not a customer's; the admin is named for our own trail.
      metadata: { by: 'System: practice', switch: id, adminUserId: adminId, value: JSON.stringify(value ?? {}).slice(0, 200) },
    });

  return {
    async read(organizationId) {
      if (production) return NO_SWITCHES;
      const rows = await withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, (tx) =>
        tx.execute<{ switch: SwitchId; value: Record<string, unknown> }>(sql`
          select switch, value from practice_switches where organization_id = ${organizationId} and expires_at > now()`),
      );
      const state = { ...NO_SWITCHES };
      for (const r of rows) {
        if (r.switch === 'T1') state.waitFactor = Math.max(1, Number(r.value['factor']) || 1);
        if (r.switch === 'T4') state.pretendNow = new Date(String(r.value['at']));
        if (r.switch === 'T7') state.releaseAt = new Date(String(r.value['releaseAt']));
        if (r.switch === 'T9') state.practiceOnly = true;
      }
      return state;
    },

    async clock(organizationId, real) {
      return (await this.read(organizationId)).pretendNow ?? real;
    },

    async list(adminId, organizationId) {
      if (production) throw refuse();
      return admin(adminId, async (tx) =>
        (
          await tx.execute<{ organization_id: string; switch: string; value: Record<string, unknown>; set_at: string; expires_at: string }>(sql`
            select organization_id, switch, value, set_at::text, expires_at::text from practice_switches
            where organization_id = ${organizationId} and expires_at > now() order by switch`)
        ).map(toRow),
      );
    },

    async set(adminId, input) {
      if (production) throw refuse();
      const parsed = SwitchValue[input.switch].safeParse(input.value);
      if (!parsed.success) throw ApiError.validation([{ field: 'value', message: 'That value does not fit this switch.' }]);
      const found = await withoutTenantContext(database.db, (tx) => tx.execute(sql`select 1 from organizations where id = ${input.organizationId}`));
      if (found.length === 0) throw ApiError.validation([{ field: 'organizationId', message: 'There is no such workspace.' }]);
      const row = await admin(adminId, async (tx) => {
        const rows = await tx.execute<{ organization_id: string; switch: string; value: Record<string, unknown>; set_at: string; expires_at: string }>(sql`
          insert into practice_switches (organization_id, switch, value, set_by_user_id, set_at, expires_at)
          values (${input.organizationId}, ${input.switch}, ${JSON.stringify(parsed.data)}::jsonb, ${adminId}, now(), now() + make_interval(hours => ${SWITCH_HOURS}))
          on conflict (organization_id, switch) do update set value = excluded.value, set_by_user_id = excluded.set_by_user_id,
            set_at = excluded.set_at, expires_at = excluded.expires_at
          returning organization_id, switch, value, set_at::text, expires_at::text`);
        return toRow(rows[0]!);
      });
      await note(adminId, input.organizationId, 'practice.switch_set', input.switch, parsed.data);
      return row;
    },

    async clear(adminId, organizationId, id) {
      if (production) throw refuse();
      await admin(adminId, (tx) => tx.execute(sql`delete from practice_switches where organization_id = ${organizationId} and switch = ${id}`));
      await note(adminId, organizationId, 'practice.switch_cleared', id, null);
    },
  };
}

/**
 * The system refuses to start in production if any switch is set (BRD 4.10). A row left in a production database
 * (a restore from a practice copy) is found here, not trusted.
 */
export async function assertNoSwitchesInProduction(database: Database, production: boolean): Promise<void> {
  if (!production) return;
  const rows = await withoutTenantContext(database.db, (tx) => tx.execute<{ n: number }>(sql`select practice_switches_in_use() as n`));
  if ((rows[0]?.n ?? 0) > 0) {
    throw new Error('A practice switch is set in the production database. Remove it before starting: practice switches never run in production.');
  }
}
