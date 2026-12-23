/**
 * What may be saved on a person and how a typed or uploaded value is read (G3, G5, G7). One place, used by
 * the Add form, the API and the spreadsheet import, so a value means the same everywhere.
 */

import { SCREENING_LANGUAGES } from '../hiring/jobs.service.js';
import { normalizeContactPhone, type ContactPhone } from './contact-phone.js';

export type FieldType = 'text' | 'number' | 'date' | 'boolean' | 'choice';
export const FIELD_TYPES: readonly FieldType[] = ['text', 'number', 'date', 'boolean', 'choice'];

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  options: string[];
}

/** Words a call already fills in itself (ruling 1): a company field may not take their place. */
export const RESERVED_FIELD_KEYS: ReadonlySet<string> = new Set([
  'name', 'first_name', 'company', 'phone', 'email', 'language', 'time_zone', 'tags', 'id',
]);

export const MAX_TAG_LENGTH = 40;
export const MAX_TAGS = 50;
const TEXT_MAX = 500;

/** A NUL cannot be stored in Postgres text or jsonb. */
// eslint-disable-next-line no-control-regex
export const clean = (value: string): string => value.replace(/\u0000/g, '').trim();

const LANGUAGE_NAMES: Record<string, string> = {
  english: 'en', hindi: 'hi', bengali: 'bn', bangla: 'bn', marathi: 'mr', telugu: 'te', tamil: 'ta',
  gujarati: 'gu', urdu: 'ur', kannada: 'kn', malayalam: 'ml', punjabi: 'pa',
};

/** 'hi', 'Hindi' and 'hi-IN' all give 'hi'; null when we do not speak it. */
export function toLanguage(raw: string): string | null {
  const text = clean(raw).toLowerCase();
  const code = LANGUAGE_NAMES[text] ?? text.split(/[-_]/)[0]!;
  return (SCREENING_LANGUAGES as readonly string[]).includes(code) ? code : null;
}

export function isTimeZone(raw: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: raw });
    return /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/.test(raw);
  } catch {
    return false;
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 'Hot' and ' hot ' are the same tag. A string with a problem comes back as { error }. */
export function toTag(raw: string): string | { error: string } {
  const tag = clean(raw).toLowerCase().replace(/\s+/g, ' ');
  if (!tag) return { error: 'A tag can’t be empty.' };
  if (tag.length > MAX_TAG_LENGTH) return { error: `A tag can have at most ${MAX_TAG_LENGTH} characters.` };
  if (/[,;|]/.test(tag)) return { error: 'A tag can’t contain commas, semicolons or bars.' };
  return tag;
}

/** One value of an own field, read by its type. */
export function toFieldValue(def: FieldDef, raw: unknown): { value: unknown } | { error: string } {
  const bad = (what: string) => ({ error: `${def.label} should be ${what}.` });
  if (def.type === 'boolean' && typeof raw === 'boolean') return { value: raw };
  if (def.type === 'number' && typeof raw === 'number') return Number.isFinite(raw) ? { value: raw } : bad('a number');
  if (typeof raw !== 'string') return def.type === 'text' && typeof raw === 'number' ? { value: String(raw) } : bad(
    def.type === 'number' ? 'a number' : def.type === 'boolean' ? 'yes or no' : def.type === 'date' ? 'a date' : def.type === 'choice' ? `one of: ${def.options.join(', ')}` : 'text');
  const text = clean(raw);
  switch (def.type) {
    case 'text':
      return text.length > TEXT_MAX ? { error: `${def.label} can have at most ${TEXT_MAX} characters.` } : { value: text };
    case 'number': {
      const n = Number(text.replace(/,/g, ''));
      return text && Number.isFinite(n) ? { value: n } : bad('a number');
    }
    case 'boolean': {
      const v = text.toLowerCase();
      if (['yes', 'y', 'true', '1'].includes(v)) return { value: true };
      if (['no', 'n', 'false', '0'].includes(v)) return { value: false };
      return bad('yes or no');
    }
    case 'date': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text) ?? /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
      if (!m) return bad('a date, like 2026-12-31');
      const [y, mo, d] = m[1]!.length === 4 ? [m[1]!, m[2]!, m[3]!] : [m[3]!, m[2]!, m[1]!];
      const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
      const ok = date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(mo) - 1 && date.getUTCDate() === Number(d);
      return ok ? { value: date.toISOString().slice(0, 10) } : bad('a real date');
    }
    case 'choice': {
      const option = def.options.find((o) => o.toLowerCase() === text.toLowerCase());
      return option ? { value: option } : bad(`one of: ${def.options.join(', ')}`);
    }
  }
}

/** What a row or a request says about a person. Empty means "not given": it never erases what is saved. */
export interface RawPerson {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
  language?: unknown;
  timeZone?: unknown;
  tags?: unknown;
  fields?: Record<string, unknown> | undefined;
}

export interface Person {
  name: string;
  phone: ContactPhone | null;
  email: string | null;
  language: string | null;
  timeZone: string | null;
  tags: string[];
  fields: Record<string, unknown>;
}

const text = (v: unknown): string => (typeof v === 'string' ? clean(v) : v == null ? '' : String(v));

/**
 * Reads every value; `problems` lists what is wrong in plain words (an empty value is not a problem here,
 * the caller decides what is required). Values that are wrong are left out of `person`.
 */
export function readPerson(raw: RawPerson, defs: ReadonlyMap<string, FieldDef>): { person: Person; problems: string[] } {
  const problems: string[] = [];
  const name = text(raw.name);
  if (name.length > 200) problems.push('Name can have at most 200 characters.');

  const phoneText = text(raw.phone);
  const phone = phoneText ? normalizeContactPhone(phoneText) : null;
  if (phoneText && !phone) problems.push('Phone number doesn’t look right.');

  const emailText = text(raw.email);
  const email = emailText && EMAIL.test(emailText) && emailText.length <= 320 ? emailText : null;
  if (emailText && !email) problems.push('Email doesn’t look right.');

  const languageText = text(raw.language);
  const language = languageText ? toLanguage(languageText) : null;
  if (languageText && !language) problems.push(`We don’t support the language “${languageText.slice(0, 30)}”.`);

  const zoneText = text(raw.timeZone);
  const timeZone = zoneText && isTimeZone(zoneText) ? zoneText : null;
  if (zoneText && !timeZone) problems.push(`“${zoneText.slice(0, 40)}” isn’t a time zone we know.`);

  const tags: string[] = [];
  for (const t of Array.isArray(raw.tags) ? raw.tags : []) {
    if (typeof t !== 'string') continue;
    const tag = toTag(t);
    if (typeof tag === 'string') {
      if (!tags.includes(tag)) tags.push(tag);
    } else problems.push(tag.error);
  }
  if (tags.length > MAX_TAGS) problems.push(`A person can have at most ${MAX_TAGS} tags.`);

  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw.fields ?? {})) {
    const def = defs.get(key);
    if (!def) {
      problems.push(`There is no field called “${key.slice(0, 40)}”.`);
      continue;
    }
    if (value === null || value === undefined || (typeof value === 'string' && clean(value) === '')) continue;
    const read = toFieldValue(def, value);
    if ('error' in read) problems.push(read.error);
    else fields[key] = read.value;
  }
  return { person: { name: name.slice(0, 200), phone, email, language, timeZone, tags, fields }, problems };
}
