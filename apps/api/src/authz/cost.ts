/**
 * What calls cost (minutes charged, rupees) is Usage's: usage.read or billing.read (BRD 11). A role without either gets null
 * in those places, on every page that shows calls, a campaign or a report, never a zero that reads as "free".
 */
import type { Permission } from '@platform/permissions';

const COST = new Set(['minutesCharged', 'milliMinutes', 'minutesUsed', 'rupees', 'rupeesPerMinute', 'minMinutes', 'maxMinutes', 'minRupees', 'maxRupees', 'minutesLeft']);

export const seesCost = (permissions: { has(p: Permission): boolean }): boolean => permissions.has('usage.read') || permissions.has('billing.read');

export function hideCost<T>(value: T): T {
  if (Array.isArray(value)) return value.map(hideCost) as T;
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, COST.has(k) ? null : hideCost(v)])) as T;
}
