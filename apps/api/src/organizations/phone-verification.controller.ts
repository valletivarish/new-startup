/**
 * Settings → company number: prove the number by a call.
 *
 *   GET  /organization/phone-verification           the number, whether it is proven, a code waiting (organization.read)
 *   POST /organization/phone-verification           ring this number and read out a code (organization.update)
 *   POST /organization/phone-verification/confirm   type the code back (organization.update)
 */

import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { z } from 'zod';

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { PHONE_VERIFICATION_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import type { PhoneVerificationService } from './phone-verification.service.js';

const StartBody = z.object({ phone: z.string().trim().min(5, 'Enter the number to call.').max(32) }).strict();
const ConfirmBody = z.object({ code: z.string().trim().regex(/^[0-9]{6}$/, 'The code has 6 digits.') }).strict();

function actorOf(req: RequestWithAuth) {
  const ctx = req.authContext;
  if (!ctx) throw ApiError.unauthorized();
  return { organizationId: requireOrganization(ctx).organization.organizationId, userId: ctx.userId };
}

@Controller('organization/phone-verification')
export class PhoneVerificationController {
  constructor(@Inject(PHONE_VERIFICATION_SERVICE) private readonly service: PhoneVerificationService) {}

  @Get()
  @RequirePermission('organization.read')
  state(@Req() req: RequestWithAuth) {
    return this.service.state(actorOf(req).organizationId);
  }

  @Post()
  @HttpCode(200)
  @RequirePermission('organization.update')
  start(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.service.start(actorOf(req), parse(StartBody, body).phone);
  }

  @Post('confirm')
  @HttpCode(200)
  @RequirePermission('organization.update')
  confirm(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.service.confirm(actorOf(req), parse(ConfirmBody, body).code);
  }
}
