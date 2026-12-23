/**
 * Settings, Connections: which systems the workspace has linked and whether each still works, and the email templates.
 * Cookie sessions only. See connections.service.ts. Reads need integrations.read; changes follow BRD 05 section 4.5.
 */

import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { CONNECTIONS_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import { EMAIL_NOT_CONNECTED, EmailTemplateInput, EmailTemplatePatch, type ConnectionsService } from './connections.service.js';

const Kind = z.enum(['calendar', 'records', 'email']);
const Id = z.string().uuid();
const hour = z.number().int().min(0).max(24);
const CalendarHours = z
  .object({ openHour: hour, closeHour: hour, workDays: z.array(z.number().int().min(1).max(7)).min(1, 'Pick at least one day.').max(7) })
  .strict();

function actorOf(req: RequestWithAuth) {
  const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
  if (ctx.apiKey) throw ApiError.forbidden('API keys cannot change connections.');
  return { organizationId: ctx.organization.organizationId, userId: ctx.userId };
}

@Controller('connections')
export class ConnectionsController {
  constructor(@Inject(CONNECTIONS_SERVICE) private readonly connections: ConnectionsService) {}

  @Get()
  @RequirePermission('integrations.read')
  async list(@Req() req: RequestWithAuth) {
    return { items: await this.connections.list(actorOf(req)) };
  }

  /** The days and hours bookings are offered in: the receptionist's own record, only these three. */
  @Put('calendar/hours')
  @RequirePermission('integrations.update')
  async calendarHours(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return { items: await this.connections.setCalendarHours(actorOf(req), parse(CalendarHours, body)) };
  }

  /** The Check button: look again now instead of waiting for tomorrow's check. */
  @Post(':kind/check')
  @HttpCode(200)
  @RequirePermission('integrations.update')
  async check(@Req() req: RequestWithAuth, @Param('kind') kind: string) {
    return { items: await this.connections.check(actorOf(req), parse(Kind, kind)) };
  }
}

@Controller('email-templates')
export class EmailTemplatesController {
  constructor(@Inject(CONNECTIONS_SERVICE) private readonly connections: ConnectionsService) {}

  @Get()
  @RequirePermission('integrations.read')
  async list(@Req() req: RequestWithAuth) {
    // Templates can be written now; nothing is sent until a mail account is connected.
    return { items: await this.connections.templates.list(actorOf(req)), emailConnected: false, message: EMAIL_NOT_CONNECTED };
  }

  @Post()
  @RequirePermission('integrations.create')
  async create(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.connections.templates.create(actorOf(req), parse(EmailTemplateInput, body));
  }

  @Patch(':id')
  @RequirePermission('integrations.update')
  async update(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.connections.templates.update(actorOf(req), parse(Id, id), parse(EmailTemplatePatch, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('integrations.delete')
  async remove(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.connections.templates.remove(actorOf(req), parse(Id, id));
  }
}
