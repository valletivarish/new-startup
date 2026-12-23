/**
 * Who a call is for: the number and whether the person agreed, read the same way by the dashboard dial,
 * the queue and the gate. A candidate is linked to their contact here before the first call, for rows
 * saved before the link existed (new rows are linked by the database, migration 0055).
 */

import { sql, type withTenantContext } from '@platform/db';

import type { CallPurpose } from './types.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export interface CallTarget {
  phone: string | null;
  /** When they last agreed; null when they never did or took it back. How long it counts is the gate's rule. */
  consentedAt: Date | null;
  contactId: string | null;
}

/** The latest consent row of a contact for a purpose says yes (since when) or no; no row says nothing. */
const latestConsent = (organizationId: string, contactIdSql: ReturnType<typeof sql>, purpose: CallPurpose | ReturnType<typeof sql>) => sql`
  (select json_build_object('granted', cc.granted, 'at', cc.created_at) from contact_consents cc
    where cc.organization_id = ${organizationId} and cc.contact_id = ${contactIdSql} and cc.purpose = ${purpose}
    order by cc.created_at desc, cc.id desc limit 1)`;
type Latest = { granted: boolean; at: string } | null;

/**
 * A recruitment candidate: their consent is `consent_at` or a newer yes on their contact, unless the contact took it back. Null when the candidate is not in this company.
 */
export async function candidateTarget(tx: Tx, organizationId: string, candidateId: string): Promise<CallTarget | null> {
  const read = () =>
    tx.execute<{ phone: string | null; contact_id: string | null; consent_at: string | null; latest: Latest }>(sql`
      select c.phone, c.contact_id, c.consent_at::text as consent_at,
             ${latestConsent(organizationId, sql`c.contact_id`, 'service')} as latest
      from candidates c where c.id = ${candidateId} and c.organization_id = ${organizationId}
    `);
  let row = (await read())[0];
  if (row && row.phone && !row.contact_id) {
    await tx.execute(sql`select link_candidate_contacts(array[${candidateId}::uuid])`);
    row = (await read())[0];
  }
  if (!row) return null;
  const days = [row.consent_at, row.latest?.at].filter((d): d is string => Boolean(d)).map((d) => new Date(d).getTime());
  const consentedAt = row.latest?.granted === false || !days.length ? null : new Date(Math.max(...days));
  return { phone: row.phone, contactId: row.contact_id, consentedAt };
}

/** A contact called by an agent: consent is the latest answer for the purpose of the call. */
export async function contactTarget(
  tx: Tx,
  organizationId: string,
  contactId: string,
  purpose: CallPurpose,
): Promise<CallTarget | null> {
  const rows = await tx.execute<{ phone: string; latest: Latest }>(sql`
    select ct.phone, ${latestConsent(organizationId, sql`ct.id`, purpose)} as latest
    from contacts ct where ct.id = ${contactId} and ct.organization_id = ${organizationId}
  `);
  const row = rows[0];
  return row ? { phone: row.phone, contactId, consentedAt: row.latest?.granted ? new Date(row.latest.at) : null } : null;
}

/**
 * A call that is itself an agreement to be called back about its subject: someone rang the company, or
 * asked on a call to be rung later. Gives the caller a contact when they have none. Nothing is saved for a
 * hidden number or for someone on the opt-out list.
 */
export async function recordCallAgreement(tx: Tx, organizationId: string, voiceSessionId: string): Promise<void> {
  await tx.execute(sql`
    with call as (
      select vs.id, coalesce(vs.provision_snapshot->>'direction', 'outbound') = 'inbound' as incoming,
        coalesce(ct.phone, normalize_phone_e164(c.phone), normalize_phone_e164(vs.provision_snapshot->>'callerPhone')) as phone
      from voice_sessions vs
      left join contacts ct on ct.id = vs.contact_id
      left join candidates c on c.id = vs.candidate_id
      where vs.id = ${voiceSessionId} and vs.organization_id = ${organizationId}
    ), allowed as (
      select * from call where phone is not null
        and not exists (select 1 from suppressions s where s.organization_id = ${organizationId} and s.phone = call.phone)
    ), person as (
      insert into contacts (organization_id, phone, source)
      select ${organizationId}::uuid, phone, 'incoming_call' from allowed
      on conflict (organization_id, phone) do update set updated_at = now()
      returning id
    ), linked as (
      update voice_sessions vs set contact_id = person.id from person
      where vs.id = ${voiceSessionId} and vs.organization_id = ${organizationId} and vs.contact_id is null
    )
    insert into contact_consents (organization_id, contact_id, purpose, granted, source, wording)
    select ${organizationId}::uuid, person.id, 'service', true, 'call',
      case when allowed.incoming then 'Rang the company.' else 'Asked on a call to be called later.' end
    from person cross join allowed
  `);
}

/**
 * The company confirms this person agreed to be called (the dashboard's "they agreed" action).
 * Keeps an earlier consent (the candidate's own) as it was; confirming again adds a new record with today's date.
 * Null when the candidate is not on that job.
 */
export async function recordCustomerConsent(
  tx: Tx,
  actor: { organizationId: string; userId: string },
  jobId: string,
  candidateId: string,
): Promise<{ consentAt: string; consentSource: string; alreadyHad: boolean } | null> {
  const rows = await tx.execute<{ consent_at: string | null }>(sql`
    select consent_at::text from candidates
    where id = ${candidateId} and job_id = ${jobId} and organization_id = ${actor.organizationId}
    for update
  `);
  const c = rows[0];
  if (!c) return null;
  const target = await candidateTarget(tx, actor.organizationId, candidateId);
  const contactId = target?.contactId ?? null;
  const alreadyHad = Boolean(target?.consentedAt);
  // Asked again because it was taken back or is getting old: the new answer needs its own date.
  const renew = c.consent_at !== null && !(target?.consentedAt && Date.now() - target.consentedAt.getTime() < 86_400_000);
  const done = await tx.execute<{ consent_at: string; consent_source: string }>(sql`
    update candidates
    set consent_at = coalesce(consent_at, now()), consent_source = coalesce(consent_source, 'customer'), updated_at = now()
    where id = ${candidateId} and organization_id = ${actor.organizationId}
    returning consent_at::text, consent_source
  `);
  if (contactId && renew) {
    await tx.execute(sql`
      insert into contact_consents (organization_id, contact_id, purpose, granted, source, created_by_user_id)
      values (${actor.organizationId}, ${contactId}, 'service', true, 'customer', (select id from users where id = ${actor.userId}::uuid))
    `);
  }
  return { consentAt: done[0]!.consent_at, consentSource: done[0]!.consent_source, alreadyHad };
}
