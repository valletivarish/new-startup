/**
 * The workspace's own call limits (06 O20).
 *
 *   GET /organization/call-limits   today's limits, what they cannot go above, and the lowest allowed   (usage.read)
 *   PUT /organization/call-limits   lower one or more: { callsPerDay?, callsAtOnce?, longestCallSeconds? }  (usage.manage_limits)
 *
 * A raise is refused with "Only our team can raise this limit. Contact us." Each change is in the activity log (limits.changed).
 */

import { Body, Controller, Get, Inject, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequirePermission } from '../authz/decorators.js';
import type { Env } from '../config.js';
import { ApiError } from '../errors.js';
import { AUDIT_SERVICE, DATABASE, ENV } from '../tokens.js';
import { parse } from '../validate.js';
import { createCallLimits, type CallLimitsService } from './limits.js';

const Body_ = z
  .object({
    callsPerDay: z.number().int().max(1_000_000).optional(),
    callsAtOnce: z.number().int().max(1_000_000).optional(),
    longestCallSeconds: z.number().int().max(1_000_000).optional(),
  })
  .strict();

const ctxOf = (req: RequestWithAuth) => requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());

@Controller('organization/call-limits')
export class CallLimitsController {
  private readonly limits: CallLimitsService;

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(AUDIT_SERVICE) audit: AuditService,
    @Inject(ENV) env: Env,
  ) {
    this.limits = createCallLimits({ database, audit, ...(env.VOICE_MAX_CALL_SECONDS ? { defaultLongestSeconds: env.VOICE_MAX_CALL_SECONDS } : {}) });
  }

  @RequirePermission('usage.read')
  @Get()
  async get(@Req() req: RequestWithAuth) {
    const ctx = ctxOf(req);
    return { ...(await this.limits.get(ctx.organization.organizationId)), canLower: ctx.organization.permissions.has('usage.manage_limits') };
  }

  @RequirePermission('usage.manage_limits')
  @Put()
  async put(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const ctx = ctxOf(req);
    const change = parse(Body_, body);
    return { ...(await this.limits.lower({ organizationId: ctx.organization.organizationId, userId: ctx.userId }, change)), canLower: true };
  }
}
