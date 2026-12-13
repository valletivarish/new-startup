/**
 * Plivo callbacks for own-loop calls.
 *
 *   POST /webhooks/plivo/answer?ref=…   the candidate picked up. Plivo asks
 *        what to do; we reply with a <Stream> to apps/voice. The signed ref
 *        names our voice session, the live call is confirmed with Plivo's API,
 *        and the session is re-keyed from the dial's request_uuid to the
 *        CallUUID that the media stream, hangup and call record all use.
 *        Anything that does not check out gets <Hangup/>.
 *   POST /webhooks/plivo/hangup?ref=…   the call ended (answered or not). A call
 *        that was never answered is re-keyed here first; then, as with Exotel,
 *        outcome and price are read from the API, never the body.
 */

import { Body, Controller, HttpCode, Inject, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { Public } from '../authz/decorators.js';
import type { Env } from '../config.js';
import type { OwnLoopService } from '../providers/own-loop/own-loop.service.js';
import { ENV } from '../tokens.js';
import { OWN_LOOP_SERVICE, PLIVO_PROVIDER } from '../tokens.more.js';
import { verifyCallReference } from './call-reference.js';
import type { PlivoProvider } from './plivo.js';

const ID = /^[A-Za-z0-9_-]{6,128}$/;
const ANSWER_TIMEOUT_MS = 3_000;
const REKEY_RETRY_MS = 500;
/** Plivo writes the call record a little after hangup: look again after these waits. */
const OUTCOME_RETRY_MS = [2_000, 5_000, 15_000, 60_000];
const HANGUP = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

function field(body: unknown, name: string): string {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  return String(b[name] ?? '').trim();
}

@Controller('webhooks/plivo')
export class PlivoWebhookController {
  constructor(
    @Inject(OWN_LOOP_SERVICE) private readonly ownLoop: OwnLoopService,
    @Inject(PLIVO_PROVIDER) private readonly plivo: PlivoProvider,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private streamUrl(): string {
    return `${this.env.API_URL.replace(/\/$/, '').replace(/^http/, 'ws')}/voice/plivo`;
  }

  @Public()
  @Post('answer')
  @HttpCode(200)
  async answer(@Query('ref') ref: string | undefined, @Body() body: unknown, @Res() reply: FastifyReply) {
    reply.type('application/xml');
    const voiceSessionId = verifyCallReference(this.env.VOICE_INTERNAL_TOKEN, ref ?? '');
    const requestUuid = field(body, 'RequestUUID');
    const callUuid = field(body, 'CallUUID');
    if (!this.plivo.isConfigured() || !voiceSessionId || !ID.test(requestUuid) || !ID.test(callUuid)) {
      return reply.send(HANGUP);
    }

    try {
      // The body is unsigned: trust only a call Plivo itself reports as live, outbound, from one of our numbers.
      // The candidate is on the line waiting: a slow lookup hangs up rather than leaving dead air.
      const live = await this.plivo.getLiveCall(callUuid, ANSWER_TIMEOUT_MS);
      const ours = new Set(this.plivo.numbers().map((n) => n.replace(/^\+/, '')));
      if (!live || live.direction !== 'outbound' || !ours.has(live.from.replace(/^\+/, ''))) {
        return reply.send(HANGUP);
      }
      // The session is keyed by request_uuid just after the dial returns; an answer that beats that write waits once.
      const rekeyed =
        (await this.ownLoop.rekeyCall(requestUuid, voiceSessionId, callUuid)) ||
        (await new Promise((r) => setTimeout(r, REKEY_RETRY_MS)).then(() =>
          this.ownLoop.rekeyCall(requestUuid, voiceSessionId, callUuid),
        ));
      if (!rekeyed) return reply.send(HANGUP);
    } catch {
      return reply.send(HANGUP);
    }

    return reply.send(
      '<?xml version="1.0" encoding="UTF-8"?><Response>' +
        '<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">' +
        `${this.streamUrl()}</Stream></Response>`,
    );
  }

  @Public()
  @Post('hangup')
  @HttpCode(200)
  async hangup(@Query('ref') ref: string | undefined, @Body() body: unknown) {
    const callUuid = field(body, 'CallUUID');
    const requestUuid = field(body, 'RequestUUID');
    const voiceSessionId = verifyCallReference(this.env.VOICE_INTERNAL_TOKEN, ref ?? '');
    if (ID.test(callUuid)) {
      // Acknowledge at once; the carrier lookup runs after the response.
      void (async () => {
        // Never answered: the session is still keyed by the dial's request_uuid.
        if (voiceSessionId && ID.test(requestUuid)) {
          await this.ownLoop.rekeyCall(requestUuid, voiceSessionId, callUuid);
        }
        // ponytail: in-process retries; a restart in the minute after hangup loses them (add a sweep if that bites).
        for (const wait of [0, ...OUTCOME_RETRY_MS]) {
          if (wait) await new Promise((r) => setTimeout(r, wait));
          if (await this.ownLoop.refreshCarrier(callUuid).catch(() => false)) return;
        }
      })().catch(() => {
        /* the result post or a later lookup catches up */
      });
    }
    return { received: true };
  }
}
