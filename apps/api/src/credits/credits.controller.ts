/**
 * Settings → Billing (cookie sessions) and the platform admin's billing tools.
 *
 *   GET  /billing                   membership, minutes, prices, calls, invoices (usage.read)
 *   POST /billing/checkout          order a membership, an upgrade or extra minutes (organization.update)
 *   POST /billing/pause|resume|cancel|undo-cancel                                   (organization.update)
 *   POST /billing/orders/:id/cancel an unpaid order                                   (organization.update)
 *   POST /admin/credits/orders/:id/paid   a payment arrived (until a gateway's webhook does this)
 *   POST /admin/credits/orders/:id/cancel cancel a company's unpaid order
 *   POST /admin/credits/goodwill          minutes for a billing error or a service failure
 *   GET  /admin/credits/orgs/:orgId/ledger   the latest ledger rows
 *   POST /admin/credits/correction        a signed correction in minutes, with a reason
 *   POST /admin/credits/settle            settle one call again
 *   GET  /admin/credits/sweep             when the billing sweep last ran
 */

import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { Authenticated, RequirePermission } from '../authz/decorators.js';
import type { CostService } from '../costs/costs.service.js';
import { ApiError } from '../errors.js';
import { COST_SERVICE, CREDITS_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import type { Actor, CreditsService } from './credits.service.js';

// CA to confirm: GSTIN format check (15 characters: state code, PAN, entity, Z, checksum).
const Gstin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'A GSTIN has 15 characters, like 36ABCDE1234F1Z5.');

const Buyer = {
  acceptTerms: z.literal(true, { message: 'Tick the box to accept the terms before you pay.' }),
  buyerName: z.string().trim().max(200).nullish(),
  buyerGstin: Gstin.nullish().or(z.literal('').transform(() => null)),
  buyerState: z.string().trim().max(60).nullish(),
};

const CheckoutBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('membership'), planId: z.string().max(40), months: z.number().int().positive(), ...Buyer }).strict(),
  z.object({ kind: z.literal('upgrade'), planId: z.string().max(40), ...Buyer }).strict(),
  z.object({ kind: z.literal('extra'), minutes: z.number().int().positive().max(1_000_000), ...Buyer }).strict(),
]);

const PauseBody = z.object({ lastDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the last day of the pause.') }).strict();

const PaidBody = z
  .object({
    organizationId: z.string().uuid(),
    paymentRef: z.string().trim().min(3).max(120),
    /** What arrived, in rupees. Left out, the order's total is recorded. A different amount is refused. */
    paidInr: z.number().positive().max(100_000_000).optional(),
  })
  .strict();

const OrgBody = z.object({ organizationId: z.string().uuid() }).strict();

const CorrectionBody = z
  .object({
    organizationId: z.string().uuid(),
    minutes: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'Give a number of minutes, not zero.'),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

const SettleBody = z.object({ organizationId: z.string().uuid(), voiceSessionId: z.string().uuid() }).strict();

const GoodwillBody = z
  .object({
    organizationId: z.string().uuid(),
    minutes: z.number().int().positive().max(100_000),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

function actorOf(req: RequestWithAuth): Actor {
  const ctx = req.authContext;
  if (!ctx) throw ApiError.unauthorized();
  return { organizationId: requireOrganization(ctx).organization.organizationId, userId: ctx.userId };
}

@Controller()
export class CreditsController {
  constructor(
    @Inject(CREDITS_SERVICE) private readonly credits: CreditsService,
    @Inject(COST_SERVICE) private readonly costs: CostService,
  ) {}

  private admin(req: RequestWithAuth): string {
    const ctx = req.authContext;
    if (!ctx) throw ApiError.unauthorized();
    if (!this.costs.isPlatformAdmin(ctx.userEmail)) throw ApiError.notFound('Page');
    return ctx.userId;
  }

  @Get('billing')
  @RequirePermission('usage.read')
  summary(@Req() req: RequestWithAuth) {
    return this.credits.summary(actorOf(req).organizationId);
  }

  @Get('billing/invoices/:id')
  @RequirePermission('usage.read')
  invoice(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.credits.invoice(actorOf(req).organizationId, parse(z.string().uuid(), id));
  }

  @Post('billing/checkout')
  @RequirePermission('organization.update')
  checkout(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.credits.checkout(actorOf(req), parse(CheckoutBody, body));
  }

  @Post('billing/pause')
  @RequirePermission('organization.update')
  @HttpCode(204)
  async pause(@Req() req: RequestWithAuth, @Body() body: unknown) {
    await this.credits.pause(actorOf(req), parse(PauseBody, body).lastDay);
  }

  @Post('billing/resume')
  @RequirePermission('organization.update')
  @HttpCode(204)
  async resume(@Req() req: RequestWithAuth) {
    await this.credits.resume(actorOf(req));
  }

  @Post('billing/cancel')
  @RequirePermission('organization.update')
  @HttpCode(204)
  async cancel(@Req() req: RequestWithAuth) {
    await this.credits.cancel(actorOf(req));
  }

  @Post('billing/undo-cancel')
  @RequirePermission('organization.update')
  @HttpCode(204)
  async undoCancel(@Req() req: RequestWithAuth) {
    await this.credits.undoCancel(actorOf(req));
  }

  @Authenticated()
  @Get('admin/credits/orgs/:orgId')
  adminSummary(@Req() req: RequestWithAuth, @Param('orgId') orgId: string) {
    this.admin(req);
    return this.credits.summary(parse(z.string().uuid(), orgId));
  }

  @Post('billing/orders/:id/cancel')
  @RequirePermission('organization.update')
  @HttpCode(204)
  async cancelOrder(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.credits.cancelOrder(actorOf(req), parse(z.string().uuid(), id));
  }

  @Authenticated()
  @Post('admin/credits/orders/:id/paid')
  async paid(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const userId = this.admin(req);
    const b = parse(PaidBody, body);
    return {
      invoice: await this.credits.fulfil({
        organizationId: b.organizationId,
        orderId: parse(z.string().uuid(), id),
        paymentRef: b.paymentRef,
        paidPaise: b.paidInr === undefined ? undefined : Math.round(b.paidInr * 100),
        byUserId: userId,
      }),
    };
  }

  @Authenticated()
  @Post('admin/credits/orders/:id/cancel')
  @HttpCode(204)
  async adminCancelOrder(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const userId = this.admin(req);
    await this.credits.cancelOrder({ organizationId: parse(OrgBody, body).organizationId, userId }, parse(z.string().uuid(), id), 'admin');
  }

  @Authenticated()
  @Get('admin/credits/orgs/:orgId/ledger')
  async ledger(@Req() req: RequestWithAuth, @Param('orgId') orgId: string, @Query('limit') limit?: string) {
    this.admin(req);
    return { rows: await this.credits.ledgerRows(parse(z.string().uuid(), orgId), parse(z.coerce.number().int().min(1).max(200).default(50), limit)) };
  }

  @Authenticated()
  @Post('admin/credits/correction')
  @HttpCode(204)
  async correction(@Req() req: RequestWithAuth, @Body() body: unknown) {
    await this.credits.correct(this.admin(req), parse(CorrectionBody, body));
  }

  @Authenticated()
  @Post('admin/credits/settle')
  async settleAgain(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const b = parse(SettleBody, body);
    return { changed: await this.credits.resettle(this.admin(req), b.organizationId, b.voiceSessionId) };
  }

  @Authenticated()
  @Get('admin/credits/sweep')
  async sweep(@Req() req: RequestWithAuth) {
    this.admin(req);
    return { sweep: await this.credits.sweepStatus() };
  }

  @Authenticated()
  @Post('admin/credits/goodwill')
  @HttpCode(204)
  async goodwill(@Req() req: RequestWithAuth, @Body() body: unknown) {
    await this.credits.goodwill(this.admin(req), parse(GoodwillBody, body));
  }
}
