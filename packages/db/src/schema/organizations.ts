/**
 * Organizations — the tenancy and commercial boundary.
 *
 * RLS status: exempt, per the exhaustive list in
 * `12_ARCHITECTURE_DECISIONS_FINAL.md` A6.
 *
 * NOTE FOR REVIEW: this table is protected by application-layer scoping only.
 * A policy is implementable (`id = current_org_id() OR EXISTS (...membership)`)
 * and would close the gap, but adding it would deviate from an accepted ADR on
 * implementation initiative, which `07_CODING_RULES` §3 forbids. Raised as a
 * recommended follow-up ADR instead — see the Phase 1 completion report.
 */

import {
  integer,
  smallint,
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { citext } from './columns.js';

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: citext('slug').notNull().unique(),
    /** active | suspended */
    status: text('status').notNull().default('active'),
    /** Move Meets-all candidates forward automatically (migration 0035). */
    autoAdvanceMeetsAll: boolean('auto_advance_meets_all').notNull().default(false),
    /** The workspace's one internal hiring agent row, used by every job (migration 0043; the FK to agents is in SQL). */
    engineAgentId: uuid('engine_agent_id'),
    /** One of the voices (0046): the voice new jobs start with; null = the default in apps/api/src/hiring/voice.ts. */
    defaultVoiceId: text('default_voice_id'),
    /** Calling hours, India time: calls go out from start up to end (0047). 0 to 24 is any hour. */
    callingStartHour: smallint('calling_start_hour').notNull().default(9),
    callingEndHour: smallint('calling_end_hour').notNull().default(20),
    /** How many more times HRVoice rings a person who did not pick up, 0 to 3 (0053). */
    callAgainTimes: smallint('call_again_times').notNull().default(2),
    /** Set by a platform admin: this company places no calls (0054). */
    callsBlockedAt: timestamp('calls_blocked_at', { withTimezone: true }),
    callsBlockedReason: text('calls_blocked_reason'),
    /** The number the company already gives out, forwarded to HRVoice (migration 0049). Digits, country code first. */
    companyPhone: text('company_phone'),
    /** When a call to the number read out the right code (0057). Cleared whenever the number changes. */
    companyPhoneVerifiedAt: timestamp('company_phone_verified_at', { withTimezone: true }),
    /** Days to keep call audio and transcripts after a call; null keeps them until someone deletes them (0058). */
    recordingsKeptDays: integer('recordings_kept_days'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('organizations_status_idx').on(t.status)],
);
