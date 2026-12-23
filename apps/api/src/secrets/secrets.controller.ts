/**
 * Secrets for actions (BRD 05 4.3, 4.5). Write-only: nothing here returns a value.
 */

import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';

import { actorOf } from '../actions/actions.controller.js';
import { RequirePermission } from '../authz/decorators.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { SECRETS_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import { SecretCreate, SecretReplace, type SecretsService } from './secrets.service.js';

const Id = z.string().uuid();

@Controller('secrets')
export class SecretsController {
  constructor(@Inject(SECRETS_SERVICE) private readonly secrets: SecretsService) {}

  @Get()
  @RequirePermission('integrations.read')
  async list(@Req() req: RequestWithAuth) {
    return { secrets: await this.secrets.list(actorOf(req)) };
  }

  @Post()
  @RequirePermission('integrations.create')
  async create(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.secrets.create(actorOf(req), parse(SecretCreate, body));
  }

  /** The new value replaces the old one at once. */
  @Put(':id')
  @RequirePermission('integrations.update')
  async replace(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.secrets.replace(actorOf(req), parse(Id, id), parse(SecretReplace, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('integrations.delete')
  async remove(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.secrets.remove(actorOf(req), parse(Id, id));
  }
}
