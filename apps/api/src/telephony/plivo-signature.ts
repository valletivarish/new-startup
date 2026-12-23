/**
 * Plivo's V3 callback signature for a POST (X-Plivo-Signature-V3), the same string their own SDKs build
 * (plivo-python, plivo/utils/signature_v3.py: construct_post_url, read 22 Dec 2026):
 *
 *   scheme://host/decoded path [ "?" + sorted query as k=v joined by "&" [ "." ] ] + sorted params as kv + "." + nonce
 *
 * With a body the "?" is there even when the query is empty, and the "." only when it is not.
 * base64( HMAC-SHA256( auth token, that string ) ). The header may hold several signatures, comma-separated.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export function plivoV3Signature(token: string, url: string, params: Record<string, unknown>, nonce: string): string {
  const u = new URL(url);
  const query = [...new Set(u.searchParams.keys())]
    .sort()
    .map((k) => `${k}=${u.searchParams.get(k) ?? ''}`)
    .join('&');
  const body = Object.keys(params)
    .sort()
    .map((k) => {
      const v = params[k];
      return Array.isArray(v) ? v.map(String).sort().map((x) => k + x).join('') : `${k}${String(v ?? '')}`;
    })
    .join('');
  const hasBody = Object.keys(params).length > 0;
  const signed = `${u.origin}${decodeURIComponent(u.pathname)}${query || hasBody ? `?${query}` : ''}${query && hasBody ? '.' : ''}${body}`;
  return createHmac('sha256', token).update(`${signed}.${nonce}`).digest('base64');
}

export function verifyPlivoV3(token: string, url: string, params: Record<string, unknown>, nonce: string, header: string): boolean {
  if (!token || !nonce || !header) return false;
  const expected = Buffer.from(plivoV3Signature(token, url, params, nonce));
  return header.split(',').some((given) => {
    const g = Buffer.from(given.trim());
    return g.length === expected.length && timingSafeEqual(g, expected);
  });
}
