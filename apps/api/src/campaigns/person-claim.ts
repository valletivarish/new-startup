/**
 * One person, one call (BRD 03 section 4.6 item 7). Claimed in the transaction that inserts the call, after the
 * company row is locked: the same lock the limits and the minutes take, so two requests for one person at the same
 * moment take turns, and the second one sees the first one's call.
 *
 *   hand       a call a person chose (dashboard, API): refused while the person is on a call; the gap and the daily cap do not hold it
 *   campaign   waits (never refused, never uses a try) while the person is on a call, called by an earlier campaign, called
 *              recently by another source, or called 3 times today
 *   callback   a call back the person asked for: waits only for a live call; the gap and the daily cap do not hold it
 */

import { sql, type withTenantContext } from '@platform/db';

import { istMidnight } from '../integrations/calling-hours.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** Proposed values (ruling 14): tuned on the practice line and the first real calls. */
export const MIN_GAP_MS = 4 * 3_600_000;
export const MAX_CALLS_PER_DAY = 3;

export type ClaimKind = 'hand' | 'campaign' | 'callback';
/** Why a campaign's person waits; the words are in campaigns/labels.ts. */
export type WaitReason = 'on_a_call' | 'called_recently' | 'called_three_times_today';

export interface PersonClaim {
  organizationId: string;
  contactId: string;
  kind: ClaimKind;
  /** The campaign asking, and when it started: of two campaigns the earlier one goes first. */
  campaign?: { id: string; startedAt: Date | null };
  now: Date;
  /** Shortened by switch T1 in the practice setup. */
  gapMs?: number;
  /** A call on the practice line: only practice calls count towards its gap and cap, as nobody's phone rang. */
  practice?: boolean;
}

export type ClaimAnswer = { ok: true } | { ok: false; reason: WaitReason; until: Date };

/** How long to look again when the person is on a call: a call takes minutes, so a short wait. */
const ON_CALL_RECHECK_MS = 60_000;

/** The person is on a call now, from any campaign, hand-made call or retry. A call stuck pending for 10 minutes never connected. */
export async function isOnCall(tx: Tx, organizationId: string, contactId: string): Promise<boolean> {
  const live = await tx.execute(sql`
    select 1 from voice_sessions
    where organization_id = ${organizationId} and contact_id = ${contactId}
      and status in ('pending', 'active')
      and (status = 'active' or created_at > now() - interval '10 minutes')
    limit 1`);
  return live.length > 0;
}

export async function claimPerson(tx: Tx, c: PersonClaim): Promise<ClaimAnswer> {
  // The company lock first, so everything below is counted after any call a parallel request just inserted.
  await tx.execute(sql`select 1 from organizations where id = ${c.organizationId} for update`);

  if (await isOnCall(tx, c.organizationId, c.contactId)) return { ok: false, reason: 'on_a_call', until: new Date(c.now.getTime() + ON_CALL_RECHECK_MS) };
  if (c.kind === 'hand') return { ok: true };

  // Another campaign is placing a call to this person right now, and it started first.
  const mine = c.campaign;
  if (mine) {
    const other = await tx.execute(sql`
      select 1 from campaign_people o join campaigns oc on oc.id = o.campaign_id
      where o.organization_id = ${c.organizationId} and o.contact_id = ${c.contactId}
        and o.state = 'calling' and o.campaign_id <> ${mine.id}
        and (coalesce(oc.started_at, oc.created_at), oc.id) < (${(mine.startedAt ?? c.now).toISOString()}::timestamptz, ${mine.id}::uuid)
      limit 1`);
    if (other.length > 0) return { ok: false, reason: 'on_a_call', until: new Date(c.now.getTime() + ON_CALL_RECHECK_MS) };
  }
  if (c.kind === 'callback') return { ok: true };

  const gapMs = c.gapMs ?? MIN_GAP_MS;
  const dayStart = istMidnight(c.now);
  const rows = await tx.execute<{ today: number; last_other: string | null }>(sql`
    select (count(*) filter (where started_at >= ${dayStart.toISOString()}::timestamptz
                               and started_at < ${new Date(dayStart.getTime() + 86_400_000).toISOString()}::timestamptz))::int as today,
           max(started_at) filter (where campaign_id is distinct from ${mine?.id ?? null}::uuid)::text as last_other
    from voice_sessions
    where organization_id = ${c.organizationId} and contact_id = ${c.contactId} and is_test = ${c.practice ?? false}
      and coalesce(provision_snapshot->>'direction', 'outbound') <> 'inbound'
      -- A dial the carrier never took is not a call to the person.
      and not (status = 'failed' and external_conversation_id is null)
      and started_at > ${new Date(c.now.getTime() - 86_400_000).toISOString()}::timestamptz`);
  const r = rows[0]!;
  if (r.today >= MAX_CALLS_PER_DAY) return { ok: false, reason: 'called_three_times_today', until: new Date(dayStart.getTime() + 86_400_000) };
  if (r.last_other) {
    const next = new Date(new Date(r.last_other).getTime() + gapMs);
    if (next.getTime() > c.now.getTime()) return { ok: false, reason: 'called_recently', until: next };
  }
  return { ok: true };
}
