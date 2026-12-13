/**
 * The language model, independent of the vendor behind it.
 *
 *   Llm        Strategy: what the product asks of a model: plain text, a JSON
 *              object that matches a schema, or a stream of text. Each vendor
 *              is an Adapter (providers/<vendor>); nothing outside an adapter
 *              builds a vendor request or reads a vendor response.
 *   llmFor     Factory over the registry in ./registry.ts, keyed by LLM_PROVIDER.
 */

export interface LlmRequest {
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  /** Abort after this long; omitted = no limit beyond the platform's. */
  timeoutMs?: number;
}

export interface LlmJsonRequest extends LlmRequest {
  /** OpenAPI-style schema (type OBJECT/STRING/…); adapters translate it if their API wants another dialect. */
  schema: unknown;
}

export type LlmFailure = 'http' | 'blocked' | 'unreadable' | 'empty';

export class LlmError extends Error {
  constructor(
    message: string,
    readonly reason: LlmFailure,
    /** HTTP status when the vendor answered; null otherwise. */
    readonly status: number | null = null,
    /** The vendor's own error text, when it gave one. */
    readonly detail?: string,
  ) {
    super(message);
  }

  /** Worth asking again shortly: rate limited or a vendor-side error. */
  get transient(): boolean {
    return this.status === 429 || (this.status !== null && this.status >= 500);
  }
}

export interface Llm {
  /** A key (and whatever else the vendor needs) is present. */
  configured(): boolean;
  /** The reply as text; throws LlmError when there is none. */
  text(request: LlmRequest): Promise<string>;
  /** The reply parsed as a JSON object; throws LlmError (or a parse error) otherwise. */
  json(request: LlmJsonRequest): Promise<Record<string, unknown>>;
  /** The reply as it is generated; throws LlmError if the request is refused or blocked. */
  stream(request: LlmRequest): AsyncGenerator<string>;
}

/** What it takes to build a model client: the vendor id plus its credentials. */
export interface LlmConfig {
  /** Registry key; empty = the default vendor. */
  provider?: string;
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
}
