/**
 * Contact events (04 F7): contact.created, contact.updated, contact.opted_out, contact.deleted. One person at a time;
 * a file import and a bulk change send none. The payload names the person and what changed, never a value: the
 * receiver reads GET /v1/contacts/:id.
 */

import { sql, withTenantContext } from '@platform/db';

import { emitEvent, type WebhookEvent } from '../integrations/events.js';
import type { JobQueue } from '../jobs/queue.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];
type Database = Parameters<typeof emitEvent>[0];

export type ContactEventType = Extract<WebhookEvent, `contact.${string}`>;
/** What a person was, read inside the transaction that changes them: the event's data and what can differ. */
export interface ContactSnap {
  contactId: string;
  externalId: string | null;
  isTest: boolean;
  source: string;
  values: Record<string, unknown>;
}

export async function snapContacts(tx: Tx, organizationId: string, ids: readonly string[]): Promise<Map<string, ContactSnap>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.execute<{
    id: string; external_id: string | null; source: string; name: string; phone: string; email: string | null;
    language: string | null; time_zone: string | null; tags: string[]; fields: Record<string, unknown>; is_test: boolean;
  }>(sql`
    select c.id, c.external_id, c.source, c.name, c.phone, c.email, c.language, c.time_zone, c.tags, c.fields,
           exists (select 1 from api_practice_objects po where po.kind = 'contact' and po.object_id = c.id) as is_test
    from contacts c
    where c.organization_id = ${organizationId}
      and c.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid[])`);
  return new Map(
    rows.map((r) => [
      r.id,
      {
        contactId: r.id,
        externalId: r.external_id,
        isTest: r.is_test,
        source: r.source,
        values: { fullName: r.name, phone: r.phone, email: r.email, language: r.language, timeZone: r.time_zone, tags: r.tags, externalId: r.external_id, ...Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [`fields.${k}`, v])) },
      },
    ]),
  );
}

/** One person as they are now, for an event about them after they are gone (read before the erase). */
export async function snapOne(database: Database, actor: { organizationId: string; userId: string }, id: string): Promise<ContactSnap | null> {
  return (await withTenantContext(database.db, actor, (tx) => snapContacts(tx, actor.organizationId, [id]))).get(id) ?? null;
}

/** The names of what differs between two reads of one person (nothing when an update changed nothing). */
export function changedNames(before: ContactSnap, after: ContactSnap): string[] {
  const keys = new Set([...Object.keys(before.values), ...Object.keys(after.values)]);
  return [...keys].filter((k) => JSON.stringify(before.values[k] ?? null) !== JSON.stringify(after.values[k] ?? null));
}

export interface ContactEvents {
  /** Never throws. `changed` is only for contact.updated. */
  emit(organizationId: string, type: ContactEventType, who: ContactSnap, changed?: string[]): Promise<void>;
}

export function createContactEvents(database: Database, queue: Partial<JobQueue> | null, logger?: { error(obj: object, msg: string): void }): ContactEvents {
  return {
    emit: (organizationId, type, who, changed) =>
      emitEvent(
        database,
        queue,
        organizationId,
        type,
        { contactId: who.contactId, externalId: who.externalId, isTest: who.isTest, source: who.source, ...(changed ? { changed } : {}) },
        logger ? { logger } : {},
      ),
  };
}

/** A person added (this request inserted the row) or changed (an earlier read to compare with); null when nothing changed. */
export function savedEvent(before: ContactSnap | undefined, after: ContactSnap, inserted: boolean): { type: ContactEventType; changed?: string[] } | null {
  if (inserted) return { type: 'contact.created' };
  // Not inserted by this request and nobody seen before: another request added them first, and that one tells.
  if (!before) return null;
  const changed = changedNames(before, after);
  return changed.length > 0 ? { type: 'contact.updated', changed } : null;
}
