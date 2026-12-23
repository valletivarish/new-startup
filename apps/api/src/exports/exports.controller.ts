/**
 * Downloads of people and calls (G13, K13, H14).
 *
 *   POST /exports            ask for a file: { kind: contacts | calls | campaign, ids | listId | filter | campaignId, transcripts?, recordings? }
 *   GET  /exports/:id        status, rows and when it goes (24 hours)
 *   GET  /exports/:id/file   the spreadsheet, for someone who may export and may see what it holds
 *   GET  /exports/contact/:contactId   one person's full data in one go, every call included
 *
 * The export right depends on the kind (contacts.export or candidates.export), so each route takes either and the
 * service checks the one that fits what was asked for.
 */

import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, StreamableFile } from '@nestjs/common';
import type { Permission } from '@platform/permissions';
import type { Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequireAnyPermission, RequirePermission } from '../authz/decorators.js';
import type { Env } from '../config.js';
import { exportContact } from '../privacy/export.js';
import { ApiError } from '../errors.js';
import { AUDIT_SERVICE, DATABASE, ENV } from '../tokens.js';
import { EXPORTS } from '../tokens.more.js';
import { z } from 'zod';
import { parse } from '../validate.js';
import { ExportBody, type Exports } from './exports.service.js';

function whoIs(req: RequestWithAuth) {
  const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
  const actor = { organizationId: ctx.organization.organizationId, userId: ctx.userId };
  return { actor, can: (p: Permission) => ctx.organization.permissions.has(p) };
}

@Controller('exports')
export class ExportsController {
  constructor(
    @Inject(EXPORTS) private readonly exports: Exports,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // Before ':id', or "contact" would be read as an export id.
  @RequirePermission('contacts.export')
  @Get('contact/:contactId')
  async person(@Req() req: RequestWithAuth, @Param('contactId') contactId: string) {
    const { actor, can } = whoIs(req);
    const allowed = { phone: can('candidates.read_pii'), transcripts: can('calls.read_transcript'), recordings: can('calls.read_recording') };
    const data = await exportContact(this.database, actor, parse(z.string().uuid(), contactId), allowed, {
      secret: this.env.BETTER_AUTH_SECRET,
      apiUrl: this.env.API_URL,
    });
    if (!data) throw ApiError.notFound('Person');
    await this.audit.record({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      eventType: 'contacts.exported',
      resourceType: 'contact',
      resourceId: contactId,
      metadata: { filter: JSON.stringify({ contactId }), rows: data.calls.length, transcripts: allowed.transcripts, recordings: allowed.recordings },
    });
    return { exportedAt: new Date().toISOString(), ...data };
  }

  @RequireAnyPermission('contacts.export', 'candidates.export')
  @Post()
  @HttpCode(201)
  start(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const { actor, can } = whoIs(req);
    return this.exports.start(actor, can, parse(ExportBody, body));
  }

  @RequireAnyPermission('contacts.export', 'candidates.export')
  @Get(':id')
  async one(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const { actor, can } = whoIs(req);
    const found = await this.exports.get(actor, can, id);
    if (!found) throw ApiError.notFound('File');
    return found;
  }

  @RequireAnyPermission('contacts.export', 'candidates.export')
  @Get(':id/file')
  async file(@Req() req: RequestWithAuth, @Param('id') id: string): Promise<StreamableFile> {
    const { actor, can } = whoIs(req);
    const found = await this.exports.file(actor, can, id);
    if (!found) throw ApiError.notFound('File');
    await this.audit.record({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      eventType: 'exports.downloaded',
      resourceType: 'data_export',
      resourceId: id,
      metadata: { kind: found.kind, rows: found.rows },
    });
    return new StreamableFile(found.stream, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${found.name}"`,
    });
  }
}
