/**
 * The website's live demo, for visitors with no account (demo.service.ts).
 *
 *   GET  /public/demo       whether it is open, and why not
 *   POST /public/demo       start one -> where the browser joins the conversation; nothing is asked or read from the body
 *   GET  /public/demo/:id   how the conversation went, for ten minutes; the id is the only key to it
 */

import { Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyRequest } from 'fastify';

import { Public } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { DEMO_SERVICE } from '../tokens.more.js';
import { DEMO_PREFIX, type DemoService } from './demo.service.js';

const START_LIMIT = { rateLimit: { max: 10, timeWindow: '1 minute' } };
const READ_LIMIT = { rateLimit: { max: 90, timeWindow: '1 minute' } };
/** The page looks every second or two during and after a call, and an office is one address. */
const RESULT_LIMIT = { rateLimit: { max: 300, timeWindow: '1 minute' } };

const DemoId = new RegExp(`^${DEMO_PREFIX}[0-9a-f-]{36}$`);

@Controller('public/demo')
export class PublicDemoController {
  constructor(@Inject(DEMO_SERVICE) private readonly demo: DemoService) {}

  @Public()
  @RouteConfig(READ_LIMIT)
  @Get()
  status() {
    return this.demo.status();
  }

  @Public()
  @RouteConfig(START_LIMIT)
  @Post()
  start(@Req() req: FastifyRequest) {
    return this.demo.start(req.ip);
  }

  @Public()
  @RouteConfig(RESULT_LIMIT)
  @Get(':id')
  result(@Param('id') id: string) {
    if (!DemoId.test(id)) throw ApiError.notFound('Demo');
    return this.demo.result(id);
  }
}
