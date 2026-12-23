/**
 * The opt-out list (ADR-013): numbers a company must not call. "Stop calling me" on a call, a person on
 * the team, and the API all end here. Saving a number also cancels what was already queued for it and
 * records that the person took their consent back, so no route (dashboard, queue, campaign) dials it.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import { snapContacts, type ContactEvents, type ContactSnap } from './contact-events.js';
import { decodeCursor, toPage, type Page } from '../pagination.js';
import { toCallE164 } from './phone.js';
import type { Suppression, Suppressions } from './types.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

type Actor = { organizationId: string; userId: string };
type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];
type Row = { id: string; phone: string; source: Suppression['source']; note: string | null; created_at: string };

const toSuppression = (r: Row): Suppression => ({
  id: r.id,
  phone: r.phone,
  source: r.source,
  note: r.note,
  createdAt: new Date(r.created_at).toISOString(),
});

export interface SuppressionsService extends Suppressions {
  list(actor: Actor, q: { limit: number; cursor?: string; search?: string }): Promise<Page<Suppression>>;
  /** Idempotent: a number already on the list comes back as it is. `cancelled` = queued calls stopped. */
  add(actor: Actor, input: { phone: string; note?: string | null; source?: 'added_by_team' | 'api' }): Promise<{ suppression: Suppression; created: boolean; cancelled: number }>;
  remove(actor: Actor, id: string): Promise<boolean>;
}

/** Saves the number, takes consent back and cancels queued calls, in the caller's transaction. */
async function save(
  tx: Tx,
  organizationId: string,
  e164: string,
  by: { source: Suppression['source']; userId: string | null; voiceSessionId?: string; note?: string | null },
): Promise<{ row: Row; created: boolean; cancelled: number; people: ContactSnap[] }> {
  const inserted = await tx.execute<Row>(sql`
    insert into suppressions (organization_id, phone, source, voice_session_id, note, created_by_user_id)
    values (${organizationId}, ${e164}, ${by.source}, ${by.voiceSessionId ?? null}::uuid, ${by.note ?? null},
            (select id from users where id = ${by.userId}::uuid))
    on conflict (organization_id, phone) do nothing
    returning id, phone, source, note, created_at::text
  `);
  const created = inserted.length > 0;
  const row =
    inserted[0] ??
    (
      await tx.execute<Row>(sql`
        select id, phone, source, note, created_at::text from suppressions
        where organization_id = ${organizationId} and phone = ${e164}
      `)
    )[0]!;

  if (created) {
    // A contact who said stop has no consent left, for either kind of call. The list stops the dial; this keeps the record straight.
    // Only a yes that is still standing is taken back: a service "no" already there is not repeated, and a promotional yes never given is not invented.
    await tx.execute(sql`
      insert into contact_consents (organization_id, contact_id, purpose, granted, source, created_by_user_id)
      select ct.organization_id, ct.id, p.purpose, false, ${by.source === 'asked_on_call' ? 'call' : by.source === 'api' ? 'api' : 'customer'},
             (select id from users where id = ${by.userId}::uuid)
      from contacts ct cross join (values ('service'), ('promotional')) as p(purpose)
      where ct.organization_id = ${organizationId} and ct.phone = ${e164}
        and coalesce((select cc.granted from contact_consents cc where cc.organization_id = ct.organization_id and cc.contact_id = ct.id
                      and cc.purpose = p.purpose order by cc.created_at desc, cc.id desc limit 1), p.purpose = 'service')
    `);
  }

  const cancelled = await tx.execute(sql`
    update call_requests cr set status = 'cancelled', reason = 'opted_out', updated_at = now()
    where cr.organization_id = ${organizationId} and cr.status in ('queued', 'scheduled')
      and (cr.contact_id in (select id from contacts where organization_id = ${organizationId} and phone = ${e164})
        or exists (select 1 from candidates c where c.id = cr.candidate_id and normalize_phone_e164(c.phone) = ${e164}))
    returning cr.id
  `);
  // Who the number belongs to, for the contact.opted_out event (only when the number is newly on the list).
  const ids = created
    ? await tx.execute<{ id: string }>(sql`select id from contacts where organization_id = ${organizationId} and phone = ${e164}`)
    : [];
  const people = [...(await snapContacts(tx, organizationId, ids.map((r) => r.id))).values()];
  return { row, created, cancelled: cancelled.length, people };
}

export function createSuppressions(database: Database, events?: ContactEvents): SuppressionsService {
  const tenant = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);

  return {
    async has(organizationId, e164) {
      const rows = await tenant({ organizationId, userId: SYSTEM_USER }, (tx) =>
        tx.execute(sql`select 1 from suppressions where organization_id = ${organizationId} and phone = ${e164}`),
      );
      return rows.length > 0;
    },

    async addFromCall(organizationId, voiceSessionId) {
      const saved = await tenant({ organizationId, userId: SYSTEM_USER }, async (tx) => {
        // The person's number is on their contact (E.164), on the candidate (as typed), or is the number that rang us.
        const calls = await tx.execute<{ contact_phone: string | null; candidate_phone: string | null; caller_phone: string | null }>(sql`
          select ct.phone as contact_phone, c.phone as candidate_phone, vs.provision_snapshot->>'callerPhone' as caller_phone
          from voice_sessions vs
          left join contacts ct on ct.id = vs.contact_id
          left join candidates c on c.id = vs.candidate_id
          where vs.id = ${voiceSessionId} and vs.organization_id = ${organizationId}
            and not vs.is_test
        `);
        const e164 = toCallE164(calls[0]?.contact_phone ?? calls[0]?.candidate_phone ?? calls[0]?.caller_phone);
        // A browser call has no number, and a test call never opts a real person out: nothing to save.
        if (!e164) return null;
        return save(tx, organizationId, e164, { source: 'asked_on_call', userId: null, voiceSessionId });
      });
      for (const who of saved?.people ?? []) await events?.emit(organizationId, 'contact.opted_out', who);
    },

    async list(actor, q) {
      const after = q.cursor ? decodeCursor(q.cursor) : null;
      const digits = q.search?.replace(/\D/g, '') ?? '';
      if (q.search && !digits) {
        throw ApiError.validation([{ field: 'q', message: 'Search by phone number: type some of its digits.' }]);
      }
      const rows = await tenant(actor, (tx) =>
        tx.execute<Row>(sql`
          select id, phone, source, note, created_at::text from suppressions
          where organization_id = ${actor.organizationId}
            ${digits ? sql`and position(${digits} in regexp_replace(phone, '[^0-9]', '', 'g')) > 0` : sql``}
            ${after ? sql`and (created_at, id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
          order by created_at desc, id desc
          limit ${q.limit + 1}
        `),
      );
      const page = toPage(rows, q.limit);
      return { items: page.items.map(toSuppression), nextCursor: page.nextCursor };
    },

    async add(actor, input) {
      const e164 = toCallE164(input.phone);
      if (!e164) {
        throw ApiError.validation([{ field: 'phone', message: 'That number doesn’t look right. Use a 10-digit Indian mobile number, or one that starts with +91.' }]);
      }
      const saved = await tenant(actor, (tx) =>
        save(tx, actor.organizationId, e164, { source: input.source ?? 'added_by_team', userId: actor.userId, note: input.note ?? null }),
      );
      for (const who of saved.people) await events?.emit(actor.organizationId, 'contact.opted_out', who);
      return { suppression: toSuppression(saved.row), created: saved.created, cancelled: saved.cancelled };
    },

    async remove(actor, id) {
      return tenant(actor, async (tx) => {
        const gone = await tx.execute<{ phone: string }>(sql`delete from suppressions where id = ${id} and organization_id = ${actor.organizationId} returning phone`);
        if (!gone[0]) return false;
        // The list keeps no name, so what happened is written on each person with that number, for their History (G9).
        await tx.execute(sql`
          insert into contact_events (organization_id, contact_id, actor_user_id, event)
          select ${actor.organizationId}, ct.id, (select id from users where id = ${actor.userId}::uuid), 'do_not_call_removed'
          from contacts ct where ct.organization_id = ${actor.organizationId} and ct.phone = ${gone[0].phone}`);
        return true;
      });
    },
  };
}
