/**
 * Reports for every call (04 L1 to L7, L12). All numbers come from callCounts, so a line here is the same number the
 * Calls page and a campaign page show for the same filter.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import { csvCell } from '../privacy/export.js';
import { callCounts, type CallCounts, type CallCountsFilter } from './counts.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

export type ReportQuery = Omit<CallCountsFilter, 'organizationId' | 'agentId' | 'agentVersionId'> & { assistantId?: string };

export function createReports(database: Database) {
  const tenant = <T>(organizationId: string, fn: Parameters<typeof withTenantContext<T>>[2]) =>
    withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, fn);
  const toFilter = (organizationId: string, q: ReportQuery): CallCountsFilter => {
    const { assistantId, ...rest } = q;
    return { ...rest, organizationId, ...(assistantId ? { agentId: assistantId } : {}) };
  };

  return {
    calls: (organizationId: string, q: ReportQuery) => tenant(organizationId, (tx) => callCounts(tx, toFilter(organizationId, q))),

    /** Names of the assistant and campaign a report is limited to, for the download's heading. */
    async scope(organizationId: string, q: ReportQuery) {
      return tenant(organizationId, async (tx) => {
        const nameOf = async (table: 'agents' | 'campaigns', id?: string) =>
          id ? ((await tx.execute<{ name: string }>(sql`select name from ${sql.raw(table)} where id = ${id} and organization_id = ${organizationId}`))[0]?.name ?? null) : null;
        return { assistant: await nameOf('agents', q.assistantId), campaign: await nameOf('campaigns', q.campaignId) };
      });
    },

    /** One line per assistant, an assistant with no calls and no longer in use left out. */
    async assistants(organizationId: string, q: ReportQuery) {
      return tenant(organizationId, async (tx) => {
        const agents = await tx.execute<{ id: string; name: string; status: string }>(sql`
          select id, name, status from agents where organization_id = ${organizationId}
          ${q.assistantId ? sql`and id = ${q.assistantId}` : sql``} order by name, id`);
        const items = [];
        for (const a of agents) {
          const counts = await callCounts(tx, { ...toFilter(organizationId, q), agentId: a.id });
          if (counts.calls > 0 || a.status !== 'archived') items.push({ assistant: a, ...counts });
        }
        return { items };
      });
    },

    /** Two published versions of one assistant, side by side, and the assistant's own total (the two add up to it when they are all its calls). */
    async versions(organizationId: string, assistantId: string, a: number, b: number, q: ReportQuery) {
      return tenant(organizationId, async (tx) => {
        const agent = (await tx.execute<{ id: string; name: string }>(sql`
          select id, name from agents where id = ${assistantId} and organization_id = ${organizationId}`))[0];
        if (!agent) throw ApiError.notFound('Assistant');
        const one = async (version: number) => {
          const v = (await tx.execute<{ id: string; status: string }>(sql`
            select id, status from agent_versions where agent_id = ${assistantId} and organization_id = ${organizationId} and version = ${version}`))[0];
          if (!v) throw ApiError.notFound('Version');
          return { version, status: v.status, ...(await callCounts(tx, { ...toFilter(organizationId, q), agentId: assistantId, agentVersionId: v.id })) };
        };
        return {
          assistant: agent,
          a: await one(a),
          b: await one(b),
          total: await callCounts(tx, { ...toFilter(organizationId, q), agentId: assistantId }),
        };
      });
    },
  };
}

/** The numbers on the screen as a spreadsheet; its totals are the same figures. Nothing is sampled. */
export function countsCsv(c: CallCounts, q: { from?: string; to?: string; tz: string; assistant?: string | null; campaign?: string | null }): string {
  const pct = (n: number | null) => (n === null ? '' : `${n}%`);
  const rows: (string | number | null)[][] = [
    ['Calls report'],
    ['From', q.from ?? 'All time'],
    ['To', q.to ?? 'Now'],
    ['Time zone', q.tz],
    ...(q.assistant ? [['Assistant', q.assistant]] : []),
    ...(q.campaign ? [['Campaign', q.campaign]] : []),
    [],
    ['Measure', 'Count', 'Share'],
    ['Calls', c.calls, ''],
    ['Incoming calls', c.incoming, ''],
    ['Calls dialled', c.dialled, ''],
    ['Answered (of calls dialled)', c.answered, pct(c.answerRate)],
    ['No answer', c.noAnswer, ''],
    ['Busy', c.busy, ''],
    ['Voicemail', c.voicemail, ''],
    ['Failed', c.failed, ''],
    ['Completed (incoming calls too)', c.completed, pct(c.completionRate)],
    ...(c.goal ? [[`Goal: ${c.goal.label}`, c.goal.count, pct(c.goal.rate)]] : []),
    ['Average call length (seconds)', c.averageSeconds, ''],
    ['Median call length (seconds)', c.medianSeconds, ''],
    // Null: the role may not see cost (authz/cost.ts).
    ...((c.minutesCharged as number | null) === null ? [] : [['Minutes charged', c.minutesCharged, '']]),
    ...(c.rupees === null ? [] : [['Rupees', c.rupees, '']]),
    [],
    ['Result', 'Count'],
    ...c.results.map((r) => [r.label, r.count]),
    [],
    ['Day', 'Dialled', 'Answered', 'Incoming'],
    ...c.byDay.map((d) => [d.day, d.dialled, d.answered, d.incoming]),
  ];
  // The byte-order mark lets Excel read any script as UTF-8.
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
