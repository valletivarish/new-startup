/**
 * Exotel callbacks.
 *
 *   POST /webhooks/exotel           status callback, registered on every own-loop dial.
 *        Unsigned, so nothing in the body is trusted except the call id: the final
 *        status, length and billed price are fetched from Exotel's API, and only for a
 *        call id that belongs to one of our own-loop sessions.
 *   GET  /webhooks/exotel/incoming  the Voicebot applet's dynamic URL on an incoming flow
 *        (an ExoPhone someone rang, or a customer's own Exotel flow handing a call to us).
 *        The call is read from Exotel's API by CallSid; a matched candidate gets
 *        { url: wss://…/voice/exotel } and the screening runs as if we dialled. Anyone else
 *        gets 404, so the flow moves on to its next applet (a greeting set up in Exotel).
 *        Answered at any hour.
 */

import { Body, Controller, Get, HttpCode, Inject, Optional, Post, Query } from '@nestjs/common';
import { Public } from '../authz/decorators.js';
import type { Env } from '../config.js';
import { ApiError } from '../errors.js';
import { ENV } from '../tokens.js';
import { CALLING_NUMBERS, INCOMING_GUARD, VOICEBOT_LINE, OWN_LOOP_SERVICE } from '../tokens.more.js';
import type { IncomingGuard } from './incoming-limits.js';
import type { NumbersService } from './numbers.js';
import type { OwnLoopService } from '../providers/own-loop/own-loop.service.js';
import type { ExotelProvider } from './exotel.js';

const ID = /^[A-Za-z0-9_-]{6,128}$/;

@Controller('webhooks')
export class ExotelWebhookController {
  constructor(
    @Inject(OWN_LOOP_SERVICE) private readonly ownLoop: OwnLoopService,
    @Inject(VOICEBOT_LINE) private readonly exotel: ExotelProvider,
    @Inject(ENV) private readonly env: Env,
    @Optional() @Inject(INCOMING_GUARD) private readonly guard?: IncomingGuard,
    @Optional() @Inject(CALLING_NUMBERS) private readonly numbers?: NumbersService,
  ) {}

  @Public()
  @Post('exotel')
  @HttpCode(200)
  async status(@Body() body: unknown) {
    const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const callId = String(b['CallSid'] ?? b['call_sid'] ?? b['CallSID'] ?? '').trim();
    if (ID.test(callId)) {
      // Acknowledge at once; the carrier lookup runs after the response.
      this.ownLoop.refreshCarrier(callId).catch(() => {
        /* the next callback or the result post will catch up */
      });
    }
    return { received: true };
  }

  @Public()
  @Get('exotel/incoming')
  async incoming(@Query('CallSid') sid: string | undefined, @Query('ForwardedFrom') forwardedFrom?: string) {
    const callId = (sid ?? '').trim();
    if (!this.exotel.isConfigured() || !ID.test(callId)) throw ApiError.notFound('Call');
    const call = await this.exotel.getCall(callId).catch(() => null);
    if (!call || !/^(inbound|incoming)$/i.test(call.direction)) throw ApiError.notFound('Call');
    // One of our numbers that no workspace has: the flow moves on to its own greeting, and no call is opened.
    if (this.numbers && ['unassigned', 'released'].includes((await this.numbers.lookup(call.to)).status)) throw ApiError.notFound('Call');
    // ponytail: Exotel plays its own fallback for a caller over the limit; a message of our own needs an Exotel flow.
    const within = await (this.guard?.allow({ from: call.from, to: call.to, ...(forwardedFrom?.trim() ? { forwardedFrom: forwardedFrom.trim() } : {}) }) ?? true);
    if (!within) throw ApiError.notFound('Call');
    const answer = await this.ownLoop
      .answerIncomingCall({
        provider: 'exotel',
        callId,
        from: call.from,
        to: call.to,
        ...(forwardedFrom?.trim() ? { forwardedFrom: forwardedFrom.trim() } : {}),
      })
      .catch(() => 'unknown' as const);
    // ponytail: Exotel plays its own fallback for both; a paused line gets no message of its own there.
    if (answer === 'unknown' || answer === 'paused') throw ApiError.notFound('Call');
    return { url: `${this.env.API_URL.replace(/\/$/, '').replace(/^http/, 'ws')}/voice/exotel` };
  }
}
