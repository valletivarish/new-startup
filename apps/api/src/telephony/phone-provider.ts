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
}

/** A dial the carrier may accept if asked again shortly: timeout, rate limit, carrier-side 5xx. */
export class TransientDialError extends Error {
  readonly transient = true;
}

/** Throw for a non-2xx dial response: 429 and 5xx are worth one quick retry, anything else is not. */
export function dialFailure(carrier: string, status: number, message: string): Error {
  const text = `${carrier} could not place the call: ${message}`;
  return status === 429 || status >= 500 ? new TransientDialError(text) : new Error(text);
}

export function isTransient(err: unknown): boolean {
  if (err instanceof TransientDialError) return true;
  const name = err instanceof Error ? err.name : '';
  return name === 'TimeoutError' || name === 'AbortError' || (err instanceof TypeError && /fetch/i.test(err.message));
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

export class Telephony {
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
  async placeCall(to: string, timeLimitSeconds: number, reference: string): Promise<PlacedCall> {
    const candidates = this.active();
    if (candidates.length === 0) throw new Error('No phone line is set up on this deployment.');
    let lastError: unknown;
    for (const provider of candidates) {
      const from = this.pools.get(provider.id)!.take();
      for (let attempt = 0; attempt <= this.retries; attempt++) {
        try {
          const { callId } = await provider.dial({ to, from, timeLimitSeconds, reference });
          return { callId, provider: provider.id, from };
        } catch (err) {
          lastError = err;
          if (!isTransient(err) || attempt === this.retries) break;
          await sleep(this.retryDelayMs * (1 + Math.random()));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('The phone call could not be placed.');
  }

  /** The carrier view of a call. `provider` is the one that placed it; unknown ids try each in turn. */
  async getCallOutcome(callId: string, provider?: string | null): Promise<CallOutcome> {
    const owner = this.providers.find((p) => p.id === provider && p.isConfigured());
    if (owner) return owner.getCallOutcome(callId);
    let lastError: unknown = new Error('No phone line is set up on this deployment.');
    for (const p of this.active()) {
      try {
        return await p.getCallOutcome(callId);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }
}
