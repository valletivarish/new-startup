/**
 * Deleting a person from Contacts (G14). The recruitment erase does the work for each job the person was on
 * (files first, all or nothing, then the call rows lose everything about them and keep time, length and cost);
 * this adds the person's own calls, lists, consent history and own-field values. The do-not-call list is not touched.
 *
 * ponytail: no "Deleting" state yet. A recording that cannot be removed stops the delete before anything else
 * changes, so it is safe to press again; the 15-minute retry for 24 hours is not built. Upgrade path: a
 * deleting_at column on contacts that every read hides, plus a sweep that retries.
 */

import { sql } from '@platform/db';

import { ApiError } from '../errors.js';
import { eraseCandidate, expireExports, NAMING_SNAPSHOT_KEYS, type EraseDeps, type PrivacyActor } from '../privacy/erase.js';
import { parseDelimited, toDelimited, type Delimiter } from './delimited.js';
import { tenantOf, type Tx } from './contacts.service.js';

/**
 * Takes the person out of what an upload keeps: the cells of skipped rows, the file text of an import that is not
 * finished (their row is blanked, not removed, so the rows after it keep their place), and saved filters that
 * search for them. A row is theirs when a cell is their name or ends with their number.
 *
 * ponytail: a name split over two columns is not recognised; the number is the reliable match.
 */
async function forgetInUploads(tx: Tx, org: string, name: string, phone: string): Promise<void> {
  const last10 = phone.replace(/\D/g, '').slice(-10);
  const who = name.trim().toLowerCase();
  const theirs = (cells: readonly string[]) =>
    cells.some((c) => {
      const digits = c.replace(/\D/g, '');
      return (digits.length >= 10 && digits.endsWith(last10)) || (who !== '' && c.trim().toLowerCase() === who);
    });
  const imports = await tx.execute<{ id: string; delimiter: Delimiter; raw: string | null; skipped: { cells: string[] }[] }>(sql`
    select id, delimiter, raw, skipped from contact_imports
    where organization_id = ${org} and (raw is not null or skipped <> '[]'::jsonb)`);
  for (const imp of imports) {
    const skipped = imp.skipped.filter((s) => !theirs(s.cells));
    let raw = imp.raw;
    if (raw !== null) {
      const rows = parseDelimited(raw, imp.delimiter);
      if (rows.some((r, i) => i > 0 && theirs(r))) raw = toDelimited(rows.map((r, i) => (i > 0 && theirs(r) ? r.map(() => '-') : r)), imp.delimiter);
    }
    if (skipped.length === imp.skipped.length && raw === imp.raw) continue;
    await tx.execute(sql`
      update contact_imports set raw = ${raw}, skipped = ${JSON.stringify(skipped)}::jsonb
      where id = ${imp.id} and organization_id = ${org}`);
  }
  // A saved filter that searches for exactly them (full name, or the whole number in any typing) is removed; a
  // part of a name or number could be someone else's search, so it stays.
  // ponytail: a search for only a first name or the last digits stays; upgrade path: ask before keeping it.
  await tx.execute(sql`
    delete from contact_views
    where organization_id = ${org}
      and (   (${who} <> '' and lower(trim(filter->>'q')) = ${who})
           or (filter->>'q' ~ '^[0-9 +()-]+$' and length(regexp_replace(filter->>'q', '\\D', '', 'g')) >= 10
               and right(regexp_replace(filter->>'q', '\\D', '', 'g'), 10) = ${last10})
           or (${who} <> '' and strpos(lower(name), ${who}) > 0))`);
}

/** Resolves false when the person is not in this company. */
export async function eraseContact(deps: EraseDeps, actor: PrivacyActor, contactId: string): Promise<boolean> {
  const tenant = tenantOf(deps.database);
  const org = actor.organizationId;

  const found = await tenant(actor, async (tx) => {
    const exists = await tx.execute<{ name: string; phone: string }>(sql`select name, phone from contacts where id = ${contactId} and organization_id = ${org}`);
    if (!exists[0]) return null;
    // One call at a time: a call on the line must end first.
    const live = await tx.execute(sql`
      select 1 from voice_sessions
      where organization_id = ${org} and status in ('pending', 'active') and ended_at is null
        and started_at > now() - interval '3 hours'
        and (contact_id = ${contactId} or candidate_id in (select id from candidates where organization_id = ${org} and contact_id = ${contactId}))
      limit 1`);
    if (live[0]) throw ApiError.conflict('This person is on a call now. Try again when it ends.');
    const candidates = await tx.execute<{ id: string }>(sql`select id from candidates where organization_id = ${org} and contact_id = ${contactId}`);
    return { candidateIds: candidates.map((c) => c.id), name: exists[0].name, phone: exists[0].phone };
  });
  if (!found) return false;

  // The person on each job they applied for; the last one takes the contact with it.
  let taken = false;
  for (const candidateId of found.candidateIds) taken = (await eraseCandidate(deps, actor, candidateId)) || taken;

  const sessions = await tenant(actor, (tx) =>
    tx.execute<{ id: string }>(sql`select id from voice_sessions where organization_id = ${org} and contact_id = ${contactId}`),
  );
  const sessionIds = sessions.map((s) => s.id);
  await deps.recordings?.erase(actor, { voiceSessionIds: sessionIds });

  const removed = await tenant(actor, async (tx) => {
    if (sessionIds.length > 0) {
      const ids = sql.join(sessionIds.map((id) => sql`${id}::uuid`), sql`, `);
      await tx.execute(sql`
        delete from webhook_deliveries
        where organization_id = ${org}
          and payload->'data'->>'callId' in (
                select id::text from voice_sessions where id in (${ids})
                union select id::text from call_requests where voice_session_id in (${ids}))`);
      await tx.execute(sql`
        update voice_sessions set
          transcript = null, summary = null, structured_answers = null, fit = null, results = null, outcome = null,
          provision_snapshot = provision_snapshot ${sql.join(NAMING_SNAPSHOT_KEYS.map((k) => sql`- ${k}::text`), sql` `)},
          candidate_id = null, contact_id = null
        where organization_id = ${org} and id in (${ids})`);
      // A teammate's typed note on their call may carry their name.
      await tx.execute(sql`update call_reviews set note = null where organization_id = ${org} and voice_session_id in (${ids})`);
    }
    await forgetInUploads(tx, org, found.name, found.phone);
    await expireExports(tx, org);
    // Consent history, list rows and queued calls go with the contact (foreign keys cascade).
    // Only the request that really removes the row says so; one that lost a race to another erase answers "not found".
    // For a person with job rows the last candidate erase above took the contact: that is this request's work too.
    const gone = (await tx.execute(sql`delete from contacts where id = ${contactId} and organization_id = ${org} returning id`)).length > 0;
    return gone || taken;
  });
  return removed;
}
