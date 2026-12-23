/**
 * A link to one call recording that works for a few minutes without signing in, so a person's export can carry
 * it. It names the workspace and the call and expires; nothing else can be reached with it. Signed with the
 * server secret (HMAC), so it cannot be made up or lengthened.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const RECORDING_LINK_MINUTES = 15;

const mac = (secret: string, organizationId: string, voiceSessionId: string, exp: number) =>
  createHmac('sha256', secret).update(`recording.${organizationId}.${voiceSessionId}.${exp}`).digest('base64url');

export function signRecordingLink(
  secret: string,
  apiUrl: string,
  organizationId: string,
  voiceSessionId: string,
  now: Date = new Date(),
): { url: string; expiresAt: string } {
  const exp = Math.floor(now.getTime() / 1000) + RECORDING_LINK_MINUTES * 60;
  const sig = mac(secret, organizationId, voiceSessionId, exp);
  return {
    url: `${apiUrl.replace(/\/$/, '')}/recordings/${organizationId}/${voiceSessionId}?exp=${exp}&sig=${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyRecordingLink(
  secret: string,
  organizationId: string,
  voiceSessionId: string,
  exp: number,
  sig: string,
  now: Date = new Date(),
): boolean {
  if (!Number.isInteger(exp) || exp * 1000 < now.getTime()) return false;
  const want = Buffer.from(mac(secret, organizationId, voiceSessionId, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
