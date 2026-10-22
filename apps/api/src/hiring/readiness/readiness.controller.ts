import { Controller, Get, Inject, Param, Req } from '@nestjs/common';
import { z } from 'zod';

import { RequirePermission } from '../../authz/decorators.js';
import type { RequestWithAuth } from '../../authz/authz.guard.js';
import { READINESS_SERVICE } from '../../tokens.more.js';
import { parse } from '../../validate.js';
import type { ReadinessService } from './readiness.service.js';
import { viewerOf } from './viewer.js';

@Controller('jobs')
export class ReadinessController {
  constructor(@Inject(READINESS_SERVICE) private readonly readiness: ReadinessService) {}

  /** Ordered steps, what blocks test and real calls, and the one next thing to do. */
  @RequirePermission('jobs.read')
  @Get(':id/readiness')
  async get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.readiness.forJob(viewerOf(req), parse(z.string().uuid(), id));
  }
}
