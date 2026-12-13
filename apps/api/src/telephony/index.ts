/**
 * Factory for the phone line: every known carrier is registered here once;
 * TELEPHONY_PROVIDERS picks which ones dial and in what order. Adding a
 * carrier = one PhoneProvider class + one entry in REGISTRY.
 */

import type { Env } from '../config.js';
import { ExotelProvider } from './exotel.js';
import { Telephony, type PhoneProvider, type PhoneProviderId } from './phone-provider.js';
import { PlivoProvider } from './plivo.js';

const REGISTRY: Record<PhoneProviderId, (env: Env, fetchFn: typeof fetch) => PhoneProvider> = {
  exotel: (env, fetchFn) => new ExotelProvider(env, fetchFn),
  plivo: (env, fetchFn) => new PlivoProvider(env, fetchFn),
};

export function createPhoneProviders(env: Env, fetchFn: typeof fetch = fetch): PhoneProvider[] {
  const order = env.TELEPHONY_PROVIDERS.split(',')
    .map((id) => id.trim().toLowerCase())
    .filter((id): id is PhoneProviderId => id in REGISTRY);
  return [...new Set(order)].map((id) => REGISTRY[id](env, fetchFn));
}

export function createTelephony(env: Env, fetchFn: typeof fetch = fetch): Telephony {
  return new Telephony(createPhoneProviders(env, fetchFn));
}

export { Telephony } from './phone-provider.js';
export type { CallOutcome, PhoneProvider, PhoneProviderId, PlacedCall } from './phone-provider.js';

/** The provider whose live-call lookups the answer webhook uses (built even when unconfigured, so the route can refuse). */
export function liveCallProvider(providers: readonly PhoneProvider[], env: Env): PlivoProvider {
  // Not in TELEPHONY_PROVIDERS: an unconfigured stand-in, so the answer route hangs up.
  return (
    providers.find((p): p is PlivoProvider => p instanceof PlivoProvider) ??
    new PlivoProvider({ ...env, PLIVO_AUTH_ID: '', PLIVO_AUTH_TOKEN: '' })
  );
}
