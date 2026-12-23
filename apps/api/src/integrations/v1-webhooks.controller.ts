/** Public /v1 webhook endpoints and the delivery log (scope `webhooks`). */

import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Database } from '@platform/db';

import { RequirePermission } from '../authz/decorators.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { ApiError } from '../errors.js';
import type { Env } from '../config.js';
import { DATABASE, ENV } from '../tokens.js';
import { WEBHOOKS_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import { V1WebhookEndpointCreate } from './v1-schemas.js';
import { recentCallEvents, WEBHOOK_EVENTS } from './events.js';
import { withIdempotency } from './idempotency.js';
import type { WebhooksService } from './webhooks.service.js';

const Id = z.string().uuid();
const DeliveryQuery = z.object({
  status: z.enum(['pending', 'delivered', 'failed']).optional(),
  endpointId: z.string().uuid().optional(),
});
/** The events an endpoint can choose, newest included; events are de-duplicated. */
const EventChoice = z.array(z.enum(WEBHOOK_EVENTS)).min(1).transform((e) => [...new Set(e)]);
const EndpointCreate = V1WebhookEndpointCreate.extend({ events: EventChoice });
/** N5: change the events of an endpoint, or turn a paused one back on, without making a new one. */
const EndpointUpdate = z
  .object({ events: EventChoice.optional(), resume: z.literal(true).optional() })
  .strict()
  .refine((b) => b.events !== undefined || b.resume !== undefined, 'Say what to change: events or resume.');
const EventsQuery = z.object({
  type: z.enum(['call.completed', 'call.failed']).optional(),
  limit: z.coerce.number().int().min(1).max(10).default(3),
});

function actorOf(req: RequestWithAuth) {
  const ctx = requireOrganization(
    req.authContext ?? (() => { throw ApiError.unauthorized(); })(),
  );
  return {
    organizationId: ctx.organization.organizationId,
    userId: ctx.userId,
    // A signed-in person looks after live and practice endpoints together; a key sees only its own kind.
    ...(ctx.apiKey ? { practice: ctx.apiKey.mode === 'test' } : {}),
  };
}

@Controller('v1')
export class V1WebhooksController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(WEBHOOKS_SERVICE) private readonly webhooks: WebhooksService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Runs `handler` under the Idempotency-Key header and writes the status it returns. */
  private async write(
    req: RequestWithAuth,
    reply: FastifyReply,
    handler: () => Promise<{ status: number; body: unknown }>,
  ) {
    const out = await withIdempotency(this.database, actorOf(req), req, handler);
    void reply.status(out.status);
    return out.body;
  }

  /** The secret is in this response only. */
  @Post('webhook-endpoints')
  @RequirePermission('integrations.create')
  create(
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() body: unknown,
  ) {
    const input = parse(EndpointCreate, body);
    // Call events carry the transcript, so only a caller who may read transcripts subscribes.
    const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
    const callEvents = input.events.some((e) => e.startsWith('call.'));
    if (callEvents && !ctx.organization.permissions.has('calls.read_transcript')) {
      throw ApiError.forbidden('Webhook endpoints need the results scope (calls.read_transcript).');
    }
    return this.write(req, reply, async () => {
      const created = await this.webhooks.create(actorOf(req), input);
      // Power Automate unsubscribes by calling DELETE on this header.
      void reply.header('Location', `${this.env.API_URL.replace(/\/$/, '')}/v1/webhook-endpoints/${created.id}`);
      return { status: 201, body: created };
    });
  }

  /** Events changed on an existing endpoint: its id and secret stay. A paused one is turned back on with `resume`. */
  @Patch('webhook-endpoints/:id')
  @RequirePermission('integrations.update')
  update(
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ) {
    const id = parse(Id, rawId);
    const input = parse(EndpointUpdate, body);
    const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
    if (input.events?.some((e) => e.startsWith('call.')) && !ctx.organization.permissions.has('calls.read_transcript')) {
      throw ApiError.forbidden('Webhook endpoints need the results scope (calls.read_transcript).');
    }
    return this.write(req, reply, async () => ({
      status: 200,
      body: await this.webhooks.update(actorOf(req), id, { ...(input.events ? { events: input.events } : {}), ...(input.resume ? { resume: true as const } : {}) }),
    }));
  }

  @Get('webhook-endpoints')
  @RequirePermission('integrations.read')
  async list(@Req() req: RequestWithAuth) {
    return { endpoints: await this.webhooks.list(actorOf(req)) };
  }

  @Delete('webhook-endpoints/:id')
  @RequirePermission('integrations.delete')
  remove(
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id') rawId: string,
  ) {
    const id = parse(Id, rawId);
    return this.write(req, reply, async () => {
      await this.webhooks.remove(actorOf(req), id);
      return { status: 200, body: { deleted: true } };
    });
  }

  /** Latest call events, rebuilt in webhook shape, for no-code tools' sample data. Carries transcripts. */
  @Get('events')
  @RequirePermission('calls.read_transcript')
  async events(@Req() req: RequestWithAuth, @Query() query: unknown) {
    const { type, limit } = parse(EventsQuery, query);
    const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
    const a = { ...actorOf(req), isTest: ctx.apiKey?.mode === 'test' };
    return { events: await recentCallEvents(this.database, a, type, limit, this.env.API_URL) };
  }

  @Get('webhook-deliveries')
  @RequirePermission('integrations.read')
  async deliveries(@Req() req: RequestWithAuth, @Query() query: unknown) {
    const { status, endpointId } = parse(DeliveryQuery, query);
    return {
      deliveries: await this.webhooks.deliveries(actorOf(req), {
        ...(status ? { status } : {}),
        ...(endpointId ? { endpointId } : {}),
      }),
    };
  }

  /** Every try of one delivery: time, code, a short part of the reply and the error (N7). */
  @Get('webhook-deliveries/:id/attempts')
  @RequirePermission('integrations.read')
  async attempts(@Req() req: RequestWithAuth, @Param('id') rawId: string) {
    return { attempts: await this.webhooks.attempts(actorOf(req), parse(Id, rawId)) };
  }

  @Post('webhook-deliveries/:id/resend')
  @RequirePermission('integrations.update')
  resend(
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id') rawId: string,
  ) {
    const id = parse(Id, rawId);
    return this.write(req, reply, async () => ({
      status: 201,
      body: await this.webhooks.resend(actorOf(req), id),
    }));
  }
}
