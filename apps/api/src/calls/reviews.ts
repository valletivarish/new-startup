/**
 * What a person marks on a call (04 K11): flag it, leave a note, give it to a teammate, mark it reviewed.
 * The call's own result never changes here, and "Needs a person" lists a call until it is reviewed. Each step is
 * saved in the activity log with who did it; the note's words and the person's number are not.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../errors.js';
import type { CallReview } from './calls-list.js';

export interface ReviewInput {
  flagged?: boolean;
  /** Up to 2,000 characters; empty or null removes it. */
  note?: string | null;
  /** A member of this workspace, or null to take it back. */
  assigneeUserId?: string | null;
  reviewed?: boolean;
}

type Row = {
  flagged: boolean;
  note: string | null;
  assignee_user_id: string | null;
  reviewed_at: string | null;
  reviewed_by_user_id: string | null;
};

const none: Row = { flagged: false, note: null, assignee_user_id: null, reviewed_at: null, reviewed_by_user_id: null };

export function createReviews(database: Database, audit: AuditService) {
  return {
    /** Returns the call's review as it is now. 404 for a call of another workspace; 422 for an assignee who is not a member here. */
    async put(actor: { organizationId: string; userId: string }, callId: string, input: ReviewInput): Promise<CallReview> {
      const { organizationId, userId } = actor;
      const note = input.note === undefined ? undefined : (input.note?.trim() || null);

      const { before, after, names } = await withTenantContext(database.db, { organizationId, userId }, async (tx) => {
        const call = await tx.execute(sql`select 1 from voice_sessions where id = ${callId} and organization_id = ${organizationId}`);
        if (!call.length) throw ApiError.notFound('Call');
        if (input.assigneeUserId) {
          // Only someone who can sign in to this workspace; another workspace's person is not named, not even as unknown.
          const member = await tx.execute(sql`
            select 1 from organization_memberships where organization_id = ${organizationId} and user_id = ${input.assigneeUserId} and status = 'active'`);
          if (!member.length) throw ApiError.validation([{ field: 'assigneeUserId', message: 'Choose a person from your company.' }]);
        }
        // The row is made empty first, so two people marking one call take turns on the lock.
        await tx.execute(sql`
          insert into call_reviews (voice_session_id, organization_id) values (${callId}, ${organizationId}) on conflict do nothing`);
        const cur = (await tx.execute<Row>(sql`
          select flagged, note, assignee_user_id, reviewed_at, reviewed_by_user_id from call_reviews
          where voice_session_id = ${callId} for update`))[0] ?? none;

        const reviewedNow = input.reviewed === undefined ? !!cur.reviewed_at : input.reviewed;
        const next = {
          flagged: input.flagged ?? cur.flagged,
          note: note === undefined ? cur.note : note,
          assignee: input.assigneeUserId === undefined ? cur.assignee_user_id : input.assigneeUserId,
          reviewedAt: reviewedNow ? (cur.reviewed_at ?? new Date().toISOString()) : null,
          reviewedBy: reviewedNow ? (cur.reviewed_at ? cur.reviewed_by_user_id : userId) : null,
        };
        await tx.execute(sql`
          update call_reviews set flagged = ${next.flagged}, note = ${next.note}, assignee_user_id = ${next.assignee},
            reviewed_at = ${next.reviewedAt}::timestamptz, reviewed_by_user_id = ${next.reviewedBy},
            updated_by_user_id = ${userId}, updated_at = now()
          where voice_session_id = ${callId}`);
        const people = await tx.execute<{ id: string; name: string }>(sql`
          select id, name from users where id in (${sql.join([next.assignee, next.reviewedBy].filter((v): v is string => !!v).concat(userId).map((v) => sql`${v}::uuid`), sql`, `)})`);
        return { before: cur, after: next, names: new Map(people.map((p) => [p.id, p.name])) };
      });

      // After the change is saved. Only a change is a step: pressing the same button twice writes one line.
      const log = (eventType: string, metadata: Record<string, string | number | boolean | null>) =>
        audit.record({ organizationId, actorUserId: userId, eventType, resourceType: 'call', resourceId: callId, metadata });
      if (after.flagged !== before.flagged) await log('call.flagged', { flagged: after.flagged });
      if (after.assignee !== before.assignee_user_id) await log('call.assigned', { assigneeUserId: after.assignee });
      if (after.note !== before.note) await log('call.noted', { hasNote: after.note !== null });
      if (!!after.reviewedAt !== !!before.reviewed_at) await log('call.reviewed', { reviewed: !!after.reviewedAt });

      const person = (id: string | null) => (id && names.has(id) ? { id, name: names.get(id)! } : null);
      return { flagged: after.flagged, note: after.note, assignee: person(after.assignee), reviewedAt: after.reviewedAt ? new Date(after.reviewedAt).toISOString() : null, reviewedBy: person(after.reviewedBy) };
    },
  };
}
