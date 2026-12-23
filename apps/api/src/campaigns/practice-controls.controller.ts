/**
 * The practice switches T1, T4, T7 and T9 (BRD 03 section 4.10), for platform admins only (anyone else gets 404):
 *
 *   GET    /admin/practice/switches?organizationId=       what is on for a workspace
 *   PUT    /admin/practice/switches/:id                   { organizationId, value } turn one on (off by itself after 8 hours)
 *   DELETE /admin/practice/switches/:id?organizationId=   turn one off
 *
 * In production the page is absent (404) and every request to turn one on is refused (403).
 */

import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { Authenticated } from '../authz/decorators.js';
import type { Env } from '../config.js';
import type { CostService } from '../costs/costs.service.js';
import { ApiError } from '../errors.js';
import { AUDIT_SERVICE, DATABASE, ENV } from '../tokens.js';
import { COST_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import { createPracticeSwitches, SWITCH_IDS, type PracticeSwitches } from './practice-switches.js';

const Id = z.enum(SWITCH_IDS);
const Org = z.string().uuid();
const SetBody = z.object({ organizationId: Org, value: z.record(z.string(), z.unknown()).default({}) }).strict();

@Controller('admin/practice/switches')
export class PracticeSwitchesController {
  private readonly switches: PracticeSwitches;

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(AUDIT_SERVICE) audit: AuditService,
    @Inject(COST_SERVICE) private readonly costs: CostService,
  ) {
    this.switches = createPracticeSwitches({ database, production: env.NODE_ENV === 'production', audit });
  }

  /** Not an admin, or production: the page does not exist. */
  private adminId(req: RequestWithAuth, page = false): string {
    const ctx = req.authContext;
    if (!ctx) throw ApiError.unauthorized();
    if (!this.costs.isPlatformAdmin(ctx.userEmail) || (page && this.env.NODE_ENV === 'production')) throw ApiError.notFound('Page');
    return ctx.userId;
  }

  @Authenticated()
  @Get()
  list(@Req() req: RequestWithAuth, @Query('organizationId') organizationId: unknown) {
    return this.switches.list(this.adminId(req, true), parse(Org, organizationId));
  }

  @Authenticated()
  @Put(':id')
  @HttpCode(200)
  set(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const adminId = this.adminId(req);
    const input = parse(SetBody, body);
    return this.switches.set(adminId, { organizationId: input.organizationId, switch: parse(Id, id), value: input.value });
  }

  @Authenticated()
  @Delete(':id')
  @HttpCode(204)
  async clear(@Req() req: RequestWithAuth, @Param('id') id: string, @Query('organizationId') organizationId: unknown) {
    await this.switches.clear(this.adminId(req), parse(Org, organizationId), parse(Id, id));
  }
}
