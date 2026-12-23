/**
 * What a calling number does with a call (04 F5): rules by day and time of day, by the list the caller is on, and
 * what to do otherwise. The first rule that matches wins. No rule matching keeps today's behaviour: the number's own
 * assistant answers. A rule whose assistant was paused or archived is passed over, so the next rule decides.
 *
 * `ruleMatches` is pure (the clock is a parameter) so the hour boundaries can be tested to the minute.
 * ponytail: a rule holds one time window and one list; several windows are several rules.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import { toCallE164 } from '../contacts/phone.js';
import { ApiError } from '../errors.js';

/** The workspace's clock (calling hours are India time). */
export const WORKSPACE_ZONE = 'Asia/Kolkata';
export const MAX_RULES_PER_NUMBER = 20;

export interface NumberRule {
  id: string;
  /** 0 Sunday to 6 Saturday; null = every day. */
  days: number[] | null;
  /** Minutes after midnight; `to` is not included. Both null = all day. from > to crosses midnight. */
  fromMinute: number | null;
  toMinute: number | null;
  /** IANA name; null = the workspace's. */
  timeZone: string | null;
  listId: string | null;
  action: 'assistant' | 'person';
  agentId: string | null;
  personNumber: string | null;
}

const zones = new Map<string, Intl.DateTimeFormat>();
/** Weekday (0 Sunday) and minute of day on a wall clock in `zone`. */
function wallClock(at: Date, zone: string): { dow: number; minute: number } {
  let f = zones.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
    zones.set(zone, f);
  }
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(p['weekday'])), minute: Number(p['hour']) * 60 + Number(p['minute']) };
}

export const validZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** Does every condition the rule sets hold at `at`, for a caller on `lists`? A rule with no condition always does. */
export function ruleMatches(rule: NumberRule, at: Date, lists: ReadonlySet<string>): boolean {
  if (rule.listId && !lists.has(rule.listId)) return false;
  const { fromMinute: from, toMinute: to } = rule;
  if (!rule.days && from === null) return true;
  const { dow, minute } = wallClock(at, rule.timeZone ?? WORKSPACE_ZONE);
  // A window across midnight belongs to the day it started on: Friday 8 pm to 8 am still holds on Saturday at 3 am.
  let day = dow;
  if (from !== null && to !== null) {
    if (from < to) {
      if (minute < from || minute >= to) return false;
    } else if (minute >= from) {
      // evening part: today
    } else if (minute < to) {
      day = (dow + 6) % 7;
    } else {
      return false;
    }
  }
  return !rule.days || rule.days.includes(day);
}

export type RuleAnswer = { kind: 'default' } | { kind: 'assistant'; agentId: string } | { kind: 'person'; to: string };

/** The first rule that matches and can be carried out. `usable` says whether its target is there (assistant live, hand-over on). */
export function firstMatch(rules: readonly NumberRule[], at: Date, lists: ReadonlySet<string>, usable: (r: NumberRule) => boolean): RuleAnswer {
  for (const r of rules) {
    if (!ruleMatches(r, at, lists) || !usable(r)) continue;
    return r.action === 'assistant' ? { kind: 'assistant', agentId: r.agentId! } : { kind: 'person', to: r.personNumber! };
  }
  return { kind: 'default' };
}

export interface RuleInput {
  days?: number[] | null;
  fromMinute?: number | null;
  toMinute?: number | null;
  timeZone?: string | null;
  listId?: string | null;
  action: 'assistant' | 'person';
  agentId?: string | null;
  personNumber?: string | null;
}

export interface NumberView {
  id: string;
  number: string;
  label: string;
  agentId: string | null;
}

export interface NumberRulesService {
  /** The workspace's own calling numbers. */
  numbers(organizationId: string): Promise<NumberView[]>;
  rules(organizationId: string, numberId: string): Promise<(NumberRule & { position: number })[]>;
  /** Replaces the whole ordered list (the order is the position). */
  replace(actor: { organizationId: string; userId: string }, numberId: string, rules: readonly RuleInput[]): Promise<(NumberRule & { position: number })[]>;
  /** Which rule answers this call: for the number rung (digits), a caller (digits) and a moment. */
  resolve(organizationId: string, calledDigits: string, callerDigits: string, at: Date): Promise<RuleAnswer>;
  /** Whether a rule may pass a call to a person (F6 is on). */
  handoverAvailable(): boolean;
}

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];
type Row = {
  id: string; position: number; days: number[] | null; from_minute: number | null; to_minute: number | null; time_zone: string | null;
  list_id: string | null; action: 'assistant' | 'person'; agent_id: string | null; person_number: string | null; agent_status?: string | null;
};
const toRule = (r: Row): NumberRule & { position: number } => ({
  id: r.id, position: r.position, days: r.days, fromMinute: r.from_minute, toMinute: r.to_minute, timeZone: r.time_zone,
  listId: r.list_id, action: r.action, agentId: r.agent_id, personNumber: r.person_number,
});

export function createNumberRules(deps: {
  database: Database;
  audit: Pick<AuditService, 'record'>;
  /** F6 on: a rule may pass a call to a person. */
  handoverAvailable: () => boolean;
}): NumberRulesService {
  const tenant = <T>(a: { organizationId: string; userId?: string }, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(deps.database.db, { organizationId: a.organizationId, userId: a.userId ?? '00000000-0000-0000-0000-000000000000' }, fn);

  async function owned(tx: Tx, organizationId: string, numberId: string) {
    const rows = await tx.execute(sql`select 1 from calling_numbers where id = ${numberId} and organization_id = ${organizationId} and status = 'active'`);
    if (rows.length === 0) throw ApiError.notFound('Calling number');
  }

  const select = (tx: Tx, organizationId: string, numberId: string) =>
    tx.execute<Row>(sql`
      select r.id, r.position, r.days, r.from_minute, r.to_minute, r.time_zone, r.list_id, r.action, r.agent_id, r.person_number, a.status as agent_status
      from number_rules r left join agents a on a.id = r.agent_id and a.organization_id = r.organization_id
      where r.organization_id = ${organizationId} and r.calling_number_id = ${numberId}
      order by r.position, r.created_at`);

  const bad = (field: string, message: string) => ApiError.validation([{ field, message }]);

  return {
    handoverAvailable: deps.handoverAvailable,

    numbers: (organizationId) =>
      tenant({ organizationId }, async (tx) =>
        (
          await tx.execute<{ id: string; number: string; label: string; agent_id: string | null }>(sql`
            select id, number, label, agent_id from calling_numbers
            where organization_id = ${organizationId} and status = 'active' order by created_at, number`)
        ).map((r) => ({ id: r.id, number: `+${r.number}`, label: r.label, agentId: r.agent_id })),
      ),

    rules: (organizationId, numberId) =>
      tenant({ organizationId }, async (tx) => {
        await owned(tx, organizationId, numberId);
        return (await select(tx, organizationId, numberId)).map(toRule);
      }),

    async replace(actor, numberId, rules) {
      if (rules.length > MAX_RULES_PER_NUMBER) throw bad('rules', `A number can have up to ${MAX_RULES_PER_NUMBER} rules.`);
      const out = await tenant(actor, async (tx) => {
        // Two saves of the same number's rules at once go one after the other.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${numberId}, 67))`);
        await owned(tx, actor.organizationId, numberId);
        const clean: Row[] = [];
        for (const [i, r] of rules.entries()) {
          const at = `rules.${i}`;
          // No days at all would mean every day, the opposite of what an empty choice says.
          if (r.days && r.days.length === 0) throw bad(`${at}.days`, 'Choose at least one day, or leave days out for every day.');
          const days = r.days ? [...new Set(r.days)].sort() : null;
          if (days?.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw bad(`${at}.days`, 'Days run from 0 (Sunday) to 6 (Saturday).');
          const from = r.fromMinute ?? null;
          const to = r.toMinute ?? null;
          if ((from === null) !== (to === null)) throw bad(`${at}.fromMinute`, 'Give both a start and an end time, or neither.');
          if (from !== null && to !== null && (from < 0 || from > 1439 || to < 1 || to > 1440 || from === to)) {
            throw bad(`${at}.fromMinute`, 'The start and end times must be different times of the day.');
          }
          if (r.timeZone && !validZone(r.timeZone)) throw bad(`${at}.timeZone`, 'That time zone is not known.');
          if (r.listId) {
            const l = await tx.execute(sql`select 1 from contact_lists where id = ${r.listId} and organization_id = ${actor.organizationId}`);
            if (l.length === 0) throw bad(`${at}.listId`, 'That list does not exist.');
          }
          let agentId: string | null = null;
          let person: string | null = null;
          if (r.action === 'assistant') {
            if (!r.agentId) throw bad(`${at}.agentId`, 'Choose the assistant that answers.');
            const ag = await tx.execute(sql`select 1 from agents where id = ${r.agentId} and organization_id = ${actor.organizationId} and status <> 'archived'`);
            if (ag.length === 0) throw bad(`${at}.agentId`, 'That assistant does not exist or is archived.');
            agentId = r.agentId;
          } else {
            if (!deps.handoverAvailable()) throw ApiError.conflict('Passing a call to a person is not available yet.');
            person = toCallE164(r.personNumber ?? null);
            if (!person) throw bad(`${at}.personNumber`, 'That number does not look right. Use the full number, like +919876543210.');
          }
          clean.push({
            id: '', position: i, days, from_minute: from, to_minute: to, time_zone: r.timeZone || null,
            list_id: r.listId ?? null, action: r.action, agent_id: agentId, person_number: person,
          });
        }
        await tx.execute(sql`delete from number_rules where organization_id = ${actor.organizationId} and calling_number_id = ${numberId}`);
        for (const c of clean) {
          await tx.execute(sql`
            insert into number_rules (organization_id, calling_number_id, position, days, from_minute, to_minute, time_zone, list_id, action, agent_id, person_number)
            values (${actor.organizationId}, ${numberId}, ${c.position},
                    ${c.days ? sql`array[${sql.join(c.days.map((d) => sql`${d}::smallint`), sql`, `)}]::smallint[]` : sql`null`},
                    ${c.from_minute}, ${c.to_minute}, ${c.time_zone}, ${c.list_id}, ${c.action}, ${c.agent_id}, ${c.person_number})`);
        }
        return (await select(tx, actor.organizationId, numberId)).map(toRule);
      });
      // The number the rule names stays out of the log, as for every phone number.
      await deps.audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'routing.changed',
        resourceType: 'calling_number',
        resourceId: numberId,
        metadata: { rules: out.length },
      });
      return out;
    },

    async resolve(organizationId, calledDigits, callerDigits, at) {
      return tenant({ organizationId }, async (tx) => {
        const rows = await tx.execute<Row>(sql`
          select r.id, r.position, r.days, r.from_minute, r.to_minute, r.time_zone, r.list_id, r.action, r.agent_id, r.person_number, a.status as agent_status
          from number_rules r
          join calling_numbers n on n.id = r.calling_number_id and n.organization_id = r.organization_id
          left join agents a on a.id = r.agent_id and a.organization_id = r.organization_id
          where r.organization_id = ${organizationId} and n.number = ${calledDigits} and n.status = 'active'
          order by r.position, r.created_at`);
        if (rows.length === 0) return { kind: 'default' } as const;
        const lists = new Set(
          (
            await tx.execute<{ list_id: string }>(sql`
              select m.list_id from contact_list_members m join contacts c on c.id = m.contact_id and c.organization_id = m.organization_id
              where m.organization_id = ${organizationId} and c.phone = ${`+${callerDigits}`}`)
          ).map((r) => r.list_id),
        );
        const status = new Map(rows.map((r) => [r.id, r.agent_status]));
        return firstMatch(rows.map(toRule), at, lists, (r) => (r.action === 'assistant' ? status.get(r.id) === 'published' : deps.handoverAvailable()));
      });
    },
  };
}
