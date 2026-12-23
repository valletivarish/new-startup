/**
 * Which sources an assistant may use, in its order (BRD I1, I7).
 *
 * The order is the assistant's own list first (what its settings name, top to bottom), then what is attached to it,
 * then what the company filed for everyone. Of two documents that disagree, the one earlier in this list wins.
 * A source attached to other assistants is theirs alone unless this one has it attached or named too.
 */

import { sql, type withTenantContext } from '@platform/db';

import { loadCompanySourceIds } from './prompt-knowledge.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export async function assistantSourceIds(tx: Tx, organizationId: string, agentId: string, named: readonly string[]): Promise<string[]> {
  const attached = await tx.execute<{ source_id: string }>(sql`
    select a.source_id from agent_knowledge_sources a
    join knowledge_sources s on s.id = a.source_id and s.organization_id = a.organization_id
    where a.agent_id = ${agentId} and a.organization_id = ${organizationId} and s.status <> 'archived'
    order by a.position, a.created_at, a.id`);
  const others = new Set(
    (
      await tx.execute<{ source_id: string }>(sql`
        select distinct source_id from agent_knowledge_sources
        where organization_id = ${organizationId} and agent_id <> ${agentId}`)
    ).map((r) => r.source_id),
  );
  const company = (await loadCompanySourceIds(tx, organizationId)).filter((id) => !others.has(id));
  // A named source that has since been archived or removed is dropped here, not searched.
  const live = new Set(
    (await tx.execute<{ id: string }>(sql`select id from knowledge_sources where organization_id = ${organizationId} and status <> 'archived'`)).map((r) => r.id),
  );
  return [...new Set([...named, ...attached.map((r) => r.source_id), ...company])].filter((id) => live.has(id));
}
