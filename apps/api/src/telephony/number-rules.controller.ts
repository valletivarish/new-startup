/**
 * A workspace's calling numbers and what each does with a call (04 F5).
 *
 *   GET /calling-numbers                 the workspace's numbers
 *   GET /calling-numbers/:id/rules       the ordered rules of one number
 *   PUT /calling-numbers/:id/rules       replace them: { rules: [...] }, the order is the order of the list
 *
 * A person's number is masked without candidates.read_pii (so a masked list cannot be saved back: type the number again).
 * A rule that passes a call to a person is refused (409) while hand-over is not available; `handoverAvailable` says so.
 */

import { Body, Controller, Get, Inject, Param, Put, Req } from '@nestjs/common';
import { z } from 'zod';

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { NUMBER_RULES } from '../tokens.more.js';
import { parse } from '../validate.js';
import { MAX_RULES_PER_NUMBER, type NumberRulesService } from './number-rules.js';

const Id = z.string().uuid();
const Minute = z.number().int().min(0).max(1440);
const Rule = z
  .object({
    days: z.array(z.number().int().min(0).max(6)).max(7).nullish(),
    fromMinute: Minute.nullish(),
    toMinute: Minute.nullish(),
    timeZone: z.string().trim().max(64).nullish(),
    listId: z.string().uuid().nullish(),
    action: z.enum(['assistant', 'person']),
    agentId: z.string().uuid().nullish(),
    personNumber: z.string().trim().max(40).nullish(),
  })
  .strict();
const Body_ = z.object({ rules: z.array(Rule).max(MAX_RULES_PER_NUMBER) }).strict();

/** A person's phone number is shown in full only to someone who may read personal details. */
const shown = (req: RequestWithAuth, rules: Awaited<ReturnType<NumberRulesService['rules']>>) => {
  const full = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })()).organization.permissions.has('candidates.read_pii');
  return rules.map((r) => (r.personNumber && !full ? { ...r, personNumber: `••••${r.personNumber.slice(-4)}` } : r));
};

function actorOf(req: RequestWithAuth) {
  const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
  return { organizationId: ctx.organization.organizationId, userId: ctx.userId };
}

@Controller('calling-numbers')
export class NumberRulesController {
  constructor(@Inject(NUMBER_RULES) private readonly rules: NumberRulesService) {}

  @Get()
  @RequirePermission('agents.read')
  async list(@Req() req: RequestWithAuth) {
    return { numbers: await this.rules.numbers(actorOf(req).organizationId), handoverAvailable: this.rules.handoverAvailable() };
  }

  @Get(':id/rules')
  @RequirePermission('agents.read')
  async get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return { rules: shown(req, await this.rules.rules(actorOf(req).organizationId, parse(Id, id))), handoverAvailable: this.rules.handoverAvailable() };
  }

  @Put(':id/rules')
  @RequirePermission('agents.update')
  async replace(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(Body_, body);
    return { rules: shown(req, await this.rules.replace(actorOf(req), parse(Id, id), input.rules)), handoverAvailable: this.rules.handoverAvailable() };
  }
}
