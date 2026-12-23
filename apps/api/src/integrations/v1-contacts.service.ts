/**
 * People and lists for the public API (BRD 05 section 4.4). The rules are the app's: one person per number
 * (G4), blank values never erase, consent is only added to, the do-not-call list is never touched. This file reads
 * the request into the same values the app reads (readPerson) and shapes the answer; the rest is upsertPeople.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { normalizeContactPhone } from '../contacts/contact-phone.js';
import { changedNames, savedEvent, snapContacts, type ContactEvents, type ContactSnap } from '../contacts/contact-events.js';
import { loadFieldDefs, upsertPeople } from '../contacts/contacts.service.js';
import { readPerson } from '../contacts/contact-values.js';
import { ApiError, type FieldError } from '../errors.js';
import { inRealm, iso, markPractice, pageAfter, pageOf, type Tx, type V1Actor } from './v1-common.js';
import type { z } from 'zod';
import type { V1ContactCreate, V1Contact, V1ContactPatch } from './v1-schemas.js';

type CreateInput = z.output<typeof V1ContactCreate>;
type PatchInput = z.output<typeof V1ContactPatch>;
type Contact = z.output<typeof V1Contact>;

const DEFAULT_ZONE = 'Asia/Kolkata';
const stripEmails = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => !(typeof v === 'string' && /\S+@\S+/.test(v))));

type Row = {
  id: string; external_id: string | null; name: string; phone: string; email: string | null; language: string | null;
  time_zone: string | null; fields: Record<string, unknown>; tags: string[]; created_at: string; updated_at: string; opted_out: boolean;
};
const COLUMNS = sql`c.id, c.external_id, c.name, c.phone, c.email, c.language, c.time_zone, c.fields, c.tags,
  c.created_at::text, c.updated_at::text,
  exists (select 1 from suppressions s where s.organization_id = c.organization_id and s.phone = c.phone) as opted_out`;

/** The country code of an E.164 number. The world's codes are one digit (1, 7), these two-digit ones, and three digits for all others. */
const COUNTRY_CODE = /^\+(1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})/;

/** `+91` plus 9876543210 typed as the number; a number already starting with + is left alone. */
const withCountry = (phone: string, countryCode: string) => (/^\s*(\+|00)/.test(phone) ? phone : `${countryCode} ${phone}`);

export function createV1Contacts(database: Database, events?: ContactEvents) {
  const tenant = <T>(a: V1Actor, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);

  async function view(tx: Tx, a: V1Actor, rows: readonly Row[], pii: boolean): Promise<Contact[]> {
    if (rows.length === 0) return [];
    const ids = JSON.stringify(rows.map((r) => r.id));
    const consents = await tx.execute<{ contact_id: string; purpose: 'service' | 'promotional'; granted: boolean; source: string; at: string }>(sql`
      select distinct on (contact_id, purpose) contact_id, purpose, granted, source, created_at::text as at
      from contact_consents
      where organization_id = ${a.organizationId}
        and contact_id = any(array(select jsonb_array_elements_text(${ids}::jsonb))::uuid[])
      order by contact_id, purpose, created_at desc, id desc`);
    return rows.map((r) => ({
      id: r.id,
      externalId: r.external_id,
      fullName: r.name,
      phone: pii ? r.phone : null,
      email: pii ? r.email : null,
      countryCode: COUNTRY_CODE.exec(r.phone)?.[0] ?? null,
      language: r.language,
      timeZone: r.time_zone,
      fields: pii ? r.fields : stripEmails(r.fields),
      tags: r.tags,
      optedOut: r.opted_out,
      consents: consents
        .filter((c) => c.contact_id === r.id)
        .map((c) => ({ purpose: c.purpose, status: c.granted ? ('given' as const) : ('withdrawn' as const), source: c.source === 'customer' ? 'app' : c.source, at: iso(c.at)! })),
      createdAt: iso(r.created_at)!,
      updatedAt: iso(r.updated_at)!,
    }));
  }

  const one = async (tx: Tx, a: V1Actor, id: string, pii: boolean): Promise<Contact | null> => {
    const rows = await tx.execute<Row>(sql`
      select ${COLUMNS} from contacts c
      where c.id = ${id} and c.organization_id = ${a.organizationId} and ${inRealm('contact', a.practice, 'c.id')}`);
    return (await view(tx, a, rows, pii))[0] ?? null;
  };

  /** A person who said stop has no consent that counts, so a "yes" is not recorded for them (G10). */
  async function recordConsent(tx: Tx, a: V1Actor, contactId: string, c: NonNullable<CreateInput['consent']>): Promise<void> {
    await tx.execute(sql`
      insert into contact_consents (organization_id, contact_id, purpose, granted, source, wording, created_by_user_id)
      select ${a.organizationId}, ct.id, ${c.purpose}, true, 'api', ${c.wording ?? null}, (select id from users where id = ${a.userId}::uuid)
      from contacts ct
      where ct.id = ${contactId} and ct.organization_id = ${a.organizationId}
        and not exists (select 1 from suppressions s where s.organization_id = ct.organization_id and s.phone = ct.phone)`);
  }

  /** The person with this number, if any, and whether they belong to this key's realm. */
  async function holder(tx: Tx, a: V1Actor, e164: string): Promise<{ id: string; mine: boolean } | null> {
    const rows = await tx.execute<{ id: string; mine: boolean }>(sql`
      select c.id, (${inRealm('contact', a.practice, 'c.id')}) as mine
      from contacts c where c.organization_id = ${a.organizationId} and c.phone = ${e164}`);
    return rows[0] ?? null;
  }

  /** Adds or updates people inside the caller's transaction. Used by POST /v1/contacts and by POST /v1/calls with `to`. */
  async function upsertInTx(tx: Tx, a: V1Actor, inputs: readonly CreateInput[], pii: boolean): Promise<{ contact: Contact; created: boolean; event: ReturnType<typeof savedEvent>; after: ContactSnap }[]> {
    const defs = await loadFieldDefs(tx, a.organizationId);
    const errors: FieldError[] = [];
    const read = inputs.map((input, i) => {
      const at = (f: string) => (inputs.length > 1 ? `contacts[${i}].${f}` : f);
      const { person, problems } = readPerson(
        { name: input.fullName, phone: withCountry(input.phone, input.countryCode), email: input.email, language: input.language, timeZone: input.timeZone, tags: input.tags, fields: input.fields },
        defs,
      );
      for (const message of problems) {
        errors.push({ field: at(message.startsWith('Phone') ? 'phone' : message.startsWith('Email') ? 'email' : message.startsWith('Name') ? 'fullName' : 'fields'), message });
      }
      if (!person.phone && !problems.some((m) => m.startsWith('Phone'))) errors.push({ field: at('phone'), message: 'Add a phone number.' });
      return { input, person };
    });
    if (errors.length) throw ApiError.validation(errors);

    const out: { contact: Contact; created: boolean; event: ReturnType<typeof savedEvent>; after: ContactSnap }[] = [];
    for (const { input, person } of read) {
      const e164 = person.phone!.e164;
      const held = await holder(tx, a, e164);
      if (held && !held.mine) {
        throw ApiError.validation([{ field: 'phone', message: a.practice ? 'This number belongs to a live contact. A practice key uses made-up numbers.' : 'This number belongs to a practice contact.' }]);
      }
      const before = held ? (await snapContacts(tx, a.organizationId, [held.id])).get(held.id) : undefined;
      const [saved] = await upsertPeople(tx, a.organizationId, [{ ...person, phone: e164 }], 'api');
      if (saved!.inserted) {
        if (a.practice) await markPractice(tx, a.organizationId, 'contact', [saved!.id]);
        await tx.execute(sql`update contacts set time_zone = ${DEFAULT_ZONE} where id = ${saved!.id} and time_zone is null`);
      }
      if (input.externalId) {
        try {
          await tx.execute(sql`update contacts set external_id = ${input.externalId} where id = ${saved!.id} and organization_id = ${a.organizationId}`);
        } catch (err) {
          if ((err as { cause?: { code?: string } }).cause?.code === '23505') {
            throw new ApiError('conflict', 'Another contact already has this externalId.', undefined, { reason: 'external_id_in_use' });
          }
          throw err;
        }
      }
      if (input.consent) await recordConsent(tx, a, saved!.id, input.consent);
      // A new person is made a practice one only above, so what the event says is read after it.
      const after = (await snapContacts(tx, a.organizationId, [saved!.id])).get(saved!.id)!;
      out.push({ contact: (await one(tx, a, saved!.id, pii))!, created: saved!.inserted, event: savedEvent(before, after, saved!.inserted), after });
    }
    return out;
  }

  return {
    upsertInTx,
    tenant,

    async create(a: V1Actor, inputs: readonly CreateInput[], pii: boolean) {
      const saved = await tenant(a, (tx) => upsertInTx(tx, a, inputs, pii));
      for (const s of saved) if (s.event) await events?.emit(a.organizationId, s.event.type, s.after, s.event.changed);
      return saved.map(({ contact, created }) => ({ contact, created }));
    },

    get: (a: V1Actor, id: string, pii: boolean) => tenant(a, (tx) => one(tx, a, id, pii)),

    async list(
      a: V1Actor,
      q: { phone?: string; email?: string; externalId?: string; listId?: string; tag?: string; optedOut?: boolean; limit: number; cursor?: string },
      pii: boolean,
    ) {
      const after = pageAfter(q.cursor);
      const phone = q.phone ? normalizeContactPhone(q.phone)?.e164 ?? '' : null;
      return tenant(a, async (tx) => {
        const rows = await tx.execute<Row>(sql`
          select ${COLUMNS} from contacts c
          where c.organization_id = ${a.organizationId} and ${inRealm('contact', a.practice, 'c.id')}
            ${phone !== null ? sql`and c.phone = ${phone}` : sql``}
            ${q.email ? sql`and lower(c.email) = ${q.email.toLowerCase()}` : sql``}
            ${q.externalId ? sql`and c.external_id = ${q.externalId}` : sql``}
            ${q.tag ? sql`and ${q.tag.trim().toLowerCase()} = any(c.tags)` : sql``}
            ${q.listId ? sql`and exists (select 1 from contact_list_members m where m.list_id = ${q.listId} and m.contact_id = c.id and m.organization_id = c.organization_id)` : sql``}
            ${q.optedOut === undefined ? sql`` : q.optedOut
              ? sql`and exists (select 1 from suppressions s where s.organization_id = c.organization_id and s.phone = c.phone)`
              : sql`and not exists (select 1 from suppressions s where s.organization_id = c.organization_id and s.phone = c.phone)`}
            ${after ? sql`and (c.created_at, c.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
          order by c.created_at desc, c.id desc limit ${q.limit + 1}`);
        const page = pageOf(rows, q.limit, (r) => r.created_at);
        return { contacts: await view(tx, a, page.items, pii), nextCursor: page.nextCursor };
      });
    },

    async patch(a: V1Actor, id: string, patch: PatchInput, pii: boolean): Promise<Contact | null> {
      const done = await tenant(a, async (tx) => {
        const current = await tx.execute<{ id: string }>(sql`
          select c.id from contacts c
          where c.id = ${id} and c.organization_id = ${a.organizationId} and ${inRealm('contact', a.practice, 'c.id')} for update`);
        if (!current[0]) return null;
        const before = (await snapContacts(tx, a.organizationId, [id])).get(id)!;
        const defs = await loadFieldDefs(tx, a.organizationId);
        const nested = patch.fields ?? {};
        const { person, problems } = readPerson(
          {
            name: patch.fullName, email: patch.email ?? undefined, language: patch.language ?? undefined, timeZone: patch.timeZone ?? undefined,
            tags: patch.tags, fields: Object.fromEntries(Object.entries(nested).filter(([, v]) => v !== null)),
          },
          defs,
        );
        if (problems.length) throw ApiError.validation(problems.map((message) => ({ field: message.startsWith('Email') ? 'email' : message.startsWith('Name') ? 'fullName' : 'fields', message })));
        const has = (k: keyof PatchInput) => k in patch;
        const sets = [sql`updated_at = now()`];
        if (has('fullName')) sets.push(sql`name = ${person.name}`);
        if (has('email')) sets.push(sql`email = ${patch.email === null ? null : person.email}`);
        if (has('language')) sets.push(sql`language = ${patch.language === null ? null : person.language}`);
        if (has('timeZone')) sets.push(sql`time_zone = ${patch.timeZone === null ? null : person.timeZone}`);
        if (has('externalId')) sets.push(sql`external_id = ${patch.externalId ?? null}`);
        if (has('tags')) sets.push(sql`tags = array(select jsonb_array_elements_text(${JSON.stringify(person.tags)}::jsonb))`);
        if (has('fields')) {
          const cleared = Object.entries(nested).filter(([, v]) => v === null).map(([k]) => k);
          sets.push(sql`fields = (fields - array(select jsonb_array_elements_text(${JSON.stringify(cleared)}::jsonb))) || ${JSON.stringify(person.fields)}::jsonb`);
        }
        try {
          await tx.execute(sql`update contacts set ${sql.join(sets, sql`, `)} where id = ${id} and organization_id = ${a.organizationId}`);
        } catch (err) {
          if ((err as { cause?: { code?: string } }).cause?.code === '23505') {
            throw new ApiError('conflict', 'Another contact already has this externalId.', undefined, { reason: 'external_id_in_use' });
          }
          throw err;
        }
        if (patch.consent) await recordConsent(tx, a, id, patch.consent);
        const after = (await snapContacts(tx, a.organizationId, [id])).get(id)!;
        return { contact: await one(tx, a, id, pii), after, changed: changedNames(before, after) };
      });
      if (!done) return null;
      if (done.changed.length > 0) await events?.emit(a.organizationId, 'contact.updated', done.after, done.changed);
      return done.contact;
    },

    /** The number to put on the do-not-call list, or null when this person is not in the key's realm. */
    async phoneOf(a: V1Actor, id: string): Promise<string | null> {
      const rows = await tenant(a, (tx) =>
        tx.execute<{ phone: string }>(sql`
          select c.phone from contacts c
          where c.id = ${id} and c.organization_id = ${a.organizationId} and ${inRealm('contact', a.practice, 'c.id')}`),
      );
      return rows[0]?.phone ?? null;
    },

    /** Practice contacts have no use for the erase's file work, but the same erase runs: this only checks the realm. */
    async inRealm(a: V1Actor, id: string): Promise<boolean> {
      return (await this.phoneOf(a, id)) !== null;
    },

    // ---- Lists ----

    async lists(a: V1Actor, q: { limit: number; cursor?: string }) {
      const after = pageAfter(q.cursor);
      return tenant(a, async (tx) => {
        const rows = await tx.execute<{ id: string; name: string; n: number; created_at: string }>(sql`
          select l.id, l.name, l.created_at::text, (select count(*)::int from contact_list_members m where m.list_id = l.id) as n
          from contact_lists l
          where l.organization_id = ${a.organizationId} and ${inRealm('list', a.practice, 'l.id')}
            ${after ? sql`and (l.created_at, l.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
          order by l.created_at desc, l.id desc limit ${q.limit + 1}`);
        const page = pageOf(rows, q.limit, (r) => r.created_at);
        return {
          lists: page.items.map((r) => ({ id: r.id, name: r.name, memberCount: r.n, createdAt: iso(r.created_at)! })),
          nextCursor: page.nextCursor,
        };
      });
    },

    async createList(a: V1Actor, name: string) {
      return tenant(a, async (tx) => {
        try {
          const rows = await tx.execute<{ id: string; created_at: string }>(sql`
            insert into contact_lists (organization_id, name, created_by_user_id)
            values (${a.organizationId}, ${name}, (select id from users where id = ${a.userId}::uuid))
            returning id, created_at::text`);
          if (a.practice) await markPractice(tx, a.organizationId, 'list', [rows[0]!.id]);
          return { id: rows[0]!.id, name, memberCount: 0, createdAt: iso(rows[0]!.created_at)! };
        } catch (err) {
          if ((err as { cause?: { code?: string } }).cause?.code === '23505') {
            throw ApiError.validation([{ field: 'name', message: 'A list with this name already exists.' }]);
          }
          throw err;
        }
      });
    },

    async addMembers(a: V1Actor, listId: string, contactIds: readonly string[]) {
      return tenant(a, async (tx) => {
        const list = await tx.execute(sql`
          select 1 from contact_lists l where l.id = ${listId} and l.organization_id = ${a.organizationId} and ${inRealm('list', a.practice, 'l.id')}`);
        if (!list[0]) return null;
        const ids = [...new Set(contactIds)];
        const found = await tx.execute<{ id: string }>(sql`
          select c.id from contacts c
          where c.organization_id = ${a.organizationId} and ${inRealm('contact', a.practice, 'c.id')}
            and c.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid[])`);
        if (found.length !== ids.length) {
          throw ApiError.validation([{ field: 'contactIds', message: 'One or more of these people are not in your contacts.' }]);
        }
        const added = await tx.execute(sql`
          insert into contact_list_members (organization_id, list_id, contact_id)
          select ${a.organizationId}, ${listId}, x::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) x
          on conflict do nothing returning 1`);
        return { added: added.length, alreadyIn: ids.length - added.length };
      });
    },

    async removeMember(a: V1Actor, listId: string, contactId: string): Promise<boolean> {
      return tenant(a, async (tx) => {
        const list = await tx.execute(sql`
          select 1 from contact_lists l where l.id = ${listId} and l.organization_id = ${a.organizationId} and ${inRealm('list', a.practice, 'l.id')}`);
        if (!list[0]) return false;
        await tx.execute(sql`delete from contact_list_members where list_id = ${listId} and contact_id = ${contactId} and organization_id = ${a.organizationId}`);
        return true;
      });
    },
  };
}

export type V1Contacts = ReturnType<typeof createV1Contacts>;
