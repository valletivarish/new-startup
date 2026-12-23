/**
 * Practice before an assistant calls anyone (01 C19, C20).
 *
 *   GET  /agents/:agentId/practice   what is left to practise by voice: free seconds, then minutes   (agents.test)
 *   POST /agents/:agentId/chat       typed practice against the draft: { messages } -> { reply, ended }   (agents.test)
 *
 * A chat is not a call: it uses no minutes, is not on the Calls page and keeps nothing. The browser sends what has been
 * typed so far each time (30 messages at most); an empty list answers with the assistant's opening line.
 */

import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Database } from '@platform/db';

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequirePermission } from '../authz/decorators.js';
import type { Env } from '../config.js';
import type { CreditsService } from '../credits/credits.service.js';
import { ApiError } from '../errors.js';
import { DATABASE, ENV } from '../tokens.js';
import { CREDITS_SERVICE } from '../tokens.more.js';
import { parse } from '../validate.js';
import { createPractice, type Practice } from './practice.js';

const Id = z.string().uuid();
// More than 30 is let through to the service, which refuses it with the plain sentence.
const ChatBody = z
  .object({
    messages: z
      .array(z.object({ role: z.enum(['person', 'assistant']), text: z.string().trim().min(1, 'A message cannot be empty.').max(1000, 'A message is 1,000 characters at most.') }).strict())
      .max(200),
  })
  .strict();

function actorOf(req: RequestWithAuth) {
  const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
  return { organizationId: ctx.organization.organizationId, userId: ctx.userId };
}

@Controller('agents/:agentId')
export class PracticeController {
  private readonly practice: Practice;

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(ENV) env: Env,
    @Inject(CREDITS_SERVICE) credits: CreditsService,
  ) {
    this.practice = createPractice({ database, env, credits });
  }

  @RequirePermission('agents.test')
  @Get('practice')
  async status(@Req() req: RequestWithAuth, @Param('agentId') agentId: string) {
    return this.practice.status(actorOf(req), parse(Id, agentId));
  }

  @RequirePermission('agents.test')
  @Post('chat')
  @HttpCode(200)
  async chat(@Req() req: RequestWithAuth, @Param('agentId') agentId: string, @Body() body: unknown) {
    const { messages } = parse(ChatBody, body);
    return this.practice.chat(actorOf(req), parse(Id, agentId), messages);
  }
}
