/* Number, date and call-length wording shared by the billing screen and its lists. */

export const inr = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const day = (iso: string | Date) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
export const length = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
/** Why a call used no minutes, in a few words. */
export function freeLabel(reason: string | null): string | null {
  if (!reason) return null;
  if (reason === 'short') return 'Free: 10 seconds or less';
  if (reason === 'voicemail') return 'Free: voicemail';
  if (['no_answer', 'busy', 'network', 'failed'].includes(reason)) return 'Free: not answered';
  return 'Free';
}
