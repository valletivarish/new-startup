/** Web actions, the secrets they use, and each run on a call (migration 0066). */

import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { users } from './auth.js';
import { organizations } from './organizations.js';
import { voiceSessions } from './voice.js';

const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });
const by = (name: string) => uuid(name).references(() => users.id, { onDelete: 'set null' });
const at = (name: string) => timestamp(name, { withTimezone: true });

/** `sealed` is secrets/secret-box.ts output, never the value. */
export const workspaceSecrets = pgTable(
  'workspace_secrets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    name: text('name').notNull(),
    /** bearer | header | basic */
    kind: text('kind').notNull(),
    sealed: text('sealed').notNull(),
    createdByUserId: by('created_by_user_id'),
    updatedByUserId: by('updated_by_user_id'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('workspace_secrets_name_unique').on(t.organizationId, sql`lower(${t.name})`)],
);

export const webActions = pgTable(
  'web_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    /** read | write */
    kind: text('kind').notNull().default('read'),
    method: text('method').notNull().default('GET'),
    url: text('url').notNull(),
    inputs: jsonb('inputs').$type<unknown[]>().notNull().default([]),
    /** none | bearer | basic | header */
    accessType: text('access_type').notNull().default('none'),
    accessHeader: text('access_header'),
    secretId: uuid('secret_id'),
    headers: jsonb('headers').$type<unknown[]>().notNull().default([]),
    timeoutSeconds: integer('timeout_seconds').notNull().default(5),
    tries: integer('tries').notNull().default(1),
    retryWrites: boolean('retry_writes').notNull().default(false),
    keepFields: jsonb('keep_fields').$type<string[]>().notNull().default([]),
    failureLine: text('failure_line').notNull().default(''),
    confirmFirst: boolean('confirm_first').notNull().default(false),
    createdByUserId: by('created_by_user_id'),
    updatedByUserId: by('updated_by_user_id'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('web_actions_name_unique').on(t.organizationId, sql`lower(${t.name})`), index('web_actions_secret_idx').on(t.secretId)],
);

export const actionRuns = pgTable(
  'action_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    actionId: uuid('action_id').references(() => webActions.id, { onDelete: 'set null' }),
    actionName: text('action_name').notNull(),
    kind: text('kind').notNull(),
    method: text('method').notNull(),
    host: text('host').notNull(),
    inputs: jsonb('inputs').$type<Record<string, unknown>>().notNull().default({}),
    idempotencyKey: text('idempotency_key').notNull(),
    /** asked | running | done | failed | denied | not_confirmed | too_slow */
    status: text('status').notNull(),
    sent: boolean('sent').notNull().default(false),
    askedAtTurn: integer('asked_at_turn'),
    confirmedAtTurn: integer('confirmed_at_turn'),
    httpStatus: integer('http_status'),
    reason: text('reason'),
    answer: jsonb('answer'),
    startedAt: at('started_at').notNull().defaultNow(),
    finishedAt: at('finished_at'),
    durationMs: integer('duration_ms'),
  },
  (t) => [
    index('action_runs_call_idx').on(t.voiceSessionId, t.idempotencyKey),
    index('action_runs_org_idx').on(t.organizationId, t.actionId, t.startedAt),
  ],
);
