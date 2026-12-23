import { toE164Phone } from '../providers/elevenlabs/phone-e164.js';

const E164 = /^\+[1-9]\d{7,14}$/;

/** E.164 the way contacts store it (migration 0054 checks the same shape), or null. */
export function toCallE164(phone: string | null | undefined): string | null {
  const e164 = phone ? toE164Phone(phone) : null;
  // An Indian number is +91 and ten digits; '+91 0 9000123456' must not slip past an opt-out of the real one (kept equal to normalize_phone_e164).
  if (e164?.startsWith('+91') && e164.length !== 13) return null;
  return e164 && E164.test(e164) ? e164 : null;
}
