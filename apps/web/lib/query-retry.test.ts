import { describe, expect, it } from 'vitest';
import { ApiClientError } from './errors';
import { queryRetry, queryRetryDelay } from './query-retry';

const err = (status: number) => new ApiClientError(status, { code: 'x', message: 'x' });

describe('queryRetry', () => {
  it('retries a 5xx or network failure once, quickly', () => {
    expect(queryRetry(0, err(500))).toBe(true);
    expect(queryRetry(0, err(0))).toBe(true);
    expect(queryRetry(1, err(500))).toBe(false);
    expect(queryRetryDelay()).toBeLessThanOrEqual(500);
  });
  it('never retries a 4xx', () => {
    for (const s of [400, 401, 403, 404, 409, 422, 429]) expect(queryRetry(0, err(s))).toBe(false);
  });
});
