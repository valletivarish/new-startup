/** What people marked on calls, spreadsheets being prepared, and changes to a contact kept nowhere else (migration 0064). */

import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { users } from './auth.js';
import { contacts } from './contacts.js';
import { organizations } from './organizations.js';
import { voiceSessions } from './voice.js';

const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });
const by = (name: string) => uuid(name).references(() => users.id, { onDelete: 'set null' });
const at = (name: string) => timestamp(name, { withTimezone: true });

/** A mark on a call. The call's own result never changes here. */
export const callReviews = pgTable(
  'call_reviews',
  {
    voiceSessionId: uuid('voice_session_id')
      .primaryKey()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    organizationId: orgId(),
    flagged: boolean('flagged').notNull().default(false),
    note: text('note'),
    assigneeUserId: by('assignee_user_id'),
    reviewedAt: at('reviewed_at'),
    reviewedByUserId: by('reviewed_by_user_id'),
    updatedByUserId: by('updated_by_user_id'),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [index('call_reviews_org_idx').on(t.organizationId, t.flagged, t.assigneeUserId)],
);

/** The file is in object storage under `object_key` and goes after 24 hours. */
export const dataExports = pgTable(
  'data_exports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    /** contacts | calls | campaign */
    kind: text('kind').notNull(),
    /** preparing | ready | failed */
    status: text('status').notNull().default('preparing'),
    request: jsonb('request').$type<Record<string, unknown>>().notNull().default({}),
    fileName: text('file_name').notNull(),
    rows: integer('rows'),
    objectKey: text('object_key'),
    createdByUserId: by('created_by_user_id'),
    createdAt: at('created_at').notNull().defaultNow(),
    expiresAt: at('expires_at').notNull(),
  },
  (t) => [
    index('data_exports_org_created_idx').on(t.organizationId, sql`${t.createdAt} desc`),
    index('data_exports_expires_idx').on(t.expiresAt),
  ],
);

/** Append-only. */
export const contactEvents = pgTable(
  'contact_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    at: at('at').notNull().defaultNow(),
    actorUserId: by('actor_user_id'),
    /** do_not_call_removed */
    event: text('event').notNull(),
  },
  (t) => [index('contact_events_contact_idx').on(t.organizationId, t.contactId, t.at)],
);
