/**
 * Campaigns (migration 0063, BRD 03 section H): one assistant calling the people in some lists.
 * A campaign never dials: it adds call_requests, which pass the one gate like every other call.
 */

import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { agents, agentVersions } from './agents.js';
import { users } from './auth.js';
import { callingNumbers } from './callNumbers.js';
import { contactLists, contacts } from './contacts.js';
import { organizations } from './organizations.js';
import { voiceSessions } from './voice.js';

const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });
const by = (name: string) => uuid(name).references(() => users.id, { onDelete: 'set null' });
const at = (name: string) => timestamp(name, { withTimezone: true });

export const campaigns = pgTable(
  'campaigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    name: text('name').notNull(),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    /** The published version every call uses; taken at Start. */
    agentVersionId: uuid('agent_version_id').references(() => agentVersions.id, { onDelete: 'set null' }),
    /** service | promotional */
    purpose: text('purpose').notNull().default('service'),
    /** draft | scheduled | running | paused | finished | cancelled */
    state: text('state').notNull().default('draft'),
    /** Why the system paused it; null when a person did. */
    pauseReason: text('pause_reason'),
    /** Goes up with every change of state or setting; an action must name the one it saw. */
    revision: integer('revision').notNull().default(1),
    changedByUserId: by('changed_by_user_id'),
    changedAt: at('changed_at').notNull().defaultNow(),
    startsAt: at('starts_at'),
    endsAt: at('ends_at'),
    /** 0 Sunday to 6 Saturday. */
    days: smallint('days').array().notNull().default(sql`'{0,1,2,3,4,5,6}'`),
    /** Whole hours, end not included; null: the company's own hours. */
    startHour: smallint('start_hour'),
    endHour: smallint('end_hour'),
    callsAtOnce: smallint('calls_at_once').notNull().default(2),
    callsPerDay: integer('calls_per_day'),
    extraTries: smallint('extra_tries').notNull().default(2),
    budgetMinutes: integer('budget_minutes'),
    details: jsonb('details').$type<Record<string, string>>().notNull().default({}),
    callingNumberId: uuid('calling_number_id').references(() => callingNumbers.id, { onDelete: 'set null' }),
    /** The practice line only: nobody's phone rings. */
    isTest: boolean('is_test').notNull().default(false),
    createdByUserId: by('created_by_user_id'),
    startedByUserId: by('started_by_user_id'),
    startedAt: at('started_at'),
    finishedAt: at('finished_at'),
    lastServedAt: at('last_served_at'),
    systemErrorsInRow: smallint('system_errors_in_row').notNull().default(0),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('campaigns_org_created_idx').on(t.organizationId, sql`${t.createdAt} desc`, sql`${t.id} desc`),
    index('campaigns_working_idx').on(t.state, t.startsAt).where(sql`${t.state} in ('scheduled', 'running')`),
    check('campaigns_hours_check', sql`(${t.startHour} is null) = (${t.endHour} is null) and (${t.startHour} is null or ${t.startHour} < ${t.endHour})`),
    check('campaigns_dates_check', sql`${t.endsAt} is null or ${t.startsAt} is null or ${t.endsAt} > ${t.startsAt}`),
  ],
);

export const campaignLists = pgTable(
  'campaign_lists',
  {
    organizationId: orgId(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    listId: uuid('list_id')
      .notNull()
      .references(() => contactLists.id, { onDelete: 'cascade' }),
    leaveOut: boolean('leave_out').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.listId] }), index('campaign_lists_list_idx').on(t.listId)],
);

export const campaignPeople = pgTable(
  'campaign_people',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    /** Null once the person was deleted: the row stays so the totals still add up. */
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    position: integer('position').notNull(),
    /** waiting | calling | retry | done | no_connect | skipped */
    state: text('state').notNull().default('waiting'),
    reason: text('reason'),
    tries: smallint('tries').notNull().default(0),
    /** Extra tries given by hand with Retry. */
    extra: smallint('extra').notNull().default(0),
    callbacks: smallint('callbacks').notNull().default(0),
    nextAt: at('next_at'),
    lastVoiceSessionId: uuid('last_voice_session_id').references(() => voiceSessions.id, { onDelete: 'set null' }),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('campaign_people_once_unique').on(t.campaignId, t.contactId),
    index('campaign_people_next_idx').on(t.campaignId, t.state, t.nextAt, t.position),
    index('campaign_people_contact_idx').on(t.organizationId, t.contactId).where(sql`${t.contactId} is not null`),
  ],
);

/** Append-only: the app role cannot change or delete a line. */
export const campaignHistory = pgTable(
  'campaign_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: orgId(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    at: at('at').notNull().defaultNow(),
    actorUserId: by('actor_user_id'),
    bySystem: boolean('by_system').notNull().default(false),
    event: text('event').notNull(),
    field: text('field'),
    oldValue: text('old_value'),
    newValue: text('new_value'),
    reason: text('reason'),
  },
  (t) => [index('campaign_history_campaign_idx').on(t.campaignId, t.at)],
);
