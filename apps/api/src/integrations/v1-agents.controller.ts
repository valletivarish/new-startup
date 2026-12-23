/**
 * Public /v1 assistants (BRD 05 section 4.4). Editing words, steps and voice stays in the app: these routes list,
 * create from a starting point, publish and read versions, all through the assistants service the app uses.
 */

import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { sql, withTenantContext, type Database } from '@platform/db';
import { z } from 'zod';

import type { AgentRow, AgentsService } from '../agents/agents.service.js';
import { listStartingPoints } from '../agents/starting-points.js';
import { RequirePermission } from '../authz/decorators.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { ApiError } from '../errors.js';
import { DATABASE } from '../tokens.js';
import { AGENTS_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import { withIdempotency } from './idempotency.js';
import { assertInRealm, iso, inRealm, markPractice, V1Page, v1Actor, withPublicErrors, type V1Actor } from './v1-common.js';
import { V1AgentCreate, V1AgentPublish } from './v1-schemas.js';
import type { V1Agent } from './v1-schemas.js';
import { decodeCursor, encodeCursor } from '../pagination.js';

const Id = z.string().uuid();
const ListQuery = V1Page.extend({ status: z.enum(['draft', 'published', 'paused', 'archived']).optional() });
const LANGUAGES = new Set(['en', 'hi', 'bn', 'mr', 'te', 'ta', 'gu', 'ur', 'kn', 'ml', 'pa']);

const direction = (d: string | null): V1Agent['direction'] => (d === 'incoming' ? 'inbound' : 'outbound');

@Controller('v1')
export class V1AgentsController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(AGENTS_SERVICE) private readonly agents: AgentsService,
  ) {}

  private tenant<T>(a: V1Actor, fn: Parameters<typeof withTenantContext<T>>[2]) {
    return withTenantContext(this.database.db, { organizationId: a.organizationId, userId: a.userId }, fn);
  }

  /** The assistants this key may see, with the language each speaks (the list does not carry it). */
  private async view(a: V1Actor, rows: readonly AgentRow[]): Promise<V1Agent[]> {
    if (rows.length === 0) return [];
    const ids = JSON.stringify(rows.map((r) => r.id));
    const langs = await this.tenant(a, (tx) =>
      tx.execute<{ agent_id: string; lang: string | null }>(sql`
        select distinct on (v.agent_id) v.agent_id, v.configuration->'identity'->>'primaryLanguage' as lang
        from agent_versions v
        where v.organization_id = ${a.organizationId}
          and v.agent_id = any(array(select jsonb_array_elements_text(${ids}::jsonb))::uuid[])
          and v.status in ('draft', 'published')
        order by v.agent_id, (v.status = 'draft') desc`),
    );
    const lang = new Map(langs.map((l) => [l.agent_id, (l.lang ?? 'en').slice(0, 2).toLowerCase()]));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status as V1Agent['status'],
      startingPoint: r.startingPoint,
      language: (LANGUAGES.has(lang.get(r.id) ?? '') ? lang.get(r.id) : 'en') as V1Agent['language'],
      purpose: r.callPurpose === 'promotional' ? 'promotional' : 'service',
      direction: direction(r.direction),
      publishedVersionId: r.currentVersionId,
      createdAt: iso(r.createdAt)!,
      updatedAt: iso(r.updatedAt)!,
    }));
  }

  /** One assistant of this key's realm, or the same 404 a foreign id gets. */
  private async one(a: V1Actor, id: string): Promise<V1Agent> {
    await this.tenant(a, (tx) => assertInRealm(tx, a, 'agent', 'agents', id, 'Agent'));
    const rows = (await this.agents.list(a, { archived: false })).concat(await this.agents.list(a, { archived: true }));
    const row = rows.find((r) => r.id === id);
    if (!row) throw ApiError.notFound('Agent');
    return (await this.view(a, [row]))[0]!;
  }

  @Get('starting-points')
  @RequirePermission('agents.read')
  startingPoints() {
    return {
      startingPoints: listStartingPoints().map((s) => ({
        key: s.key,
        name: s.name,
        description: s.summary,
        direction: s.direction === 'incoming' ? 'inbound' : 'outbound',
      })),
    };
  }

  @Get('agents')
  @RequirePermission('agents.read')
  async list(@Req() req: RequestWithAuth, @Query() query: Record<string, unknown>) {
    const a = v1Actor(req);
    const q = parse(ListQuery, query);
    const all = await this.agents.list(a, { archived: q.status === 'archived' });
    const mine = await this.tenant(a, async (tx) =>
      tx.execute<{ id: string }>(sql`select a.id from agents a where a.organization_id = ${a.organizationId} and ${inRealm('agent', a.practice, 'a.id')}`),
    );
    const visible = new Set(mine.map((m) => m.id));
    const rows = all
      .filter((r) => visible.has(r.id) && (!q.status || r.status === q.status))
      .sort((x, y) => (x.createdAt === y.createdAt ? (x.id < y.id ? 1 : -1) : x.createdAt < y.createdAt ? 1 : -1));
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rest = after ? rows.filter((r) => new Date(r.createdAt).getTime() < new Date(after.createdAt).getTime() || (new Date(r.createdAt).getTime() === new Date(after.createdAt).getTime() && r.id < after.id)) : rows;
    const shown = rest.slice(0, q.limit);
    const last = shown[shown.length - 1];
    return {
      agents: await this.view(a, shown),
      nextCursor: rest.length > q.limit && last ? encodeCursor({ createdAt: new Date(last.createdAt).toISOString(), id: last.id }) : null,
    };
  }

  @Get('agents/:id')
  @RequirePermission('agents.read')
  get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.one(v1Actor(req), parse(Id, id));
  }

  @Post('agents')
  @RequirePermission('agents.create')
  async create(@Req() req: RequestWithAuth, @Res({ passthrough: true }) reply: FastifyReply, @Body() body: unknown) {
    const input = parse(V1AgentCreate, body);
    const a = v1Actor(req);
    const out = await withIdempotency(this.database, a, req, async () => {
      // Sales calls are closed until the founder's decision D-1 (PR-4): refuse before anything is made.
      const promotional = (key: string) => listStartingPoints().find((s) => s.key === key)?.configuration.callPurpose === 'promotional';
      if (input.purpose === 'promotional' || (input.startingPoint && promotional(input.startingPoint))) {
        throw new ApiError('conflict', 'Sales and marketing calls are not available yet.', undefined, { reason: 'promotional_not_allowed' });
      }
      const created = await withPublicErrors(() =>
        this.agents.create(a, {
          name: input.name, agentType: 'custom', mustAskQuestions: [], transferPhones: [], knowledgeSourceIds: [],
          startingPoint: input.startingPoint ?? 'blank',
        }),
      );
      await this.tenant(a, (tx) => (a.practice ? markPractice(tx, a.organizationId, 'agent', [created.id]) : Promise.resolve()));
      if (input.language && input.language !== 'en') {
        // The call language lives in the draft's identity; saved over the revision the new draft has.
        const detail = await this.agents.get(a, created.id);
        const config = detail.draft!.configuration as { identity: Record<string, unknown> };
        const tag = `${input.language}-IN`;
        await this.agents.saveDraft(a, created.id, { ...config, identity: { ...config.identity, languages: [tag], primaryLanguage: tag } }, detail.draft!.revision);
      }
      return { status: 201, body: await this.one(a, created.id) };
    });
    void reply.status(out.status);
    return out.body;
  }

  @Post('agents/:id/publish')
  @HttpCode(200)
  @RequirePermission('agents.deploy')
  async publish(@Req() req: RequestWithAuth, @Res({ passthrough: true }) reply: FastifyReply, @Param('id') rawId: string, @Body() body?: unknown) {
    const id = parse(Id, rawId);
    const { versionId } = parse(V1AgentPublish, body ?? {});
    const a = v1Actor(req);
    const out = await withIdempotency(this.database, a, req, async () => {
      await this.one(a, id);
      const detail = await this.agents.get(a, id);
      await withPublicErrors(async () => {
        if (versionId && versionId !== detail.draft?.versionId) {
          // An earlier version goes live as a new one, like Restore in the app.
          await this.agents.restore(a, id, versionId);
        } else if (detail.draft) {
          await this.agents.publishDraft(a, id, detail.draft.revision);
        } else {
          throw new ApiError('conflict', 'There is no draft to publish. Change the assistant in the app first.', undefined, { reason: 'no_draft' });
        }
      });
      return { status: 200, body: await this.one(a, id) };
    });
    void reply.status(out.status);
    return out.body;
  }

  @Get('agents/:id/versions')
  @RequirePermission('agents.read')
  async versions(@Req() req: RequestWithAuth, @Param('id') rawId: string, @Query() query: Record<string, unknown>) {
    const a = v1Actor(req);
    const id = parse(Id, rawId);
    const q = parse(V1Page, query);
    await this.one(a, id);
    const all = [...(await this.agents.listVersions(a, id))].sort((x, y) => y.version - x.version);
    // The cursor is the last version number shown.
    const after = q.cursor ? Number(Buffer.from(q.cursor, 'base64url').toString('utf8')) : Infinity;
    if (!Number.isFinite(after) && q.cursor) throw ApiError.validation([{ field: 'cursor', message: 'Malformed cursor' }]);
    const rest = all.filter((v) => v.version < after);
    const shown = rest.slice(0, q.limit);
    const last = shown[shown.length - 1];
    return {
      versions: shown.map((v) => ({ id: v.id, number: v.version, publishedAt: iso(v.publishedAt) })),
      nextCursor: rest.length > q.limit && last ? Buffer.from(String(last.version)).toString('base64url') : null,
    };
  }
}
