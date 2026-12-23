/**
 * Plivo callbacks for own-loop calls.
 *
 *   POST /webhooks/plivo/answer?ref=…   the candidate picked up. Plivo asks
 *        what to do; we reply with a <Stream> to apps/voice. The signed ref
 *        names our voice session, the live call is confirmed with Plivo's API,
 *        and the session is re-keyed from the dial's request_uuid to the
 *        CallUUID that the media stream, hangup and call record all use.
 *        Anything that does not check out gets <Hangup/>.
 *        No ref and Direction=inbound: someone rang one of our numbers (the
 *        application's answer URL in Plivo). The live call is read from Plivo's
 *        API; a matched candidate gets the same <Stream>, anyone else hears
 *        UNKNOWN_CALLER and the call ends. Incoming calls are answered at any hour.
 *   POST /webhooks/plivo/hangup?ref=…   the call ended (answered or not). A call
 *        that was never answered is re-keyed here first; then, as with Exotel,
 *        outcome and price are read from the API, never the body.
 */

import { Body, Controller, HttpCode, Inject, Logger, Optional, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { Public } from '../authz/decorators.js';
import type { Env } from '../config.js';
import { ApiError } from '../errors.js';
import type { OwnLoopService } from '../providers/own-loop/own-loop.service.js';
import { ENV } from '../tokens.js';
import { CALLING_NUMBERS, INCOMING_GUARD, OWN_LOOP_SERVICE, PLIVO_PROVIDER } from '../tokens.more.js';
import { checkCode, verifyCallReference } from './call-reference.js';
import { TOO_MANY_CALLS_LINE, type IncomingGuard } from './incoming-limits.js';
import type { NumbersService } from './numbers.js';
import type { PlivoProvider } from './plivo.js';
import { verifyPlivoV3 } from './plivo-signature.js';

const ID = /^[A-Za-z0-9_-]{6,128}$/;
const ANSWER_TIMEOUT_MS = 3_000;
const REKEY_RETRY_MS = 500;
/** Plivo writes the call record a little after hangup: look again after these waits. */
const OUTCOME_RETRY_MS = [2_000, 5_000, 15_000, 60_000];
const HANGUP = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
/** What an unknown caller hears. Never claims to be a person. */
export const UNKNOWN_CALLER =
  'Hello, this is HRVoice, an automated screening assistant. ' +
  'There is no screening call waiting for this number. ' +
  'If you have applied for a job, the hiring team will call you about the next step. Thank you, goodbye.';
/** What a caller hears while the company's membership is paused. The call is not charged. */
export const PAUSED_LINE = 'This line isn’t taking calls right now. Please call back later.';
const PAUSED_XML =
  '<?xml version="1.0" encoding="UTF-8"?><Response>' +
  `<Speak language="en-IN" voice="WOMAN">${PAUSED_LINE}</Speak><Hangup/></Response>`;
/** A number of ours that no workspace has: a short word, and no call is opened or charged. */
export const NOT_IN_USE_LINE = 'This number isn’t in use. Goodbye.';
const NOT_IN_USE_XML =
  '<?xml version="1.0" encoding="UTF-8"?><Response>' +
  `<Speak language="en-IN" voice="WOMAN">${NOT_IN_USE_LINE}</Speak><Hangup/></Response>`;
const TOO_MANY_XML =
  '<?xml version="1.0" encoding="UTF-8"?><Response>' +
  `<Speak language="en-IN" voice="WOMAN">${TOO_MANY_CALLS_LINE}</Speak><Hangup/></Response>`;
/** The phone check: the code, twice, digit by digit. Says it is an automated call. */
export function codeXml(code: string): string {
  const digits = code.split('').join(', ');
  return (
    '<?xml version="1.0" encoding="UTF-8"?><Response>' +
    `<Speak language="en-IN" voice="WOMAN">This is an automated call from HRVoice to check this number. Your code is ${digits}. Once more, your code is ${digits}. Goodbye.</Speak>` +
    '<Hangup/></Response>'
  );
}
const UNKNOWN_XML =
  '<?xml version="1.0" encoding="UTF-8"?><Response>' +
  `<Speak language="en-IN" voice="WOMAN">${UNKNOWN_CALLER}</Speak><Hangup/></Response>`;

function field(body: unknown, name: string): string {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  return String(b[name] ?? '').trim();
}

@Controller('webhooks/plivo')
export class PlivoWebhookController {
  private readonly log = new Logger('PlivoWebhook');

  constructor(
    @Inject(OWN_LOOP_SERVICE) private readonly ownLoop: OwnLoopService,
    @Inject(PLIVO_PROVIDER) private readonly plivo: PlivoProvider,
    @Inject(ENV) private readonly env: Env,
    @Optional() @Inject(INCOMING_GUARD) private readonly guard?: IncomingGuard,
    @Optional() @Inject(CALLING_NUMBERS) private readonly numbers?: NumbersService,
  ) {}

  /**
   * Plivo's V3 signature, when the auth token is set. The body and query are otherwise unsigned, so a call is still
   * only trusted after Plivo's own API confirms it; this stops requests that did not come from Plivo at all.
   * PLIVO_VERIFY_SIGNATURE=enforce rejects a mismatch; log (default) only logs it, because the string we build has not
   * been checked against a real Plivo callback and a wrong guess would end every call; off skips the check.
   */
  private signed(route: 'answer' | 'hangup', req: FastifyRequest | undefined, body: unknown): boolean {
    const token = this.env.PLIVO_AUTH_TOKEN;
    const mode = this.env.PLIVO_VERIFY_SIGNATURE ?? 'log';
    if (!token || mode === 'off') return true;
    if (!req) return mode !== 'enforce';
    const header = (name: string) => String(req.headers[name] ?? '');
    const at = req.url.indexOf('?');
    const url = `${this.env.API_URL.replace(/\/$/, '')}/webhooks/plivo/${route}${at >= 0 ? req.url.slice(at) : ''}`;
    const params = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const ok = verifyPlivoV3(token, url, params, header('x-plivo-signature-v3-nonce'), header('x-plivo-signature-v3'));
    if (!ok && mode === 'log') this.log.warn(`plivo.signature_mismatch route=${route} (not enforced: PLIVO_VERIFY_SIGNATURE=log)`);
    return ok || mode !== 'enforce';
  }

  private streamUrl(): string {
    return `${this.env.API_URL.replace(/\/$/, '').replace(/^http/, 'ws')}/voice/plivo`;
  }

  private stream(): string {
    return (
      '<?xml version="1.0" encoding="UTF-8"?><Response>' +
      '<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">' +
      `${this.streamUrl()}</Stream></Response>`
    );
  }

  /** Someone rang one of our numbers. Only Plivo's own record of the live call is trusted. */
  /**
   * `forwardedFrom` comes from the unsigned body: it only ever picks which company's candidates a
   * verified caller is matched against, never who the caller is (that is the live call's `from`).
   */
  private async incoming(callUuid: string, forwardedFrom: string): Promise<string> {
    if (!this.plivo.isConfigured() || !ID.test(callUuid)) return HANGUP;
    try {
      const live = await this.plivo.getLiveCall(callUuid, ANSWER_TIMEOUT_MS);
      if (!live || live.direction !== 'inbound') return HANGUP;
      if (this.numbers && ['unassigned', 'released'].includes((await this.numbers.lookup(live.to)).status)) return NOT_IN_USE_XML;
      if (this.guard && !(await this.guard.allow({ from: live.from, to: live.to, ...(forwardedFrom ? { forwardedFrom } : {}) }))) {
        return TOO_MANY_XML;
      }
      const answer = await this.ownLoop.answerIncomingCall({
        provider: 'plivo',
        callId: callUuid,
        from: live.from,
        to: live.to,
        ...(forwardedFrom ? { forwardedFrom } : {}),
      });
      return answer === 'paused' ? PAUSED_XML : answer === 'unknown' ? UNKNOWN_XML : this.stream();
    } catch {
      return UNKNOWN_XML;
    }
  }

  @Public()
  @Post('answer')
  @HttpCode(200)
  async answer(
    @Query('ref') ref: string | undefined,
    @Body() body: unknown,
    @Res() reply: FastifyReply,
    @Req() req?: FastifyRequest,
  ) {
    reply.type('application/xml');
    if (!this.signed('answer', req, body)) return reply.send(HANGUP);
    if (!ref && field(body, 'Direction') === 'inbound') {
      return reply.send(await this.incoming(field(body, 'CallUUID'), field(body, 'ForwardedFrom')));
    }
    const voiceSessionId = verifyCallReference(this.env.VOICE_INTERNAL_TOKEN, ref ?? '');
    const requestUuid = field(body, 'RequestUUID');
    const callUuid = field(body, 'CallUUID');
    // The phone check: a call we placed to read a code, not a screening. The code is derived from the check id, not carried in the URL.
    const check = /^pv-([0-9a-f-]{36})$/.exec(voiceSessionId ?? '');
    if (check && this.plivo.isConfigured() && ID.test(callUuid)) {
      try {
        const live = await this.plivo.getLiveCall(callUuid, ANSWER_TIMEOUT_MS);
        const ours = new Set(this.plivo.numbers().map((n) => n.replace(/^\+/, '')));
        if (live && live.direction === 'outbound' && ours.has(live.from.replace(/^\+/, ''))) return reply.send(codeXml(checkCode(this.env.VOICE_INTERNAL_TOKEN, check[1]!)));
      } catch {
        /* fall through to the hang-up */
      }
      return reply.send(HANGUP);
    }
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

    return reply.send(this.stream());
  }

  @Public()
  @Post('hangup')
  @HttpCode(200)
  async hangup(@Query('ref') ref: string | undefined, @Body() body: unknown, @Req() req?: FastifyRequest) {
    if (!this.signed('hangup', req, body)) throw ApiError.forbidden('Bad signature');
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
