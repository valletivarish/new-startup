/**
 * The calling numbers our team manages without a code release (04 F1, F3).
 *
 *   NumberBook      what the providers read when they ask "which numbers can I dial from?": the shared pool in the
 *                   database, refreshed every half minute and after each staff change. With no pool number it says
 *                   nothing, and the provider uses the numbers in the environment as before.
 *   NumbersService  staff add, assign (to a workspace, and to one of its assistants), release and look at a number;
 *                   an incoming call asks it whether the number rung is ours, in use, or released.
 *
 * A number assigned to a workspace is not lent to anyone else's calls: it stays out of the pool, so a call back
 * reaches the company that made the call.
 * A campaign names one of its workspace's own numbers (F12): the dial goes out from it and a call back reaches the
 * assistant that number is assigned to (campaigns are checked for the match; agent-calls.service.ts ownLine).
 * A number whose answer rate is too low rests (F16): restWeakNumbers, once a day, takes it out of the pool.
 * ponytail: a workspace's own number is dialled only while its carrier still has a pool number to count as connected.
 */

import { sql, withPlatformAdminContext, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import type { NotificationProvider } from '@platform/providers';

import type { AuditService } from '../audit/audit.service.js';
import { toCallE164 } from '../contacts/phone.js';
import { ApiError } from '../errors.js';
import type { PhoneProviderId } from './phone-provider.js';

const NIL_USER = '00000000-0000-0000-0000-000000000000';
const REFRESH_MS = 30_000;
const HEALTH_HOURS = 24;

/** What a provider asks for its caller IDs. Undefined: nothing in the database, use the environment. */
export interface NumberSource {
  numbers(provider: PhoneProviderId): string[] | undefined;
}

export class NumberBook implements NumberSource {
  private pool: Map<string, string[]> | null = null;
  private timer: NodeJS.Timeout | null = null;

  numbers(provider: PhoneProviderId): string[] | undefined {
    // A pool that exists but holds none for this carrier means "none": staff took them away on purpose.
    return this.pool ? (this.pool.get(provider) ?? []) : undefined;
  }

  /** Replace the pool; an empty list puts the environment back in charge. */
  set(rows: readonly { number: string; provider: string }[]): void {
    if (rows.length === 0) {
      this.pool = null;
      return;
    }
    const next = new Map<string, string[]>();
    for (const r of rows) next.set(r.provider, [...(next.get(r.provider) ?? []), `+${r.number}`]);
    this.pool = next;
  }

  async refresh(database: Database): Promise<void> {
    const rows = await withoutTenantContext(database.db, (tx) =>
      tx.execute<{ pool_number: string; pool_provider: string }>(sql`select pool_number, pool_provider from calling_number_pool()`),
    );
    this.set(rows.map((r) => ({ number: r.pool_number, provider: r.pool_provider })));
  }

  /** Keep the pool fresh. A failed read leaves the last pool in place (a database blip must not stop the phone line). */
  start(database: Database, onError: (err: unknown) => void = () => undefined): void {
    if (this.timer) return;
    const tick = () => this.refresh(database).catch(onError);
    void tick();
    this.timer = setInterval(tick, REFRESH_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

export interface NumberRow {
  id: string;
  number: string;
  provider: PhoneProviderId;
  label: string;
  status: 'active' | 'released';
  organizationId: string | null;
  organizationName: string | null;
  agentId: string | null;
  createdAt: string;
  releasedAt: string | null;
  /** Set when the answer rate fell too low: the number is not picked for calls until staff put it back (F16). */
  restedAt: string | null;
  /** Calls placed from it in the last day and how many hit a line fault. Null for a number never dialled from. */
  health: { calls: number; connected: number; trouble: number; periodHours: number };
}

export type NumberStatus = 'in_use' | 'unassigned' | 'released' | 'unknown';

export interface NumbersService {
  list(adminId: string): Promise<NumberRow[]>;
  add(adminId: string, input: { number: string; provider: PhoneProviderId; label?: string; organizationId?: string | null; agentId?: string | null }): Promise<NumberRow>;
  update(adminId: string, id: string, input: { label?: string; organizationId?: string | null; agentId?: string | null }): Promise<NumberRow>;
  release(adminId: string, id: string): Promise<NumberRow>;
  /** Put a rested number back in the pool. */
  unrest(adminId: string, id: string): Promise<NumberRow>;
  /** An incoming call: is this number one of ours? `digits` is the number rung, with or without a plus. */
  lookup(digits: string): Promise<{ status: NumberStatus; organizationId: string | null; agentId: string | null }>;
}

type Row = {
  id: string; number: string; provider: PhoneProviderId; label: string; status: 'active' | 'released'; organization_id: string | null;
  organization_name: string | null; agent_id: string | null; created_at: string; released_at: string | null; rested_at: string | null;
};

export function createNumbers(deps: { database: Database; audit: Pick<AuditService, 'record'>; book?: NumberBook }): NumbersService {
  const { database } = deps;
  const admin = <T>(adminId: string, fn: Parameters<typeof withPlatformAdminContext<T>>[2]) => withPlatformAdminContext(database.db, adminId, fn);
  const digitsOf = (raw: string) => {
    const e164 = toCallE164(raw);
    if (!e164) throw ApiError.validation([{ field: 'number', message: 'That number doesn’t look right. Use the full number, like +919876543210.' }]);
    return e164.slice(1);
  };

  const SELECT = sql`
    select n.id, n.number, n.provider, n.label, n.status, n.organization_id, o.name as organization_name, n.agent_id,
           n.created_at::text, n.released_at::text, n.rested_at::text
    from calling_numbers n left join organizations o on o.id = n.organization_id`;

  async function shape(tx: Parameters<Parameters<typeof withPlatformAdminContext>[2]>[0], r: Row): Promise<NumberRow> {
    const since = new Date(Date.now() - HEALTH_HOURS * 3_600_000).toISOString();
    const h = (await tx.execute<{ health_calls: number; health_connected: number; health_trouble: number }>(sql`
      select health_calls, health_connected, health_trouble from calling_number_health(${r.number}, ${since}::timestamptz)`))[0];
    return {
      id: r.id,
      number: `+${r.number}`,
      provider: r.provider,
      label: r.label,
      status: r.status,
      organizationId: r.organization_id,
      organizationName: r.organization_name,
      agentId: r.agent_id,
      createdAt: new Date(r.created_at).toISOString(),
      releasedAt: r.released_at ? new Date(r.released_at).toISOString() : null,
      restedAt: r.rested_at ? new Date(r.rested_at).toISOString() : null,
      health: { calls: h?.health_calls ?? 0, connected: h?.health_connected ?? 0, trouble: h?.health_trouble ?? 0, periodHours: HEALTH_HOURS },
    };
  }

  /** The workspace must exist, and an assistant must be one of its own (the foreign key alone would accept another company's). */
  async function checkTarget(organizationId: string | null, agentId: string | null) {
    if (agentId && !organizationId) throw ApiError.validation([{ field: 'agentId', message: 'Assign the number to a workspace before an assistant.' }]);
    if (!organizationId) return;
    const found = await withoutTenantContext(database.db, (tx) => tx.execute(sql`select 1 from organizations where id = ${organizationId}`));
    if (found.length === 0) throw ApiError.validation([{ field: 'organizationId', message: 'There is no such workspace.' }]);
    if (!agentId) return;
    const agent = await withTenantContext(database.db, { organizationId, userId: NIL_USER }, (tx) =>
      tx.execute(sql`select 1 from agents where id = ${agentId} and organization_id = ${organizationId} and status <> 'archived'`),
    );
    if (agent.length === 0) throw ApiError.validation([{ field: 'agentId', message: 'That assistant is not in this workspace.' }]);
  }

  const record = (adminId: string, eventType: string, row: NumberRow, extra: Record<string, string | null> = {}) =>
    deps.audit.record({
      organizationId: null,
      actorUserId: adminId,
      eventType,
      resourceType: 'calling_number',
      resourceId: row.id,
      metadata: { number: row.number, provider: row.provider, ...extra },
    });

  const refreshBook = () => deps.book?.refresh(database).catch(() => undefined);

  return {
    async list(adminId) {
      return admin(adminId, async (tx) => {
        const rows = await tx.execute<Row>(sql`${SELECT} order by (n.status = 'active') desc, n.created_at, n.number`);
        return Promise.all(rows.map((r) => shape(tx, r)));
      });
    },

    async add(adminId, input) {
      const digits = digitsOf(input.number);
      const organizationId = input.organizationId ?? null;
      const agentId = input.agentId ?? null;
      await checkTarget(organizationId, agentId);
      const row = await admin(adminId, async (tx) => {
        // A released number can be added again; one in use cannot.
        const rows = await tx.execute<{ id: string }>(sql`
          insert into calling_numbers (number, provider, label, organization_id, agent_id, created_by_user_id)
          values (${digits}, ${input.provider}, ${input.label ?? ''}, ${organizationId}, ${agentId}, ${adminId})
          on conflict (number) do update set provider = excluded.provider, label = excluded.label, organization_id = excluded.organization_id,
            agent_id = excluded.agent_id, status = 'active', released_at = null, updated_at = now()
          where calling_numbers.status = 'released'
          returning id`);
        if (!rows[0]) throw ApiError.conflict('That number is already in the list.');
        return shape(tx, (await tx.execute<Row>(sql`${SELECT} where n.id = ${rows[0].id}`))[0]!);
      });
      await record(adminId, 'number.added', row);
      if (organizationId) await record(adminId, 'number.assigned', row, { organizationId, agentId });
      await refreshBook();
      return row;
    },

    async update(adminId, id, input) {
      const current = await admin(adminId, async (tx) => (await tx.execute<Row>(sql`${SELECT} where n.id = ${id}`))[0]);
      if (!current) throw ApiError.notFound('Number');
      if (current.status === 'released') throw ApiError.conflict('This number was released. Add it again to use it.');
      const organizationId = input.organizationId === undefined ? current.organization_id : input.organizationId;
      // Moving a number to another workspace (or the pool) drops the assistant, which belonged to the old one.
      const agentId = input.agentId !== undefined ? input.agentId : organizationId === current.organization_id ? current.agent_id : null;
      await checkTarget(organizationId, agentId);
      const row = await admin(adminId, async (tx) => {
        await tx.execute(sql`
          update calling_numbers set label = ${input.label ?? current.label}, organization_id = ${organizationId}, agent_id = ${agentId}, updated_at = now()
          where id = ${id}`);
        return shape(tx, (await tx.execute<Row>(sql`${SELECT} where n.id = ${id}`))[0]!);
      });
      if (organizationId !== current.organization_id || agentId !== current.agent_id) {
        await record(adminId, organizationId ? 'number.assigned' : 'number.unassigned', row, { organizationId, agentId });
      }
      await refreshBook();
      return row;
    },

    async release(adminId, id) {
      const row = await admin(adminId, async (tx) => {
        const rows = await tx.execute<{ id: string }>(sql`
          update calling_numbers set status = 'released', organization_id = null, agent_id = null, released_at = coalesce(released_at, now()), updated_at = now()
          where id = ${id} returning id`);
        if (!rows[0]) throw ApiError.notFound('Number');
        return shape(tx, (await tx.execute<Row>(sql`${SELECT} where n.id = ${id}`))[0]!);
      });
      await record(adminId, 'number.released', row);
      await refreshBook();
      return row;
    },

    async unrest(adminId, id) {
      const row = await admin(adminId, async (tx) => {
        const rows = await tx.execute<{ id: string }>(sql`
          update calling_numbers set rested_at = null, updated_at = now() where id = ${id} and status = 'active' returning id`);
        if (!rows[0]) throw ApiError.notFound('Number');
        return shape(tx, (await tx.execute<Row>(sql`${SELECT} where n.id = ${id}`))[0]!);
      });
      await record(adminId, 'number.unrested', row);
      await refreshBook();
      return row;
    },

    async lookup(raw) {
      const digits = raw.replace(/\D/g, '');
      if (!/^[1-9][0-9]{7,14}$/.test(digits)) return { status: 'unknown', organizationId: null, agentId: null };
      const rows = await withoutTenantContext(database.db, (tx) =>
        tx.execute<{ number_status: string; number_org: string | null; number_agent: string | null }>(sql`
          select number_status, number_org, number_agent from calling_number_lookup(${digits})`),
      );
      const r = rows[0];
      if (!r) return { status: 'unknown', organizationId: null, agentId: null };
      if (r.number_status === 'released') return { status: 'released', organizationId: null, agentId: null };
      return { status: r.number_org ? 'in_use' : 'unassigned', organizationId: r.number_org, agentId: r.number_agent };
    },
  };
}

/**
 * An answer rate below this share rests a number. A placeholder: the real figure is unknown until 100 real calls per
 * number have been measured (04 open question 9), so it is one named constant, easy to change and easy to find.
 */
export const REST_BELOW_PERCENT = 10;
/** A number is judged only once it has this many calls in the period; fewer say nothing. */
export const JUDGE_AFTER_CALLS = 100;
const JUDGE_DAYS = 7;

export interface NumberHealthDeps {
  database: Database;
  book?: NumberBook;
  notifications?: Pick<NotificationProvider, 'sendEmail'>;
  adminEmails: readonly string[];
  belowPercent?: number;
  minCalls?: number;
  logger?: { warn(obj: object, msg: string): void };
}

/**
 * F16, run every day (any number of times is safe): each number the calls are picked from is judged on the last week's
 * calls. A number with enough calls and too few answered is rested, and the platform admins are told once, by the one
 * process that rested it. Returns the numbers rested now.
 */
export async function restWeakNumbers(deps: NumberHealthDeps, now: Date): Promise<string[]> {
  const { database } = deps;
  const since = new Date(now.getTime() - JUDGE_DAYS * 86_400_000).toISOString();
  const numbers = await withoutTenantContext(database.db, (tx) => tx.execute<{ judge_number: string }>(sql`select judge_number from calling_numbers_to_judge()`));
  const rested: string[] = [];
  let left = numbers.length;
  for (const { judge_number: number } of numbers) {
    const h = (
      await withoutTenantContext(database.db, (tx) =>
        tx.execute<{ health_calls: number; health_connected: number }>(sql`select health_calls, health_connected from calling_number_health(${number}, ${since}::timestamptz)`),
      )
    )[0];
    const calls = h?.health_calls ?? 0;
    if (calls < (deps.minCalls ?? JUDGE_AFTER_CALLS)) continue;
    const percent = Math.round(((h?.health_connected ?? 0) / calls) * 100);
    if (percent >= (deps.belowPercent ?? REST_BELOW_PERCENT)) continue;
    // The last number in the pool is never rested: that would stop every call. Staff are told by the log, and decide.
    if (left <= 1) {
      deps.logger?.warn({ number: `+${number}`, percent }, 'numbers.last_number_weak');
      continue;
    }
    const done = await withoutTenantContext(database.db, (tx) => tx.execute<{ done: boolean }>(sql`select calling_number_rest(${number}) as done`));
    if (!done[0]?.done) continue;
    left--;
    rested.push(number);
    await deps.book?.refresh(database).catch(() => undefined);
    const text =
      `The calling number +${number} answered ${h?.health_connected} of its last ${calls} calls (${percent}%). ` +
      'It is no longer picked for calls, so people stop seeing a number that is not being answered.\n\n' +
      'What to do: check whether the number is being marked as spam. When it is fine, put it back from the numbers list in the admin area.';
    for (const to of deps.adminEmails) {
      await deps.notifications
        ?.sendEmail({ to, subject: 'HRVoice: a calling number was rested', text, idempotencyKey: `number-rested:${number}:${to}` })
        .catch((err: unknown) => deps.logger?.warn({ err: (err as Error).message }, 'numbers.rest_email_failed'));
    }
  }
  return rested;
}
