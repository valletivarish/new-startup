/**
 * Client integrations (migration 0032; publishable keys 0038): API keys, idempotency, call requests,
 * per-company limits, outbound webhooks and candidate links.
 * Plain tenant RLS; api_keys and candidate_links also have hash-lookup
 * policies reached through resolve_api_key() / resolve_candidate_link().
 */

import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { organizations } from './organizations.js';
import { agents } from './agents.js';
import { users } from './auth.js';
import { contacts } from './contacts.js';
import { jobs, candidates } from './hiring.js';
import { voiceSessions } from './voice.js';

const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });
const tstz = (name: string) => timestamp(name, { withTimezone: true });

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    mode: text('mode').notNull(),
    scopes: text('scopes').array().notNull(),
    lastUsedAt: tstz('last_used_at'),
    revokedAt: tstz('revoked_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    // Migration 0038: publishable (careers-page) keys belong to one job.
    kind: text('kind').notNull().default('secret'),
    jobId: uuid('job_id').references(() => jobs.id, { onDelete: 'cascade' }),
    allowedOrigins: text('allowed_origins').array().notNull().default(sql`'{}'`),
    publicKey: text('public_key').unique(),
  },
  (t) => [
    check('api_keys_mode_check', sql`${t.mode} in ('live', 'test')`),
    check('api_keys_kind_check', sql`${t.kind} in ('secret', 'publishable')`),
    check(
      'api_keys_publishable_check',
      sql`(${t.kind} = 'publishable') = (${t.jobId} is not null) and (${t.kind} = 'publishable') = (${t.publicKey} is not null)`,
    ),
    index('api_keys_org_idx').on(t.organizationId, t.createdAt),
    index('api_keys_job_idx').on(t.organizationId, t.jobId).where(sql`${t.jobId} is not null`),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    organizationId: orgId(),
    key: text('key').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    status: integer('status').notNull(),
    body: jsonb('body'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.key, t.method, t.path] }),
    index('idempotency_keys_created_idx').on(t.createdAt),
  ],
);

export const callRequests = pgTable(
  'call_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    /** A recruitment call has a job and a candidate; any other call an agent and a contact (0054, checked in SQL). */
    jobId: uuid('job_id').references(() => jobs.id, { onDelete: 'cascade' }),
    candidateId: uuid('candidate_id').references(() => candidates.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
    /** service | promotional */
    purpose: text('purpose').notNull().default('service'),
    source: text('source').notNull(),
    status: text('status').notNull().default('queued'),
    reason: text('reason'),
    notBefore: tstz('not_before'),
    voiceSessionId: uuid('voice_session_id').references(() => voiceSessions.id, {
      onDelete: 'set null',
    }),
    isTest: boolean('is_test').notNull().default(false),
    createdByKeyId: uuid('created_by_key_id').references(() => apiKeys.id, {
      onDelete: 'set null',
    }),
    /** The ended call this one follows up (0053); at most one follow-up per call. */
    followsVoiceSessionId: uuid('follows_voice_session_id').references(() => voiceSessions.id, {
      onDelete: 'set null',
    }),
    /** Why HRVoice is calling again: callback_requested | no_answer | busy | voicemail | network | engine_error. */
    followUpReason: text('follow_up_reason'),
    /** Calls in the chain since a person or an integration last asked for one; 0 = they asked. */
    attempt: smallint('attempt').notNull().default(0),
    /** Dials the carrier certainly did not take (rate limited, never sent); 3 and the request fails (0057). */
    dialTries: smallint('dial_tries').notNull().default(0),
    /** When a queue job was created for it; null for a follow-up days ahead until its job is made. */
    queuedAt: tstz('queued_at'),
    /** The campaign and the person in it this call is for (0063; FKs in SQL, set null). */
    campaignId: uuid('campaign_id'),
    campaignPersonId: uuid('campaign_person_id'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'call_requests_source_check',
      sql`${t.source} in ('api', 'dashboard', 'link', 'zoho', 'embed', 'follow_up', 'campaign')`,
    ),
    check(
      'call_requests_status_check',
      sql`${t.status} in ('queued', 'scheduled', 'placing', 'placed', 'skipped', 'failed', 'cancelled')`,
    ),
    check(
      'call_requests_follow_up_reason_check',
      sql`${t.followUpReason} is null or ${t.followUpReason} in ('callback_requested', 'no_answer', 'busy', 'voicemail', 'network', 'engine_error')`,
    ),
    uniqueIndex('call_requests_one_follow_up_idx')
      .on(t.followsVoiceSessionId)
      .where(sql`${t.followsVoiceSessionId} is not null`),
    uniqueIndex('call_requests_campaign_person_live_idx')
      .on(t.campaignPersonId)
      .where(sql`${t.campaignPersonId} is not null and ${t.status} in ('queued', 'scheduled', 'placing')`),
    index('call_requests_org_status_idx').on(t.organizationId, t.status, t.notBefore),
    index('call_requests_org_candidate_idx').on(t.organizationId, t.candidateId),
  ],
);

export const orgCallLimits = pgTable('org_call_limits', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  callsPerDay: integer('calls_per_day').notNull().default(50),
  maxConcurrent: integer('max_concurrent').notNull().default(3),
  monthlyCap: integer('monthly_cap'),
  pricePerScreenInr: numeric('price_per_screen_inr', { precision: 10, scale: 2 }),
  /** Longest hiring call in seconds (0051); null = 480. */
  maxCallSeconds: integer('max_call_seconds'),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    url: text('url').notNull(),
    secret: text('secret').notNull(),
    events: text('events').array().notNull(),
    disabledAt: tstz('disabled_at'),
    /** Set after the fifth failed delivery in a row (migration 0069); nothing is sent while it is set. */
    pausedAt: tstz('paused_at'),
    failedInARow: integer('failed_in_a_row').notNull().default(0),
    /** Made with a practice key (migration 0069); it gets only practice events. */
    isTest: boolean('is_test').notNull().default(false),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('webhook_endpoints_org_idx').on(t.organizationId)],
);

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    nextAttemptAt: tstz('next_attempt_at').notNull().defaultNow(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    deliveredAt: tstz('delivered_at'),
    /** One delivery of a thing per endpoint (migration 0069). */
    onceKey: text('once_key'),
  },
  (t) => [
    check(
      'webhook_deliveries_status_check',
      sql`${t.status} in ('pending', 'delivered', 'failed')`,
    ),
    index('webhook_deliveries_due_idx')
      .on(t.organizationId, t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
    index('webhook_deliveries_call_idx').on(
      t.organizationId,
      sql`((${t.payload}->'data'->>'callId'))`,
    ),
  ],
);

export const candidateLinks = pgTable(
  'candidate_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    candidateId: uuid('candidate_id').references(() => candidates.id, {
      onDelete: 'cascade',
    }),
    /** The link creator: acts as the user for the candidate's call. */
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id),
    isTest: boolean('is_test').notNull().default(false),
    /** Optional prefill from the company, shown to the candidate. */
    fullName: text('full_name'),
    email: text('email'),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: tstz('expires_at').notNull(),
    usedAt: tstz('used_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('candidate_links_org_job_idx').on(t.organizationId, t.jobId)],
);
