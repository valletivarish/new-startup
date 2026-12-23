/**
 * The Contacts search (G7, G8): one filter shape for the list, a saved view and a bulk action on "everything
 * matching". Every part starts from an index (name, email and number by trigram, tags, own fields, the
 * do-not-call list's number key, the latest-call index) and the filters combine: all must match.
 */

import { z } from 'zod';
import { sql } from '@platform/db';

import { ApiError } from '../errors.js';
import { searchText } from '../validate.js';
import { toTag, type FieldDef } from './contact-values.js';

export const ContactFilter = z
  .object({
    q: searchText().optional(),
    tag: z.string().trim().min(1).max(60).optional(),
    listId: z.string().uuid().optional(),
    /** Own fields: the field's key and the value it must have. */
    fields: z.record(z.string().max(40), z.string().max(500)).optional(),
    /** The code of the person's latest call. */
    outcome: z.string().trim().min(1).max(64).optional(),
    /** Service consent: given, taken back, or none recorded. */
    consent: z.enum(['given', 'withdrawn', 'none']).optional(),
    blocked: z.boolean().optional(),
  })
  .strict();
export type ContactFilter = z.infer<typeof ContactFilter>;

const flag = (v: string | undefined): boolean | undefined =>
  v === undefined ? undefined : ['1', 'true', 'yes'].includes(v.toLowerCase()) ? true : ['0', 'false', 'no'].includes(v.toLowerCase()) ? false : undefined;

/** The query string of GET /contacts: `field.<key>=value` becomes an own-field filter. */
export function filterFromQuery(query: Record<string, unknown>): ContactFilter {
  const fields: Record<string, string> = {};
  for (const [name, value] of Object.entries(query)) {
    if (name.startsWith('field.') && typeof value === 'string') fields[name.slice(6)] = value;
  }
  const str = (k: string) => (typeof query[k] === 'string' && query[k] !== '' ? (query[k] as string) : undefined);
  const parsed = ContactFilter.safeParse({
    q: str('q'),
    tag: str('tag'),
    listId: str('listId'),
    fields: Object.keys(fields).length ? fields : undefined,
    outcome: str('outcome'),
    consent: str('consent'),
    blocked: flag(str('blocked')),
  });
  if (!parsed.success) {
    throw ApiError.validation(parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'filter', message: i.message })));
  }
  return parsed.data;
}

const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

export interface FilterContext {
  organizationId: string;
  /** Can the caller see and search phone numbers and emails (candidates.read_pii)? */
  canSearchPhone: boolean;
  fieldDefs: ReadonlyMap<string, FieldDef>;
}

/** The part of a query after `from contacts c`, for the company's rows only. */
export function contactWhere(f: ContactFilter, ctx: FilterContext) {
  const org = ctx.organizationId;
  const parts = [sql`c.organization_id = ${org}`];

  if (f.q) {
    // A leading 0 or 00 is how a number is dialled, not part of it: contacts store +91…
    const digits = f.q.replace(/\D/g, '').replace(/^0+/, '');
    const byPhone = ctx.canSearchPhone && digits.length >= 3 ? sql` or c.phone like ${like(digits)}` : sql``;
    // Email is hidden from the same roles as the number, so it is not searchable by them either.
    const byEmail = ctx.canSearchPhone ? sql` or c.email ilike ${like(f.q)}` : sql``;
    parts.push(sql`(c.name ilike ${like(f.q)}${byEmail}${byPhone})`);
  }
  if (f.tag) {
    const tag = toTag(f.tag);
    if (typeof tag !== 'string') throw ApiError.validation([{ field: 'tag', message: tag.error }]);
    parts.push(sql`c.tags @> array[${tag}::text]`);
  }
  if (f.listId) {
    parts.push(sql`exists (select 1 from contact_list_members m where m.list_id = ${f.listId} and m.contact_id = c.id and m.organization_id = ${org})`);
  }
  for (const [key, raw] of Object.entries(f.fields ?? {})) {
    const def = ctx.fieldDefs.get(key);
    if (!def) throw ApiError.validation([{ field: `field.${key}`, message: `There is no field called “${key}”.` }]);
    const value = def.type === 'number' ? Number(raw) : def.type === 'boolean' ? ['yes', 'true', '1'].includes(raw.toLowerCase()) : raw;
    if (typeof value === 'number' && !Number.isFinite(value)) throw ApiError.validation([{ field: `field.${key}`, message: `${def.label} should be a number.` }]);
    parts.push(sql`c.fields @> ${JSON.stringify({ [key]: value })}::jsonb`);
  }
  if (f.outcome) {
    parts.push(sql`(select v.outcome from voice_sessions v where v.contact_id = c.id and v.organization_id = ${org} order by v.started_at desc limit 1) = ${f.outcome}`);
  }
  if (f.consent) {
    const latest = sql`(select cc.granted from contact_consents cc where cc.organization_id = ${org} and cc.contact_id = c.id and cc.purpose = 'service' order by cc.created_at desc, cc.id desc limit 1)`;
    parts.push(f.consent === 'given' ? sql`${latest} is true` : f.consent === 'withdrawn' ? sql`${latest} is false` : sql`${latest} is null`);
  }
  if (f.blocked !== undefined) {
    const blocked = sql`exists (select 1 from suppressions s where s.organization_id = ${org} and s.phone = c.phone)`;
    parts.push(f.blocked ? blocked : sql`not ${blocked}`);
  }
  return sql.join(parts, sql` and `);
}
