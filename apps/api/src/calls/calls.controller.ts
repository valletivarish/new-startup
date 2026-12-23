/**
 * Calls for an agent: hear it in the browser, or ask it to call one contact.
 * Both resolve the agent inside the caller's own workspace, so a foreign id is a 404.
 */
import { Body, Controller, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../authz/decorators.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { ApiError } from '../errors.js';
import { AGENT_CALLS_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import type { AgentCallsService } from './agent-calls.service.js';

const TestBody = z.object({ version: z.enum(['published', 'draft']).default('published') }).strict();
const CallBody = z.object({ contactId: z.string().uuid() }).strict();

const actorOf = (req: RequestWithAuth) => {
  const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
  return { organizationId: ctx.organization.organizationId, userId: ctx.userId };
};

@Controller('agents/:agentId')
export class AgentCallsController {
  constructor(@Inject(AGENT_CALLS_SERVICE) private readonly calls: AgentCallsService) {}

  @RequirePermission('agents.test')
  @Post('test-calls')
  async test(@Req() req: RequestWithAuth, @Param('agentId') agentId: string, @Body() body: unknown) {
    const { version } = parse(TestBody, body ?? {});
    return this.calls.startBrowser(actorOf(req), parse(z.string().uuid(), agentId), { version });
  }

  @RequirePermission('calls.initiate')
  @Post('calls')
  async call(@Req() req: RequestWithAuth, @Param('agentId') agentId: string, @Body() body: unknown) {
    const { contactId } = parse(CallBody, body);
    return this.calls.request(actorOf(req), parse(z.string().uuid(), agentId), contactId);
  }
}
