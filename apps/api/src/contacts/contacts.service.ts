/**
 * People in a company's Contacts (G1, G4 to G9). A person is one row per number per company; adding a
 * number that is already there updates that person and never makes a second (G4). Blank values never erase,
 * consent is only ever added to, and nothing here touches the do-not-call list.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import { decodeCursor, encodeCursor } from '../pagination.js';
import { contactWhere, type ContactFilter } from './contact-filter.js';
import { LANDLINE_WARNING, NOT_CALLABLE_YET, normalizeContactPhone } from './contact-phone.js';
import { changedNames, savedEvent, snapContacts, type ContactEvents } from './contact-events.js';
import { readPerson, toTag, MAX_TAGS, type FieldDef, type RawPerson } from './contact-values.js';

export type Actor = { organizationId: string; userId: string };
export type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export interface ConsentState {
  state: 'given' | 'withdrawn' | 'none';
  at: string | null;
}

export interface ContactView {
  id: string;
  name: string;
  /** Masked (••••1234) without candidates.read_pii. */
  phone: string;
  phoneMasked: boolean;
  email: string | null;
  language: string | null;
  timeZone: string | null;
  tags: string[];
  fields: Record<string, unknown>;
  source: string;
  /** False for a number outside India (G3). */
  callable: boolean;
  /** Why the number cannot be called yet, or a warning about it. */
  phoneNote: string | null;
  consent: { service: ConsentState; promotional: ConsentState };
  /** On the company's do-not-call list. */
  blocked: boolean;
  lastCall: { outcome: string | null; at: string } | null;
  lists: { id: string; name: string }[];
  createdAt: string;
  updatedAt: string;
}

type Row = {
  id: string; name: string; phone: string; email: string | null; language: string | null; time_zone: string | null;
  tags: string[]; fields: Record<string, unknown>; source: string; created_at: string; updated_at: string;
};
const COLUMNS = sql`c.id, c.name, c.phone, c.email, c.language, c.time_zone, c.tags, c.fields, c.source, c.created_at::text, c.updated_at::text`;

export const tenantOf = (database: Database) => <T>(a: Actor, fn: (tx: Tx) => Promise<T>) =>
  withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);

export async function loadFieldDefs(tx: Tx, organizationId: string): Promise<Map<string, FieldDef>> {
  const rows = await tx.execute<{ key: string; label: string; type: FieldDef['type']; options: string[] }>(sql`
    select key, label, type, options from contact_fields where organization_id = ${organizationId} order by created_at`);
  return new Map(rows.map((r) => [r.key, { key: r.key, label: r.label, type: r.type, options: r.options }]));
}

/** One person per number: new numbers are added, known numbers get only the values that were given. */
export interface UpsertRow {
  phone: string;
  name: string;
  email: string | null;
  language: string | null;
  timeZone: string | null;
  tags: string[];
  fields: Record<string, unknown>;
}

export async function upsertPeople(
  tx: Tx,
  organizationId: string,
  rows: readonly UpsertRow[],
  source: 'manual' | 'csv' | 'api',
): Promise<{ id: string; phone: string; inserted: boolean }[]> {
  if (rows.length === 0) return [];
  const json = JSON.stringify(rows.map((r) => ({ phone: r.phone, name: r.name, email: r.email, language: r.language, time_zone: r.timeZone, tags: r.tags, fields: r.fields })));
  return tx.execute<{ id: string; phone: string; inserted: boolean }>(sql`
    insert into contacts (organization_id, phone, name, email, language, time_zone, tags, fields, source)
    select ${organizationId}::uuid, r.phone, r.name, r.email, r.language, r.time_zone,
           coalesce((select array_agg(t) from jsonb_array_elements_text(r.tags) t), '{}'::text[]), r.fields, ${source}
    from jsonb_to_recordset(${json}::jsonb) as r(phone text, name text, email text, language text, time_zone text, tags jsonb, fields jsonb)
    on conflict (organization_id, phone) do update set
      name = case when excluded.name <> '' then excluded.name else contacts.name end,
      email = coalesce(excluded.email, contacts.email),
      language = coalesce(excluded.language, contacts.language),
      time_zone = coalesce(excluded.time_zone, contacts.time_zone),
      tags = (select coalesce(array_agg(distinct t order by t), '{}'::text[]) from unnest(contacts.tags || excluded.tags) t),
      fields = contacts.fields || excluded.fields,
      updated_at = now()
    returning id, phone, (xmax = 0) as inserted`);
}

/** A list of words as a Postgres text[]; a JS array would be spread into separate parameters. */
const textArray = (values: readonly string[]) => sql`array(select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;

/** An own field that holds an email address is personal data too. */
const withoutEmails = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => !(typeof v === 'string' && /\S+@\S+/.test(v))));

const SAMPLE_NOTE = 'A sample person. It never phones anyone.';

const last4 = (phone: string) => `••••${phone.slice(-4)}`;

/** Everything the screens show about the people in `rows`, found with a handful of queries for the whole page. */
async function present(tx: Tx, organizationId: string, rows: readonly Row[], full: boolean): Promise<ContactView[]> {
  if (rows.length === 0) return [];
  const ids = sql`array[${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)}]`;
  const phones = sql`array[${sql.join(rows.map((r) => sql`${r.phone}`), sql`, `)}]::text[]`;
  const [consents, calls, blocked, lists, samples] = await Promise.all([
    tx.execute<{ contact_id: string; purpose: string; granted: boolean; at: string }>(sql`
      select distinct on (contact_id, purpose) contact_id, purpose, granted, created_at::text as at
      from contact_consents where organization_id = ${organizationId} and contact_id = any(${ids})
      order by contact_id, purpose, created_at desc, id desc`),
    tx.execute<{ contact_id: string; outcome: string | null; at: string }>(sql`
      select distinct on (contact_id) contact_id, outcome, started_at::text as at
      from voice_sessions where organization_id = ${organizationId} and contact_id = any(${ids})
      order by contact_id, started_at desc`),
    tx.execute<{ phone: string }>(sql`select phone from suppressions where organization_id = ${organizationId} and phone = any(${phones})`),
    tx.execute<{ contact_id: string; id: string; name: string }>(sql`
      select m.contact_id, l.id, l.name from contact_list_members m join contact_lists l on l.id = m.list_id
      where m.organization_id = ${organizationId} and m.contact_id = any(${ids}) order by lower(l.name)`),
    // The Sample job's person is not real: nothing phones it, so the screens must not offer Call.
    tx.execute<{ contact_id: string }>(sql`
      select distinct c.contact_id from candidates c join jobs j on j.id = c.job_id
      where c.organization_id = ${organizationId} and c.contact_id = any(${ids}) and j.is_sample`),
  ]);
  const none: ConsentState = { state: 'none', at: null };
  return rows.map((r) => {
    const consent = (purpose: string): ConsentState => {
      const c = consents.find((x) => x.contact_id === r.id && x.purpose === purpose);
      return c ? { state: c.granted ? 'given' : 'withdrawn', at: new Date(c.at).toISOString() } : none;
    };
    const call = calls.find((x) => x.contact_id === r.id);
    const parsed = normalizeContactPhone(r.phone);
    const sample = samples.some((x) => x.contact_id === r.id);
    return {
      id: r.id,
      name: r.name,
      phone: full ? r.phone : last4(r.phone),
      phoneMasked: !full,
      // Same as the number: recruitment hides the email from roles without candidates.read_pii.
      email: full ? r.email : null,
      language: r.language,
      timeZone: r.time_zone,
      tags: r.tags,
      fields: full ? r.fields : withoutEmails(r.fields),
      source: r.source,
      callable: !sample && (parsed?.callable ?? false),
      phoneNote: sample ? SAMPLE_NOTE : !parsed?.callable ? NOT_CALLABLE_YET : parsed.warning ? LANDLINE_WARNING : null,
      consent: { service: consent('service'), promotional: consent('promotional') },
      blocked: blocked.some((b) => b.phone === r.phone),
      lastCall: call ? { outcome: call.outcome, at: new Date(call.at).toISOString() } : null,
      lists: lists.filter((l) => l.contact_id === r.id).map((l) => ({ id: l.id, name: l.name })),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  });
}

const personId = async (tx: Tx, org: string, e164: string) =>
  (await tx.execute<{ id: string }>(sql`select id from contacts where organization_id = ${org} and phone = ${e164}`))[0]!.id;

export interface PersonInput extends RawPerson {
  phone?: unknown;
}

export function createContactsService(database: Database, events?: ContactEvents) {
  const tenant = tenantOf(database);

  async function findOne(tx: Tx, org: string, id: string, full: boolean): Promise<ContactView | null> {
    const rows = await tx.execute<Row>(sql`select ${COLUMNS} from contacts c where c.id = ${id} and c.organization_id = ${org}`);
    return (await present(tx, org, rows, full))[0] ?? null;
  }

  return {
    /** What the filters can offer: every tag, and every result a call to a contact ended with. */
    async choices(actor: Actor) {
      return tenant(actor, async (tx) => {
        const [tags, results] = [
          await tx.execute<{ v: string }>(sql`
            select distinct t.v from contacts c, unnest(c.tags) t(v) where c.organization_id = ${actor.organizationId} order by 1 limit 1000`),
          await tx.execute<{ v: string }>(sql`
            select distinct outcome as v from voice_sessions
            where organization_id = ${actor.organizationId} and contact_id is not null and outcome is not null order by 1 limit 200`),
        ];
        return { tags: tags.map((r) => r.v), results: results.map((r) => r.v) };
      });
    },

    async list(actor: Actor, filter: ContactFilter, page: { limit: number; cursor?: string | undefined }, full: boolean) {
      const after = page.cursor ? decodeCursor(page.cursor) : null;
      return tenant(actor, async (tx) => {
        const fieldDefs = await loadFieldDefs(tx, actor.organizationId);
        const where = contactWhere(filter, { organizationId: actor.organizationId, canSearchPhone: full, fieldDefs });
        const [rows, count] = await Promise.all([
          tx.execute<Row>(sql`
            select ${COLUMNS} from contacts c
            where ${where} ${after ? sql`and (c.created_at, c.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
            order by c.created_at desc, c.id desc limit ${page.limit + 1}`),
          tx.execute<{ n: string }>(sql`select count(*)::text as n from contacts c where ${where}`),
        ]);
        const more = rows.length > page.limit;
        const shown = more ? rows.slice(0, page.limit) : rows;
        const last = shown[shown.length - 1];
        return {
          items: await present(tx, actor.organizationId, shown, full),
          total: Number(count[0]!.n),
          nextCursor: more && last ? encodeCursor({ createdAt: last.created_at, id: last.id }) : null,
          // G8: without permission to see numbers, searching by number is off and the screen says why.
          phoneSearch: full
            ? { on: true as const }
            : { on: false as const, reason: 'Your role can’t see phone numbers, so searching by number is switched off.' },
        };
      });
    },

    get: (actor: Actor, id: string, full: boolean) => tenant(actor, (tx) => findOne(tx, actor.organizationId, id, full)),

    /** Adds a person, or updates the one who already has the number (created: false). */
    async create(actor: Actor, input: PersonInput, full: boolean): Promise<{ contact: ContactView; created: boolean }> {
      const done = await tenant(actor, async (tx) => {
        const defs = await loadFieldDefs(tx, actor.organizationId);
        const { person, problems } = readPerson(input, defs);
        // A typed bad number keeps its own message, on the phone field; only a missing number says "Add a phone number."
        const errors = problems.map((message) => ({ field: message.startsWith('Phone') ? 'phone' : 'person', message }));
        if (!person.phone && !errors.some((e) => e.field === 'phone')) errors.unshift({ field: 'phone', message: 'Add a phone number.' });
        if (errors.length) throw ApiError.validation(errors);
        const e164 = person.phone!.e164;
        const known = await tx.execute(sql`select 1 from contacts where organization_id = ${actor.organizationId} and phone = ${e164}`);
        // Answering "already there" with their name would show a person to a role that cannot see numbers.
        if (known.length > 0 && !full) throw ApiError.conflict('Someone with this number is already in Contacts.');
        if (known.length === 0 && !person.name) throw ApiError.validation([{ field: 'name', message: 'Add a name.' }]);
        const before = await snapContacts(tx, actor.organizationId, known.length > 0 ? [await personId(tx, actor.organizationId, e164)] : []);
        const [saved] = await upsertPeople(tx, actor.organizationId, [{ ...person, phone: e164 }], 'manual');
        const after = (await snapContacts(tx, actor.organizationId, [saved!.id])).get(saved!.id)!;
        return { contact: (await findOne(tx, actor.organizationId, saved!.id, full))!, created: saved!.inserted, event: { after, ...savedEvent(before.get(saved!.id), after, saved!.inserted) } };
      });
      if (done.event.type) await events?.emit(actor.organizationId, done.event.type, done.event.after, done.event.changed);
      return { contact: done.contact, created: done.created };
    },

    /** Changes only the keys that are present. null clears an email, language, time zone or own field. */
    async update(actor: Actor, id: string, patch: Record<string, unknown>, full: boolean): Promise<ContactView | null> {
      const done = await tenant(actor, async (tx) => {
        const org = actor.organizationId;
        const current = await tx.execute<Row>(sql`select ${COLUMNS} from contacts c where c.id = ${id} and c.organization_id = ${org} for update`);
        if (!current[0]) return null;
        const before = (await snapContacts(tx, org, [id])).get(id)!;
        const defs = await loadFieldDefs(tx, org);
        const has = (k: string) => k in patch;
        // A null leaves its key out of what is checked; it means "clear".
        const given = Object.fromEntries(Object.entries(patch).filter(([k, v]) => k !== 'fields' && v !== null));
        const nested = patch['fields'] && typeof patch['fields'] === 'object' ? (patch['fields'] as Record<string, unknown>) : {};
        const { person, problems } = readPerson({ ...given, fields: Object.fromEntries(Object.entries(nested).filter(([, v]) => v !== null)) }, defs);
        const errors = problems.map((message) => ({ field: 'person', message }));
        if (has('name') && !person.name) errors.push({ field: 'name', message: 'A person needs a name.' });
        if (has('phone') && !person.phone) errors.push({ field: 'phone', message: 'Add a phone number.' });
        if (errors.length) throw ApiError.validation(errors);

        const sets = [sql`updated_at = now()`];
        if (has('name')) sets.push(sql`name = ${person.name}`);
        if (has('phone')) sets.push(sql`phone = ${person.phone!.e164}`);
        if (has('email')) sets.push(sql`email = ${person.email}`);
        if (has('language')) sets.push(sql`language = ${person.language}`);
        if (has('timeZone')) sets.push(sql`time_zone = ${person.timeZone}`);
        if (has('tags')) sets.push(sql`tags = ${textArray(person.tags)}`);
        if (has('fields')) {
          const cleared = Object.entries(nested).filter(([, v]) => v === null).map(([k]) => k);
          sets.push(sql`fields = (fields - ${textArray(cleared)}) || ${JSON.stringify(person.fields)}::jsonb`);
        }
        try {
          await tx.execute(sql`update contacts set ${sql.join(sets, sql`, `)} where id = ${id} and organization_id = ${org}`);
        } catch (err) {
          if ((err as { cause?: { code?: string } }).cause?.code === '23505') throw ApiError.conflict('Someone else in Contacts already has that number.');
          throw err;
        }
        const after = (await snapContacts(tx, org, [id])).get(id)!;
        return { contact: await findOne(tx, org, id, full), after, changed: changedNames(before, after) };
      });
      if (!done) return null;
      if (done.changed.length > 0) await events?.emit(actor.organizationId, 'contact.updated', done.after, done.changed);
      return done.contact;
    },

    /**
     * A person’s own agreement, recorded by someone on the team. Records are only added, never changed:
     * agreeing again or taking it back adds a new one (G10).
     */
    async recordConsent(
      actor: Actor,
      id: string,
      input: { purpose: 'service' | 'promotional'; granted: boolean; wording?: string | undefined },
    ): Promise<ConsentState | null> {
      return tenant(actor, async (tx) => {
        const found = await tx.execute(sql`select 1 from contacts where id = ${id} and organization_id = ${actor.organizationId}`);
        if (!found[0]) return null;
        const [row] = await tx.execute<{ created_at: string }>(sql`
          insert into contact_consents (organization_id, contact_id, purpose, granted, source, wording, created_by_user_id)
          values (${actor.organizationId}, ${id}, ${input.purpose}, ${input.granted}, 'customer', ${input.wording ?? null},
                  (select id from users where id = ${actor.userId}::uuid))
          returning created_at::text`);
        return { state: input.granted ? 'given' : 'withdrawn', at: new Date(row!.created_at).toISOString() };
      });
    },

    /** Calls, consent, do-not-call and lists for one person, newest first (G9). */
    async timeline(actor: Actor, id: string, see: { transcript: boolean; recording: boolean }) {
      return tenant(actor, async (tx) => {
        const org = actor.organizationId;
        const found = await tx.execute<{ phone: string }>(sql`select phone from contacts where id = ${id} and organization_id = ${org}`);
        if (!found[0]) return null;
        const phone = found[0].phone;
        const [calls, consents, blocks, lists, requests, events] = await Promise.all([
          // A candidate's calls count too: the same person, seen through a job.
          tx.execute<{
            id: string; at: string; status: string; outcome: string | null; duration_seconds: number | null; failure_reason: string | null;
            is_test: boolean; direction: string | null; agent_id: string | null; agent_name: string | null; job_id: string | null;
            job_title: string | null; has_transcript: boolean; has_recording: boolean;
          }>(sql`
            select v.id, v.started_at::text as at, v.status, v.outcome, v.duration_seconds, v.failure_reason, v.is_test,
                   v.provision_snapshot->>'direction' as direction,
                   a.id as agent_id, a.name as agent_name, j.id as job_id, j.title as job_title,
                   v.transcript is not null as has_transcript, v.recording_key is not null as has_recording
            from voice_sessions v
            left join agent_sessions s on s.id = v.session_id
            left join agents a on a.id = s.agent_id
            left join jobs j on j.id = v.job_id
            where v.organization_id = ${org}
              and (v.contact_id = ${id} or v.candidate_id in (select id from candidates where organization_id = ${org} and contact_id = ${id}))
            order by v.started_at desc limit 200`),
          tx.execute<{ id: string; at: string; purpose: string; granted: boolean; source: string; wording: string | null; by_name: string | null }>(sql`
            select cc.id, cc.created_at::text as at, cc.purpose, cc.granted, cc.source, cc.wording, u.name as by_name
            from contact_consents cc left join users u on u.id = cc.created_by_user_id
            where cc.organization_id = ${org} and cc.contact_id = ${id} order by cc.created_at desc limit 200`),
          tx.execute<{ id: string; at: string; source: string; note: string | null; voice_session_id: string | null }>(sql`
            select id, created_at::text as at, source, note, voice_session_id from suppressions
            where organization_id = ${org} and phone = ${phone}`),
          tx.execute<{ list_id: string; name: string; at: string }>(sql`
            select m.list_id, l.name, m.added_at::text as at from contact_list_members m join contact_lists l on l.id = m.list_id
            where m.organization_id = ${org} and m.contact_id = ${id} order by m.added_at desc limit 200`),
          // Calls that are planned, waiting to be tried again, or were skipped (and why).
          tx.execute<{ id: string; at: string; status: string; reason: string | null; not_before: string | null; follow_up_reason: string | null; purpose: string }>(sql`
            select id, created_at::text as at, status, reason, not_before::text, follow_up_reason, purpose from call_requests
            where organization_id = ${org} and status in ('queued', 'scheduled', 'skipped', 'cancelled')
              and (contact_id = ${id} or candidate_id in (select id from candidates where organization_id = ${org} and contact_id = ${id}))
            order by created_at desc limit 50`),
          // What was done to the person that no other table keeps: a do-not-call mark taken off.
          tx.execute<{ id: string; at: string; event: string; by_name: string | null }>(sql`
            select e.id, e.at::text, e.event, u.name as by_name
            from contact_events e left join users u on u.id = e.actor_user_id
            where e.organization_id = ${org} and e.contact_id = ${id} order by e.at desc limit 50`),
        ]);
        const items = [
          ...calls.map((c) => ({
            type: 'call' as const, at: c.at, callId: c.id, status: c.status, outcome: c.outcome, seconds: c.duration_seconds,
            failureReason: c.failure_reason, practice: c.is_test, direction: c.direction === 'inbound' ? 'incoming' : 'outgoing',
            assistantId: c.agent_id, assistantName: c.agent_name, jobId: c.job_id, jobTitle: c.job_title,
            // Only for people allowed to open them (G9).
            ...(see.transcript && c.has_transcript ? { hasTranscript: true } : {}),
            ...(see.recording && c.has_recording ? { hasRecording: true } : {}),
          })),
          ...consents.map((c) => ({
            type: 'consent' as const, at: c.at, id: c.id, purpose: c.purpose, granted: c.granted,
            // The table only allows a fixed list of sources: a yes from the team reads "asked by <name>" here (G10).
            source: c.source === 'customer' && c.granted && c.by_name ? `asked by ${c.by_name}` : c.source, wording: c.wording, byName: c.by_name,
          })),
          ...blocks.map((b) => ({ type: 'do_not_call' as const, at: b.at, id: b.id, source: b.source, note: b.note, callId: b.voice_session_id })),
          ...requests.map((r) => ({
            type: 'call_request' as const, at: r.at, id: r.id,
            // A call stopped by the do-not-call list reads as one not placed, like a skipped one.
            status: r.status === 'cancelled' ? 'skipped' : r.status, reason: r.reason, purpose: r.purpose,
            notBefore: r.not_before ? new Date(r.not_before).toISOString() : null,
            // K10: a follow-up still to come.
            waiting: r.status !== 'skipped' && r.status !== 'cancelled' && r.follow_up_reason !== null,
          })),
          ...events.map((e) => ({ type: e.event, at: e.at, id: e.id, byName: e.by_name })),
          ...lists.map((l) => ({ type: 'list_added' as const, at: l.at, listId: l.list_id, listName: l.name })),
        ]
          .map((i) => ({ ...i, at: new Date(i.at).toISOString() }))
          .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
          .slice(0, 200);
        return { items };
      });
    },

    /** Tags, lists and (through contact-erase) deletion for several people at once. */
    async bulk(
      actor: Actor,
      select: { ids: string[] } | { filter: ContactFilter },
      action: 'add_tag' | 'remove_tag' | 'add_to_list' | 'remove_from_list',
      value: string,
      full: boolean,
    ): Promise<number> {
      return tenant(actor, async (tx) => {
        const org = actor.organizationId;
        const fieldDefs = await loadFieldDefs(tx, org);
        const target = 'ids' in select
          ? sql`c.organization_id = ${org} and c.id = any(array[${sql.join(select.ids.map((i) => sql`${i}::uuid`), sql`, `)}])`
          : contactWhere(select.filter, { organizationId: org, canSearchPhone: full, fieldDefs });
        if (action === 'add_tag' || action === 'remove_tag') {
          const tag = toTag(value);
          if (typeof tag !== 'string') throw ApiError.validation([{ field: 'value', message: tag.error }]);
          const rows = action === 'add_tag'
            ? await tx.execute(sql`
                update contacts c set tags = (select array_agg(distinct t order by t) from unnest(c.tags || ${textArray([tag])}) t), updated_at = now()
                where ${target} and not (c.tags @> ${textArray([tag])}) and coalesce(cardinality(c.tags), 0) < ${MAX_TAGS} returning c.id`)
            : await tx.execute(sql`
                update contacts c set tags = array_remove(c.tags, ${tag}), updated_at = now()
                where ${target} and c.tags @> ${textArray([tag])} returning c.id`);
          return rows.length;
        }
        const list = await tx.execute(sql`select 1 from contact_lists where id = ${value}::uuid and organization_id = ${org}`);
        if (!list[0]) throw ApiError.notFound('List');
        const rows = action === 'add_to_list'
          ? await tx.execute(sql`
              insert into contact_list_members (organization_id, list_id, contact_id)
              select ${org}::uuid, ${value}::uuid, c.id from contacts c where ${target}
              on conflict do nothing returning contact_id`)
          : await tx.execute(sql`
              delete from contact_list_members where organization_id = ${org} and list_id = ${value}::uuid
                and contact_id in (select c.id from contacts c where ${target}) returning contact_id`);
        return rows.length;
      });
    },

    /** The ids a "delete" over a selection means, at most `max` (erasing is done one person at a time). */
    async selectIds(actor: Actor, select: { ids: string[] } | { filter: ContactFilter }, full: boolean, max: number): Promise<string[]> {
      if ('ids' in select) return select.ids;
      return tenant(actor, async (tx) => {
        const fieldDefs = await loadFieldDefs(tx, actor.organizationId);
        const where = contactWhere(select.filter, { organizationId: actor.organizationId, canSearchPhone: full, fieldDefs });
        const rows = await tx.execute<{ id: string }>(sql`select c.id from contacts c where ${where} limit ${max + 1}`);
        if (rows.length > max) throw ApiError.validation([{ field: 'select', message: `Delete at most ${max} people at a time.` }]);
        return rows.map((r) => r.id);
      });
    },
  };
}

export type ContactsService = ReturnType<typeof createContactsService>;
