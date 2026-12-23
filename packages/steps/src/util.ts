import type { AnswerType, Cond, Value } from './types.js';

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
const YES = new Set(['yes', 'y', 'yeah', 'yep', 'yup', 'true']);
const NO = new Set(['no', 'n', 'nope', 'false']);

export const isDate = (s: string): boolean => {
  if (!DATE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/** Spaces and case do not matter when comparing words. */
export const norm = (v: unknown): string => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)).replace(/\s+/g, '').toLowerCase();
export const str = (v: Value): string => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));

/** "5", "1,499" and "12,34,567" are numbers; anything else ("1,4,9,9", "1 0") is NaN. */
export function num(v: unknown): number {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  // More than 15 digits cannot be kept exactly, and would be read out as "1.2e+23".
  return /^-?(\d+|\d{1,3}(,\d{2,3})+)(\.\d+)?$/.test(s) && s.replace(/\D/g, '').length <= 15 ? Number(s.replace(/,/g, '')) : NaN;
}

/** The value in the answer type's form, or undefined when it does not fit. */
export function validate(t: AnswerType | undefined, raw: unknown): Value | undefined {
  switch (t?.type ?? 'text') {
    case 'number': {
      const n = num(raw), a = t as { min?: number; max?: number };
      return Number.isFinite(n) && (a.min === undefined || n >= a.min) && (a.max === undefined || n <= a.max) ? n : undefined;
    }
    case 'yes_no': {
      if (typeof raw === 'boolean') return raw;
      const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      return YES.has(s) ? true : NO.has(s) ? false : undefined;
    }
    case 'date':
      return typeof raw === 'string' && isDate(raw.trim()) ? raw.trim() : undefined;
    case 'choice': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
      return (t as { options: string[] }).options.find((o) => norm(o) === norm(raw));
    }
    default: {
      if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
      const s = String(raw).replace(/\{\{|\}\}/g, '').trim(); // braces in an answer would be read out, or filled, later
      return s && s.length <= ((t as { max_chars?: number } | undefined)?.max_chars ?? 300) ? s : undefined;
    }
  }
}

export const spoken = (iso: string, locale: string): string => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  const fmt = (l: string) => new Intl.DateTimeFormat(l, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).formatToParts(at);
  let parts;
  try { parts = fmt(locale); } catch { parts = fmt('en-IN'); }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('weekday')} ${get('day')} ${get('month')}`;
};

export interface Clock { minutes: number; day: string }
export function clock(now: Date, timeZone: string): Clock {
  const parts = (tz: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(now);
  let p;
  try { p = parts(timeZone); } catch { p = parts('UTC'); }
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { minutes: Number(get('hour')) * 60 + Number(get('minute')), day: get('weekday').toLowerCase().slice(0, 3) };
}

/** 'mon' for "Monday" or "mon"; '' for anything that is not a day. */
export const weekday = (v: unknown): string => {
  const d = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].find((n) => d === n || d === n.slice(0, 3))?.slice(0, 3) ?? '';
};

export const hm = (v: unknown): number => {
  const m = typeof v === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(v.trim()) : null;
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

const cmp = (a: unknown, b: unknown): number | null => {
  const x = num(a), y = num(b);
  if (!isNaN(x) && !isNaN(y)) return x - y;
  return typeof a === 'string' && typeof b === 'string' && DATE.test(a) && DATE.test(b) ? (a < b ? -1 : a > b ? 1 : 0) : null;
};

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

/** True when the rule's condition holds. A missing detail counts as empty. */
export function holds(c: Cond, look: (key: string) => string | undefined, ck: Clock): boolean {
  const v = (c as { value?: unknown }).value;
  if ('time' in c) {
    const [a, b] = list(v).map(hm) as [number, number];
    if (c.op === 'before') return ck.minutes < hm(v);
    if (c.op === 'after') return ck.minutes > hm(v);
    if (c.op === 'between') return a <= b ? ck.minutes >= a && ck.minutes <= b : ck.minutes >= a || ck.minutes <= b;
    return list(v).some((d) => weekday(d) === ck.day);
  }
  const raw = (look(c.detail) ?? '').trim();
  if (c.op === 'is_empty') return raw === '';
  if (c.op === 'not_empty') return raw !== '';
  const eq = (x: unknown) => norm(raw) === norm(x);
  switch (c.op) {
    case 'is': return raw !== '' && eq(v);
    case 'is_not': return !(raw !== '' && eq(v));
    case 'one_of': return raw !== '' && list(v).some(eq);
    case 'more_than': return raw !== '' && (cmp(raw, v) ?? NaN) > 0;
    case 'less_than': return raw !== '' && (cmp(raw, v) ?? NaN) < 0;
    default: {
      const [lo, hi] = list(v);
      return raw !== '' && (cmp(raw, lo) ?? NaN) >= 0 && (cmp(raw, hi) ?? NaN) <= 0;
    }
  }
}

export const describe = (c: Cond): string => {
  const v = (c as { value?: unknown }).value;
  const val = v === undefined ? '' : ' ' + list(v).join(', ');
  return `${'time' in c ? 'the time now' : c.detail} ${c.op.replace('_', ' ')}${val}`;
};
