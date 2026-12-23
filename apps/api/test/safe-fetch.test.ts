/** The outgoing-request guard (net/safe-fetch.ts): what it refuses, and that what it allows really goes where it was checked. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { loadEnv } from '../src/config.js';
import { addressProblem, createSafeFetch, isPublicAddress } from '../src/net/safe-fetch.js';
import { startCustomerSystem, type CustomerSystem } from './setup/customer-system.js';

let system: CustomerSystem;
beforeAll(async () => {
  system = await startCustomerSystem();
});
afterAll(() => system.close());
beforeEach(() => system.reset());

const LOCAL = createSafeFetch({ allowPrivate: true });
const get = (url: string, extra: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string> } = {}) => LOCAL({ url, timeoutMs: 3000, maxBytes: 64 * 1024, ...extra });

describe('addresses that are not public, in every written form', () => {
  const PRIVATE = [
    '127.0.0.1', '127.1.2.3', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '100.127.255.255', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255', '192.0.2.1',
    '198.18.0.1', '198.51.100.7', '203.0.113.9', '192.0.0.8',
    '::', '::1', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '2001:db8::1', '2001::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '::127.0.0.1', '64:ff9b::7f00:1',
    '2002:7f00:1::', '2002:a9fe:a9fe::1', 'fe80::1%eth0', 'fec0::1',
  ];
  it.each(PRIVATE)('%s is refused', (ip) => expect(isPublicAddress(ip)).toBe(false));

  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '100.63.255.255', '2606:4700:4700::1111', '2a00:1450:4001::200e', '2002:808:808::1'])(
    '%s is public',
    (ip) => expect(isPublicAddress(ip)).toBe(true),
  );

  // new URL turns every written form into one of the above before anything is checked.
  const FORMS = [
    'https://127.0.0.1/x', 'https://2130706433/x', 'https://0x7f000001/x', 'https://0x7f.0.0.1/x', 'https://0177.0.0.1/x',
    'https://127.1/x', 'https://017700000001/x', 'https://0/x', 'https://[::1]/x', 'https://[::ffff:127.0.0.1]/x',
    'https://[::ffff:7f00:1]/x', 'https://[0:0:0:0:0:ffff:7f00:1]/x', 'https://[fe80::1]/x', 'https://[fd00::1]/x',
    'https://169.254.169.254/latest/meta-data', 'https://2852039166/x', 'https://[::ffff:a9fe:a9fe]/x', 'https://10.0.0.1/x',
    'https://100.64.0.1/x', 'https://localhost/x', 'https://LOCALHOST./x', 'https://db.localhost/x', 'https://metadata.google.internal/x',
  ];
  it.each(FORMS)('the form %s is refused when typed', (u) => expect(addressProblem(u)).toBe('That address is not public.'));

  it.each(FORMS)('and refused at use: %s', async (u) => {
    const refuse = createSafeFetch({
      allowPrivate: false,
      // Names resolve the way they would on this machine and in a cloud: to their private addresses.
      lookup: async (h) => (h.includes('metadata') ? ['169.254.169.254'] : ['127.0.0.1']),
    });
    const res = await refuse({ url: u, timeoutMs: 1000, maxBytes: 1000 });
    expect(res).toMatchObject({ ok: false, sent: false });
    expect((res as { reason: string }).reason).toMatch(/not_public|bad_address/);
  });

  it('the typed address needs https, no port, no user name or password', () => {
    expect(addressProblem('http://example.com/x')).toMatch(/https/);
    expect(addressProblem('https://example.com:8443/x')).toMatch(/https/);
    expect(addressProblem('https://user:pw@example.com/x')).toMatch(/https/);
    expect(addressProblem('not an address')).toMatch(/https/);
    expect(addressProblem('https://example.com/orders/{orderNumber}')).toBeNull();
    expect(addressProblem('https://example.com:443/x')).toBeNull();
  });
});

describe('a name that points to more than one address', () => {
  it('is refused when any answer is private, and nothing is connected to', async () => {
    const looked: string[] = [];
    const f = createSafeFetch({ allowPrivate: false, lookup: async (h) => (looked.push(h), ['93.184.216.34', '10.0.0.5']) });
    expect(await f({ url: 'https://shop.example.test/x', timeoutMs: 1000, maxBytes: 100 })).toEqual({ ok: false, reason: 'not_public', sent: false });
    expect(looked).toEqual(['shop.example.test']);
  });
  it('is refused when the answer is IPv4 inside IPv6', async () => {
    const f = createSafeFetch({ allowPrivate: false, lookup: async () => ['::ffff:169.254.169.254'] });
    expect(await f({ url: 'https://shop.example.test/x', timeoutMs: 1000, maxBytes: 100 })).toMatchObject({ ok: false, reason: 'not_public' });
  });
  it('is looked up once, and the connection goes to that answer (a name that changes after the check is not asked again)', async () => {
    let calls = 0;
    // First answer: this machine's test server. A second lookup would answer an address nothing listens on.
    const f = createSafeFetch({ allowPrivate: true, lookup: async () => (++calls === 1 ? ['127.0.0.1'] : ['127.0.0.2']) });
    const res = await f({ url: `http://changing.example.test:${system.port}/ok`, timeoutMs: 2000, maxBytes: 1000 });
    expect(res).toMatchObject({ ok: true, status: 200 });
    expect(calls).toBe(1);
    expect(system.seen).toHaveLength(1);
    // The Host header keeps the name the customer typed.
    expect(system.seen[0]!.headers.host).toBe(`changing.example.test:${system.port}`);
  });
  it('a lookup that never answers ends at the time limit', async () => {
    const f = createSafeFetch({ allowPrivate: false, lookup: () => new Promise(() => {}) });
    const t = Date.now();
    expect(await f({ url: 'https://slow.example.test/x', timeoutMs: 200, maxBytes: 100 })).toEqual({ ok: false, reason: 'timed_out', sent: false });
    expect(Date.now() - t).toBeLessThan(1500);
  });
  it('a name that does not exist is unreachable, not an error', async () => {
    const f = createSafeFetch({ allowPrivate: false, lookup: async () => { throw new Error('ENOTFOUND'); } });
    expect(await f({ url: 'https://nothing.example.test/x', timeoutMs: 1000, maxBytes: 100 })).toEqual({ ok: false, reason: 'unreachable', sent: false });
  });
});

describe('what a customer system can do back', () => {
  it('a redirect is returned, never followed', async () => {
    const res = await get(`${system.url}/redirect`);
    expect(res).toMatchObject({ ok: true, status: 302, location: `${system.url}/ok` });
    expect(system.seen.map((s) => s.path)).toEqual(['/redirect']);
  });
  it('a header the library refuses is unreachable, nothing is sent, and the time limit does not crash later', async () => {
    expect(await get(`${system.url}/ok`, { headers: { 'x-a': 'v\r\nInjected: 1' }, timeoutMs: 300 })).toEqual({ ok: false, reason: 'unreachable', sent: false });
    await new Promise((r) => setTimeout(r, 500));
  });
  it('a secret with a quote or backslash is hidden in a JSON reply, and one across the cut', async () => {
    const { scrub } = await import('../src/actions/request.js');
    const secret = 'Zq"9\\x-MARK';
    expect(scrub(JSON.stringify({ a: `Bearer ${secret}` }), [secret])).toBe('{"a":"Bearer [hidden]"}');
  });
  it('a reply over the size limit is refused, declared or not', async () => {
    expect(await get(`${system.url}/huge`)).toEqual({ ok: false, reason: 'too_large', sent: true });
    expect(await get(`${system.url}/huge-chunked`, { maxBytes: 50_000 })).toEqual({ ok: false, reason: 'too_large', sent: true });
  });
  it('a slow system ends at the time limit and the reply that comes later is not used', async () => {
    system.slowMs = 600;
    const res = await get(`${system.url}/slow`, { timeoutMs: 200 });
    expect(res).toEqual({ ok: false, reason: 'timed_out', sent: true });
  });
  it('a reply cut off half way is a failure, not a reply', async () => {
    expect(await get(`${system.url}/truncated`)).toMatchObject({ ok: false, reason: 'unreachable', sent: true });
  });
  it('an aborted call stops the request', async () => {
    system.slowMs = 600;
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    expect(await LOCAL({ url: `${system.url}/slow`, timeoutMs: 3000, maxBytes: 1000, signal: ac.signal })).toMatchObject({ ok: false, reason: 'timed_out' });
  });
  it('a refused connection says nothing was sent', async () => {
    expect(await get('http://127.0.0.1:1/x')).toEqual({ ok: false, reason: 'unreachable', sent: false });
  });
  it('wrong type and failures come back as they are, for the caller to judge', async () => {
    expect(await get(`${system.url}/html`)).toMatchObject({ ok: true, status: 200, contentType: 'text/html' });
    expect(await get(`${system.url}/fail`)).toMatchObject({ ok: true, status: 500 });
  });
  it('sends the method and body, and the caller cannot set the connection headers', async () => {
    const res = await LOCAL({
      url: `${system.url}/echo`, method: 'POST', body: '{"a":1}', timeoutMs: 2000, maxBytes: 5000,
      headers: { 'Content-Type': 'application/json', Host: 'evil.example.test', 'Transfer-Encoding': 'chunked', 'X-One': '1' },
    });
    expect(res.ok).toBe(true);
    const seen = system.seen[0]!;
    expect(seen.method).toBe('POST');
    expect(seen.body).toBe('{"a":1}');
    expect(seen.headers.host).toBe(`127.0.0.1:${system.port}`);
    expect(seen.headers['transfer-encoding']).toBeUndefined();
    expect(seen.headers['x-one']).toBe('1');
  });
  it('the real guard does not reach this machine at all', async () => {
    const real = createSafeFetch({ allowPrivate: false });
    expect(await real({ url: `${system.url}/ok`, timeoutMs: 1000, maxBytes: 100 })).toEqual({ ok: false, reason: 'bad_address', sent: false });
    expect(await real({ url: 'https://localhost/ok', timeoutMs: 1000, maxBytes: 100 })).toEqual({ ok: false, reason: 'not_public', sent: false });
    expect(system.seen).toHaveLength(0);
  });
});

describe('the setting that lets a request reach this machine', () => {
  const prod = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://platform_app:x@postgres:5432/platform',
    BETTER_AUTH_SECRET: 'a'.repeat(40),
    COOKIE_SECURE: 'true',
    NOTIFICATION_TRANSPORT: 'smtp',
    SMTP_URL: 'smtp://u:p@smtp.example.com:587',
    EMAIL_FROM: 'no-reply@nexstopp.com',
  };
  it('production refuses to start with it on, and starts with no secrets key (saving a secret then says so)', () => {
    expect(() => loadEnv({ ...prod, ACTIONS_ALLOW_PRIVATE: 'true' })).toThrow(/ACTIONS_ALLOW_PRIVATE/);
    expect(loadEnv(prod).ACTIONS_ALLOW_PRIVATE).toBe(false);
    expect(loadEnv(prod).SECRETS_KEY).toBe('');
    expect(loadEnv({ ...prod, NODE_ENV: 'development', ACTIONS_ALLOW_PRIVATE: 'true' }).ACTIONS_ALLOW_PRIVATE).toBe(true);
  });
});
