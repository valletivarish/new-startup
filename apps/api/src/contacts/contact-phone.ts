/**
 * A phone number as a person types it into Contacts, a spreadsheet or the API (G3).
 * Any number we can store is saved in E.164; whether we can call it is a separate answer.
 */

export interface ContactPhone {
  e164: string;
  /** Only Indian numbers can be called for now (the gate's country list says the same). */
  callable: boolean;
  /** A number that looks like a landline: saved and callable, with a warning. */
  warning: 'landline' | null;
}

export const NOT_CALLABLE_YET = 'Can’t be called yet: we only call Indian numbers for now.';
export const LANDLINE_WARNING = 'This looks like a landline. It may not be answered.';

/** Null when it is not a phone number at all. */
export function normalizeContactPhone(raw: string | null | undefined): ContactPhone | null {
  const text = (raw ?? '').trim();
  if (!text || text.length > 40 || !/^[+\d\s().-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  const international = text.startsWith('+') || text.startsWith('00');
  const rest = text.startsWith('00') ? digits.slice(2) : digits;

  // India: 98765 43210, 09876 54321 0, 91 98765 43210, +91 ... (a landline starts 2 to 5, a mobile 6 to 9).
  const national = international
    ? rest.startsWith('91') ? rest.slice(2) : null
    : rest.length === 10 ? rest
    : rest.length === 11 && rest.startsWith('0') ? rest.slice(1)
    : rest.length === 12 && rest.startsWith('91') ? rest.slice(2)
    : null;
  if (national !== null) {
    if (!/^[2-9]\d{9}$/.test(national)) return null;
    return { e164: `+91${national}`, callable: true, warning: /^[6-9]/.test(national) ? null : 'landline' };
  }
  if (!international || !/^[1-9]\d{7,14}$/.test(rest)) return null;
  return { e164: `+${rest}`, callable: false, warning: null };
}
