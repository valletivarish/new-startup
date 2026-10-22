/**
 * Two customers can have the same company name. Both sign-ups must succeed and get their own
 * workspace, and a retry after a failed company step must not be blocked by the account that the
 * first try already made.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { registerUser, startApi, type ApiHarness } from './setup/api-harness.js';

let api: ApiHarness;

beforeAll(async () => {
  api = await startApi();
}, 120_000);

afterAll(async () => {
  await api?.close();
});

async function ensure(cookie: string, name: string) {
  const res = await api.request({ method: 'POST', url: '/organizations/ensure', cookie, payload: { name } });
  expect(res.statusCode).toBeLessThan(300);
  return JSON.parse(res.body) as { id: string; slug: string; created: boolean };
}

describe('same company name', () => {
  it('gives each of two sign-ups their own workspace with a distinct slug', async () => {
    const a = await registerUser(api, 'acme-a');
    const b = await registerUser(api, 'acme-b');
    const name = `Acme Freight ${Math.floor(Math.random() * 1e9)}`;
    const first = await ensure(a.cookie, name);
    const second = await ensure(b.cookie, name);
    expect(first.created).toBe(true);
    expect(second.created).toBe(true);
    expect(second.id).not.toBe(first.id);
    expect(second.slug).not.toBe(first.slug);
    expect(second.slug).toMatch(new RegExp(`^${first.slug.slice(0, 35)}-[0-9a-f]{4}$`));
  });

  it('a retry after the company step failed finds the account and creates the company once', async () => {
    // The account exists with no company, as after a failed first try.
    const person = await registerUser(api, 'retry-owner');
    const first = await ensure(person.cookie, 'Retry Works Ltd');
    const again = await ensure(person.cookie, 'Retry Works Ltd');
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.id).toBe(first.id);
  });
});
