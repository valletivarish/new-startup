/**
 * Who a campaign will call, and why the others will not (BRD 03 section 4.4, H3).
 *
 * One SQL statement for any number of people (10,000 is no loop). Each person of the chosen lists, once per copy, gets the first
 * reason that applies, in the order of the BRD table, so the reasons add up to the people. The conditions are the call gate's
 * (integrations/call-gate.ts) written as set operations, in the gate's own order: number valid and country allowed, our block
 * list, the workspace's opt-out list, consent (the latest answer for the purpose; service consent counts `consentDays` India
 * days, the same day rule as the gate), then the promotional switch. test/campaign-preview.test.ts runs the real gate over the same
 * people and fails if the two ever disagree. Start copies exactly these rows, so the preview, the counts at Start and the
 * skipped rows are one set of numbers.
 */

import { sql } from '@platform/db';

import { reasonLabel } from './labels.js';
import type { CampaignRow, Tx } from './types.js';

/** The reasons in the order they are applied (BRD table 4.4). */
export const PREVIEW_REASONS = [
  'in_more_than_one_list',
  'left_out',
  'invalid_number',
  'platform_blocked_number',
  'opted_out',
  'no_consent',
  'missing_detail',
  'promotional_not_allowed',
  'in_other_campaign',
] as const;

export interface PreviewDeps {
  /** CONSENT_SERVICE_DAYS; the gate's default is 7. */
  consentDays?: number;
  /** CALL_COUNTRY_CODES, no plus; the gate's default is 91. */
  countryCodes?: readonly string[];
}

export interface PreviewPerson {
  contactId: string;
  /** Null: will be called. */
  reason: string | null;
}

const VAR = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
/** Spoken without a value (the name is read as "there", the company is always known): never a missing detail. */
const BUILT_IN = new Set(['first_name', 'name', 'company']);

/** The own-field keys the assistant's words use, less the ones the campaign's own details supply. Lower case, like the call's variables. */
export async function neededDetails(tx: Tx, campaign: CampaignRow): Promise<string[]> {
  if (!campaign.agentId) return [];
  const rows = await tx.execute<{ configuration: Record<string, unknown> | null }>(sql`
    select v.configuration from agent_versions v
    where v.organization_id = ${campaign.organizationId}
      and v.id = coalesce(${campaign.agentVersionId}::uuid, (select a.current_version_id from agents a where a.id = ${campaign.agentId} and a.organization_id = ${campaign.organizationId}))
  `);
  const config = rows[0]?.configuration as { conversation?: Record<string, unknown>; identity?: Record<string, unknown>; purpose?: unknown } | null | undefined;
  if (!config) return [];
  const texts = [config.conversation?.['greeting'], config.conversation?.['closing'], config.conversation?.['instructions'], config.identity?.['persona'], config.purpose];
  const supplied = new Set(Object.entries(campaign.details).filter(([, v]) => String(v).trim()).map(([k]) => k.toLowerCase()));
  const keys = new Set<string>();
  for (const t of texts) {
    if (typeof t !== 'string') continue;
    for (const m of t.matchAll(VAR)) {
      const k = (m[1] ?? '').toLowerCase();
      if (!BUILT_IN.has(k) && !supplied.has(k)) keys.add(k);
    }
  }
  return [...keys].slice(0, 30);
}

/** Every copy of every person of the chosen lists with its reason, in calling order: columns contact_id, pos, reason. */
export function previewQuery(campaign: CampaignRow, now: Date, needed: readonly string[], deps: PreviewDeps = {}) {
  const org = campaign.organizationId;
  const days = deps.consentDays ?? 7;
  const codes = (deps.countryCodes ?? ['91']).map((c) => sql`starts_with(e.num, ${`+${c}`})`);
  const at = now.toISOString();
  const other = sql`exists (
    select 1 from campaign_people op join campaigns oc on oc.id = op.campaign_id
    where op.organization_id = ${org} and op.contact_id = n.contact_id and oc.id <> ${campaign.id}::uuid
      and oc.state in ('running', 'paused') and op.state in ('waiting', 'retry')
      and (${campaign.startedAt?.toISOString() ?? null}::timestamptz is null
           or (oc.started_at, oc.id) < (${campaign.startedAt?.toISOString() ?? null}::timestamptz, ${campaign.id}::uuid)))`;
  const missing = needed.length
    ? sql`exists (select 1 from unnest(array[${sql.join(needed.map((k) => sql`${k}`), sql`, `)}]::text[]) as k(key)
        where not exists (select 1 from jsonb_each_text(c.fields) f where lower(f.key) = k.key and btrim(f.value) <> ''))`
    : sql`false`;

  return sql`
    with picked as (
      select m.contact_id, m.added_at, m.list_id
      from contact_list_members m
      join campaign_lists cl on cl.list_id = m.list_id and cl.campaign_id = ${campaign.id}::uuid and not cl.leave_out
      where m.organization_id = ${org}
    ), n as (
      select p.contact_id,
             row_number() over (order by p.added_at, p.contact_id, p.list_id)::int as pos,
             row_number() over (partition by p.contact_id order by p.added_at, p.list_id) as copy
      from picked p
    )
    select n.contact_id, n.pos,
      case
        when n.copy > 1 then 'in_more_than_one_list'
        when exists (select 1 from campaign_lists lo join contact_list_members lm on lm.list_id = lo.list_id
                     where lo.campaign_id = ${campaign.id}::uuid and lo.leave_out and lm.contact_id = n.contact_id) then 'left_out'
        when e.num is null or not (${sql.join(codes, sql` or `)}) then 'invalid_number'
        when exists (select 1 from platform_blocked_numbers b where b.phone = e.num) then 'platform_blocked_number'
        when exists (select 1 from suppressions s where s.organization_id = ${org} and s.phone = e.num) then 'opted_out'
        when lc.granted is not true
          or (${campaign.purpose} = 'service'
              and ${at}::timestamptz >= (date_trunc('day', lc.at at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') + ${days + 1}::int * interval '1 day')
          then 'no_consent'
        when ${missing} then 'missing_detail'
        -- ponytail: promotional calls stay closed until decision D-1; when it opens, ask the do-not-disturb register for these numbers in batches here.
        when ${campaign.purpose} = 'promotional' then 'promotional_not_allowed'
        when ${other} then 'in_other_campaign'
        else null
      end as reason
    from n
    join contacts c on c.id = n.contact_id and c.organization_id = ${org}
    cross join lateral (select normalize_phone_e164(c.phone) as num) e
    left join lateral (
      select cc.granted, cc.created_at as at from contact_consents cc
      where cc.organization_id = ${org} and cc.contact_id = c.id and cc.purpose = ${campaign.purpose}
      order by cc.created_at desc, cc.id desc limit 1
    ) lc on true`;
}

/** Everyone of the chosen lists with their reason (null: will be called), in calling order. */
export async function previewPeople(tx: Tx, campaign: CampaignRow, now: Date, deps?: PreviewDeps): Promise<PreviewPerson[]> {
  const needed = await neededDetails(tx, campaign);
  const rows = await tx.execute<{ contact_id: string; reason: string | null }>(sql`select q.contact_id, q.reason from (${previewQuery(campaign, now, needed, deps)}) q order by q.pos`);
  return rows.map((r) => ({ contactId: r.contact_id, reason: r.reason }));
}

/** The names of the details those people have no value for, most often missing first: "appointment time", so it can be put right. */
async function missingNames(tx: Tx, campaign: CampaignRow, now: Date, needed: readonly string[], deps?: PreviewDeps): Promise<string[]> {
  const rows = await tx.execute<{ key: string; label: string | null }>(sql`
    select k.key, (select f.label from contact_fields f where f.organization_id = ${campaign.organizationId} and lower(f.key) = k.key limit 1) as label
    from (${previewQuery(campaign, now, needed, deps)}) q join contacts c on c.id = q.contact_id
    cross join unnest(array[${sql.join(needed.map((k) => sql`${k}`), sql`, `)}]::text[]) as k(key)
    where q.reason = 'missing_detail'
      and not exists (select 1 from jsonb_each_text(c.fields) f where lower(f.key) = k.key and btrim(f.value) <> '')
    group by k.key order by count(*) desc, k.key`);
  return rows.map((r) => (r.label ?? r.key.replace(/_/g, ' ')).toLowerCase());
}

export interface PreviewSummary {
  at: string;
  people: number;
  willCall: number;
  reasons: { code: string; label: string; count: number }[];
}

/** The numbers of GET /campaigns/:id/preview: counted in the database, not in a loop. */
export async function previewSummary(tx: Tx, campaign: CampaignRow, now: Date, deps?: PreviewDeps): Promise<PreviewSummary> {
  const needed = await neededDetails(tx, campaign);
  const rows = await tx.execute<{ reason: string | null; n: number }>(
    sql`select q.reason, count(*)::int as n from (${previewQuery(campaign, now, needed, deps)}) q group by q.reason`,
  );
  const count = new Map(rows.map((r) => [r.reason, r.n]));
  const which = count.get('missing_detail') ? await missingNames(tx, campaign, now, needed, deps) : [];
  const reasons = PREVIEW_REASONS.flatMap((code) => {
    const n = count.get(code) ?? 0;
    const label = code === 'missing_detail' && which.length ? `No ${which.join(' or ')} saved` : reasonLabel(code);
    return n > 0 ? [{ code, label, count: n }] : [];
  });
  const willCall = count.get(null) ?? 0;
  return { at: now.toISOString(), people: willCall + reasons.reduce((s, r) => s + r.count, 0), willCall, reasons };
}
