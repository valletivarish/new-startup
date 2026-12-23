/**
 * Agent and version management.
 *
 * Every query runs inside the caller's tenant context AND carries an explicit
 * `organization_id` filter — the three-layer rule from Phase 1 applies
 * unchanged to Phase 2 tables.
 *
 * Concurrency is handled by database constraints rather than application
 * assumptions: partial unique indexes guarantee at most one draft and one
 * published version per agent, so two simultaneous publishes cannot both
 * succeed no matter how the requests interleave.
 */

import { sql, withoutTenantContext, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import type { AuditService } from '../audit/audit.service.js';
import { AgentConfiguration, defaultConfiguration, saveLimitProblems } from './configuration.js';
import { getPack, listEnabledPacks } from './packs/index.js';
import { publishProblems, usedFields, type PublishProblem } from './publish-check.js';
import { getStartingPoint, startingPointConfiguration } from './starting-points.js';
import type { AgentType } from './packs/types.js';
import {
  assertAgentTransition,
  assertVersionTransition,
  type AgentStatus,
} from './lifecycle.js';
import { assertCanCreateAgent } from './quota.js';
import { pinActions } from '../actions/pin.js';

export interface Actor {
  readonly organizationId: string;
  readonly userId: string;
}

export interface AgentRow {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly purpose: string;
  readonly type: string;
  readonly status: string;
  readonly currentVersionId: string | null;
  readonly currentVersion: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly startingPoint: string | null;
  readonly direction: 'outgoing' | 'incoming';
  /** The live version's call purpose; promotional assistants cannot place calls yet. */
  readonly callPurpose: string | null;
  /** Fields of a person the live version's words use, by key: the call leaves out what is empty, so the screens say so first. */
  readonly usesFields: string[];
  /** An open draft that differs from what is live. */
  readonly hasUnpublishedChanges: boolean;
  /** The live version's number; null before the first publish. */
  readonly publishedVersion: number | null;
  /** The last real call (practice calls do not count), and real calls in the last 7 days. */
  readonly lastCallAt: string | null;
  readonly callsLast7Days: number;
}

export interface VersionRow {
  readonly id: string;
  readonly agentId: string;
  readonly version: number;
  readonly status: string;
  readonly configuration: unknown;
  readonly publishedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revision: number;
  /** Set on a version made by Restore: the number of the version it copies. */
  readonly restoredFromVersion: number | null;
  readonly createdByName: string | null;
  readonly updatedByName: string | null;
  readonly publishedByName: string | null;
}

export interface AgentDetail extends AgentRow {
  readonly draft: {
    versionId: string;
    number: number;
    revision: number;
    configuration: unknown;
    updatedAt: string;
    updatedByName: string | null;
  } | null;
  readonly published: {
    versionId: string;
    number: number;
    configuration: unknown;
    publishedAt: string | null;
    publishedByName: string | null;
  } | null;
}

export interface AgentsService {
  /** The workspace's assistants. The hiring engine never shows. `archived`: only the archived ones, else only the others. */
  /** `engine` adds the hiring setup, which only the staff page at /admin/agents shows. */
  list(actor: Actor, opts?: { archived?: boolean; engine?: boolean }): Promise<readonly AgentRow[]>;
  get(actor: Actor, agentId: string): Promise<AgentDetail>;
  create(
    actor: Actor,
    input: {
      name: string;
      description?: string;
      purpose?: string;
      type?: string;
      agentType: AgentType;
      mustAskQuestions: readonly string[];
      transferPhones: readonly string[];
      knowledgeSourceIds: readonly string[];
      /** A key of starting-points.ts: makes a general assistant instead of a hiring agent. */
      startingPoint?: string;
      /** The answer to "Will this call help decide someone's job, credit, health or home?"; omitted: the starting point's. */
      affectsAPerson?: boolean;
    },
  ): Promise<{ id: string; versionId: string }>;
  duplicate(actor: Actor, agentId: string): Promise<{ id: string; versionId: string }>;
  /** Saves the open draft. `revision` null opens one (a 409 if one is already open). A save on an old revision is a 409. */
  saveDraft(
    actor: Actor,
    agentId: string,
    configuration: unknown,
    revision: number | null,
  ): Promise<{ versionId: string; revision: number }>;
  /** Whether "pass the call to a person" can be chosen: the screens hide it while this is false. */
  handoverAvailable(): boolean;
  publishCheck(actor: Actor, agentId: string): Promise<{ ok: boolean; problems: readonly PublishProblem[] }>;
  publishDraft(actor: Actor, agentId: string, revision: number): Promise<{ versionId: string; number: number }>;
  /** Publishes a new version that copies an earlier one. History is never rewritten. */
  restore(
    actor: Actor,
    agentId: string,
    versionId: string,
  ): Promise<{ versionId: string; number: number; restoredFrom: number }>;
  update(
    actor: Actor,
    agentId: string,
    input: { name?: string; description?: string; purpose?: string },
  ): Promise<void>;
  transition(actor: Actor, agentId: string, to: AgentStatus): Promise<void>;

  /** Knowledge sources this agent may draw on, with document readiness. */
  listKnowledge(
    actor: Actor,
    agentId: string,
  ): Promise<
    readonly {
      id: string;
      name: string;
      /** The kind of source: text, file, website, questions... (knowledge_sources.type). */
      type: string;
      readyDocs: number;
      pendingDocs: number;
      failedDocs: number;
      documentCount: number;
      totalBytes: number;
    }[]
  >;
  /** Sets the whole list, in order, at once (I7). Unknown or foreign ids: 404 and nothing changed. */
  setKnowledge(actor: Actor, agentId: string, sourceIds: readonly string[]): Promise<void>;
  attachKnowledge(actor: Actor, agentId: string, sourceId: string): Promise<void>;
  detachKnowledge(actor: Actor, agentId: string, sourceId: string): Promise<void>;

  listVersions(actor: Actor, agentId: string): Promise<readonly VersionRow[]>;
  getVersion(actor: Actor, agentId: string, versionId: string): Promise<VersionRow>;
  createDraft(
    actor: Actor,
    agentId: string,
    configuration: unknown,
  ): Promise<{ id: string; version: number }>;
  updateDraft(actor: Actor, agentId: string, versionId: string, configuration: unknown): Promise<void>;
  publish(actor: Actor, agentId: string, versionId: string): Promise<void>;
}

type AgentRecord = {
  id: string;
  name: string;
  description: string;
  purpose: string;
  type: string;
  status: string;
  current_version_id: string | null;
  current_version: number | null;
  created_at: string;
  updated_at: string;
  starting_point: string | null;
  direction: string | null;
  call_purpose: string | null;
  live_configuration: unknown;
  has_unpublished: boolean;
  last_call_at: string | null;
  calls_last_7_days: number;
};

type AgentBase = Pick<
  AgentRecord,
  'id' | 'name' | 'description' | 'purpose' | 'type' | 'status' | 'current_version_id' | 'current_version' | 'created_at'
>;

type VersionRecord = {
  id: string;
  agent_id: string;
  version: number;
  status: string;
  configuration: unknown;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
  restored_from_version: number | null;
  created_by_name: string | null;
  updated_by_name: string | null;
  published_by_name: string | null;
};

function usesFieldsOf(live: unknown): string[] {
  const c = live ? AgentConfiguration.safeParse(live) : null;
  return c?.success ? usedFields(c.data) : [];
}

function toAgent(r: AgentRecord): AgentRow {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    purpose: r.purpose,
    type: r.type,
    status: r.status,
    currentVersionId: r.current_version_id,
    currentVersion: r.current_version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    startingPoint: r.starting_point,
    direction: r.direction === 'incoming' ? 'incoming' : 'outgoing',
    callPurpose: r.call_purpose,
    usesFields: usesFieldsOf(r.live_configuration),
    hasUnpublishedChanges: r.has_unpublished,
    publishedVersion: r.current_version,
    lastCallAt: r.last_call_at,
    callsLast7Days: r.calls_last_7_days,
  };
}

function toVersion(r: VersionRecord): VersionRow {
  return {
    id: r.id,
    agentId: r.agent_id,
    version: r.version,
    status: r.status,
    configuration: r.configuration,
    publishedAt: r.published_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    revision: r.revision,
    restoredFromVersion: r.restored_from_version,
    createdByName: r.created_by_name,
    updatedByName: r.updated_by_name ?? r.created_by_name,
    publishedByName: r.published_by_name,
  };
}

/** What a screen shows of a stored configuration: today's contract with its defaults filled in, so an old version shows the new settings too. */
function shown(raw: unknown): unknown {
  const parsed = AgentConfiguration.safeParse(raw);
  return parsed.success ? parsed.data : raw;
}

/** The name `createWorkspaceEngine` (hiring/workspace-engine.ts) gives the engine it makes. */
const ENGINE_NAME = 'HRVoice screening';

const VERSION_COLUMNS = sql`
  v.id, v.agent_id, v.version, v.status, v.configuration, v.published_at::text, v.created_at::text,
  v.updated_at::text, v.revision, v.restored_from_version,
  cu.name as created_by_name, uu.name as updated_by_name, pu.name as published_by_name`;
const VERSION_JOINS = sql`
  from agent_versions v
  left join users cu on cu.id = v.created_by_user_id
  left join users uu on uu.id = v.updated_by_user_id
  left join users pu on pu.id = v.published_by_user_id`;

/** Validates configuration against the contract; invalid input is a 422. */
function parseConfiguration(input: unknown): AgentConfiguration {
  const result = AgentConfiguration.safeParse(input);
  if (!result.success) {
    throw ApiError.validation(
      result.error.issues.map((i) => ({
        field: `configuration.${i.path.join('.')}`,
        message: i.message,
      })),
    );
  }
  return result.data;
}

/** A person's save: the contract, then the limits a save must meet. Over-long text is named, never cut. */
function parseSaved(input: unknown): AgentConfiguration {
  const config = parseConfiguration(input);
  const problems = saveLimitProblems(config);
  if (problems.length) throw ApiError.validation(problems);
  return config;
}

/** The checks of C22 on a stored configuration: a 422 `publish_blocked` naming every problem. */
function checkProblems(raw: unknown, ctx: Parameters<typeof publishProblems>[1]): PublishProblem[] {
  const parsed = AgentConfiguration.safeParse(raw);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => ({ code: 'invalid', field: i.path.join('.'), message: i.message }));
  }
  return publishProblems(parsed.data, ctx);
}

function assertPublishable(raw: unknown, ctx: Parameters<typeof publishProblems>[1]): void {
  const problems = checkProblems(raw, ctx);
  if (problems.length) {
    throw new ApiError(
      'publish_blocked',
      problems.length === 1 ? problems[0]!.message : `${problems.length} things need fixing before you can publish.`,
      problems.map((p) => ({ field: p.field, message: p.message })),
      { problems },
    );
  }
}

export function createAgentsService(
  database: Database,
  audit: AuditService,
  agentLimit: number,
  /** Whether a call can be passed to a person on this server; the publish check refuses that choice while it cannot. */
  handoverAvailable: () => boolean = () => false,
): AgentsService {
  /** Load an agent within the caller's organization, or an identical 404. */
  async function loadAgent(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    actor: Actor,
    agentId: string,
    forUpdate = false,
  ): Promise<AgentBase> {
    const rows = await tx.execute<AgentBase>(sql`
      select a.id, a.name, a.description, a.purpose, a.type, a.status,
             a.current_version_id, v.version as current_version,
             a.created_at::text
      from agents a
      left join agent_versions v on v.id = a.current_version_id
      where a.id = ${agentId} and a.organization_id = ${actor.organizationId}
      ${forUpdate ? sql`for update of a` : sql``}
    `);
    const agent = rows[0];
    // A foreign agent id and a nonexistent one are indistinguishable.
    if (!agent) throw ApiError.notFound('Agent');
    return agent;
  }

  async function attachKnowledgeInTx(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    actor: Actor,
    agentId: string,
    sourceId: string,
  ): Promise<void> {
    await loadAgent(tx, actor, agentId);

    const source = await tx.execute<{ id: string }>(sql`
      select id from knowledge_sources
      where id = ${sourceId} and organization_id = ${actor.organizationId}
        and status <> 'archived'
    `);
    if (source.length === 0) throw ApiError.notFound('Knowledge source');

    await tx.execute(sql`
      insert into agent_knowledge_sources (organization_id, agent_id, source_id, position)
      select ${actor.organizationId}, ${agentId}, ${sourceId},
             coalesce(max(position), 0) + 1 from agent_knowledge_sources where agent_id = ${agentId}
      on conflict (agent_id, source_id) do nothing
    `);
  }

  async function recordKnowledgeAttachedAudit(
    actor: Actor,
    agentId: string,
    sourceId: string,
  ): Promise<void> {
    await audit.record({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      eventType: 'agent.knowledge.attached',
      resourceType: 'agent',
      resourceId: agentId,
      metadata: { sourceId },
    });
  }

  async function attachKnowledge(
    actor: Actor,
    agentId: string,
    sourceId: string,
  ): Promise<void> {
    await withTenantContext(
      database.db,
      { organizationId: actor.organizationId, userId: actor.userId },
      async (tx) => attachKnowledgeInTx(tx, actor, agentId, sourceId),
    );
    await recordKnowledgeAttachedAudit(actor, agentId, sourceId);
  }

  const tenant = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });

  /**
   * The workspace's hiring engine, which never shows and never counts as an assistant: the one recorded on the
   * workspace, or the one created under the engine's own name.
   */
  async function engineIdOf(actor: Actor): Promise<string | null> {
    return withoutTenantContext(database.db, async (tx) => {
      const r = await tx.execute<{ engine_agent_id: string | null }>(sql`
        select engine_agent_id from organizations where id = ${actor.organizationId}`);
      return r[0]?.engine_agent_id ?? null;
    });
  }
  const notEngine = (engineId: string | null) => sql`
    and a.id is distinct from ${engineId}::uuid and not (a.type = 'hiring' and a.name = ${ENGINE_NAME})`;

  const AGENT_COLUMNS = sql`
    a.id, a.name, a.description, a.purpose, a.type, a.status, a.current_version_id, pv.version as current_version,
    a.created_at::text, greatest(a.updated_at, coalesce(d.updated_at, a.updated_at))::text as updated_at,
    coalesce(d.configuration, pv.configuration)->>'startingPoint' as starting_point,
    coalesce(d.configuration, pv.configuration)->>'direction' as direction,
    pv.configuration->>'callPurpose' as call_purpose,
    pv.configuration as live_configuration,
    (d.id is not null and pv.id is not null and d.configuration is distinct from pv.configuration) as has_unpublished,
    (select max(vs.started_at)::text from voice_sessions vs join agent_sessions s on s.id = vs.session_id
      where s.agent_id = a.id and vs.organization_id = a.organization_id and not vs.is_test) as last_call_at,
    (select count(*)::int from voice_sessions vs join agent_sessions s on s.id = vs.session_id
      where s.agent_id = a.id and vs.organization_id = a.organization_id and not vs.is_test
        and vs.started_at > now() - interval '7 days') as calls_last_7_days`;
  const AGENT_JOINS = sql`
    from agents a
    left join agent_versions pv on pv.id = a.current_version_id
    left join agent_versions d on d.agent_id = a.id and d.status = 'draft'`;

  type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

  /** Says who changed a draft last, for the refusal a second saver sees. */
  async function staleError(tx: Tx, actor: Actor, agentId: string): Promise<ApiError> {
    const rows = await tx.execute<{ name: string | null; at: string }>(sql`
      select coalesce(uu.name, pu.name, cu.name) as name, to_char(v.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at
      from agent_versions v
      left join users cu on cu.id = v.created_by_user_id
      left join users uu on uu.id = v.updated_by_user_id
      left join users pu on pu.id = v.published_by_user_id
      where v.agent_id = ${agentId} and v.organization_id = ${actor.organizationId}
      order by v.version desc limit 1`);
    const by = rows[0]?.name ?? null;
    return new ApiError(
      'stale_revision',
      by ? `Changed by ${by} a moment ago. Reload to see it.` : 'This changed since you opened it. Reload to see it.',
      undefined,
      { changedByName: by, changedAt: rows[0]?.at ?? null },
    );
  }

  /** Makes a version the live one: retires the incumbent first, because only one version may be published. */
  async function makeLive(tx: Tx, actor: Actor, agentId: string, versionId: string): Promise<void> {
    // The live version keeps the settings of its actions as they are now (actions/pin.ts).
    await pinActions(tx, actor.organizationId, versionId);
    await tx.execute(sql`
      update agent_versions set status = 'superseded', updated_at = now()
      where agent_id = ${agentId} and organization_id = ${actor.organizationId} and status = 'published'
        and id <> ${versionId}`);
    await tx.execute(sql`
      update agent_versions
      set status = 'published', published_at = now(), published_by_user_id = ${actor.userId}, updated_at = now()
      where id = ${versionId} and organization_id = ${actor.organizationId}`);
    await tx.execute(sql`
      update agents
      set current_version_id = ${versionId},
          status = case when status = 'draft' then 'published' else status end,
          updated_at = now()
      where id = ${agentId} and organization_id = ${actor.organizationId}`);
  }

  /** What the publish check needs from the database: the workspace's own contact fields and its phone number (its own, one our team assigned, or one it proved). */
  async function publishContext(actor: Actor, agentId: string) {
    // The people builder's table may not exist yet; its absence only means no extra variables.
    const workspaceFieldKeys = await withTenantContext(database.db, tenant(actor), async (tx) =>
      (await tx.execute<{ key: string }>(sql`select key from contact_fields where organization_id = ${actor.organizationId}`)).map((r) => r.key),
    ).catch(() => [] as string[]);
    const hasIncomingNumber = await withTenantContext(database.db, tenant(actor), async (tx) => {
      const own = await tx.execute<{ ok: boolean }>(sql`
        select (exists (select 1 from inbound_numbers where organization_id = ${actor.organizationId})
                or exists (select 1 from calling_numbers where organization_id = ${actor.organizationId} and (agent_id is null or agent_id = ${agentId}) and status = 'active')
                or exists (select 1 from organizations where id = ${actor.organizationId}
                           and company_phone is not null and company_phone_verified_at is not null)) as ok`);
      return own[0]?.ok ?? false;
    }).catch(() => false);
    // A calendar that is signed in, and any company document: the assistants that need them say what is missing (publish-check.ts).
    const have = await withTenantContext(database.db, tenant(actor), async (tx) => {
      const rows = await tx.execute<{ calendar: boolean; documents: boolean; chosen: boolean }>(sql`
        select exists (select 1 from receptionists where organization_id = ${actor.organizationId} and account_token is not null) as calendar,
               exists (select 1 from knowledge_sources where organization_id = ${actor.organizationId} and status <> 'archived') as documents,
               exists (select 1 from agent_knowledge_sources a join knowledge_sources k on k.id = a.source_id
                       where a.agent_id = ${agentId} and a.organization_id = ${actor.organizationId} and k.status <> 'archived') as chosen`);
      return rows[0];
    }).catch(() => undefined);
    // The actions that still exist: an assistant that lists a deleted one cannot be published.
    const actionIds = await withTenantContext(database.db, tenant(actor), async (tx) =>
      (await tx.execute<{ id: string }>(sql`select id from web_actions where organization_id = ${actor.organizationId}`)).map((r) => r.id),
    ).catch(() => undefined);
    return {
      workspaceFieldKeys,
      hasIncomingNumber,
      handoverAvailable: handoverAvailable(),
      ...(have ? { calendarConnected: have.calendar, hasDocuments: have.documents, documentSetsChosen: have.chosen } : {}),
      ...(actionIds ? { existingActionIds: new Set(actionIds) } : {}),
    };
  }

  /** The number of assistants the plan limits: not archived, and never the hiring engine. */
  const countAssistants = (tx: Tx, actor: Actor, engineId: string | null) => async () => {
    const rows = await tx.execute<{ count: number }>(sql`
      select count(*)::int as count from agents a
      where a.organization_id = ${actor.organizationId} and a.status <> 'archived' ${notEngine(engineId)}`);
    return rows[0]?.count ?? 0;
  };

  /** Inserts an assistant with its first draft. Names are unique per workspace, so a clash is a 409. */
  async function insertAssistant(
    tx: Tx,
    actor: Actor,
    a: { name: string; description: string; purpose: string; type: string; configuration: AgentConfiguration },
  ): Promise<{ id: string; versionId: string }> {
    let agentId: string;
    try {
      const rows = await tx.execute<{ id: string }>(sql`
        insert into agents (organization_id, name, description, purpose, type, created_by_user_id)
        values (${actor.organizationId}, ${a.name}, ${a.description}, ${a.purpose}, ${a.type}, ${actor.userId})
        returning id`);
      const id = rows[0]?.id;
      if (!id) throw new Error('agent insert returned no id');
      agentId = id;
    } catch (error) {
      if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
        throw ApiError.conflict(`An agent named "${a.name}" already exists`);
      }
      throw error;
    }
    // Every agent starts with a draft version 1, so there is always something to edit and publish.
    const versionRows = await tx.execute<{ id: string }>(sql`
      insert into agent_versions
        (organization_id, agent_id, version, configuration, status, created_by_user_id, updated_by_user_id)
      values (${actor.organizationId}, ${agentId}, 1, ${JSON.stringify(a.configuration)}::jsonb, 'draft',
              ${actor.userId}, ${actor.userId})
      returning id`);
    const versionId = versionRows[0]?.id;
    if (!versionId) throw new Error('version insert returned no id');
    return { id: agentId, versionId };
  }

  return {
    async list(actor, opts = {}) {
      const engineId = await engineIdOf(actor);
      const rows = await withTenantContext(database.db, tenant(actor), async (tx) =>
        tx.execute<AgentRecord>(sql`
          select ${AGENT_COLUMNS}
          ${AGENT_JOINS}
          where a.organization_id = ${actor.organizationId}
            and ${opts.archived ? sql`a.status = 'archived'` : sql`a.status <> 'archived'`}
            ${opts.engine ? sql`` : notEngine(engineId)}
          order by a.created_at desc, a.id
        `),
      );
      return rows.map(toAgent);
    },

    async get(actor, agentId) {
      return withTenantContext(database.db, tenant(actor), async (tx) => {
        const rows = await tx.execute<AgentRecord>(sql`
          select ${AGENT_COLUMNS}
          ${AGENT_JOINS}
          where a.id = ${agentId} and a.organization_id = ${actor.organizationId}`);
        // A foreign agent id and a nonexistent one are indistinguishable.
        const row = rows[0];
        if (!row) throw ApiError.notFound('Agent');
        const versions = await tx.execute<VersionRecord>(sql`
          select ${VERSION_COLUMNS} ${VERSION_JOINS}
          where v.agent_id = ${agentId} and v.organization_id = ${actor.organizationId}
            and v.status in ('draft', 'published')`);
        const draft = versions.find((v) => v.status === 'draft');
        const live = versions.find((v) => v.status === 'published');
        return {
          ...toAgent(row),
          draft: draft
            ? {
                versionId: draft.id,
                number: draft.version,
                revision: draft.revision,
                configuration: shown(draft.configuration),
                updatedAt: draft.updated_at,
                updatedByName: draft.updated_by_name ?? draft.created_by_name,
              }
            : null,
          published: live
            ? {
                versionId: live.id,
                number: live.version,
                configuration: shown(live.configuration),
                publishedAt: live.published_at,
                publishedByName: live.published_by_name,
              }
            : null,
        };
      });
    },

    async create(actor, input) {
      const sp = input.startingPoint ? getStartingPoint(input.startingPoint) : undefined;
      if (input.startingPoint && !sp) {
        throw ApiError.validation([{ field: 'startingPoint', message: 'Choose one of the starting points in the list.' }]);
      }
      if (sp && input.name.length > 80) {
        throw ApiError.validation([{ field: 'name', message: 'The name can be up to 80 characters.' }]);
      }
      const enabled = sp || listEnabledPacks().some((p) => p.id === input.agentType);
      if (!enabled) {
        throw ApiError.conflict(
          'That agent type is not available yet. Start with hiring.',
        );
      }

      let configuration: AgentConfiguration;
      let purpose: string;
      if (sp) {
        // Blank asks the person to confirm the answer, so with none given it stays unanswered and publishing is blocked.
        const answer = input.affectsAPerson ?? (sp.key === 'blank' ? null : sp.affectsAPerson);
        configuration = startingPointConfiguration(sp, input.name, answer);
        purpose = configuration.purpose;
      } else {
        const pack = getPack(input.agentType);
        purpose = input.purpose ?? pack.description;
        // Freeze: agent create is persona/voice/transfer only. Must-ask + JD
        // attach on each Job. Ignore any legacy wizard payload for those fields.
        const criteria: { id: string; label: string; required: boolean }[] = [];
        const packEscalation = pack.defaultConfigSlice.escalation as
          | {
              enabled?: boolean;
              trigger?: 'never' | 'on_request' | 'on_failure' | 'on_forbidden_topic';
            }
          | undefined;
        configuration = AgentConfiguration.parse({
          ...defaultConfiguration(input.name, purpose),
          ...pack.defaultConfigSlice,
          agentType: input.agentType,
          purpose,
          identity: {
            displayName: input.name,
            languages: ['en-IN'],
            primaryLanguage: 'en-IN',
          },
          knowledge: [],
          evaluation: { enabled: criteria.length > 0, criteria },
          escalation: {
            enabled:
              Boolean(packEscalation?.enabled) || input.transferPhones.length > 0,
            trigger: packEscalation?.trigger ?? 'on_request',
            transferPhones: input.transferPhones,
          },
        });
      }

      // The engine is made by the first hiring job, however many assistants the workspace has.
      const isEngine = !sp && input.agentType === 'hiring' && input.name === ENGINE_NAME;
      const engineId = await engineIdOf(actor);
      const created = await withTenantContext(database.db, tenant(actor), async (tx) => {
        if (!isEngine) await assertCanCreateAgent(tx, actor.organizationId, countAssistants(tx, actor, engineId), agentLimit);
        const made = await insertAssistant(tx, actor, {
          name: input.name,
          description: input.description ?? '',
          purpose,
          type: sp ? 'general' : (input.type ?? input.agentType),
          configuration,
        });
        // The words use these (for example {{appointment_time}}), so the contact fields must exist; one the company already has stays as it is.
        for (const f of sp?.contactFields ?? []) {
          await tx.execute(sql`
            insert into contact_fields (organization_id, key, label, type)
            values (${actor.organizationId}, ${f.key}, ${f.label}, ${f.type})
            on conflict (organization_id, key) do nothing`);
        }
        return made;
      });

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.created',
        resourceType: 'agent',
        resourceId: created.id,
        metadata: {
          name: input.name,
          type: input.type ?? input.agentType,
          ...(sp ? { startingPoint: sp.key, affectsAPerson: configuration.affectsAPerson } : {}),
        },
      });

      return created;
    },

    async duplicate(actor, agentId) {
      const engineId = await engineIdOf(actor);
      const created = await withTenantContext(database.db, tenant(actor), async (tx) => {
        const source = await loadAgent(tx, actor, agentId);
        if (source.id === engineId || (source.type === 'hiring' && source.name === ENGINE_NAME)) throw ApiError.notFound('Agent');
        await assertCanCreateAgent(tx, actor.organizationId, countAssistants(tx, actor, engineId), agentLimit);

        // The latest version, whatever its state: an open draft is the newest thing the person made.
        const latest = await tx.execute<{ configuration: unknown }>(sql`
          select configuration from agent_versions
          where agent_id = ${agentId} and organization_id = ${actor.organizationId}
          order by version desc limit 1`);
        const config = AgentConfiguration.parse(latest[0]?.configuration);

        // "<name> copy", cut to 80 characters; a name already taken gets a number.
        const taken = new Set(
          (await tx.execute<{ name: string }>(sql`
            select name from agents where organization_id = ${actor.organizationId} and status <> 'archived'`)).map((r) => r.name),
        );
        let name = '';
        for (let n = 1; !name || taken.has(name); n++) {
          const tail = n === 1 ? ' copy' : ` copy ${n}`;
          name = `${source.name.slice(0, 80 - tail.length)}${tail}`;
        }

        const copy = await insertAssistant(tx, actor, {
          name,
          description: source.description,
          purpose: config.purpose,
          type: source.type,
          configuration: { ...config, identity: { ...config.identity, displayName: name } },
        });
        // Documents are linked, not copied. People, lists, campaigns and numbers are not carried over.
        await tx.execute(sql`
          insert into agent_knowledge_sources (organization_id, agent_id, source_id, position)
          select organization_id, ${copy.id}, source_id, position from agent_knowledge_sources
          where agent_id = ${agentId} and organization_id = ${actor.organizationId}`);
        return { ...copy, name };
      });

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.duplicated',
        resourceType: 'agent',
        resourceId: created.id,
        metadata: { from: agentId, name: created.name },
      });
      return { id: created.id, versionId: created.versionId };
    },

    async update(actor, agentId, input) {
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const agent = await loadAgent(tx, actor, agentId, true);
          if (agent.status === 'archived') {
            throw ApiError.conflict('An archived agent cannot be modified');
          }
          await tx.execute(sql`
            update agents set
              name = coalesce(${input.name ?? null}, name),
              description = coalesce(${input.description ?? null}, description),
              purpose = coalesce(${input.purpose ?? null}, purpose),
              updated_at = now()
            where id = ${agentId} and organization_id = ${actor.organizationId}
          `);
        },
      );
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.updated',
        resourceType: 'agent',
        resourceId: agentId,
      });
    },

    async transition(actor, agentId, to) {
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const agent = await loadAgent(tx, actor, agentId, true);
          assertAgentTransition(agent.status, to);

          // Publishing the AGENT requires a published version to serve.
          if (to === 'published' && !agent.current_version_id) {
            throw ApiError.conflict(
              'Publish a version before publishing the agent',
            );
          }

          await tx.execute(sql`
            update agents set status = ${to}, updated_at = now()
            where id = ${agentId} and organization_id = ${actor.organizationId}
          `);

          if (to === 'archived') {
            // Archiving retires every version with the agent.
            await tx.execute(sql`
              update agent_versions set status = 'archived', updated_at = now()
              where agent_id = ${agentId}
                and organization_id = ${actor.organizationId}
                and status in ('draft', 'superseded')
            `);
          }
        },
      );

      const eventType =
        to === 'paused'
          ? 'agent.paused'
          : to === 'archived'
            ? 'agent.archived'
            : 'agent.published';
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType,
        resourceType: 'agent',
        resourceId: agentId,
        metadata: { status: to },
      });
    },

    async listKnowledge(actor, agentId) {
      return withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadAgent(tx, actor, agentId);
          const rows = await tx.execute<{
            id: string;
            name: string;
            type: string;
            ready_docs: string;
            pending_docs: string;
            failed_docs: string;
            docs: string;
            bytes: string;
          }>(sql`
            select
              s.id,
              s.name,
              s.type,
              count(d.id)::text as docs,
              coalesce(sum(d.byte_size), 0)::text as bytes,
              count(d.id) filter (where d.status = 'ready')::text as ready_docs,
              count(d.id) filter (
                where d.status in ('pending', 'processing')
              )::text as pending_docs,
              count(d.id) filter (where d.status = 'failed')::text as failed_docs
            from agent_knowledge_sources a
            join knowledge_sources s
              on s.id = a.source_id and s.organization_id = a.organization_id
            left join knowledge_documents d
              on d.source_id = s.id
             and d.organization_id = s.organization_id
             and d.status <> 'deleted'
            where a.agent_id = ${agentId}
              and a.organization_id = ${actor.organizationId}
              and s.status <> 'archived'
            group by s.id, s.name, s.type, a.position, a.created_at, a.id
            order by a.position, a.created_at, a.id
          `);
          return rows.map((r) => ({
            id: r.id,
            name: r.name,
            type: r.type,
            documentCount: Number(r.docs),
            totalBytes: Number(r.bytes),
            readyDocs: Number(r.ready_docs),
            pendingDocs: Number(r.pending_docs),
            failedDocs: Number(r.failed_docs),
          }));
        },
      );
    },

    attachKnowledge,

    async setKnowledge(actor, agentId, sourceIds) {
      if (new Set(sourceIds).size !== sourceIds.length) {
        throw ApiError.validation([{ field: 'sourceIds', message: 'A document can be in the list only once.' }]);
      }
      const org = actor.organizationId;
      const ids = JSON.stringify(sourceIds);
      const { added, removed } = await withTenantContext(database.db, tenant(actor), async (tx) => {
        await loadAgent(tx, actor, agentId, true);
        const found = await tx.execute<{ id: string }>(sql`
          select id from knowledge_sources
          where organization_id = ${org} and status <> 'archived'
            and id = any(array(select jsonb_array_elements_text(${ids}::jsonb))::uuid[])`);
        if (found.length !== sourceIds.length) throw ApiError.notFound('Knowledge source');
        const gone = await tx.execute<{ source_id: string }>(sql`
          delete from agent_knowledge_sources
          where agent_id = ${agentId} and organization_id = ${org}
            and source_id <> all(array(select jsonb_array_elements_text(${ids}::jsonb))::uuid[])
          returning source_id`);
        const put = await tx.execute<{ source_id: string; inserted: boolean }>(sql`
          insert into agent_knowledge_sources (organization_id, agent_id, source_id, position)
          select ${org}, ${agentId}, x.id::uuid, x.n::int from jsonb_array_elements_text(${ids}::jsonb) with ordinality as x(id, n)
          on conflict (agent_id, source_id) do update set position = excluded.position
          returning source_id, (xmax = 0) as inserted`);
        return { added: put.filter((r) => r.inserted).map((r) => r.source_id), removed: gone.map((r) => r.source_id) };
      });
      for (const sourceId of added) await recordKnowledgeAttachedAudit(actor, agentId, sourceId);
      for (const sourceId of removed) {
        await audit.record({
          organizationId: org,
          actorUserId: actor.userId,
          eventType: 'agent.knowledge.detached',
          resourceType: 'agent',
          resourceId: agentId,
          metadata: { sourceId },
        });
      }
    },

    async detachKnowledge(actor, agentId, sourceId) {
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadAgent(tx, actor, agentId);
          await tx.execute(sql`
            delete from agent_knowledge_sources
            where agent_id = ${agentId} and source_id = ${sourceId}
              and organization_id = ${actor.organizationId}
          `);
        },
      );
      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.knowledge.detached',
        resourceType: 'agent',
        resourceId: agentId,
        metadata: { sourceId },
      });
    },

    async listVersions(actor, agentId) {
      const rows = await withTenantContext(database.db, tenant(actor), async (tx) => {
        await loadAgent(tx, actor, agentId);
        return tx.execute<VersionRecord>(sql`
          select ${VERSION_COLUMNS} ${VERSION_JOINS}
          where v.agent_id = ${agentId} and v.organization_id = ${actor.organizationId}
          order by v.version desc
        `);
      });
      return rows.map(toVersion);
    },

    async getVersion(actor, agentId, versionId) {
      const version = await withTenantContext(database.db, tenant(actor), async (tx) => {
        const rows = await tx.execute<VersionRecord>(sql`
          select ${VERSION_COLUMNS} ${VERSION_JOINS}
          where v.id = ${versionId} and v.agent_id = ${agentId}
            and v.organization_id = ${actor.organizationId}
        `);
        const found = rows[0];
        if (!found) throw ApiError.notFound('Agent version');
        return found;
      });
      return toVersion(version);
    },

    async createDraft(actor, agentId, configuration) {
      const parsed = parseSaved(configuration);

      const created = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const agent = await loadAgent(tx, actor, agentId, true);
          if (agent.status === 'archived') {
            throw ApiError.conflict('An archived agent cannot be modified');
          }

          try {
            const rows = await tx.execute<{ id: string; version: number }>(sql`
              insert into agent_versions
                (organization_id, agent_id, version, configuration, status, created_by_user_id, updated_by_user_id)
              select ${actor.organizationId}, ${agentId},
                     coalesce(max(version), 0) + 1,
                     ${JSON.stringify(parsed)}::jsonb, 'draft', ${actor.userId}, ${actor.userId}
              from agent_versions
              where agent_id = ${agentId} and organization_id = ${actor.organizationId}
              returning id, version
            `);
            const row = rows[0];
            if (!row) throw new Error('draft insert returned no row');
            return row;
          } catch (error) {
            // The partial unique index makes "one draft per agent" a database
            // guarantee rather than a check-then-insert race.
            if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
              throw ApiError.conflict(
                'This agent already has an open draft version',
              );
            }
            throw error;
          }
        },
      );

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.version.created',
        resourceType: 'agent_version',
        resourceId: created.id,
        metadata: { agentId, version: created.version },
      });
      return created;
    },

    async updateDraft(actor, agentId, versionId, configuration) {
      const parsed = parseSaved(configuration);
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const rows = await tx.execute<{ status: string }>(sql`
            select status from agent_versions
            where id = ${versionId} and agent_id = ${agentId}
              and organization_id = ${actor.organizationId}
            for update
          `);
          const version = rows[0];
          if (!version) throw ApiError.notFound('Agent version');
          if (version.status !== 'draft') {
            // The database trigger would refuse this too; failing here gives
            // the caller a clear 409 instead of a driver error.
            throw ApiError.conflict(
              'Only a draft version can be edited. Create a new draft instead.',
            );
          }
          await tx.execute(sql`
            update agent_versions
            set configuration = ${JSON.stringify(parsed)}::jsonb, updated_at = now(),
                revision = revision + 1, updated_by_user_id = ${actor.userId}
            where id = ${versionId} and organization_id = ${actor.organizationId}
          `);
        },
      );
    },

    async publish(actor, agentId, versionId) {
      // A general assistant meets the same checks through this older route as through publishDraft.
      const ctx = await publishContext(actor, agentId);
      const published = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const agent = await loadAgent(tx, actor, agentId, true);
          if (agent.status === 'archived') {
            throw ApiError.conflict('An archived agent cannot be published');
          }

          const rows = await tx.execute<{ status: string; version: number; configuration: unknown }>(sql`
            select status, version, configuration from agent_versions
            where id = ${versionId} and agent_id = ${agentId}
              and organization_id = ${actor.organizationId}
            for update
          `);
          const version = rows[0];
          if (!version) throw ApiError.notFound('Agent version');
          assertVersionTransition(version.status, 'published');
          if (agent.type !== 'hiring') assertPublishable(version.configuration, ctx);

          await makeLive(tx, actor, agentId, versionId);

          return version.version;
        },
      );

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.version.published',
        resourceType: 'agent_version',
        resourceId: versionId,
        metadata: { agentId, version: published },
      });
    },

    async saveDraft(actor, agentId, configuration, revision) {
      const parsed = parseSaved(configuration);
      const saved = await withTenantContext(database.db, tenant(actor), async (tx) => {
        // The agent row is the lock: two saves for one assistant run one after the other.
        const agent = await loadAgent(tx, actor, agentId, true);
        if (agent.status === 'archived') throw ApiError.conflict('An archived agent cannot be modified');

        const drafts = await tx.execute<{ id: string; revision: number }>(sql`
          select id, revision from agent_versions
          where agent_id = ${agentId} and organization_id = ${actor.organizationId} and status = 'draft'
          for update`);
        const draft = drafts[0];

        if (revision === null) {
          // Someone else opened a draft first: this save was made without seeing it, so it is stale, not dropped.
          if (draft) throw await staleError(tx, actor, agentId);
          const rows = await tx.execute<{ id: string; version: number }>(sql`
            insert into agent_versions
              (organization_id, agent_id, version, configuration, status, created_by_user_id, updated_by_user_id)
            select ${actor.organizationId}, ${agentId}, coalesce(max(version), 0) + 1,
                   ${JSON.stringify(parsed)}::jsonb, 'draft', ${actor.userId}, ${actor.userId}
            from agent_versions where agent_id = ${agentId} and organization_id = ${actor.organizationId}
            returning id, version`);
          const row = rows[0];
          if (!row) throw new Error('draft insert returned no row');
          await tx.execute(sql`update agents set updated_at = now() where id = ${agentId}`);
          return { versionId: row.id, revision: 1, created: true, version: row.version };
        }

        if (!draft || draft.revision !== revision) throw await staleError(tx, actor, agentId);
        await tx.execute(sql`
          update agent_versions
          set configuration = ${JSON.stringify(parsed)}::jsonb, revision = revision + 1,
              updated_by_user_id = ${actor.userId}, updated_at = now()
          where id = ${draft.id} and organization_id = ${actor.organizationId}`);
        await tx.execute(sql`update agents set updated_at = now() where id = ${agentId}`);
        return { versionId: draft.id, revision: revision + 1, created: false, version: 0 };
      });

      if (saved.created) {
        await audit.record({
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          eventType: 'agent.version.created',
          resourceType: 'agent_version',
          resourceId: saved.versionId,
          metadata: { agentId, version: saved.version },
        });
      } else if (revision !== null) {
        await audit.record({
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          eventType: 'agent.updated',
          resourceType: 'agent',
          resourceId: agentId,
          metadata: { versionId: saved.versionId, revision: saved.revision },
        });
      }
      return { versionId: saved.versionId, revision: saved.revision };
    },

    handoverAvailable,

    async publishCheck(actor, agentId) {
      const ctx = await publishContext(actor, agentId);
      const draft = await withTenantContext(database.db, tenant(actor), async (tx) => {
        await loadAgent(tx, actor, agentId);
        const rows = await tx.execute<{ configuration: unknown }>(sql`
          select configuration from agent_versions
          where agent_id = ${agentId} and organization_id = ${actor.organizationId} and status = 'draft'`);
        return rows[0];
      });
      if (!draft) {
        return { ok: false, problems: [{ code: 'no_draft', field: '', message: 'There is nothing new to publish. Change something and save it first.' }] };
      }
      const problems = checkProblems(draft.configuration, ctx);
      return { ok: problems.length === 0, problems };
    },

    async publishDraft(actor, agentId, revision) {
      const ctx = await publishContext(actor, agentId);
      const done = await withTenantContext(database.db, tenant(actor), async (tx) => {
        const agent = await loadAgent(tx, actor, agentId, true);
        if (agent.status === 'archived') throw ApiError.conflict('An archived agent cannot be published');
        const rows = await tx.execute<{ id: string; version: number; revision: number; configuration: unknown }>(sql`
          select id, version, revision, configuration from agent_versions
          where agent_id = ${agentId} and organization_id = ${actor.organizationId} and status = 'draft'
          for update`);
        const draft = rows[0];
        if (!draft || draft.revision !== revision) throw await staleError(tx, actor, agentId);
        assertPublishable(draft.configuration, ctx);
        await makeLive(tx, actor, agentId, draft.id);
        return { versionId: draft.id, number: draft.version };
      });

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.version.published',
        resourceType: 'agent_version',
        resourceId: done.versionId,
        metadata: { agentId, version: done.number },
      });
      return done;
    },

    async restore(actor, agentId, versionId) {
      // A restored version goes live, so it must pass the same checks as a draft (a field deleted since, a new number rule).
      const ctx = await publishContext(actor, agentId);
      const done = await withTenantContext(database.db, tenant(actor), async (tx) => {
        const agent = await loadAgent(tx, actor, agentId, true);
        if (agent.status === 'archived') throw ApiError.conflict('An archived agent cannot be changed');
        const rows = await tx.execute<{ version: number; status: string; configuration: unknown }>(sql`
          select version, status, configuration from agent_versions
          where id = ${versionId} and agent_id = ${agentId} and organization_id = ${actor.organizationId}`);
        const source = rows[0];
        if (!source) throw ApiError.notFound('Agent version');
        if (source.status === 'draft') throw ApiError.conflict('Only a version that was published can be restored.');
        if (source.status === 'published') throw ApiError.conflict('That version is already the live one.');
        // Hiring versions carry no greeting or outcomes; like publish, they skip the assistant checks.
        if (agent.type !== 'hiring') assertPublishable(source.configuration, ctx);

        // The live version steps aside first: only one version may be published at a time.
        await tx.execute(sql`
          update agent_versions set status = 'superseded', updated_at = now()
          where agent_id = ${agentId} and organization_id = ${actor.organizationId} and status = 'published'`);
        const created = await tx.execute<{ id: string; version: number }>(sql`
          insert into agent_versions
            (organization_id, agent_id, version, configuration, status, created_by_user_id, updated_by_user_id,
             published_by_user_id, published_at, restored_from_version)
          select ${actor.organizationId}, ${agentId}, coalesce(max(version), 0) + 1, ${JSON.stringify(source.configuration)}::jsonb,
                 'published', ${actor.userId}, ${actor.userId}, ${actor.userId}, now(), ${source.version}
          from agent_versions where agent_id = ${agentId} and organization_id = ${actor.organizationId}
          returning id, version`);
        const row = created[0];
        if (!row) throw new Error('restore insert returned no row');
        await tx.execute(sql`
          update agents
          set current_version_id = ${row.id}, status = case when status = 'draft' then 'published' else status end,
              updated_at = now()
          where id = ${agentId} and organization_id = ${actor.organizationId}`);
        return { versionId: row.id, number: row.version, restoredFrom: source.version };
      });

      await audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'agent.version.restored',
        resourceType: 'agent_version',
        resourceId: done.versionId,
        metadata: { agentId, version: done.number, restoredFrom: done.restoredFrom },
      });
      return done;
    },
  };
}
