import type { OrgLimits } from '../costs-api';

export type LimitsDraft = Record<keyof OrgLimits, string>;

export const draftOf = (l: OrgLimits): LimitsDraft => ({
  callsPerDay: String(l.callsPerDay),
  maxConcurrent: String(l.maxConcurrent),
  monthlyCap: l.monthlyCap === null ? '' : String(l.monthlyCap),
  maxCallMinutes: l.maxCallMinutes === null ? '' : String(l.maxCallMinutes),
});

/** What the form holds as the API wants it, or the first thing wrong, by field. Blank cap means none; blank call length, 8 minutes. */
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
  const maxCallMinutes = d.maxCallMinutes.trim() === '' ? null : Number(d.maxCallMinutes);
  if (maxCallMinutes !== null && !(Number.isFinite(maxCallMinutes) && maxCallMinutes >= 1 && maxCallMinutes <= 30)) {
    return { field: 'maxCallMinutes', error: 'Enter 1 to 30 minutes, or leave it empty for 8.' };
  }
  return { limits: { callsPerDay, maxConcurrent, monthlyCap, maxCallMinutes } };
}
