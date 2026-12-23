/**
 * Plivo adapter for PhoneProvider.
 *
 *   dial            POST /Call/ — Plivo rings the candidate and, on answer,
 *                   asks answer_url what to do; /webhooks/plivo/answer replies
 *                   with a <Stream> to apps/voice (wss://<api host>/voice/plivo).
 *   getCallOutcome  the call's record (CDR): length, price and hangup cause.
 *                   404 while the call is still live.
 *
 * Plivo's dial response carries a request_uuid; the call's own CallUUID only
 * appears in the answer callback, which re-keys the session to it (see
 * PlivoWebhookController), so every later lookup uses the CallUUID.
 */

import type { Env } from '../config.js';
import { signCallReference } from './call-reference.js';
import type { NumberSource } from './numbers.js';
import {
  dialFailure,
  parseNumbers,
  type CallFailureReason,
  type CallOutcome,
  type DialRequest,
  type PhoneProvider,
} from './phone-provider.js';

const API = 'https://api.plivo.com/v1/Account';

/** Plivo hangup cause → our failure reason (null = the call connected). */
export function plivoFailureReason(cause: string, billSeconds: number | null): CallFailureReason | null {
  const c = cause.toLowerCase();
  if (/busy/.test(c)) return 'busy';
  if (/no answer|timeout|not answered/.test(c)) return 'no_answer';
  if (/cancel|reject|unreachable|invalid|failed|error|unallocated|congestion/.test(c)) return 'network';
  // A call that was never billed never connected.
  return billSeconds === 0 ? 'no_answer' : null;
}

export interface PlivoLiveCall {
  callUuid: string;
  direction: string;
  from: string;
  to: string;
}

export class PlivoProvider implements PhoneProvider {
  readonly id = 'plivo' as const;
  /** The answer URL can return <Speak>, so a code can be read out. */
  readonly canSpeakCode = true;

  constructor(
    private readonly env: Env,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly timeoutMs = 15_000,
    /** Numbers our team added in the database; with none, the environment's. */
    private readonly book?: NumberSource,
  ) {}

  private url(path: string): string {
    return `${API}/${encodeURIComponent(this.env.PLIVO_AUTH_ID)}/${path}`;
  }

  private headers(): Record<string, string> {
    const basic = Buffer.from(`${this.env.PLIVO_AUTH_ID}:${this.env.PLIVO_AUTH_TOKEN}`).toString('base64');
    return { authorization: `Basic ${basic}`, 'content-type': 'application/json' };
  }

  isConfigured(): boolean {
    return Boolean(
      this.env.PLIVO_AUTH_ID && this.env.PLIVO_AUTH_TOKEN && this.env.VOICE_INTERNAL_TOKEN && this.numbers().length,
    );
  }

  numbers(): string[] {
    return this.book?.numbers(this.id) ?? parseNumbers(this.env.PLIVO_PHONE_NUMBERS);
  }

  async dial({ to, from, timeLimitSeconds, reference }: DialRequest): Promise<{ callId: string }> {
    const api = this.env.API_URL.replace(/\/$/, '');
    const ref = encodeURIComponent(signCallReference(this.env.VOICE_INTERNAL_TOKEN, reference));
    const res = await this.fetchFn(this.url('Call/'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        from: from.replace(/^\+/, ''),
        to: to.replace(/^\+/, ''),
        answer_url: `${api}/webhooks/plivo/answer?ref=${ref}`,
        answer_method: 'POST',
        hangup_url: `${api}/webhooks/plivo/hangup?ref=${ref}`,
        hangup_method: 'POST',
        time_limit: timeLimitSeconds,
        ring_timeout: 40,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || typeof body?.['request_uuid'] !== 'string') {
      const message = typeof body?.['error'] === 'string' ? body['error'] : `HTTP ${res.status}`;
      throw dialFailure('Plivo', res.status, message);
    }
    return { callId: body['request_uuid'] };
  }

  /** The call while it is live; null once it has ended or never existed. */
  async getLiveCall(callUuid: string, timeoutMs = this.timeoutMs): Promise<PlivoLiveCall | null> {
    const res = await this.fetchFn(this.url(`Call/${encodeURIComponent(callUuid)}/?status=live`), {
      headers: this.headers(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Plivo live call lookup failed: HTTP ${res.status}`);
    const b = (await res.json()) as Record<string, unknown>;
    return {
      callUuid: String(b['call_uuid'] ?? ''),
      direction: String(b['direction'] ?? ''),
      from: String(b['from'] ?? ''),
      to: String(b['to'] ?? ''),
    };
  }

  /** Hangs up a live call; a call not yet answered is cancelled by its request id. 404 on both: it had already ended. */
  async hangUp(callId: string): Promise<void> {
    for (const path of [`Call/${encodeURIComponent(callId)}/`, `Request/${encodeURIComponent(callId)}/`]) {
      const res = await this.fetchFn(this.url(path), {
        method: 'DELETE',
        headers: this.headers(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.ok) return;
      if (res.status !== 404) throw new Error(`Plivo hangup failed: HTTP ${res.status}`);
    }
  }

  async getCallOutcome(callId: string): Promise<CallOutcome> {
    const res = await this.fetchFn(this.url(`Call/${encodeURIComponent(callId)}/`), {
      headers: this.headers(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    // No record yet: the call is still ringing or live.
    if (res.status === 404) return { final: false, failureReason: null, durationSeconds: null, priceInr: null };
    if (!res.ok) throw new Error(`Plivo call lookup failed: HTTP ${res.status}`);
    const b = (await res.json()) as Record<string, unknown>;
    const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
    const bill = n(b['bill_duration']);
    return {
      final: true,
      failureReason: plivoFailureReason(String(b['hangup_cause_name'] ?? ''), bill),
      durationSeconds: n(b['call_duration']),
      // ponytail: total_amount is in the account's currency; an INR account bills in INR.
      priceInr: n(b['total_amount']),
    };
  }
}
