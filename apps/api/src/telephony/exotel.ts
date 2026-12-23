/**
 * Exotel adapter for PhoneProvider.
 *
 *   dial            Calls/connect: ring the candidate and, when they answer,
 *                   hand the call to a Voicebot app whose media stream points
 *                   at apps/voice (wss://<api host>/voice/exotel).
 *   getCallOutcome  authoritative status, duration and billed price.
 *
 * No SDK: form-encoded HTTPS calls with basic auth.
 */

import type { Env } from '../config.js';
import type { NumberSource } from './numbers.js';
import {
  dialFailure,
  parseNumbers,
  type CallFailureReason,
  type CallOutcome,
  type DialRequest,
  type PhoneProvider,
} from './phone-provider.js';

export interface ExotelCall {
  sid: string;
  status: string;
  durationSeconds: number | null;
  priceInr: number | null;
  recordingUrl: string | null;
  /** inbound | outbound-api | …, as Exotel reports it. */
  direction: string;
  from: string;
  to: string;
}

function toCall(raw: unknown): ExotelCall {
  const call = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['Call'] : null) as
    | Record<string, unknown>
    | null;
  if (!call || typeof call['Sid'] !== 'string') {
    throw new Error('Exotel returned no call');
  }
  const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
  return {
    sid: call['Sid'],
    status: String(call['Status'] ?? 'unknown'),
    durationSeconds: n(call['Duration']),
    priceInr: n(call['Price']),
    recordingUrl: typeof call['RecordingUrl'] === 'string' && call['RecordingUrl'] ? call['RecordingUrl'] : null,
    direction: String(call['Direction'] ?? ''),
    from: String(call['From'] ?? ''),
    to: String(call['To'] ?? ''),
  };
}

/** Exotel terminal statuses → our failure reasons (null = the call connected). */
export function exotelFailureReason(status: string): CallFailureReason | null {
  switch (status) {
    case 'no-answer':
      return 'no_answer';
    case 'busy':
      return 'busy';
    case 'failed':
    case 'canceled':
      return 'network';
    default:
      return null;
  }
}

const FINAL_STATUSES = ['completed', 'failed', 'busy', 'no-answer', 'canceled'];

export class ExotelProvider implements PhoneProvider {
  readonly id = 'exotel' as const;

  /** A hung Exotel request must not block the call worker: each one gives up after `timeoutMs`. */
  constructor(
    private readonly env: Env,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly timeoutMs = 15_000,
    /** Numbers our team added in the database; with none, the environment's. */
    private readonly book?: NumberSource,
  ) {}

  private base(): string {
    return `https://${this.env.EXOTEL_API_SUBDOMAIN}/v1/Accounts/${encodeURIComponent(this.env.EXOTEL_ACCOUNT_SID)}`;
  }

  private auth(): string {
    return `Basic ${Buffer.from(`${this.env.EXOTEL_API_KEY}:${this.env.EXOTEL_API_TOKEN}`).toString('base64')}`;
  }

  isConfigured(): boolean {
    const e = this.env;
    return Boolean(
      e.EXOTEL_ACCOUNT_SID && e.EXOTEL_API_KEY && e.EXOTEL_API_TOKEN && e.EXOTEL_OWN_LOOP_APP_ID && this.numbers().length,
    );
  }

  /** EXOTEL_PHONE_NUMBER may hold several ExoPhones, comma-separated. */
  numbers(): string[] {
    return this.book?.numbers(this.id) ?? parseNumbers(this.env.EXOTEL_PHONE_NUMBER);
  }

  async dial({ to, from, timeLimitSeconds }: DialRequest): Promise<{ callId: string }> {
    const form = new URLSearchParams({
      From: to,
      CallerId: from,
      Url: `http://my.exotel.com/${this.env.EXOTEL_ACCOUNT_SID}/exoml/start_voice/${this.env.EXOTEL_OWN_LOOP_APP_ID}`,
      CallType: 'trans',
      TimeLimit: String(timeLimitSeconds),
      TimeOut: '40',
      Record: 'true',
      StatusCallback: `${this.env.API_URL.replace(/\/$/, '')}/webhooks/exotel`,
      'StatusCallbackEvents[0]': 'terminal',
      StatusCallbackContentType: 'application/json',
    });
    const res = await this.fetchFn(`${this.base()}/Calls/connect.json`, {
      method: 'POST',
      headers: { authorization: this.auth(), 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const body = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const exception =
        body && typeof body === 'object'
          ? ((body as Record<string, unknown>)['RestException'] as Record<string, unknown> | undefined)
          : undefined;
      throw dialFailure('Exotel', res.status, String(exception?.['Message'] ?? `HTTP ${res.status}`));
    }
    return { callId: toCall(body).sid };
  }

  async getCall(callSid: string): Promise<ExotelCall> {
    const res = await this.fetchFn(`${this.base()}/Calls/${encodeURIComponent(callSid)}.json`, {
      headers: { authorization: this.auth() },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`Exotel call lookup failed: HTTP ${res.status}`);
    return toCall(await res.json());
  }

  /** Exotel ends a call when its status is set to completed. A refusal for a call that is already over counts as done. */
  async hangUp(callId: string): Promise<void> {
    const res = await this.fetchFn(`${this.base()}/Calls/${encodeURIComponent(callId)}.json`, {
      method: 'POST',
      headers: { authorization: this.auth(), 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ Status: 'completed' }).toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (res.ok) return;
    const call = await this.getCall(callId).catch(() => null);
    if (!call || !FINAL_STATUSES.includes(call.status)) throw new Error(`Exotel hangup failed: HTTP ${res.status}`);
  }

  async getCallOutcome(callId: string): Promise<CallOutcome> {
    const call = await this.getCall(callId);
    return {
      final: FINAL_STATUSES.includes(call.status),
      failureReason: exotelFailureReason(call.status),
      durationSeconds: call.durationSeconds,
      priceInr: call.priceInr,
    };
  }
}
