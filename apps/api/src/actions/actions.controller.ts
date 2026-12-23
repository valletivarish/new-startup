/**
 * Web actions (BRD 05 4.2, 4.5): see, create, change, delete and test. Cookie sessions only; an API key
 * has no way to manage actions.
 */

import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';

import { requireOrganization } from '../authz/auth-context.js';
import { RequirePermission } from '../authz/decorators.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { ApiError } from '../errors.js';
import { ACTIONS_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import type { ActionsService } from './actions.service.js';
import { ActionInput } from './schema.js';

const Id = z.string().uuid();
const TestBody = z
  .object({
    /** Values for the action's inputs, as the assistant would give them. */
    inputs: z.record(z.string(), z.unknown()).default({}),
    /** Stands in for the caller's number, which the system fills on a call. */
    callerNumber: z.string().max(30).optional(),
    /** A change is sent only when this is true. */
    confirmed: z.boolean().optional(),
  })
  .strict();

export const actorOf = (req: RequestWithAuth) => {
  const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
  if (ctx.apiKey) throw ApiError.forbidden('API keys cannot manage actions.');
  return { organizationId: ctx.organization.organizationId, userId: ctx.userId };
};

@Controller('actions')
export class ActionsController {
  constructor(@Inject(ACTIONS_SERVICE) private readonly actions: ActionsService) {}

  @Get()
  @RequirePermission('integrations.read')
  async list(@Req() req: RequestWithAuth) {
    return { actions: await this.actions.list(actorOf(req)) };
  }

  @Post()
  @RequirePermission('integrations.create')
  async create(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.actions.create(actorOf(req), parse(ActionInput, body));
  }

  @Get(':id')
  @RequirePermission('integrations.read')
  async read(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.actions.get(actorOf(req), parse(Id, id));
  }

  @Put(':id')
  @RequirePermission('integrations.update')
  async change(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.actions.update(actorOf(req), parse(Id, id), parse(ActionInput, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('integrations.delete')
  async remove(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.actions.remove(actorOf(req), parse(Id, id));
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermission('integrations.update')
  async test(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.actions.test(actorOf(req), parse(Id, id), parse(TestBody, body ?? {}));
  }
}
