/**
 * Signed call references. A carrier that asks us what to do when a call is
 * answered (Plivo's answer_url) echoes back whatever we put in the URL; we put
 * our voice session id there with an HMAC, so only calls we placed are honored.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

function mac(secret: string, reference: string): string {
  return createHmac('sha256', secret).update(`call-ref:${reference}`).digest('base64url');
}

export function signCallReference(secret: string, reference: string): string {
  if (!secret) throw new Error('VOICE_INTERNAL_TOKEN is required to place carrier calls.');
  return `${reference}.${mac(secret, reference)}`;
}

/** The reference inside `signed`, or null when the signature does not match. */
export function verifyCallReference(secret: string, signed: string): string | null {
  if (!secret) return null;
  const dot = signed.lastIndexOf('.');
  if (dot <= 0) return null;
  const reference = signed.slice(0, dot);
  const given = Buffer.from(signed.slice(dot + 1));
  const expected = Buffer.from(mac(secret, reference));
  return given.length === expected.length && timingSafeEqual(given, expected) ? reference : null;
}

/**
 * The phone-check code for check `id`, derived from the server secret so the answer URL carries only the id: a reader
 * of the carrier's or our access logs sees the id, never the code.
 */
export function checkCode(secret: string, id: string): string {
  const n = createHmac('sha256', secret).update(`phone-check-code:${id}`).digest().readUInt32BE(0);
  return String(n % 1_000_000).padStart(6, '0');
}
