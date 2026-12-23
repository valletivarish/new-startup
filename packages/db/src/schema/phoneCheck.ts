/** The phone check and the incoming-call limit (migration 0057). Plain tenant RLS. */

import { index, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { users } from './auth.js';
import { organizations } from './organizations.js';

const tstz = (name: string) => timestamp(name, { withTimezone: true });
const org = () => uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' });

/** One call that reads a code to a company's number; the code is kept only as a keyed hash. */
export const phoneVerifications = pgTable(
  'phone_verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: org(),
    /** Digits, country code first. */
    phone: text('phone').notNull(),
    codeHash: text('code_hash').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    attempts: smallint('attempts').notNull().default(0),
    verifiedAt: tstz('verified_at'),
    closedAt: tstz('closed_at'),
    requestedByUserId: uuid('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('phone_verifications_org_created_idx').on(t.organizationId, t.createdAt),
    index('phone_verifications_phone_created_idx').on(t.phone, t.createdAt),
  ],
);

/** A call let through on a company's line, counted per caller per hour and per company per day. */
export const incomingCallAttempts = pgTable(
  'incoming_call_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: org(),
    callerPhone: text('caller_phone').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('incoming_call_attempts_caller_idx').on(t.organizationId, t.callerPhone, t.createdAt),
    index('incoming_call_attempts_org_idx').on(t.organizationId, t.createdAt),
  ],
);
