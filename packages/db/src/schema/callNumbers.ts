/**
 * Calling numbers our team manages, and the typed practice counter (migration 0062).
 * calling_numbers: organization_id is null while a number sits in the shared pool; admin policy for writes,
 * a workspace reads only its own. practice_chat_days: plain tenant RLS.
 */

import { check, date, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { agents } from './agents.js';
import { users } from './auth.js';
import { organizations } from './organizations.js';

export const callingNumbers = pgTable(
  'calling_numbers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Digits only, country code first. */
    number: text('number').notNull().unique(),
    /** plivo | exotel */
    provider: text('provider').notNull(),
    label: text('label').notNull().default(''),
    /** active | released */
    status: text('status').notNull().default('active'),
    organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'set null' }),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    /** Set when its answer rate fell too low: it is no longer picked for calls (migration 0065). */
    restedAt: timestamp('rested_at', { withTimezone: true }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('calling_numbers_released_unassigned', sql`${t.status} = 'active' or (${t.organizationId} is null and ${t.agentId} is null)`),
  ],
);

export const practiceChatDays = pgTable(
  'practice_chat_days',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    replies: integer('replies').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.day] })],
);

/** The practice-setup switches T1, T4, T7, T9 (migration 0065): one row per workspace and switch; each turns itself off. */
export const practiceSwitches = pgTable(
  'practice_switches',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** T1 | T4 | T7 | T9 */
    switch: text('switch').notNull(),
    value: jsonb('value').$type<Record<string, unknown>>().notNull().default({}),
    setByUserId: uuid('set_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.switch] })],
);
