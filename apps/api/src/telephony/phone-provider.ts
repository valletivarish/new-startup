/**
 * The phone line, independent of the carrier behind it.
 *
 *   PhoneProvider   Strategy: one carrier (Exotel, Plivo, …) behind a common
 *                   interface. Each implementation is an Adapter over that
 *                   carrier's REST API; nothing outside telephony/ knows which
 *                   carrier placed a call.
 *   NumberPool      round-robin over a provider's caller IDs, so no single
 *                   number carries all the traffic (and gets flagged as spam).
 *   Telephony       the router the rest of the app uses: picks a provider in
 *                   preference order, takes the next number from its pool, and
 *                   fails over to the next provider when a dial is refused.
 */

import { ApiError } from '../errors.js';
import type { CallHangUp } from '../contacts/types.js';

export type PhoneProviderId = 'exotel' | 'plivo';

export type CallFailureReason = 'no_answer' | 'busy' | 'network';

/** One call as the carrier reports it, normalized. */
export interface CallOutcome {
  /** false while the call is still ringing or in progress. */
  final: boolean;
  /** null when the call connected (or is not final yet). */
  failureReason: CallFailureReason | null;
  durationSeconds: number | null;
  /** What the carrier billed, in INR; null until it is known. */
  priceInr: number | null;
}

export interface DialRequest {
  /** Candidate's number, E.164. */
  to: string;
  /** Caller ID, from this provider's own pool. */
  from: string;
  /** Hard stop for the call, in seconds. */
  timeLimitSeconds: number;
  /** Our id for the call (the voice session), for carriers that call back before the call id is known. */
  reference: string;
}

export interface PhoneProvider {
  readonly id: PhoneProviderId;
  /** Credentials, numbers and app ids are all present. */
  isConfigured(): boolean;
  /** Caller IDs this provider can dial from. */
  numbers(): string[];
  /** Dial; resolves with the carrier's call id once the carrier accepted it. */
  dial(request: DialRequest): Promise<{ callId: string }>;
  /** Authoritative status, length and price, read from the carrier's API. */
  getCallOutcome(callId: string): Promise<CallOutcome>;
  /** Ends the call. Resolves when the carrier accepted it or the call had already ended; throws when it could not be ended. */
  hangUp(callId: string): Promise<void>;
  /** True when a dial can read a code to whoever answers (the phone check). Carriers that cannot leave it out. */
  readonly canSpeakCode?: boolean;
}

/** A dial the carrier certainly did not accept and may accept if asked again: rate limited, or never reached. */
export class TransientDialError extends Error {
  readonly transient = true;
}

/** The carrier answered and refused this dial (bad number, no balance): another carrier may take it. */
export class DialRefusedError extends Error {}

/**
 * Throw for a non-2xx dial response. Only 429 is retried: after a 5xx or a
 * timeout the carrier may have queued the call, and asking again would ring the
 * candidate twice.
 */
export function dialFailure(carrier: string, status: number, message: string): Error {
  const text = `${carrier} could not place the call: ${message}`;
  if (status === 429) return new TransientDialError(text);
  return status < 500 ? new DialRefusedError(text) : new Error(text);
}

/** Errors where the dial request never reached the carrier. */
const NEVER_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

export function isTransient(err: unknown): boolean {
  if (err instanceof TransientDialError) return true;
  const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return err instanceof TypeError && typeof code === 'string' && NEVER_SENT.has(code);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Round-robin over caller IDs. ponytail: per-process counter; share it in Postgres if calls fan out across API replicas. */
export class NumberPool {
  private next = 0;

  constructor(private readonly numbers: readonly string[]) {}

  get size(): number {
    return this.numbers.length;
  }

  take(): string {
    if (this.numbers.length === 0) throw new Error('This phone line has no numbers to call from.');
    const number = this.numbers[this.next % this.numbers.length]!;
    this.next = (this.next + 1) % this.numbers.length;
    return number;
  }
}

export interface PlacedCall {
  callId: string;
  provider: PhoneProviderId;
  /** The caller ID the candidate sees. */
  from: string;
}

/** Split a comma-separated list of numbers, dropping blanks. */
export function parseNumbers(list: string): string[] {
  return list
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);
}

export class Telephony implements CallHangUp {
  private readonly pools = new Map<PhoneProviderId, NumberPool>();

  /**
   * `providers` in order of preference; unconfigured ones are skipped.
   * A transient failure is retried `retries` times after `retryDelayMs` (with jitter)
   * before failing over; a permanent one fails over at once, so a dial never waits long.
   */
  constructor(
    private readonly providers: readonly PhoneProvider[],
    private readonly retries = 1,
    private readonly retryDelayMs = 300,
  ) {
    for (const p of providers) this.pools.set(p.id, new NumberPool(p.numbers()));
  }

  private active(): PhoneProvider[] {
    return this.providers.filter((p) => p.isConfigured() && (this.pools.get(p.id)?.size ?? 0) > 0);
  }

  isConfigured(): boolean {
    return this.active().length > 0;
  }

  /** Dial through the first provider that accepts; the error of the last one if none does. */
  async placeCall(
    to: string,
    timeLimitSeconds: number,
    reference: string,
    only?: (p: PhoneProvider) => boolean,
    /** A number of the company's own (a campaign's calling line): dialled from it, through its own carrier only. */
    preferred?: { from: string; provider: PhoneProviderId },
  ): Promise<PlacedCall> {
    const candidates = preferred ? this.active().filter((p) => p.id === preferred.provider) : only ? this.active().filter(only) : this.active();
    if (candidates.length === 0) throw new Error('No phone line is set up on this deployment.');
    let lastError: unknown;
    for (const provider of candidates) {
      const from = preferred?.from ?? this.pools.get(provider.id)!.take();
      for (let attempt = 0; attempt <= this.retries; attempt++) {
        try {
          const { callId } = await provider.dial({ to, from, timeLimitSeconds, reference });
          return { callId, provider: provider.id, from };
        } catch (err) {
          lastError = err;
          // Timeout, 5xx, anything unclear: the call may be ringing, so neither retry nor fail over.
          if (!isTransient(err) && !(err instanceof DialRefusedError)) throw err;
          if (!isTransient(err) || attempt === this.retries) break;
          await sleep(this.retryDelayMs * (1 + Math.random()));
        }
      }
    }
    // Rate limited or never sent: nothing rang, so the caller may ask again later. Anything unclear was thrown above.
    if (isTransient(lastError)) {
      throw new ApiError('phone_line_unavailable', 'The phone line is busy right now. HRVoice will try this call again shortly.');
    }
    throw lastError instanceof Error ? lastError : new Error('The phone call could not be placed.');
  }

  /** At least one connected carrier can read a code to whoever answers. */
  canSpeakCode(): boolean {
    return this.active().some((p) => p.canSpeakCode === true);
  }

  /** The phone check: ring `to` and read the check's code out twice. The code is not in the answer URL (see checkCode); `code` is for carriers that need it. Only a carrier that can speak is asked. */
  async placeCodeCall(to: string, _code: string, reference: string): Promise<PlacedCall> {
    if (!this.canSpeakCode()) {
      throw new ApiError('service_unavailable', 'The phone line connected here can’t read out a code yet, so we can’t check your number by a call.');
    }
    return this.placeCall(to, 90, `pv-${reference}`, (p) => p.canSpeakCode === true);
  }

  /** Ends a call at the carrier that placed it; with no carrier named, each connected one is asked in turn. */
  async hangUp(callId: string, provider?: string | null): Promise<void> {
    const owner = this.providers.find((p) => p.id === provider && p.isConfigured());
    if (owner) return owner.hangUp(callId);
    let lastError: unknown = new Error('No phone line is set up on this deployment.');
    for (const p of this.active()) {
      try {
        return await p.hangUp(callId);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  /** The carrier view of a call. `provider` is the one that placed it; unknown ids try each in turn. */
  async getCallOutcome(callId: string, provider?: string | null): Promise<CallOutcome> {
    const owner = this.providers.find((p) => p.id === provider && p.isConfigured());
    if (owner) return owner.getCallOutcome(callId);
    // A carrier that does not know the call reports it as not final: ask the next one.
    let lastError: unknown = new Error('No phone line is set up on this deployment.');
    let pending: CallOutcome | null = null;
    for (const p of this.active()) {
      try {
        const outcome = await p.getCallOutcome(callId);
        if (outcome.final) return outcome;
        pending = outcome;
      } catch (err) {
        lastError = err;
      }
    }
    if (pending) return pending;
    throw lastError;
  }
}
