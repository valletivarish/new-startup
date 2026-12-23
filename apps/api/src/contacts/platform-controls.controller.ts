/**
 * What the platform's own admins can stop (ADR-011, ADR-013). Platform admins only; anyone else gets 404.
 *
 *   GET    /admin/calls/blocks              companies and numbers currently blocked
 *   POST   /admin/calls/organizations/:id/block   stop a company's calls {reason}
 *   DELETE /admin/calls/organizations/:id/block   let them call again
 *   POST   /admin/calls/numbers             block a number for every company {phone, reason}
 *   DELETE /admin/calls/numbers/:phone      unblock it
 *
 * A blocked company keeps all its data; it just places no outgoing call, and /v1 call routes answer 403.
 */

import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { sql, withPlatformAdminContext, type Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { Authenticated } from '../authz/decorators.js';
import type { CostService } from '../costs/costs.service.js';
import { ApiError } from '../errors.js';
import { AUDIT_SERVICE, DATABASE } from '../tokens.js';
import { COST_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import { toCallE164 } from './phone.js';

const Reason = z.string().trim().min(3, 'Say why.').max(500);
const BlockBody = z.object({ reason: Reason }).strict();
const NumberBody = z.object({ phone: z.string().trim().min(1).max(40), reason: Reason }).strict();

@Controller('admin/calls')
export class PlatformCallControlsController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
    @Inject(COST_SERVICE) private readonly costs: CostService,
  ) {}

  /** Not an admin: the page does not exist. */
  private adminId(req: RequestWithAuth): string {
    const ctx = req.authContext;
    if (!ctx) throw ApiError.unauthorized();
    if (!this.costs.isPlatformAdmin(ctx.userEmail)) throw ApiError.notFound('Page');
    return ctx.userId;
  }

  private numberOf(raw: string): string {
    const e164 = toCallE164(raw);
    if (!e164) throw ApiError.validation([{ field: 'phone', message: 'That number doesn’t look right. Use the full number, like +919876543210.' }]);
    return e164;
  }

  @Authenticated()
  @Get('blocks')
  async blocks(@Req() req: RequestWithAuth) {
    const userId = this.adminId(req);
    return withPlatformAdminContext(this.database.db, userId, async (tx) => ({
      organizations: (
        await tx.execute<{ id: string; name: string; blocked_at: string; reason: string | null }>(sql`
          select id, name, calls_blocked_at::text as blocked_at, calls_blocked_reason as reason
          from organizations where calls_blocked_at is not null order by calls_blocked_at desc`)
      ).map((r) => ({ id: r.id, name: r.name, blockedAt: new Date(r.blocked_at).toISOString(), reason: r.reason })),
      numbers: (
        await tx.execute<{ phone: string; reason: string; created_at: string }>(sql`
          select phone, reason, created_at::text from platform_blocked_numbers order by created_at desc`)
      ).map((r) => ({ phone: r.phone, reason: r.reason, createdAt: new Date(r.created_at).toISOString() })),
    }));
  }

  @Authenticated()
  @Post('organizations/:id/block')
  @HttpCode(200)
  async blockOrganization(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const userId = this.adminId(req);
    const organizationId = parse(z.string().uuid(), id);
    const { reason } = parse(BlockBody, body);
    const done = await withPlatformAdminContext(this.database.db, userId, (tx) =>
      tx.execute(sql`
        update organizations set calls_blocked_at = coalesce(calls_blocked_at, now()), calls_blocked_reason = ${reason}
        where id = ${organizationId} returning id`),
    );
    if (done.length === 0) throw ApiError.notFound('Company');
    await this.audit.record({
      organizationId,
      actorUserId: userId,
      eventType: 'platform.calls_blocked',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: { reason },
    });
    return { blocked: true };
  }

  @Authenticated()
  @Delete('organizations/:id/block')
  async unblockOrganization(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const userId = this.adminId(req);
    const organizationId = parse(z.string().uuid(), id);
    const done = await withPlatformAdminContext(this.database.db, userId, (tx) =>
      tx.execute(sql`
        update organizations set calls_blocked_at = null, calls_blocked_reason = null
        where id = ${organizationId} returning id`),
    );
    if (done.length === 0) throw ApiError.notFound('Company');
    await this.audit.record({
      organizationId,
      actorUserId: userId,
      eventType: 'platform.calls_unblocked',
      resourceType: 'organization',
      resourceId: organizationId,
    });
    return { blocked: false };
  }

  @Authenticated()
  @Post('numbers')
  @HttpCode(200)
  async blockNumber(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const userId = this.adminId(req);
    const input = parse(NumberBody, body);
    const phone = this.numberOf(input.phone);
    await withPlatformAdminContext(this.database.db, userId, (tx) =>
      tx.execute(sql`
        insert into platform_blocked_numbers (phone, reason, created_by_user_id)
        values (${phone}, ${input.reason}, ${userId}::uuid)
        on conflict (phone) do nothing`),
    );
    // No company: platform events carry no organization. The number stays out of the log.
    await this.audit.record({
      organizationId: null,
      actorUserId: userId,
      eventType: 'platform.number_blocked',
      resourceType: 'platform_blocked_number',
      metadata: { reason: input.reason },
    });
    return { blocked: true, phone };
  }

  @Authenticated()
  @Delete('numbers/:phone')
  async unblockNumber(@Req() req: RequestWithAuth, @Param('phone') raw: string) {
    const userId = this.adminId(req);
    const phone = this.numberOf(raw);
    const done = await withPlatformAdminContext(this.database.db, userId, (tx) =>
      tx.execute(sql`delete from platform_blocked_numbers where phone = ${phone} returning phone`),
    );
    if (done.length === 0) throw ApiError.notFound('Number');
    await this.audit.record({
      organizationId: null,
      actorUserId: userId,
      eventType: 'platform.number_unblocked',
      resourceType: 'platform_blocked_number',
    });
    return { blocked: false };
  }
}
