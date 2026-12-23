import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import type { Database } from '@platform/db';

import { RequirePermission } from '../authz/decorators.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { ApiError } from '../errors.js';
import type { Env } from '../config.js';
import { DATABASE, ENV } from '../tokens.js';
import { loadHiringActivity } from './activity.js';
import { loadHiringReport } from './reports.js';
import { loadHiringSummary } from './summary.js';

/** The Jobs home in one request (replaces one candidate list per job). */
@Controller('hiring')
export class HiringSummaryController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @RequirePermission('jobs.read')
  @Get('summary')
  async summary(@Req() req: RequestWithAuth) {
    const ctx = requireOrganization(
      req.authContext ?? (() => { throw ApiError.unauthorized(); })(),
    );
    const permissions = ctx.organization.permissions;
    return loadHiringSummary(
      this.database,
      { organizationId: ctx.organization.organizationId, userId: ctx.userId },
      {
        canReadCandidates: permissions.has('candidates.read'),
        canReadAgents: permissions.has('agents.read'),
      },
    );
  }

  /** The home dashboard: today, calls per day, pipeline per job, usage. */
  @RequirePermission('jobs.read')
  @Get('activity')
  async activity(@Req() req: RequestWithAuth) {
    const ctx = requireOrganization(
      req.authContext ?? (() => { throw ApiError.unauthorized(); })(),
    );
    return loadHiringActivity(
      this.database,
      { organizationId: ctx.organization.organizationId, userId: ctx.userId },
      {
        canReadUsage: ctx.organization.permissions.has('usage.read'),
        liveCallLimit: this.env.ELEVENLABS_MAX_CONCURRENT_PHONE,
        dailyCallLimit: this.env.ELEVENLABS_DAILY_PHONE_SESSIONS,
      },
    );
  }

  /** The Reports page: one month's calls and results, by day and by job, counted in the database. */
  @RequirePermission('analytics.read')
  @Get('reports')
  async reports(@Req() req: RequestWithAuth, @Query('month') month?: string) {
    const ctx = requireOrganization(
      req.authContext ?? (() => { throw ApiError.unauthorized(); })(),
    );
    return loadHiringReport(
      this.database,
      { organizationId: ctx.organization.organizationId, userId: ctx.userId },
      { ...(month !== undefined ? { month } : {}), canReadCandidates: ctx.organization.permissions.has('candidates.read') },
    );
  }
}
