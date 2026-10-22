import type { OrgLimits } from '../costs-api';

export type LimitsDraft = Record<keyof OrgLimits, string>;

export const draftOf = (l: OrgLimits): LimitsDraft => ({
  callsPerDay: String(l.callsPerDay),
  maxConcurrent: String(l.maxConcurrent),
  monthlyCap: l.monthlyCap === null ? '' : String(l.monthlyCap),
  pricePerScreenInr: l.pricePerScreenInr === null ? '' : String(l.pricePerScreenInr),
});

/** What the form holds as the API wants it, or the first thing wrong, by field. Blank cap or price means none. */
export function limitsFrom(d: LimitsDraft): { limits: OrgLimits } | { error: string; field: keyof OrgLimits } {
  const whole = (v: string, max: number) => {
    const n = Number(v);
    return v.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= max ? n : null;
  };
  const callsPerDay = whole(d.callsPerDay, 1_000_000);
  if (callsPerDay === null) return { field: 'callsPerDay', error: 'Enter a whole number of calls, 0 or more.' };
  const maxConcurrent = whole(d.maxConcurrent, 10_000);
  if (maxConcurrent === null) return { field: 'maxConcurrent', error: 'Enter a whole number of calls, 0 or more.' };
  const monthlyCap = d.monthlyCap.trim() === '' ? null : whole(d.monthlyCap, 100_000_000);
  if (d.monthlyCap.trim() !== '' && monthlyCap === null) {
    return { field: 'monthlyCap', error: 'Enter a whole number, or leave it empty for no cap.' };
  }
  const price = d.pricePerScreenInr.trim() === '' ? null : Number(d.pricePerScreenInr);
  if (price !== null && !(Number.isFinite(price) && price >= 0 && price <= 1_000_000)) {
    return { field: 'pricePerScreenInr', error: 'Enter an amount in rupees, or leave it empty for no price.' };
  }
  return { limits: { callsPerDay, maxConcurrent, monthlyCap, pricePerScreenInr: price } };
}
