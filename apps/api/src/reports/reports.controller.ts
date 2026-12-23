/**
 * Reports for every call (04 section L), for anyone with analytics.read:
 *
 *   GET /reports/calls                     the numbers of the period
 *   GET /reports/calls.csv                 the same numbers as a file
 *   GET /reports/assistants                one line per assistant
 *   GET /reports/assistants/:id/versions   two versions of one assistant, side by side
 *
 * The existing hiring Reports (GET /hiring/reports) stays as it is. No route here returns a phone number or a name.
 */

import { Controller, Get, Header, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Database } from '@platform/db';

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { hideCost, seesCost } from '../authz/cost.js';
import { RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { DATABASE } from '../tokens.js';
import { parse } from '../validate.js';
import { DEFAULT_TZ, isTimeZone } from '../calls/calls-list.js';
import { countsCsv, createReports, type ReportQuery } from './reports.js';

const Id = z.string().uuid();
/** A day like 2026-12-01 or a full time. Checked where it is turned into a moment (reportFilter), with the zone. */
const when = z.string().trim().min(1).max(40);

const Query_ = z
  .object({
    from: when.optional(),
    to: when.optional(),
    tz: z.string().trim().min(1).max(60).default(DEFAULT_TZ).refine(isTimeZone, 'That time zone is not known. Use a name like Asia/Kolkata.'),
    assistantId: Id.optional(),
    campaignId: Id.optional(),
    jobId: Id.optional(),
    practice: z.enum(['1', 'true', '0', 'false']).transform((v) => v === '1' || v === 'true').optional(),
  })
  .strict();

const VersionsQuery = Query_.extend({ a: z.coerce.number().int().min(1), b: z.coerce.number().int().min(1) });

const orgOf = (req: RequestWithAuth) =>
  requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })()).organization.organizationId;

const forRole = <T>(req: RequestWithAuth, value: T): T => (seesCost(requireOrganization(req.authContext!).organization.permissions) ? value : hideCost(value));

const toQuery = (q: z.infer<typeof Query_>): ReportQuery => ({
  ...(q.from ? { from: q.from } : {}),
  ...(q.to ? { to: q.to } : {}),
  tz: q.tz,
  ...(q.assistantId ? { assistantId: q.assistantId } : {}),
  ...(q.campaignId ? { campaignId: q.campaignId } : {}),
  ...(q.jobId ? { jobId: q.jobId } : {}),
  ...(q.practice !== undefined ? { practice: q.practice } : {}),
});

@Controller('reports')
export class ReportsController {
  private readonly reports: ReturnType<typeof createReports>;

  constructor(@Inject(DATABASE) database: Database) {
    this.reports = createReports(database);
  }

  @RequirePermission('analytics.read')
  @Get('calls')
  @Header('Cache-Control', 'private, no-store')
  async calls(@Req() req: RequestWithAuth, @Query() query: unknown) {
    return forRole(req, await this.reports.calls(orgOf(req), toQuery(parse(Query_, query))));
  }

  // Before ':id' routes and "calls", so ".csv" is not read as part of something else.
  @RequirePermission('analytics.read')
  @Get('calls.csv')
  async csv(@Req() req: RequestWithAuth, @Query() query: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const q = parse(Query_, query);
    const counts = forRole(req, await this.reports.calls(orgOf(req), toQuery(q)));
    const scope = await this.reports.scope(orgOf(req), toQuery(q));
    void reply.header('content-type', 'text/csv; charset=utf-8');
    void reply.header('content-disposition', 'attachment; filename="calls-report.csv"');
    void reply.header('cache-control', 'private, no-store');
    return countsCsv(counts, { ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}), tz: q.tz, ...scope });
  }

  @RequirePermission('analytics.read')
  @Get('assistants')
  @Header('Cache-Control', 'private, no-store')
  async assistants(@Req() req: RequestWithAuth, @Query() query: unknown) {
    return forRole(req, await this.reports.assistants(orgOf(req), toQuery(parse(Query_, query))));
  }

  @RequirePermission('analytics.read')
  @Get('assistants/:id/versions')
  @Header('Cache-Control', 'private, no-store')
  async versions(@Req() req: RequestWithAuth, @Param('id') id: string, @Query() query: unknown) {
    const q = parse(VersionsQuery, query);
    return forRole(req, await this.reports.versions(orgOf(req), parse(Id, id), q.a, q.b, toQuery(q)));
  }
}
