/**
 * The workspace's one internal hiring engine: the `agents` row every job uses. HR never sees or
 * picks it. Resolved here and nowhere else:
 *   1. the engine already recorded on the workspace (organizations.engine_agent_id);
 *   2. else the earliest published hiring agent (existing workspaces, and the Sample's);
 *   3. else a new one with the same defaults the Sample uses.
 * The result is recorded, so the answer never changes once given.
 */

import { sql, withoutTenantContext, withTenantContext, type Database } from '@platform/db';

import type { AgentsService } from '../agents/agents.service.js';
import type { Actor } from './jobs.service.js';

export type WorkspaceEngine = (actor: Actor) => Promise<string>;

export function createWorkspaceEngine(
  database: Database,
  agents: Pick<AgentsService, 'create' | 'publish'>,
): WorkspaceEngine {
  const tenant = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });

  const recorded = (actor: Actor) =>
    withoutTenantContext(database.db, async (tx) => {
      const r = await tx.execute<{ engine_agent_id: string | null }>(sql`
        select engine_agent_id from organizations where id = ${actor.organizationId}`);
      return r[0]?.engine_agent_id ?? null;
    });

  // Several requests may race to the first job: the first record wins and everyone uses it.
  // ponytail: a losing racer leaves one unused published agent row behind; harmless, never shown.
  const record = (actor: Actor, agentId: string) =>
    withoutTenantContext(database.db, async (tx) => {
      const r = await tx.execute<{ engine_agent_id: string }>(sql`
        update organizations set engine_agent_id = coalesce(engine_agent_id, ${agentId}::uuid)
        where id = ${actor.organizationId} returning engine_agent_id`);
      return r[0]!.engine_agent_id;
    });

  return async (actor) => {
    const known = await recorded(actor);
    if (known) return known;

    const earliest = await withTenantContext(database.db, tenant(actor), (tx) =>
      tx.execute<{ id: string }>(sql`
        select id from agents
        where organization_id = ${actor.organizationId} and status = 'published' and type = 'hiring'
        order by created_at, id limit 1`),
    );
    if (earliest[0]) return record(actor, earliest[0].id);

    const agent = await agents.create(actor, {
      name: 'HRVoice screening',
      purpose: 'Screen candidates against the job description and requirements.',
      agentType: 'hiring',
      mustAskQuestions: [],
      transferPhones: [],
      knowledgeSourceIds: [],
    });
    await agents.publish(actor, agent.id, agent.versionId);
    return record(actor, agent.id);
  };
}
