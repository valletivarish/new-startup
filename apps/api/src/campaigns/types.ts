/**
 * What the campaign files say to each other (docs/platform/build-r3.md, "What the four server builders call of each other").
 * Types, the row reader and the two lists every other file reads: which states exist and which settings and buttons each allows.
 */

import { sql, type withTenantContext } from '@platform/db';

import type { CallPurpose } from '../contacts/types.js';

export type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export const STATES = ['draft', 'scheduled', 'running', 'paused', 'finished', 'cancelled'] as const;
export type CampaignState = (typeof STATES)[number];

/** Why the system paused it (migration 0063). A pause by a person has none. */
export const PAUSE_REASONS = [
  'out_of_minutes',
  'budget_reached',
  'assistant_unavailable',
  'workspace_suspended',
  'line_disconnected',
  'system_errors',
  'checks_failed',
] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];

/** Who changes something: a person, or the system (the runner, the scheduled start). */
export type By = { userId: string } | 'system';

/** The campaign as the server holds it. */
export interface CampaignRow {
  id: string;
  organizationId: string;
  name: string;
  agentId: string | null;
  /** The version every call uses; taken at Start. */
  agentVersionId: string | null;
  purpose: CallPurpose;
  state: CampaignState;
  pauseReason: PauseReason | null;
  revision: number;
  changedByUserId: string | null;
  changedAt: Date;
  startsAt: Date | null;
  endsAt: Date | null;
  /** 0 Sunday to 6 Saturday. */
  days: number[];
  startHour: number | null;
  endHour: number | null;
  callsAtOnce: number;
  callsPerDay: number | null;
  extraTries: number;
  budgetMinutes: number | null;
  details: Record<string, string>;
  callingNumberId: string | null;
  /** The practice line only: nobody's phone rings. */
  isTest: boolean;
  createdByUserId: string | null;
  startedByUserId: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  lastServedAt: Date | null;
  systemErrorsInRow: number;
  createdAt: Date;
}

/** A timestamp as the driver hands it over: a Date, or text. */
export function dateOf(v: unknown): Date | null {
  if (v == null) return null;
  return v instanceof Date ? v : new Date(String(v));
}

export type Raw = Record<string, unknown>;

export const toRow = (r: Raw): CampaignRow => ({
  id: r['id'] as string,
  organizationId: r['organization_id'] as string,
  name: r['name'] as string,
  agentId: (r['agent_id'] as string | null) ?? null,
  agentVersionId: (r['agent_version_id'] as string | null) ?? null,
  purpose: r['purpose'] as CallPurpose,
  state: r['state'] as CampaignState,
  pauseReason: (r['pause_reason'] as PauseReason | null) ?? null,
  revision: Number(r['revision']),
  changedByUserId: (r['changed_by_user_id'] as string | null) ?? null,
  changedAt: dateOf(r['changed_at'])!,
  startsAt: dateOf(r['starts_at']),
  endsAt: dateOf(r['ends_at']),
  days: ((r['days'] as unknown[]) ?? []).map(Number),
  startHour: r['start_hour'] == null ? null : Number(r['start_hour']),
  endHour: r['end_hour'] == null ? null : Number(r['end_hour']),
  callsAtOnce: Number(r['calls_at_once']),
  callsPerDay: r['calls_per_day'] == null ? null : Number(r['calls_per_day']),
  extraTries: Number(r['extra_tries']),
  budgetMinutes: r['budget_minutes'] == null ? null : Number(r['budget_minutes']),
  details: (r['details'] as Record<string, string>) ?? {},
  callingNumberId: (r['calling_number_id'] as string | null) ?? null,
  isTest: Boolean(r['is_test']),
  createdByUserId: (r['created_by_user_id'] as string | null) ?? null,
  startedByUserId: (r['started_by_user_id'] as string | null) ?? null,
  startedAt: dateOf(r['started_at']),
  finishedAt: dateOf(r['finished_at']),
  lastServedAt: dateOf(r['last_served_at']),
  systemErrorsInRow: Number(r['system_errors_in_row']),
  createdAt: dateOf(r['created_at'])!,
});

/** Timestamps as text so the driver never guesses; dateOf reads them. */
export const CAMPAIGN_COLUMNS = sql`id, organization_id, name, agent_id, agent_version_id, purpose, state, pause_reason, revision,
  changed_by_user_id, changed_at::text as changed_at, starts_at::text as starts_at, ends_at::text as ends_at, days, start_hour, end_hour,
  calls_at_once, calls_per_day, extra_tries, budget_minutes, details, calling_number_id, is_test, created_by_user_id,
  started_by_user_id, started_at::text as started_at, finished_at::text as finished_at, last_served_at::text as last_served_at,
  system_errors_in_row, created_at::text as created_at`;

/** One campaign of this workspace; `lock` holds the row until the transaction ends. Null when it is not theirs. */
export async function loadCampaign(tx: Tx, organizationId: string, id: string, lock = false): Promise<CampaignRow | null> {
  const rows = await tx.execute<Raw>(sql`
    select ${CAMPAIGN_COLUMNS} from campaigns
    where id = ${id} and organization_id = ${organizationId} ${lock ? sql`for update` : sql``}
  `);
  return rows[0] ? toRow(rows[0]) : null;
}

/** The six counts of a campaign's people; they add up to `people`. */
export interface PeopleCounts {
  people: number;
  waiting: number;
  calling: number;
  retry: number;
  done: number;
  noConnect: number;
  skipped: number;
}

/** Settings a person may change, by the state the campaign is in (BRD 03 section 4.3). */
export const SETTINGS = [
  'name', 'agentId', 'listIds', 'leaveOutListIds', 'details', 'startsAt', 'endsAt', 'days', 'startHour', 'endHour',
  'callsAtOnce', 'callsPerDay', 'extraTries', 'budgetMinutes', 'callingNumberId',
] as const;
export type Setting = (typeof SETTINGS)[number];

/** The buttons, by name; the screens show exactly the ones the server lists. */
export const ACTIONS = [
  'preview', 'start', 'schedule', 'unschedule', 'pause', 'resume', 'cancel', 'retry', 'duplicate', 'delete', 'download', 'useLatestVersion', 'edit',
] as const;
export type Action = (typeof ACTIONS)[number];

/** An answer of the gate, or of a campaign rule, that leaves a person out or makes them wait. */
export type ReasonCode = string;
