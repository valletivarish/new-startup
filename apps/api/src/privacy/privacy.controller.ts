/**
 * Routes that belong to what leaves the system or is reported back to us:
 *   GET  /jobs/:jobId/results.csv                         candidates.export   one job's results as a spreadsheet file
 *   GET  /recordings/:organizationId/:voiceSessionId      signed link         one recording, for a few minutes
 *   POST /client-errors                                   public, rate limited  a screen reports that it broke
 */

import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { z } from 'zod';
import { type Database } from '@platform/db';
import type { Logger } from 'pino';

import { requireOrganization } from '../authz/auth-context.js';
import { Public, RequirePermission } from '../authz/decorators.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import type { Env } from '../config.js';
import { ApiError } from '../errors.js';
import { DATABASE, ENV, LOGGER } from '../tokens.js';
import { RECORDING_STORE } from '../tokens.more.js';
import { parse } from '../validate.js';
import type { RecordingStore } from '../providers/own-loop/recordings.js';
import { jobResultsCsv } from './export.js';
import { verifyRecordingLink } from './recording-link.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const Uuid = z.string().uuid();

/** A screen that broke: what happened and where, never who. */
const ClientError = z
  .object({
    message: z.string().trim().min(1).max(500),
    /** The page path without its query. */
    path: z.string().trim().max(200).optional(),
    stack: z.string().max(2000).optional(),
    componentStack: z.string().max(1500).optional(),
    /** The framework's own error id, when it gives one. */
    digest: z.string().trim().max(100).optional(),
  })
  .strict();

/** Per IP: a broken page can throw in a loop, and this is the one place anyone may write to our log. */
const CLIENT_ERROR_LIMIT = { rateLimit: { max: 20, timeWindow: '1 minute' } };

/** A message can quote what the person typed; names and numbers do not belong in our log. */
export function scrubPersonalData(text: string): string {
  return text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[number]');
}

@Controller()
export class PrivacyController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(RECORDING_STORE) private readonly recordings: RecordingStore,
  ) {}

  @RequirePermission('candidates.export')
  @Get('jobs/:jobId/results.csv')
  @Header('Cache-Control', 'private, no-store')
  async resultsCsv(@Req() req: RequestWithAuth, @Param('jobId') jobId: string): Promise<StreamableFile> {
    const ctx = requireOrganization(req.authContext ?? (() => { throw ApiError.unauthorized(); })());
    const { title, csv } = await jobResultsCsv(
      this.database,
      { organizationId: ctx.organization.organizationId, userId: ctx.userId },
      parse(Uuid, jobId),
      { includePhone: ctx.organization.permissions.has('candidates.read_pii') },
    );
    const file = `results-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'job'}.csv`;
    return new StreamableFile(Buffer.from(csv, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${file}"`,
    });
  }

  @Public()
  @RouteConfig({ rateLimit: { max: 30, timeWindow: '1 minute' } })
  @Get('recordings/:organizationId/:voiceSessionId')
  @Header('Cache-Control', 'private, no-store')
  async sharedRecording(
    @Param('organizationId') organizationId: string,
    @Param('voiceSessionId') voiceSessionId: string,
    @Query('exp') exp?: string,
    @Query('sig') sig?: string,
  ): Promise<StreamableFile> {
    const ids = Uuid.safeParse(organizationId).success && Uuid.safeParse(voiceSessionId).success;
    // One answer for a bad link, an expired one and a recording that is gone.
    if (!ids || !exp || !sig || !verifyRecordingLink(this.env.BETTER_AUTH_SECRET, organizationId, voiceSessionId, Number(exp), sig)) {
      throw ApiError.notFound('Recording');
    }
    const audio = await this.recordings.read({ organizationId, userId: SYSTEM_USER }, voiceSessionId);
    if (!audio) throw ApiError.notFound('Recording');
    return new StreamableFile(audio.body, { type: audio.contentType, disposition: 'inline' });
  }

  @Public()
  @RouteConfig(CLIENT_ERROR_LIMIT)
  @Post('client-errors')
  @HttpCode(204)
  clientError(@Body() body: unknown): void {
    const e = parse(ClientError, body);
    this.logger.error(
      {
        clientError: {
          message: scrubPersonalData(e.message),
          path: e.path?.split(/[?#]/)[0],
          stack: e.stack ? scrubPersonalData(e.stack) : undefined,
          componentStack: e.componentStack ? scrubPersonalData(e.componentStack) : undefined,
          digest: e.digest,
        },
      },
      'client.error',
    );
  }
}
