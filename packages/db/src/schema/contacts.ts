/**
 * People a company calls, whatever the subject (ADR-011, migration 0054), and who it must not call.
 * Recruitment keeps `candidates` (one row per job); `candidates.contact_id` points at the person here.
 */

import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { users } from './auth.js';
import { organizations } from './organizations.js';
import { voiceSessions } from './voice.js';

const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const createdBy = () => uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' });

export const contacts = pgTable(
  'contacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    name: text('name').notNull().default(''),
    /** E.164; one contact per number per company. */
    phone: text('phone').notNull(),
    email: text('email'),
    language: text('language'),
    timeZone: text('time_zone'),
    /** The customer's own id for this person. */
    externalId: text('external_id'),
    /** The company's own details for this person, by field key. */
    fields: jsonb('fields').$type<Record<string, unknown>>().notNull().default({}),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    source: text('source').notNull().default('manual'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('contacts_source_check', sql`${t.source} in ('manual', 'csv', 'api', 'recruitment', 'incoming_call')`),
    uniqueIndex('contacts_org_phone_unique').on(t.organizationId, t.phone),
    uniqueIndex('contacts_org_external_unique')
      .on(t.organizationId, t.externalId)
      .where(sql`${t.externalId} is not null`),
    index('contacts_org_created_idx').on(t.organizationId, t.createdAt),
    // Migration 0061: searches by part of a name, email or number, a tag or an own-field value.
    index('contacts_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`),
    index('contacts_email_trgm_idx').using('gin', sql`${t.email} gin_trgm_ops`),
    index('contacts_phone_trgm_idx').using('gin', sql`${t.phone} gin_trgm_ops`),
    index('contacts_tags_idx').using('gin', t.tags),
    index('contacts_fields_idx').using('gin', sql`${t.fields} jsonb_path_ops`),
    index('contacts_org_created_id_idx').on(t.organizationId, sql`${t.createdAt} desc`, sql`${t.id} desc`),
  ],
);

/** Append-only: the latest row for a purpose is the current answer. The app role cannot update it. */
export const contactConsents = pgTable(
  'contact_consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    /** service | promotional */
    purpose: text('purpose').notNull(),
    granted: boolean('granted').notNull(),
    /** contact | customer | import | api | call */
    source: text('source').notNull(),
    /** The words the person agreed to, when we have them. */
    wording: text('wording'),
    createdByUserId: createdBy(),
    createdAt: createdAt(),
  },
  (t) => [index('contact_consents_latest_idx').on(t.organizationId, t.contactId, t.purpose, t.createdAt)],
);

/** Numbers this company must not call. Checked before every dial (integrations/call-gate.ts). */
export const suppressions = pgTable(
  'suppressions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    phone: text('phone').notNull(),
    /** asked_on_call | added_by_team | import | api */
    source: text('source').notNull(),
    voiceSessionId: uuid('voice_session_id').references(() => voiceSessions.id, { onDelete: 'set null' }),
    note: text('note'),
    createdByUserId: createdBy(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('suppressions_org_phone_unique').on(t.organizationId, t.phone),
    index('suppressions_org_created_idx').on(t.organizationId, t.createdAt),
  ],
);

/** Numbers no company may call from our lines. No organization: platform admins write it (is_platform_admin()). */
export const platformBlockedNumbers = pgTable('platform_blocked_numbers', {
  phone: text('phone').primaryKey(),
  reason: text('reason').notNull(),
  createdByUserId: createdBy(),
  createdAt: createdAt(),
});

/** The company's own fields on a person (migration 0061). The key is what `{{key}}` reads in a call. */
export const contactFields = pgTable(
  'contact_fields',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    /** text | number | date | boolean | choice */
    type: text('type').notNull(),
    options: jsonb('options').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('contact_fields_org_key_unique').on(t.organizationId, t.key)],
);

export const contactLists = pgTable(
  'contact_lists',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    name: text('name').notNull(),
    createdByUserId: createdBy(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('contact_lists_org_name_unique').on(t.organizationId, sql`lower(${t.name})`)],
);

export const contactListMembers = pgTable(
  'contact_list_members',
  {
    organizationId: orgId(),
    listId: uuid('list_id')
      .notNull()
      .references(() => contactLists.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.listId, t.contactId] }),
    index('contact_list_members_contact_idx').on(t.organizationId, t.contactId),
  ],
);

/** A saved filter: the same keys as the Contacts search. */
export const contactViews = pgTable(
  'contact_views',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    name: text('name').notNull(),
    filter: jsonb('filter').$type<Record<string, unknown>>().notNull().default({}),
    createdByUserId: createdBy(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('contact_views_org_name_unique').on(t.organizationId, sql`lower(${t.name})`)],
);

/** One uploaded spreadsheet. `raw` is the file's text until the import finishes, then null. */
export const contactImports = pgTable(
  'contact_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    createdByUserId: createdBy(),
    fileName: text('file_name').notNull(),
    delimiter: text('delimiter').notNull(),
    /** uploaded | previewed | running | done | failed */
    status: text('status').notNull().default('uploaded'),
    columns: jsonb('columns').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    mapping: jsonb('mapping').$type<Record<string, string | null>>(),
    totalRows: integer('total_rows').notNull().default(0),
    processedRows: integer('processed_rows').notNull().default(0),
    createdCount: integer('created_count').notNull().default(0),
    updatedCount: integer('updated_count').notNull().default(0),
    skippedCount: integer('skipped_count').notNull().default(0),
    agreed: boolean('agreed'),
    consentPurpose: text('consent_purpose').notNull().default('service'),
    consentWording: text('consent_wording'),
    listId: uuid('list_id').references(() => contactLists.id, { onDelete: 'set null' }),
    raw: text('raw'),
    skipped: jsonb('skipped').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('contact_imports_org_created_idx').on(t.organizationId, t.createdAt)],
);
