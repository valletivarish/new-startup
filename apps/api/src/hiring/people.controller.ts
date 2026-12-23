import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Database } from '@platform/db';

import { RequirePermission } from '../authz/decorators.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import type { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../errors.js';
import { parse, searchText } from '../validate.js';
import { AUDIT_SERVICE, DATABASE } from '../tokens.js';
import { pathOnly } from '../observability/log-redact.js';
import { countSources, listPeople, PEOPLE_DEFAULT_LIMIT, PEOPLE_MAX_LIMIT } from './people.js';

const PeopleQuery = z.object({
  q: searchText().optional(),
  jobId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(PEOPLE_MAX_LIMIT).default(PEOPLE_DEFAULT_LIMIT),
  cursor: z.string().max(500).optional(),
});

const SourcesQuery = z.object({ jobId: z.string().uuid().optional() });

/** Everyone on the open jobs in one list: the People page and search. Names need candidates.read. */
@Controller('people')
export class PeopleController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
  ) {}

  @RequirePermission('candidates.read')
  @Get()
  async list(@Req() req: RequestWithAuth, @Query() query: unknown) {
    const ctx = requireOrganization(
      req.authContext ?? (() => { throw ApiError.unauthorized(); })(),
    );
    const actor = { organizationId: ctx.organization.organizationId, userId: ctx.userId };
    const includePhone = ctx.organization.permissions.has('candidates.read_pii');
    if (includePhone) {
      await this.audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'authz.sensitive_access',
        metadata: { permission: 'candidates.read_pii', method: req.method, url: pathOnly(req.url) },
      });
    }
    const q = parse(PeopleQuery, query ?? {});
    return listPeople(this.database, actor, { ...q, includePhone });
  }

  /** Where people came from, for Reports and a job's People tab. Counts only; no names. */
  @RequirePermission('candidates.read')
  @Get('sources')
  async sources(@Req() req: RequestWithAuth, @Query() query: unknown) {
    const ctx = requireOrganization(
      req.authContext ?? (() => { throw ApiError.unauthorized(); })(),
    );
    const { jobId } = parse(SourcesQuery, query ?? {});
    return countSources(
      this.database,
      { organizationId: ctx.organization.organizationId, userId: ctx.userId },
      { jobId },
    );
  }
}
