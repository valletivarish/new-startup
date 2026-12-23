/**
 * A phone number as HRVoice stores and compares it: digits only, country code first.
 * Indian forms are filled in: 98765 43210 and 080 4123 4567 become 919876543210 and 918041234567.
 * Null when the input is not a phone number.
 */
export function phoneDigits(input: string): string | null {
  let d = input.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = `91${d.slice(1)}`;
  else if (d.length === 10) d = `91${d}`;
  return /^[1-9]\d{7,14}$/.test(d) ? d : null;
}

/** An Indian number the phone check may ring: digits starting 91, then ten. Null for anything else. */
export function indianPhoneDigits(input: string): string | null {
  const d = phoneDigits(input);
  return d && /^91[0-9]{10}$/.test(d) ? d : null;
}
