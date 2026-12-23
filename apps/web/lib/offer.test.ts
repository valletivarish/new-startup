import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FREE_TEST_MINUTES } from './offer';

describe('free test minutes on the site', () => {
  it('match what the catalog grants', () => {
    const catalog = readFileSync(new URL('../../api/src/credits/catalog.data.ts', import.meta.url), 'utf8');
    const seconds = Number(/freeTestSeconds:\s*([\d_]+)/.exec(catalog)?.[1]?.replace(/_/g, ''));
    expect(seconds).toBeGreaterThan(0);
    expect(FREE_TEST_MINUTES * 60).toBe(seconds);
  });
});
