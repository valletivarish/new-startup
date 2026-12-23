/**
 * Reading calls for the public API: a call to a contact (an assistant, a person) in full, and the one list that holds
 * those and the recruitment calls. A recruitment call is read exactly as before (call-requests.service.ts get); this
 * file adds only what a call to a contact has: its assistant, person, campaign, outcome, saved answers and metadata.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import { pageAfter, pageOf, iso, type Tx, type V1Actor } from './v1-common.js';
import { recordingLink, type V1Result } from './public-mappers.js';
import type { V1Call } from './v1-schemas.js';
import type { z } from 'zod';

type Call = z.output<typeof V1Call>;

type CallRow = {
  id: string;
  status: string;
  reason: string | null;
  not_before: string | null;
  created_at: string;
  agent_id: string | null;
  contact_id: string | null;
  job_id: string | null;
  candidate_id: string | null;
  campaign_id: string | null;
  metadata: Record<string, string> | null;
  vs_status: string | null;
  vs_failure: string | null;
  started_at: string | null;
  duration_seconds: number | null;
  outcome: string | null;
  results: Record<string, unknown> | null;
  summary: string | null;
  transcript: { role?: string; message?: string }[] | null;
  fields: { key: string; label?: string }[] | null;
  has_recording: boolean;
};

const SELECT = sql`
  cr.id, cr.status, cr.reason, cr.not_before::text, cr.created_at::text, cr.agent_id, cr.contact_id, cr.job_id, cr.candidate_id,
  cr.campaign_id, cr.metadata,
  vs.status as vs_status, vs.failure_reason as vs_failure, vs.started_at::text as started_at, vs.duration_seconds,
  vs.outcome, vs.results, vs.summary, vs.transcript, vs.provision_snapshot->'fields' as fields,
  (vs.recording_key is not null) as has_recording
  from call_requests cr left join voice_sessions vs on vs.id = cr.voice_session_id and vs.organization_id = cr.organization_id`;

/** What the integration sees: a call that was placed is completed or failed once it has ended, not "placed" for ever. */
function statusOf(r: CallRow): { status: string; reason: string | null } {
  if (r.status === 'placed' && r.vs_status) {
    if (r.vs_status === 'ended' || r.vs_failure === 'callback_requested') return { status: 'completed', reason: r.reason };
    if (r.vs_status === 'failed') return { status: 'failed', reason: r.vs_failure ?? 'call_failed' };
  }
  return { status: r.status, reason: r.reason };
}

export interface CallReadDeps {
  database: Database;
  apiUrl: string;
}

export function createCallReads({ database, apiUrl }: CallReadDeps) {
  const tenant = <T>(a: V1Actor, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);

  function toCall(r: CallRow, see: { transcript: boolean; recording: boolean }): Call {
    const { status, reason } = statusOf(r);
    // A recruitment call keeps today's fields and nothing more (its result is read on GET /v1/calls/{id}).
    if (!r.agent_id) {
      return { id: r.id, status, reason, notBefore: iso(r.not_before), candidateId: r.candidate_id, jobId: r.job_id, result: null };
    }
    const fields = r.fields ?? [];
    const saved = r.results ?? {};
    const ended =
      r.started_at && r.duration_seconds != null ? new Date(Date.parse(r.started_at) + r.duration_seconds * 1000).toISOString() : null;
    const result: V1Result | null = r.vs_status
      ? {
          status: r.vs_status === 'ended' ? 'completed' : r.vs_status,
          startedAt: iso(r.started_at),
          endedAt: ended,
          durationSeconds: r.duration_seconds,
          answers: fields.flatMap((f) => (saved[f.key] == null ? [] : [{ questionId: f.key, question: f.label ?? f.key, answer: saved[f.key] }])),
          summary: r.summary,
          ...(see.transcript && r.transcript ? { transcript: r.transcript } : {}),
          ...(see.recording && r.has_recording ? { recordingUrl: recordingLink(apiUrl, r.id) } : {}),
          ...(r.vs_status === 'failed' ? { failureReason: r.vs_failure === 'callback_requested' ? 'callback_requested' : 'call_failed' } : {}),
        }
      : null;
    return {
      id: r.id,
      status,
      reason,
      notBefore: iso(r.not_before),
      candidateId: null,
      jobId: null,
      result,
      agentId: r.agent_id,
      contactId: r.contact_id,
      campaignId: r.campaign_id,
      direction: 'outbound',
      outcome: r.outcome,
      // A value, or null for a field the call did not get an answer to.
      results: Object.fromEntries(fields.map((f) => [f.key, saved[f.key] ?? null])),
      metadata: r.metadata ?? {},
    };
  }

  return {
    /** One call to a contact, or null when it is not one (a recruitment call) or is the other realm's. */
    async get(a: V1Actor, id: string, see: { transcript: boolean; recording: boolean }): Promise<Call | null> {
      const rows = await tenant(a, (tx) =>
        tx.execute<CallRow>(sql`
          select ${SELECT}
          where cr.id = ${id} and cr.organization_id = ${a.organizationId} and cr.agent_id is not null and cr.is_test = ${a.practice}`),
      );
      return rows[0] ? toCall(rows[0], see) : null;
    },

    async list(
      a: V1Actor,
      q: { from?: Date; to?: Date; status?: string; agentId?: string; contactId?: string; campaignId?: string; direction?: string; limit: number; cursor?: string },
      see: { transcript: boolean; recording: boolean },
    ) {
      const after = pageAfter(q.cursor);
      // Every call this key may see is a call request; only outbound ones have a request (inbound calls are read in the app).
      if (q.direction === 'inbound') return { calls: [], nextCursor: null };
      const rows = await tenant(a, (tx) =>
        tx.execute<CallRow>(sql`
          select ${SELECT}
          where cr.organization_id = ${a.organizationId} and cr.is_test = ${a.practice}
            ${q.from ? sql`and cr.created_at >= ${q.from.toISOString()}::timestamptz` : sql``}
            ${q.to ? sql`and cr.created_at < ${q.to.toISOString()}::timestamptz` : sql``}
            ${q.status === 'completed' ? sql`and cr.status = 'placed' and vs.status = 'ended'` : q.status ? sql`and cr.status = ${q.status}` : sql``}
            ${q.agentId ? sql`and cr.agent_id = ${q.agentId}` : sql``}
            ${q.contactId ? sql`and cr.contact_id = ${q.contactId}` : sql``}
            ${q.campaignId ? sql`and cr.campaign_id = ${q.campaignId}` : sql``}
            ${after ? sql`and (cr.created_at, cr.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
          order by cr.created_at desc, cr.id desc limit ${q.limit + 1}`),
      );
      const page = pageOf(rows, q.limit, (r) => r.created_at);
      return { calls: page.items.map((r) => toCall(r, see)), nextCursor: page.nextCursor };
    },
  };
}

export type CallReads = ReturnType<typeof createCallReads>;

export function refuseBadWindow(from?: Date, to?: Date): void {
  if (from && to && from.getTime() >= to.getTime()) {
    throw ApiError.validation([{ field: 'to', message: '`to` must be after `from`.' }]);
  }
}
