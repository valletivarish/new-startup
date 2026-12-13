import { describe, expect, it } from 'vitest';

import type { Env } from '../src/config.js';
import { ExotelProvider } from '../src/telephony/exotel.js';

/** A fetch that never answers, only rejecting when its signal aborts. */
const hangingFetch = ((_url: string, init?: RequestInit) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
  })) as typeof fetch;

const env = { EXOTEL_API_SUBDOMAIN: 'api.example.test', EXOTEL_ACCOUNT_SID: 'sid', API_URL: 'https://api.test' } as Env;

describe('Exotel provider timeouts', () => {
  it('gives up on a hung dial and lookup instead of blocking the worker', async () => {
    const exotel = new ExotelProvider(env, hangingFetch, 50);
    await expect(
      exotel.dial({ to: '+919000000000', from: '+918000000000', timeLimitSeconds: 60, reference: 'vs-1' }),
    ).rejects.toThrow(/timeout|abort/i);
    await expect(exotel.getCall('CA1')).rejects.toThrow(/timeout|abort/i);
  });
});
