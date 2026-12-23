/**
 * Settings → Receptionist. Cookie sessions only. Reads need organization.read; changes, connecting
 * and disconnecting the calendar need organization.update.
 *
 * The sign-in redirect URI is `${WEB_URL}/backend/receptionist/callback`: the web app proxies
 * /backend here, so the callback arrives with the owner's cookie.
 */

import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequireAnyPermission, RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { RECEPTIONIST_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import { CONNECT_RETURNS, type ReceptionistService } from './receptionist.service.js';

const hour = z.number().int().min(0).max(24);

const UpdateBody = z
  .object({
    enabled: z.boolean(),
    notes: z.string().max(4000),
    openHour: hour,
    closeHour: hour,
    workDays: z.array(z.number().int().min(1).max(7)).min(1, 'Pick at least one day.').max(7),
    slotMinutes: z.number().int().min(5).max(240),
    notifyEmail: z.string().trim().email('Enter an email address, like you@clinic.in.').max(320).nullable(),
  })
  .partial()
  .strict();

const ConnectBody = z.object({ returnTo: z.enum(CONNECT_RETURNS).optional() }).strict();

const CallbackQuery = z.record(z.string(), z.string().max(4000));

function actorOf(req: RequestWithAuth) {
  const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
  if (ctx.apiKey) throw ApiError.forbidden('API keys cannot change the receptionist.');
  return { organizationId: ctx.organization.organizationId, userId: ctx.userId };
}

@Controller('receptionist')
export class ReceptionistController {
  constructor(@Inject(RECEPTIONIST_SERVICE) private readonly receptionist: ReceptionistService) {}

  @Get()
  @RequirePermission('organization.read')
  async get(@Req() req: RequestWithAuth) {
    return this.receptionist.get(actorOf(req));
  }

  @Put()
  @RequirePermission('organization.update')
  async update(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.receptionist.update(actorOf(req), parse(UpdateBody, body));
  }

  /**
   * Connecting makes a new link to the company's own systems: integrations.create (05 section 4.5). organization.update
   * still works, as it did before this page shared the Connections screen. `returnTo` says which page the sign-in returns to.
   */
  @Post('connect')
  @RequireAnyPermission('integrations.create', 'organization.update')
  async connect(@Req() req: RequestWithAuth, @Body() body?: unknown) {
    const { returnTo } = parse(ConnectBody, body ?? {});
    return this.receptionist.startConnect(actorOf(req), returnTo);
  }

  /** The sign-in page sends the owner's browser here; we answer with a redirect back to Settings. */
  @Get('callback')
  @RequireAnyPermission('integrations.create', 'organization.update')
  async callback(@Req() req: RequestWithAuth, @Query() query: unknown, @Res() reply: FastifyReply) {
    const q = parse(CallbackQuery, query);
    const result = await this.receptionist.finishConnect(actorOf(req), q);
    return reply.redirect(`/settings/${this.receptionist.returnPage(q['state'])}?calendar=${result}`, 302);
  }

  @Delete('account')
  @HttpCode(204)
  @RequirePermission('organization.update')
  async disconnect(@Req() req: RequestWithAuth) {
    await this.receptionist.disconnect(actorOf(req));
  }
}
