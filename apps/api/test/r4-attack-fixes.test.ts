import { describe, expect, it } from 'vitest';

import { checkInputs, prepare, scrub } from '../src/actions/request.js';
import { ActionInput, withDefaults } from '../src/actions/schema.js';
import { decodeCursor } from '../src/pagination.js';

const cursor = (createdAt: string) => decodeCursor(Buffer.from(JSON.stringify({ createdAt, id: '11111111-1111-4111-8111-111111111111' })).toString('base64url'));

describe('cursor dates', () => {
  it('refuses a date that is not real, and takes a real one', () => {
    for (const bad of ['2026-13-45 25:61:61Z', '2026-02-30 10:00:00Z', '0000-00-00 00:00:00Z', '2026-12-23 10:00:00.5-99', '2026-12-23 10:00:00+23', '2026-12-23 10:00:00-23:59', '2026-12-23 10:00:00+16']) expect(() => cursor(bad), bad).toThrow();
    expect(cursor('2026-12-23 10:00:00.5+00').createdAt).toBe('2026-12-23 10:00:00.5+00');
    expect(cursor('2028-02-29T10:00:00Z').createdAt).toBe('2028-02-29T10:00:00Z');
  });
});

describe('scrub', () => {
  it('hides a secret with a slash written as \\/ by a PHP-style encoder', () => {
    expect(scrub('{"you_sent":"Bearer tok\\/en+ZZ"}', ['tok/en+ZZ'])).not.toContain('ZZ');
  });
});

describe('the address of a web action', () => {
  const raw = (url: string) => ({ name: 'look', description: 'Look up an order.', kind: 'read', method: 'GET', url, inputs: [{ name: 'h' }] });

  it('takes no tab, line break or space, which a URL parser would drop', () => {
    expect(ActionInput.safeParse(raw('https://shop.example.test/{h}/p')).success).toBe(true);
    for (const u of ['https://\t/{h}/p', 'https://\n/{h}', 'https://\r\n/{h}/p', 'ht\ttps://{h}/p', 'https://shop.example.test/a b/{h}']) expect(ActionInput.safeParse(raw(u)).success, JSON.stringify(u)).toBe(false);
  });

  it('never lets a value from the call choose the host, even for an address saved some other way', () => {
    const base = withDefaults(ActionInput.parse(raw('https://shop.example.test/{h}/p')));
    const send = (url: string) => {
      const a = { ...base, url };
      return prepare(a, checkInputs(a.inputs, { h: 'attacker.example.test' }, url).values, { callId: 'c', key: 'k', system: {} }, null);
    };
    for (const u of ['https://\t/{h}/p', 'https://\n/{h}', 'https:///{h}/p', 'https:{h}/p', 'https://{h}/p']) expect(send(u).ok, JSON.stringify(u)).toBe(false);
    expect(send('https://shop.example.test/{h}/p')).toMatchObject({ ok: true, req: { url: 'https://shop.example.test/attacker.example.test/p' } });
  });
});
