/**
 * The states of a campaign and the one function that moves it between them (BRD 03 section 4.3, H6).
 *
 * changeState() locks the row, compares the revision the person saw, applies the table below, raises the revision and writes
 * campaign_history and the activity log, all in the caller's transaction. The Start route, the runner's scheduled start and its
 * pauses all come through here, so a screen, a double press and the system cannot undo each other.
 *
 * Order of the answers, on purpose: "already in that state" first (a double press is harmless, and Cancel is final), then the
 * revision (a stale tab is told who changed it), then whether the move is allowed.
 */

import { sql } from '@platform/db';

import { ApiError } from '../errors.js';
import { reasonLabel } from './labels.js';
import {
  loadCampaign,
  PAUSE_REASONS,
  type Action,
  type By,
  type CampaignRow,
  type CampaignState,
  type PauseReason,
  type Setting,
  type Tx,
} from './types.js';

const ALLOWED: Record<CampaignState, readonly CampaignState[]> = {
  draft: ['scheduled', 'running'],
  scheduled: ['draft', 'running', 'cancelled', 'paused'],
  running: ['paused', 'cancelled', 'finished'],
  paused: ['running', 'cancelled'],
  // Retry moves it back to Running with only the chosen people.
  finished: ['running'],
  cancelled: [],
};

const ALL_SETTINGS: readonly Setting[] = [
  'name', 'agentId', 'listIds', 'leaveOutListIds', 'details', 'startsAt', 'endsAt', 'days', 'startHour', 'endHour',
  'callsAtOnce', 'callsPerDay', 'extraTries', 'budgetMinutes', 'callingNumberId',
];

/** What a person may change in each state (4.3): the server decides, so the screens hold no rules. */
export function editableSettings(state: CampaignState): readonly Setting[] {
  switch (state) {
    case 'draft':
    case 'scheduled':
      return ALL_SETTINGS;
    case 'running':
      return ['name', 'endsAt', 'days', 'startHour', 'endHour', 'callsAtOnce', 'callsPerDay', 'extraTries', 'budgetMinutes'];
    case 'paused':
      return ALL_SETTINGS.filter((s) => s !== 'listIds' && s !== 'leaveOutListIds' && s !== 'startsAt');
    default:
      return [];
  }
}

/** The buttons of each state (4.3), by name. */
export function availableActions(state: CampaignState): readonly Action[] {
  switch (state) {
    case 'draft':
      return ['preview', 'start', 'schedule', 'duplicate', 'delete'];
    case 'scheduled':
      return ['preview', 'start', 'unschedule', 'cancel', 'duplicate'];
    case 'running':
      return ['pause', 'cancel', 'duplicate', 'download'];
    case 'paused':
      return ['resume', 'cancel', 'useLatestVersion', 'duplicate', 'download'];
    case 'finished':
      return ['retry', 'duplicate', 'download'];
    case 'cancelled':
      return ['duplicate', 'download'];
  }
}

/** What the History tab and the activity log call each move. */
function eventOf(from: CampaignState, to: CampaignState): { history: string; audit: string } {
  if (to === 'scheduled') return { history: 'scheduled', audit: 'campaigns.updated' };
  if (to === 'draft') return { history: 'unscheduled', audit: 'campaigns.updated' };
  if (to === 'running') {
    if (from === 'paused') return { history: 'resumed', audit: 'campaigns.resumed' };
    if (from === 'finished') return { history: 'retry_requested', audit: 'campaigns.retry_requested' };
    return { history: 'started', audit: 'campaigns.started' };
  }
  return { history: to === 'paused' ? 'paused' : to === 'cancelled' ? 'cancelled' : 'finished', audit: `campaigns.${to}` };
}

/** Fields the caller may set together with the move, in the same locked step (saved version, practice flag, start time). */
export interface StatePatch {
  agentVersionId?: string | null;
  isTest?: boolean;
  startsAt?: Date | null;
  purpose?: string;
}

export interface ChangeStateArgs {
  organizationId: string;
  campaignId: string;
  to: CampaignState;
  by: By;
  /** The revision the person saw. The system passes none. */
  revision?: number;
  /** A pause reason code (when the system pauses), or free words (the reasons chosen for a Retry). */
  reason?: string;
  /**
   * Runs inside the lock, after the checks of the move and before it is written: Start's checks, count and copy of the people.
   * Throwing leaves everything as it was. May return fields to save with the move.
   */
  before?: (campaign: CampaignRow) => Promise<Pick<StatePatch, 'agentVersionId' | 'isTest' | 'startsAt' | 'purpose'> | void>;
}

export type ChangeStateResult = { already: true; campaign: CampaignRow } | { already?: false; campaign: CampaignRow };

/** "Changed by Asha, reload": the answer to a stale revision. */
async function staleRevision(tx: Tx, current: CampaignRow): Promise<ApiError> {
  let changedByName: string | null = null;
  if (current.changedByUserId) {
    const rows = await tx.execute<{ name: string }>(sql`select name from users where id = ${current.changedByUserId}`);
    changedByName = rows[0]?.name ?? null;
  }
  return new ApiError(
    'stale_revision',
    `Changed by ${changedByName ?? 'the system'}, reload.`,
    undefined,
    { changedByName: changedByName ?? 'the system', changedAt: current.changedAt.toISOString() },
  );
}

/** One line in History and one in the activity log. Never a name, phone or email. */
export async function record(
  tx: Tx,
  campaign: Pick<CampaignRow, 'id' | 'organizationId'>,
  by: By,
  line: { event: string; field?: string; oldValue?: string | null; newValue?: string | null; reason?: string | null },
  audit: { type: string; metadata?: Record<string, string | number | boolean | null> },
): Promise<void> {
  const userId = by === 'system' ? null : by.userId;
  const cut = (v: string | null | undefined, n: number) => (v == null ? null : v.length > n ? v.slice(0, n - 1) + '…' : v);
  await tx.execute(sql`
    insert into campaign_history (organization_id, campaign_id, actor_user_id, by_system, event, field, old_value, new_value, reason)
    values (${campaign.organizationId}, ${campaign.id}, ${userId}::uuid, ${by === 'system'}, ${line.event}, ${line.field ?? null},
            ${cut(line.oldValue, 500)}, ${cut(line.newValue, 500)}, ${cut(line.reason, 200)})
  `);
  await tx.execute(sql`
    insert into audit_events (organization_id, actor_user_id, event_type, resource_type, resource_id, metadata)
    values (${campaign.organizationId}, ${userId}::uuid, ${audit.type}, 'campaign', ${campaign.id},
            ${JSON.stringify({ by: by === 'system' ? 'System' : 'user', ...(audit.metadata ?? {}) })}::jsonb)
  `);
}

/** The campaign with its row locked; refused when the person's revision is not the current one. */
export async function lockCampaign(tx: Tx, organizationId: string, campaignId: string, revision?: number): Promise<CampaignRow> {
  const current = await loadCampaign(tx, organizationId, campaignId, true);
  if (!current) throw ApiError.notFound('Campaign');
  if (revision !== undefined && revision !== current.revision) throw await staleRevision(tx, current);
  return current;
}

export async function changeState(tx: Tx, args: ChangeStateArgs): Promise<ChangeStateResult> {
  const { organizationId, campaignId, to, by } = args;
  // A double press, or the other tab got there first, asks for the state it is already in: nothing changes and nothing is written.
  const current = await loadCampaign(tx, organizationId, campaignId, true);
  if (!current) throw ApiError.notFound('Campaign');
  if (current.state === to) return { already: true, campaign: current };
  if (args.revision !== undefined && args.revision !== current.revision) throw await staleRevision(tx, current);

  if (!ALLOWED[current.state].includes(to)) {
    throw new ApiError('conflict', `A ${current.state} campaign can’t be ${to === 'running' ? 'started' : to === 'draft' ? 'taken off its schedule' : `made ${to}`}.`);
  }

  const systemPause = by === 'system' && to === 'paused';
  if (systemPause && !PAUSE_REASONS.includes(args.reason as PauseReason)) {
    throw new Error(`campaigns: a system pause needs one of ${PAUSE_REASONS.join(', ')}`);
  }

  const patch = (await args.before?.(current)) ?? {};
  const userId = by === 'system' ? null : by.userId;
  const begins = to === 'running' && (current.state === 'draft' || current.state === 'scheduled');
  const rows = await tx.execute(sql`
    update campaigns set
      state = ${to},
      revision = revision + 1,
      changed_by_user_id = ${userId}::uuid,
      changed_at = now(),
      pause_reason = ${systemPause ? args.reason! : null},
      started_at = case when ${begins} then coalesce(started_at, now()) else started_at end,
      started_by_user_id = case when ${(to === 'scheduled' || begins) && userId !== null} then ${userId}::uuid else started_by_user_id end,
      finished_at = case when ${to === 'finished' || to === 'cancelled'} then now() when ${to === 'running'} then null else finished_at end,
      agent_version_id = case when ${patch.agentVersionId !== undefined} then ${patch.agentVersionId ?? null}::uuid else agent_version_id end,
      is_test = case when ${patch.isTest !== undefined} then ${patch.isTest ?? false} else is_test end,
      purpose = coalesce(${patch.purpose ?? null}, purpose),
      starts_at = case when ${patch.startsAt !== undefined} then ${patch.startsAt?.toISOString() ?? null}::timestamptz else starts_at end,
      system_errors_in_row = case when ${to === 'running'} then 0 else system_errors_in_row end
    where id = ${campaignId} and organization_id = ${organizationId} and revision = ${current.revision}
    returning id
  `);
  // The row is locked above, so this cannot happen; it keeps a future change of the lock from ever writing twice.
  if (rows.length !== 1) throw await staleRevision(tx, (await loadCampaign(tx, organizationId, campaignId)) ?? current);

  const event = eventOf(current.state, to);
  await record(
    tx,
    current,
    by,
    { event: event.history, field: 'state', oldValue: current.state, newValue: to, reason: systemPause ? reasonLabel(args.reason) : (args.reason ?? null) },
    { type: event.audit, metadata: { from: current.state, to, ...(args.reason ? { reason: args.reason.slice(0, 200) } : {}) } },
  );
  return { campaign: (await loadCampaign(tx, organizationId, campaignId))! };
}
