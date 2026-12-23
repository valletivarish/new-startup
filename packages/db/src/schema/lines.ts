/**
 * Number rules, hand-overs and the delivery log (migration 0069). Plain tenant RLS.
 */

import { check, index, integer, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { agents } from './agents.js';
import { callingNumbers } from './callNumbers.js';
import { contactLists } from './contacts.js';
import { organizations } from './organizations.js';
import { voiceSessions } from './voice.js';
import { webhookDeliveries } from './clientIntegrations.js';

const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });

export const numberRules = pgTable(
  'number_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    callingNumberId: uuid('calling_number_id')
      .notNull()
      .references(() => callingNumbers.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    days: smallint('days').array(),
    fromMinute: smallint('from_minute'),
    toMinute: smallint('to_minute'),
    timeZone: text('time_zone'),
    listId: uuid('list_id').references(() => contactLists.id, { onDelete: 'cascade' }),
    /** assistant | person */
    action: text('action').notNull(),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'cascade' }),
    personNumber: text('person_number'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('number_rules_number_idx').on(t.organizationId, t.callingNumberId, t.position)],
);

export const callHandovers = pgTable(
  'call_handovers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    /** straight | introduced */
    mode: text('mode').notNull(),
    toNumber: text('to_number').notNull(),
    /** ringing | connected | busy | no_answer | failed */
    status: text('status').notNull().default('ringing'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    check('call_handovers_status_check', sql`${t.status} in ('ringing', 'connected', 'busy', 'no_answer', 'failed')`),
    index('call_handovers_org_idx').on(t.organizationId, t.startedAt),
  ],
);

export const webhookDeliveryAttempts = pgTable(
  'webhook_delivery_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => webhookDeliveries.id, { onDelete: 'cascade' }),
    attempt: integer('attempt').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    statusCode: integer('status_code'),
    reply: text('reply'),
    error: text('error'),
  },
  (t) => [index('webhook_delivery_attempts_org_idx').on(t.organizationId, t.deliveryId)],
);
