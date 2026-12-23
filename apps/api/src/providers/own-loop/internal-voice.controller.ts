/**
 * Internal routes for apps/voice (docker network only; Caddy 404s /internal/*).
 *
 *   GET  /internal/voice/calls/:callId          the call's plan (script, voice, language)
 *   POST /internal/voice/calls/:callId/result   transcript + usage when the call ends
 *   POST /internal/voice/calls/:callId/recording   the call's audio (base64 JSON), after the result
 *   POST /internal/voice/calls/:callId/tools/:name  one of the call's pinned tools (or stop_calling), during the call
 *
 * Authenticated by a shared secret header, compared in constant time. With no
 * secret configured every request is 404, so the routes don't exist.
 */

import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Get, Headers, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../../authz/decorators.js';
import type { Env } from '../../config.js';
import { ApiError } from '../../errors.js';
import { ENV } from '../../tokens.js';
import { DEMO_PREFIX, type DemoService } from '../../demo/demo.service.js';
import { DEMO_SERVICE, OWN_LOOP_SERVICE } from '../../tokens.more.js';
import { parse } from '../../validate.js';
import type { OwnLoopService } from './own-loop.service.js';

const count = z.number().int().min(0).max(1e9).nullable().optional();

const ResultBody = z
  .object({
    transcript: z
      .array(
        z.object({
          role: z.enum(['agent', 'user']),
          message: z.string().max(5000),
          /** Second in the call the turn started (play-from-second on the fit evidence). */
          timeInCallSecs: z.number().min(0).max(7200).optional(),
        }),
      )
      .max(500),
    durationSeconds: z.number().min(0).max(7200),
    endedReason: z.enum([
      'completed',
      'candidate_hung_up',
      'silence',
      'voicemail',
      'max_duration',
      'engine_error',
      'callback_requested',
    ]),
    // Parts of the call that fell back to a second supplier; the admins are told.
    failedSuppliers: z.array(z.enum(['listening', 'thinking', 'speaking'])).max(3).optional(),
    // The person asked not to be called again (stop_calling): saved from the result too, in case the tool post failed.
    stopCalling: z.boolean().optional(),
    // The outcome code the model ended the call with (assistant calls); the saved outcome is worked out afterwards.
    outcome: z.string().regex(/^[a-z0-9_]{1,40}$/).nullable().optional().catch(null),
    // The time the person named, India time ("2026-12-23T18:00:00+05:30"); null when they named none.
    // A malformed one is read as none: it must not cost the call's result.
    callbackAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?\+05:30$/)
      .refine((v) => !Number.isNaN(Date.parse(v)))
      .nullable()
      .optional()
      .catch(null),
    // The question the model could not answer when it asked for a call back.
    couldNotAnswer: z.string().max(300).optional().catch(undefined),
    usage: z
      .object({
        sttSeconds: count,
        llmInputTokens: count,
        llmOutputTokens: count,
        /** Of llmInputTokens, those the model served from its cache (cheaper). */
        llmCachedInputTokens: count,
        ttsCharacters: count,
        ttsFallbackCharacters: count,
        responseP50Ms: count,
        responseP90Ms: count,
        interruptions: count,
      })
      .strict(),
  })
  .strict();

const RecordingBody = z
  .object({
    contentType: z.enum(['audio/mpeg', 'audio/ogg', 'audio/wav']),
    /** Compressed mono audio; the store refuses anything over the 6-minute-call ceiling. */
    audioBase64: z.string().min(8).max(12 * 1024 * 1024),
  })
  .strict();

// A fixed tool, or a web action's name (letters, numbers and underscores, as saved).
const ToolName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/);
const ToolArgs = z.record(z.string(), z.unknown());

const CallId = z.string().min(6).max(128).regex(/^[A-Za-z0-9_-]+$/);

@Controller('internal/voice')
export class InternalVoiceController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(OWN_LOOP_SERVICE) private readonly ownLoop: OwnLoopService,
    @Inject(DEMO_SERVICE) private readonly demo: DemoService,
  ) {}

  private authorize(token: string | undefined): void {
    const expected = this.env.VOICE_INTERNAL_TOKEN;
    const a = Buffer.from(token ?? '');
    const b = Buffer.from(expected);
    if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
      throw ApiError.notFound('Page');
    }
  }

  private source(callId: string): Pick<OwnLoopService, 'getCallPlan' | 'saveCallResult' | 'runCallTool'> {
    return callId.startsWith(DEMO_PREFIX) ? this.demo : this.ownLoop;
  }

  @Public()
  @Get('calls/:callId')
  async plan(@Headers('x-voice-token') token: string | undefined, @Param('callId') callId: string) {
    this.authorize(token);
    // A visitor's demo on the website has no workspace and no saved call: it answers for itself.
    return this.source(callId).getCallPlan(parse(CallId, callId));
  }

  @Public()
  @Post('calls/:callId/result')
  async result(
    @Headers('x-voice-token') token: string | undefined,
    @Param('callId') callId: string,
    @Body() body: unknown,
  ) {
    this.authorize(token);
    await this.source(callId).saveCallResult(parse(CallId, callId), parse(ResultBody, body));
    return { ok: true };
  }

  @Public()
  @Post('calls/:callId/recording')
  async recording(
    @Headers('x-voice-token') token: string | undefined,
    @Param('callId') callId: string,
    @Body() body: unknown,
  ) {
    this.authorize(token);
    const input = parse(RecordingBody, body);
    await this.ownLoop.saveRecording(parse(CallId, callId), {
      body: Buffer.from(input.audioBase64, 'base64'),
      contentType: input.contentType,
    });
    return { ok: true };
  }

  @Public()
  @Post('calls/:callId/tools/:name')
  async tool(
    @Headers('x-voice-token') token: string | undefined,
    @Param('callId') callId: string,
    @Param('name') name: string,
    @Body() body: unknown,
  ) {
    this.authorize(token);
    return this.source(callId).runCallTool(parse(CallId, callId), parse(ToolName, name), parse(ToolArgs, body ?? {}));
  }
}
