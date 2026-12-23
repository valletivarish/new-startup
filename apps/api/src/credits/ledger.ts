/**
 * Ledger: append-only minutes, in milli-minutes. It knows entitlements and calls, nothing about plans.
 *
 *   Entitlement   one source of minutes (a membership cycle, extra minutes, the trial, a goodwill
 *                 credit): amount, valid from/until and a spend priority, all set by the caller from
 *                 the catalog's entitlement policy. Lower priority is spent first, then the earliest
 *                 to lapse.
 *   Rows          grant (+), debit (−, once per call and entitlement), adjustment (±, a later figure
 *                 that changes a call's charge). A debit no entitlement covers is the overdraft: it
 *                 sits on the last entitlement used, or on none when nothing is live. When that
 *                 entitlement lapses the debt stays and is taken from the next minutes.
 *   Balance       the sum of rows on live entitlements, plus debt carried (rows on none, and what a
 *                 lapsed entitlement was overdrawn by).
 */

import { sql, type withTenantContext } from '@platform/db';

export type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export interface Lot {
  entitlementId: string;
  priority: number;
  validUntil: Date | null;
  remaining: number;
}

export async function lots(tx: Tx, organizationId: string, at: Date): Promise<Lot[]> {
  const rows = await tx.execute<{ id: string; priority: number; valid_until: string | null; remaining: string }>(sql`
    select e.id, e.priority, e.valid_until::text, coalesce(sum(l.milli_credits), 0)::text as remaining
    from credit_entitlements e
    left join credit_ledger l on l.entitlement_id = e.id
    where e.organization_id = ${organizationId}
      and e.valid_from <= ${at.toISOString()}::timestamptz
      and (e.valid_until is null or e.valid_until > ${at.toISOString()}::timestamptz)
    group by e.id
  `);
  return rows.map((r) => ({
    entitlementId: r.id,
    priority: r.priority,
    validUntil: r.valid_until ? new Date(r.valid_until) : null,
    remaining: Number(r.remaining),
  }));
}

/**
 * Debt no live entitlement holds: rows on none, and what an entitlement that has lapsed was overdrawn
 * by. An overdraft is taken from the next minutes, not forgiven when its cycle ends. Unused minutes on
 * a lapsed entitlement are not counted.
 */
export async function carriedDebt(tx: Tx, organizationId: string, at: Date): Promise<number> {
  const rows = await tx.execute<{ s: string }>(sql`
    select coalesce(sum(case when x.entitlement_id is null then x.s else least(x.s, 0) end), 0)::text as s
    from (select entitlement_id, sum(milli_credits) as s from credit_ledger
          where organization_id = ${organizationId} group by entitlement_id) x
    left join credit_entitlements e on e.id = x.entitlement_id
    where x.entitlement_id is null or (e.valid_until is not null and e.valid_until <= ${at.toISOString()}::timestamptz)
  `);
  return Number(rows[0]?.s ?? 0);
}

export async function balance(tx: Tx, organizationId: string, at: Date): Promise<number> {
  return (await lots(tx, organizationId, at)).reduce((s, l) => s + l.remaining, 0) + (await carriedDebt(tx, organizationId, at));
}

/** The balance as one SQL expression, for reports that read it alongside other figures (same rule as balance). */
export const balanceSql = (organizationId: string) => sql`(
  select coalesce(sum(case
      when x.entitlement_id is null then x.s
      when e.valid_from <= now() and (e.valid_until is null or e.valid_until > now()) then x.s
      when e.valid_until is not null and e.valid_until <= now() then least(x.s, 0)
      else 0 end), 0)
  from (select entitlement_id, sum(milli_credits) as s from credit_ledger
        where organization_id = ${organizationId} group by entitlement_id) x
  left join credit_entitlements e on e.id = x.entitlement_id
)`;

export interface Grant {
  organizationId: string;
  source: 'trial' | 'goodwill' | 'cycle' | 'extra';
  priority: number;
  milli: number;
  validFrom: Date;
  validUntil: Date | null;
  /** Makes the grant idempotent: a second grant with the same ref adds nothing. */
  ref: string;
  catalogVersion: string;
  membershipId?: string | null;
  orderId?: string | null;
  note?: string | null;
}

/** Adds an entitlement and its grant row; returns its id, or null when `ref` was granted before. */
export async function grant(tx: Tx, g: Grant): Promise<string | null> {
  // The company lock (re-entrant in one transaction): two grants at once would both carry the same debt.
  await tx.execute(sql`select id from organizations where id = ${g.organizationId} for update`);
  const rows = await tx.execute<{ id: string }>(sql`
    insert into credit_entitlements (organization_id, source, priority, milli_granted, valid_from, valid_until, ref,
                                     catalog_version, membership_id, order_id, note)
    values (${g.organizationId}, ${g.source}, ${g.priority}, ${g.milli}, ${g.validFrom.toISOString()}::timestamptz,
            ${g.validUntil?.toISOString() ?? null}::timestamptz, ${g.ref}, ${g.catalogVersion},
            ${g.membershipId ?? null}, ${g.orderId ?? null}, ${g.note ?? null})
    on conflict (ref) do nothing
    returning id
  `);
  const id = rows[0]?.id;
  if (!id) return null;
  await tx.execute(sql`
    insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, source)
    values (${g.organizationId}, 'grant', ${id}, ${g.milli}, ${g.source})
  `);
  await settleCarriedDebt(tx, g.organizationId, id, g.validFrom);
  return id;
}

/**
 * Take the debt of lapsed entitlements (and of rows on none) out of a new grant, once: an adjustment
 * zeroes the old entitlement and the same amount goes on the new one, so later cycles do not charge it again.
 */
async function settleCarriedDebt(tx: Tx, organizationId: string, newId: string, from: Date) {
  await tx.execute(sql`
    with debt as (
      select x.entitlement_id, x.s from (select entitlement_id, sum(milli_credits) as s from credit_ledger
            where organization_id = ${organizationId} and entitlement_id is distinct from ${newId}::uuid group by entitlement_id) x
      left join credit_entitlements e on e.id = x.entitlement_id
      where x.s < 0 and (x.entitlement_id is null or (e.valid_until is not null and e.valid_until <= ${from.toISOString()}::timestamptz))
    ), moved as (
      insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, source, note)
      select ${organizationId}, 'adjustment', entitlement_id, -s, 'debt', 'overdraft taken from the next minutes' from debt
    )
    insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, source, note)
    select ${organizationId}, 'adjustment', ${newId}::uuid, sum(s), 'debt', 'overdraft taken from earlier minutes' from debt having count(*) > 0
  `);
}

export type Part = { entitlementId: string | null; milli: number };

/** Split a charge across live entitlements in spend order; what none covers goes on the last one used. */
export function allocate(milli: number, ls: Lot[]): Part[] {
  const order = [...ls].sort(
    (a, b) => a.priority - b.priority || (a.validUntil?.getTime() ?? Infinity) - (b.validUntil?.getTime() ?? Infinity),
  );
  const parts: Part[] = [];
  let left = milli;
  for (const lot of order) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, lot.remaining));
    if (take > 0) parts.push({ entitlementId: lot.entitlementId, milli: take });
    left -= take;
  }
  if (left > 0) {
    const last = parts.at(-1);
    if (last) last.milli += left;
    else parts.push({ entitlementId: order.at(-1)?.entitlementId ?? null, milli: left });
  }
  return parts;
}

/**
 * Charge a call `target` milli-minutes in total, whatever it was charged before. The first charge
 * writes the debit rows (at most one per call and entitlement, even if two settles race past the
 * lock); a later, different figure writes an adjustment for the difference. Returns false when
 * nothing changed. Call under the company's lock.
 */
export async function charge(
  tx: Tx,
  organizationId: string,
  sessionId: string,
  target: number,
  meta: { at: Date; seconds: number; source: string; product: string },
): Promise<boolean> {
  const prior = await tx.execute<{ entitlement_id: string | null; milli: string }>(sql`
    select entitlement_id, milli_credits::text as milli from credit_ledger
    where voice_session_id = ${sessionId} and kind in ('debit', 'adjustment')
    order by created_at
  `);
  const write = (kind: 'debit' | 'adjustment', parts: Part[]) =>
    Promise.all(
      parts.map((p) =>
        tx.execute(sql`
          insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, voice_session_id, product, seconds, source, ref)
          values (${organizationId}, ${kind}, ${p.entitlementId}, ${-p.milli}, ${sessionId}, ${meta.product},
                  ${Math.round(meta.seconds)}, ${meta.source},
                  ${kind === 'debit' ? `debit:${sessionId}:${p.entitlementId ?? 'none'}` : null})
          on conflict (ref) do nothing
        `),
      ),
    );
  if (prior.length === 0) {
    // Freeze the plan price of a minute on the call: a later upgrade or downgrade changes the membership row, never a past call (calls-list RATE_AT_CALL).
    await tx.execute(sql`
      update voice_sessions set provision_snapshot = coalesce(provision_snapshot, '{}'::jsonb) || jsonb_build_object('ratePerMinute',
        (select (m.cycle_paise::numeric / 100 / nullif(m.minutes_per_cycle, 0))::float8 from memberships m
         where m.organization_id = ${organizationId} and m.starts_at is not null
         order by (m.starts_at > ${meta.at.toISOString()}::timestamptz), m.starts_at desc limit 1))
      where id = ${sessionId} and organization_id = ${organizationId} and provision_snapshot->'ratePerMinute' is null`);
    // A free call still gets a zero debit: it marks the call as settled.
    await write('debit', target > 0 ? allocate(target, await lots(tx, organizationId, meta.at)) : [{ entitlementId: null, milli: 0 }]);
    return true;
  }
  const delta = target + prior.reduce((s, p) => s + Number(p.milli), 0);
  if (delta === 0) return false;
  if (delta > 0) await write('adjustment', allocate(delta, await lots(tx, organizationId, meta.at)));
  // Charged too much: give it back to the entitlement the call was first charged to.
  else await write('adjustment', [{ entitlementId: prior[0]!.entitlement_id, milli: delta }]);
  return true;
}
