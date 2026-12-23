/**
 * Erasing a person, a workspace's files, and what a workspace asked us not to keep.
 *
 * One function removes a person: eraseCandidate. The files go first and all or nothing: if one recording
 * cannot be deleted, nothing else is touched and the caller gets the error, so "delete" never reports
 * success with audio still stored, and running it again is safe. Then, in one transaction, the call
 * rows lose everything that is about the person (transcript, summary, answers, results, fit, the prompt and
 * greeting that name them) and keep only ids, times and amounts, because the cost ledger points at them.
 * Audit rows are append-only and hold ids only. The do-not-call list is not touched: a number on it stays.
 */

import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import type { ObjectStorage } from '@platform/providers';

import { ApiError } from '../errors.js';
import type { RecordingStore } from '../providers/own-loop/recordings.js';
import { deleteExportFiles } from '../exports/exports.service.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

export interface PrivacyActor {
  readonly organizationId: string;
  readonly userId: string;
}

export interface EraseDeps {
  readonly database: Database;
  /** Without a store (tests that never record) there is no audio to delete. */
  readonly recordings?: Pick<RecordingStore, 'erase'> | undefined;
}

/** Snapshot keys that hold text written for this one person (the prompt, the greeting, receptionist notes). */
export const NAMING_SNAPSHOT_KEYS = ['agentPrompt', 'firstMessage', 'firstMessageLocalized', 'closing', 'closingLocalized', 'actions', 'callerPhone'] as const;

/**
 * Downloads prepared for the workspace stop working now and are deleted by the next sweep (within minutes): a file
 * cannot be searched for one person's rows, so every prepared file of the workspace goes. Asking again gives a fresh one.
 */
export async function expireExports(tx: { execute: (query: ReturnType<typeof sql>) => PromiseLike<unknown> }, organizationId: string): Promise<void> {
  // The search word of a download may be their name: the file is gone, so the word goes too.
  await tx.execute(sql`
    update data_exports set expires_at = least(expires_at, now()),
      request = request #- '{contacts,filter,q}' #- '{calls,q}'
    where organization_id = ${organizationId}`);
}

/** Resolves true when this very call removed the person's contact too (two erases at once: only one of them did). */
export async function eraseCandidate(deps: EraseDeps, actor: PrivacyActor, candidateId: string): Promise<boolean> {
  const asOrg = <T>(fn: Parameters<typeof withTenantContext<T>>[2]) =>
    withTenantContext(deps.database.db, { organizationId: actor.organizationId, userId: actor.userId }, fn);

  const found = await asOrg(async (tx) => {
    const rows = await tx.execute<{ contact_id: string | null }>(sql`
      select contact_id from candidates where id = ${candidateId} and organization_id = ${actor.organizationId}`);
    if (!rows[0]) throw ApiError.notFound('Candidate');
    const contactId = rows[0].contact_id;
    // The contact goes with the person unless the same person is on another job.
    const others = contactId
      ? await tx.execute(sql`
          select 1 from candidates
          where organization_id = ${actor.organizationId} and contact_id = ${contactId} and id <> ${candidateId} limit 1`)
      : [];
    // Lists, consent and other assistants' calls belong to Contacts, not to the job: then the person stays there.
    const kept = contactId && others.length === 0
      ? await tx.execute(sql`
          select 1 where exists (select 1 from contact_list_members where organization_id = ${actor.organizationId} and contact_id = ${contactId})
            or exists (select 1 from contact_consents where organization_id = ${actor.organizationId} and contact_id = ${contactId})
            or exists (select 1 from voice_sessions where organization_id = ${actor.organizationId} and contact_id = ${contactId}
                       and candidate_id is distinct from ${candidateId}::uuid)`)
      : [];
    const contactGoes = contactId && others.length === 0 && kept.length === 0 ? contactId : null;
    const sessions = await tx.execute<{ id: string }>(sql`
      select id from voice_sessions
      where organization_id = ${actor.organizationId}
        and (candidate_id = ${candidateId} ${contactGoes ? sql`or contact_id = ${contactGoes}` : sql``})`);
    return { contactGoes, sessionIds: sessions.map((r) => r.id) };
  });

  // Files first. Throws when one cannot be deleted; nothing below has run yet.
  await deps.recordings?.erase(actor, { voiceSessionIds: found.sessionIds });

  return asOrg(async (tx) => {
    const org = actor.organizationId;
    if (found.sessionIds.length > 0) {
      const ids = sql.join(found.sessionIds.map((id) => sql`${id}::uuid`), sql`, `);
      // The client's call id is the voice session's or its request's; the payload copies hold the result text.
      await tx.execute(sql`
        delete from webhook_deliveries
        where organization_id = ${org}
          and (payload->'data'->>'candidateId' = ${candidateId}
               or payload->'data'->>'callId' in (
                    select id::text from voice_sessions where id in (${ids})
                    union select id::text from call_requests where voice_session_id in (${ids})))`);
      await tx.execute(sql`
        update voice_sessions set
          transcript = null, summary = null, structured_answers = null, fit = null, results = null, outcome = null,
          provision_snapshot = provision_snapshot ${sql.join(NAMING_SNAPSHOT_KEYS.map((k) => sql`- ${k}::text`), sql` `)},
          candidate_id = null, contact_id = null
        where organization_id = ${org} and id in (${ids})`);
    } else {
      await tx.execute(sql`
        delete from webhook_deliveries
        where organization_id = ${org} and payload->'data'->>'candidateId' = ${candidateId}`);
    }
    await expireExports(tx, org);
    // The applicant row in the ATS link keeps its ids but not the name.
    await tx.execute(sql`
      update zoho_applicants set full_name = '' where organization_id = ${org} and candidate_id = ${candidateId}`);
    await tx.execute(sql`
      update support_tickets set candidate_id = null where organization_id = ${org} and candidate_id = ${candidateId}`);
    // call_requests and candidate_links go with the candidate (foreign keys cascade).
    await tx.execute(sql`delete from candidates where id = ${candidateId} and organization_id = ${org}`);
    // Its consents and any other queued request go with it; the do-not-call list stays as it is.
    return found.contactGoes !== null
      && (await tx.execute(sql`delete from contacts where id = ${found.contactGoes} and organization_id = ${org} returning id`)).length > 0;
  });
}

/**
 * Everything the workspace has in file storage: every call recording and every uploaded document.
 * Throws if any file cannot be deleted, so closing the workspace does not report success with a file left.
 */
export async function eraseWorkspaceFiles(
  deps: EraseDeps & { readonly storage: ObjectStorage },
  organizationId: string,
): Promise<void> {
  const actor = { organizationId, userId: SYSTEM_USER };
  await deps.recordings?.erase(actor, { all: true });
  await deleteExportFiles(deps.database, deps.storage, organizationId);
  const docs = await withTenantContext(deps.database.db, actor, (tx) =>
    tx.execute<{ storage_key: string }>(sql`
      select storage_key from knowledge_documents
      where organization_id = ${organizationId} and storage_key is not null`),
  );
  let failed = 0;
  for (const doc of docs) {
    await deps.storage.delete(organizationId, doc.storage_key).catch(() => {
      failed += 1;
    });
  }
  if (failed > 0) {
    throw new ApiError('service_unavailable', `${failed} stored file${failed === 1 ? '' : 's'} could not be deleted yet. Try again in a few minutes.`);
  }
}

/**
 * Erase the audio and the transcript of every call that ended more than `recordings_kept_days` ago, for each
 * workspace that set it. A workspace with it empty keeps everything. Safe to run twice; a recording that
 * cannot be deleted keeps its transcript too and is tried again next time.
 */
export async function sweepRetention(
  deps: EraseDeps,
  now: Date,
  log: { warn(message: string): void } = { warn: () => undefined },
): Promise<number> {
  const orgs = await withoutTenantContext(deps.database.db, (tx) =>
    tx.execute<{ id: string; days: number }>(sql`
      select id, recordings_kept_days as days from organizations where recordings_kept_days is not null`),
  );
  let erased = 0;
  for (const org of orgs) {
    const cutoff = new Date(now.getTime() - org.days * 86_400_000);
    const actor = { organizationId: org.id, userId: SYSTEM_USER };
    try {
      await deps.recordings?.erase(actor, { endedBefore: cutoff });
    } catch (err) {
      log.warn(`retention: ${org.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
    // Only a call whose audio is gone loses its transcript.
    const rows = await withTenantContext(deps.database.db, actor, (tx) =>
      tx.execute<{ id: string }>(sql`
        update voice_sessions set transcript = null
        where organization_id = ${org.id} and transcript is not null and recording_key is null
          and coalesce(ended_at, started_at) < ${cutoff.toISOString()}::timestamptz
        returning id`),
    );
    erased += rows.length;
    // A call that never had a transcript (a read-back that was never answered) can still hold what a person said in its action runs.
    await withTenantContext(deps.database.db, actor, (tx) =>
      tx.execute(sql`
        update action_runs set inputs = '{}'::jsonb, answer = null
        where organization_id = ${org.id} and voice_session_id in (
          select id from voice_sessions where organization_id = ${org.id} and coalesce(ended_at, started_at) < ${cutoff.toISOString()}::timestamptz)`),
    );
  }
  return erased;
}

