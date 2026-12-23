/**
 * The calling numbers, for our team only (04 F3). Anyone else gets a 404, as for the other staff pages.
 *
 *   GET   /platform/numbers                list, with how each is doing
 *   POST  /platform/numbers                add { number, provider, label?, organizationId?, agentId? }
 *   PATCH /platform/numbers/:id            rename or assign { label?, organizationId?, agentId? } (null takes it back)
 *   POST  /platform/numbers/:id/release    stop using it: it rings nobody and is not dialled from
 *
 * Customers see their number as "your calling number"; the carrier is named here and nowhere a customer can look.
 */

import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';

import type { RequestWithAuth } from '../authz/authz.guard.js';
import { Authenticated } from '../authz/decorators.js';
import type { CostService } from '../costs/costs.service.js';
import { ApiError } from '../errors.js';
import { COST_SERVICE, CALLING_NUMBERS } from '../tokens.more.js';
import { parse } from '../validate.js';
import type { NumbersService } from './numbers.js';

const Label = z.string().trim().max(100);
const AddBody = z
  .object({
    number: z.string().trim().min(1).max(40),
    provider: z.enum(['plivo', 'exotel']),
    label: Label.optional(),
    organizationId: z.string().uuid().nullish(),
    agentId: z.string().uuid().nullish(),
  })
  .strict();
const PatchBody = z
  .object({ label: Label.optional(), organizationId: z.string().uuid().nullable().optional(), agentId: z.string().uuid().nullable().optional() })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'Say what to change.');
const Id = z.string().uuid();

@Controller('platform/numbers')
export class PlatformNumbersController {
  constructor(
    @Inject(CALLING_NUMBERS) private readonly numbers: NumbersService,
    @Inject(COST_SERVICE) private readonly costs: CostService,
  ) {}

  /** Not our team: the page does not exist. */
  private adminId(req: RequestWithAuth): string {
    const ctx = req.authContext;
    if (!ctx) throw ApiError.unauthorized();
    if (!this.costs.isPlatformAdmin(ctx.userEmail)) throw ApiError.notFound('Page');
    return ctx.userId;
  }

  @Authenticated()
  @Get()
  async list(@Req() req: RequestWithAuth) {
    return { numbers: await this.numbers.list(this.adminId(req)) };
  }

  @Authenticated()
  @Post()
  async add(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const adminId = this.adminId(req);
    const input = parse(AddBody, body);
    return this.numbers.add(adminId, {
      number: input.number,
      provider: input.provider,
      ...(input.label !== undefined ? { label: input.label } : {}),
      organizationId: input.organizationId ?? null,
      agentId: input.agentId ?? null,
    });
  }

  @Authenticated()
  @Patch(':id')
  async update(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const adminId = this.adminId(req);
    const input = parse(PatchBody, body);
    return this.numbers.update(adminId, parse(Id, id), {
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.organizationId !== undefined ? { organizationId: input.organizationId } : {}),
      ...(input.agentId !== undefined ? { agentId: input.agentId } : {}),
    });
  }

  @Authenticated()
  @Post(':id/release')
  @HttpCode(200)
  async release(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.numbers.release(this.adminId(req), parse(Id, id));
  }
}
