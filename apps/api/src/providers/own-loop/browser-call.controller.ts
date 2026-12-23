/**
 * Talk to a job's call in the browser, on our own call engine: the browser plays the phone line
 * (the same stream a real call uses), so what you hear is what a candidate hears.
 */
import { Body, Controller, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { RequireAnyPermission } from '../../authz/decorators.js';
import { requireOrganization } from '../../authz/auth-context.js';
import type { RequestWithAuth } from '../../authz/authz.guard.js';
import { ApiError } from '../../errors.js';
import { OWN_LOOP_SERVICE } from '../../tokens.more.js';
import { parse } from '../../validate.js';
import type { OwnLoopService } from './own-loop.service.js';

@Controller('jobs/:jobId/browser-calls')
export class BrowserCallController {
  constructor(@Inject(OWN_LOOP_SERVICE) private readonly ownLoop: OwnLoopService) {}

  @RequireAnyPermission('agents.test', 'calls.initiate')
  @Post()
  async start(@Req() req: RequestWithAuth, @Param('jobId') jobId: string, @Body() body: unknown) {
    const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
    const { candidateId } = parse(z.object({ candidateId: z.string().uuid() }).strict(), body ?? {});
    return this.ownLoop.startBrowserCall(
      { organizationId: ctx.organization.organizationId, userId: ctx.userId },
      { jobId: parse(z.string().uuid(), jobId), candidateId },
    );
  }
}
