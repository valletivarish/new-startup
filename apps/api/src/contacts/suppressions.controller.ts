/**
 * The opt-out list. Numbers here are never called by any route (ADR-013).
 *
 *   GET    /suppressions        newest first, cursor paging, ?q= searches by number   (contacts.read; full numbers: candidates.read_pii)
 *   POST   /suppressions        add a number {phone, note?}                          (contacts.update)
 *   DELETE /suppressions/:id    take a number off, with a reason {reason}            (contacts.update)
 */

import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { PaginationQuery } from '../pagination.js';
import { AUDIT_SERVICE, DATABASE } from '../tokens.js';
import { CONTACT_EVENTS } from '../tokens.more.js';
import type { ContactEvents } from './contact-events.js';
import { parse, searchText } from '../validate.js';
import { createSuppressions, type SuppressionsService } from './suppressions.service.js';

const ListQuery = PaginationQuery.extend({ q: searchText().optional() });
const AddBody = z
  .object({
    phone: z.string().trim().min(1).max(40),
    note: z.string().trim().max(500).nullish(),
  })
  .strict();
const RemoveBody = z.object({ reason: z.string().trim().min(5, 'Say why this number can be called again.').max(300) }).strict();

function actorOf(req: RequestWithAuth) {
  const ctx = req.authContext;
  if (!ctx) throw ApiError.unauthorized();
  return { organizationId: requireOrganization(ctx).organization.organizationId, userId: ctx.userId };
}

@Controller('suppressions')
export class SuppressionsController {
  private readonly suppressions: SuppressionsService;

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
    @Inject(CONTACT_EVENTS) events: ContactEvents,
  ) {
    this.suppressions = createSuppressions(database, events);
  }

  @RequirePermission('contacts.read')
  @Get()
  async list(@Req() req: RequestWithAuth, @Query() query: unknown) {
    const { limit, cursor, q } = parse(ListQuery, query);
    // Full numbers only for people who may see phone numbers; the others see the last four digits and cannot search.
    const full = requireOrganization(req.authContext!).organization.permissions.has('candidates.read_pii');
    if (q && !full) throw ApiError.forbidden('Your role cannot search by phone number.');
    const page = await this.suppressions.list(actorOf(req), { limit, ...(cursor ? { cursor } : {}), ...(q ? { search: q } : {}) });
    return { suppressions: page.items.map((s) => (full ? s : { ...s, phone: `••••${s.phone.slice(-4)}` })), nextCursor: page.nextCursor };
  }

  @RequirePermission('contacts.update')
  @Post()
  @HttpCode(201)
  async add(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const actor = actorOf(req);
    const input = parse(AddBody, body);
    const { suppression, created, cancelled } = await this.suppressions.add(actor, input);
    if (created) {
      await this.audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'suppression.added',
        resourceType: 'suppression',
        resourceId: suppression.id,
        metadata: { source: 'added_by_team', cancelledCalls: cancelled },
      });
    }
    return { suppression, cancelledCalls: cancelled };
  }

  @RequirePermission('contacts.update')
  @Delete(':id')
  async remove(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const actor = actorOf(req);
    const { reason } = parse(RemoveBody, body);
    const suppressionId = parse(z.string().uuid(), id);
    if (!(await this.suppressions.remove(actor, suppressionId))) throw ApiError.notFound('Number');
    await this.audit.record({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      eventType: 'suppression.removed',
      resourceType: 'suppression',
      resourceId: suppressionId,
      metadata: { reason },
    });
    return { removed: true };
  }
}
