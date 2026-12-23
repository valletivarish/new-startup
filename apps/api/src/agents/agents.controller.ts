/**
 * Agent, version, session, event, and runtime endpoints.
 *
 * Every route declares exactly one permission marker (the guard fails closed
 * without one, and the route-coverage test fails the build). Resource lookups
 * are always scoped to the caller's organization, so a foreign id is a 404
 * rather than a 403 — existence is not probeable.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { z } from 'zod';

import { RequireAnyPermission, RequirePermission } from '../authz/decorators.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { ApiError } from '../errors.js';
import { parse } from '../validate.js';
import {
  AGENTS_SERVICE,
  SESSIONS_SERVICE,
} from '../tokens.more.js';
import type { AgentsService } from './agents.service.js';
import { listEnabledPacks } from './packs/index.js';
import { defaultVoiceNote, listStartingPoints } from './starting-points.js';
import type { SessionsService } from './sessions.service.js';

function actorOf(req: RequestWithAuth) {
  const ctx = requireOrganization(
    req.authContext ?? (() => { throw ApiError.unauthorized(); })(),
  );
  return {
    organizationId: ctx.organization.organizationId,
    userId: ctx.userId,
  };
}

const Uuid = z.string().uuid();

const CreateAgent = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).optional(),
    purpose: z.string().trim().min(1).max(2000).optional(),
    type: z.string().trim().max(64).optional(),
    agentType: z.enum(['hiring']).default('hiring'),
    // An assistant made from a starting point; without it the old hiring body above applies.
    startingPoint: z.string().trim().min(1).max(40).optional(),
    affectsAPerson: z.boolean().optional(),
    // Accepted for backward compatibility but ignored — must-ask lives on Job.
    mustAskQuestions: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
    transferPhones: z.array(z.string().trim().min(5).max(20)).max(10).default([]),
    // Accepted for backward compatibility; role JD attaches on Job, not agent.
    knowledgeSourceIds: z
      .array(z.string().uuid())
      .max(100)
      .default([])
      .transform((ids) => [...new Set(ids)]),
  })
  .strict();

const UpdateAgent = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  purpose: z.string().trim().min(1).max(2000).optional(),
});

@Controller('agents')
export class AgentsController {
  constructor(
    @Inject(AGENTS_SERVICE) private readonly agents: AgentsService,
  ) {}

  // ---- Agents -------------------------------------------------------------

  @RequirePermission('agents.read')
  @Get()
  async list(
    @Req() req: RequestWithAuth,
    @Query('archived') archived?: string,
    @Query('engine') engine?: string,
  ) {
    const on = (v?: string) => v === '1' || v === 'true';
    return { agents: await this.agents.list(actorOf(req), { archived: on(archived), engine: on(engine) }) };
  }

  /** The chooser's cards: data, so a new starting point needs no code here. */
  @RequireAnyPermission('agents.read', 'agents.create')
  @Get('starting-points')
  startingPoints() {
    return { startingPoints: listStartingPoints(), defaultVoice: defaultVoiceNote(), handoverAvailable: this.agents.handoverAvailable() };
  }

  @RequireAnyPermission('agents.read', 'agents.create')
  @Get('packs')
  listPacks() {
    return { packs: listEnabledPacks() };
  }

  @RequirePermission('agents.create')
  @Post()
  async create(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const actor = actorOf(req);
    const created = await this.agents.create(actor, parse(CreateAgent, body));
    return { ...(await this.agents.get(actor, created.id)), versionId: created.versionId };
  }

  @RequirePermission('agents.create')
  @Post(':id/duplicate')
  async duplicate(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const actor = actorOf(req);
    const copy = await this.agents.duplicate(actor, parse(Uuid, id));
    return { ...(await this.agents.get(actor, copy.id)), versionId: copy.versionId };
  }

  /** The open draft: `revision` null opens one, a number saves over exactly that revision. */
  @RequirePermission('agents.update')
  @Put(':id/draft')
  async saveDraft(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(z.object({ configuration: z.unknown(), revision: z.number().int().min(1).nullable() }).strict(), body);
    return this.agents.saveDraft(actorOf(req), parse(Uuid, id), input.configuration, input.revision);
  }

  @RequirePermission('agents.read')
  @Get(':id/publish-check')
  async publishCheck(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.agents.publishCheck(actorOf(req), parse(Uuid, id));
  }

  @RequirePermission('agents.deploy')
  @Post(':id/publish-draft')
  async publishDraft(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(z.object({ revision: z.number().int().min(1) }).strict(), body);
    return this.agents.publishDraft(actorOf(req), parse(Uuid, id), input.revision);
  }

  /** Restoring publishes, so it is the same authority as publishing. */
  @RequirePermission('agents.deploy')
  @Post(':id/versions/:versionId/restore')
  async restore(@Req() req: RequestWithAuth, @Param('id') id: string, @Param('versionId') versionId: string) {
    return this.agents.restore(actorOf(req), parse(Uuid, id), parse(Uuid, versionId));
  }

  @RequirePermission('agents.read')
  @Get(':id')
  async get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.agents.get(actorOf(req), parse(Uuid, id));
  }

  @RequirePermission('agents.update')
  @Patch(':id')
  async update(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.agents.update(actorOf(req), parse(Uuid, id), parse(UpdateAgent, body));
    return { updated: true };
  }

  // Lifecycle transitions are separate endpoints, not a PATCH of `status`:
  // each carries its own permission, and publishing is not the same
  // authority as pausing.

  @RequirePermission('agents.deploy')
  @Post(':id/publish')
  async publishAgent(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.agents.transition(actorOf(req), parse(Uuid, id), 'published');
    return { status: 'published' };
  }

  @RequirePermission('agents.pause')
  @Post(':id/pause')
  async pause(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.agents.transition(actorOf(req), parse(Uuid, id), 'paused');
    return { status: 'paused' };
  }

  @RequirePermission('agents.archive')
  @Post(':id/archive')
  async archive(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.agents.transition(actorOf(req), parse(Uuid, id), 'archived');
    return { status: 'archived' };
  }

  // ---- Knowledge association ---------------------------------------------
  //
  // Knowledge is REFERENCED, never copied: one organization source can back
  // several agents, each keeping its own configuration.

  @RequirePermission('agents.read')
  @Get(':id/knowledge')
  async listKnowledge(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return { sources: await this.agents.listKnowledge(actorOf(req), parse(Uuid, id)) };
  }

  @RequirePermission('agents.update')
  @Post(':id/knowledge')
  async attachKnowledge(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const input = parse(z.object({ sourceId: z.string().uuid() }), body);
    await this.agents.attachKnowledge(actorOf(req), parse(Uuid, id), input.sourceId);
    return { attached: true };
  }

  /** The whole list in order, at once: the document higher in the list wins when two disagree (I7). */
  @RequirePermission('agents.update')
  @Put(':id/knowledge')
  async setKnowledge(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(z.object({ sourceIds: z.array(z.string().uuid()).max(20) }).strict(), body);
    await this.agents.setKnowledge(actorOf(req), parse(Uuid, id), input.sourceIds);
    return { sources: await this.agents.listKnowledge(actorOf(req), parse(Uuid, id)) };
  }

  @RequirePermission('agents.update')
  @Delete(':id/knowledge/:sourceId')
  async detachKnowledge(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Param('sourceId') sourceId: string,
  ) {
    await this.agents.detachKnowledge(
      actorOf(req),
      parse(Uuid, id),
      parse(Uuid, sourceId),
    );
    return { detached: true };
  }

  // ---- Versions -----------------------------------------------------------

  @RequirePermission('agents.read')
  @Get(':id/versions')
  async listVersions(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return { versions: await this.agents.listVersions(actorOf(req), parse(Uuid, id)) };
  }

  @RequirePermission('agents.read')
  @Get(':id/versions/:versionId')
  async getVersion(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
  ) {
    return this.agents.getVersion(actorOf(req), parse(Uuid, id), parse(Uuid, versionId));
  }

  /** Creating a draft version IS updating the agent — hence agents.update. */
  @RequirePermission('agents.update')
  @Post(':id/versions')
  async createDraft(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const input = parse(z.object({ configuration: z.unknown() }), body);
    return this.agents.createDraft(actorOf(req), parse(Uuid, id), input.configuration);
  }

  @RequirePermission('agents.update')
  @Patch(':id/versions/:versionId')
  async updateDraft(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body() body: unknown,
  ) {
    const input = parse(z.object({ configuration: z.unknown() }), body);
    await this.agents.updateDraft(
      actorOf(req),
      parse(Uuid, id),
      parse(Uuid, versionId),
      input.configuration,
    );
    return { updated: true };
  }

  /** Publishing a version is deploying it — the existing agents.deploy. */
  @RequirePermission('agents.deploy')
  @Post(':id/versions/:versionId/publish')
  async publishVersion(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
  ) {
    await this.agents.publish(actorOf(req), parse(Uuid, id), parse(Uuid, versionId));
    return { published: true };
  }
}

@Controller('sessions')
export class AgentSessionsController {
  constructor(
    @Inject(SESSIONS_SERVICE) private readonly sessions: SessionsService,
  ) {}

  @RequirePermission('agents.sessions.manage')
  @Post()
  async create(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const input = parse(
      z.object({
        agentId: z.string().uuid(),
        channel: z.enum(['text']).optional(),
        businessContext: z.record(z.string(), z.unknown()).optional(),
        correlationId: z.string().trim().max(200).optional(),
      }),
      body,
    );
    return this.sessions.create(actorOf(req), input);
  }

  @RequirePermission('agents.sessions.read')
  @Get()
  async list(@Req() req: RequestWithAuth, @Query('agentId') agentId?: string) {
    const filter = agentId ? parse(Uuid, agentId) : undefined;
    return { sessions: await this.sessions.list(actorOf(req), filter) };
  }

  @RequirePermission('agents.sessions.read')
  @Get(':id')
  async get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.sessions.get(actorOf(req), parse(Uuid, id));
  }

  @RequirePermission('agents.sessions.manage')
  @Delete(':id')
  async end(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(
      z.object({ reason: z.string().trim().max(60).default('completed') }),
      body ?? {},
    );
    await this.sessions.end(actorOf(req), parse(Uuid, id), input.reason);
    return { ended: true };
  }

  @RequirePermission('agents.sessions.read')
  @Get(':id/events')
  async events(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return { events: await this.sessions.listEvents(actorOf(req), parse(Uuid, id)) };
  }
}
