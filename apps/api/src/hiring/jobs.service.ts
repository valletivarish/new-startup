import { sql, withTenantContext, type Database } from '@platform/db';

import { ApiError } from '../errors.js';
import { jobKnowledgeIssues, type KnowledgeIssue } from '../knowledge/prompt-knowledge.js';
import { DEFAULT_VOICE_ENGINE } from '../costs/pricing.js';
import { AgentConfiguration } from '../agents/configuration.js';
import { deleteSampleJob } from './sample-job.js';
import { eraseCandidate } from '../privacy/erase.js';
import type { RecordingStore } from '../providers/own-loop/recordings.js';
import { resolveVoice, resolveVoiceStyle, type VoicePersona, type VoiceStyle } from './voice.js';
import type { WorkspaceEngine } from './workspace-engine.js';
import { computeFitPercent } from './fit-percent.js';
import { decodeCursor, encodeCursor } from '../pagination.js';
import { criteriaFromProvisionSnapshot } from '../providers/elevenlabs/provision-snapshot.js';
import type { AuditService } from '../audit/audit.service.js';
import { screenJobPurpose } from './job-purpose.js';
import type { LlmConfig } from '../llm/llm.js';
import { parseStoredFit, parseStoredRequirements, type CallFit, type JobRequirements } from './requirements.js';

export interface Actor {
  readonly organizationId: string;
  readonly userId: string;
}

export interface ScreeningQuestion {
  readonly id: string;
  readonly label: string;
}

/** India launch languages (docs/voice-selection.md); the call locale is `<code>-IN`. */
export const SCREENING_LANGUAGES = ['en', 'hi', 'bn', 'mr', 'te', 'ta', 'gu', 'ur', 'kn', 'ml', 'pa'] as const;
export type ScreeningLanguage = (typeof SCREENING_LANGUAGES)[number];
export { VOICE_PERSONAS, VOICE_STYLES, type VoicePersona, type VoiceStyle } from './voice.js';
export const TTS_MODELS = ['chirp3_hd', 'gemini_flash'] as const;
export type TtsModel = (typeof TTS_MODELS)[number];

export interface JobRow {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly agentId: string | null;
  readonly screeningQuestions: readonly ScreeningQuestion[];
  readonly screeningLanguage: ScreeningLanguage;
  /** Which voice engine runs this job's calls (set by the platform admin). */
  readonly voiceEngine: string;
  /** Google voice persona (one of the 8 in voice.ts) and model (chirp3_hd | gemini_flash). */
  readonly voicePersona: string;
  /** warm | professional | upbeat. */
  readonly voiceStyle: VoiceStyle;
  readonly ttsModel: string;
  /** The demo job a new workspace starts with: left out of Reports, usage and webhooks. */
  readonly isSample: boolean;
  /** Result of the "is this a hiring role" check: null = not checked yet. 'flagged' blocks real calls. */
  readonly purposeCheck: 'ok' | 'flagged' | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** True when knowledge docs are attached (file or saved JD text). */
  readonly hasJdDocs: boolean;
  /** What HR says the role needs; null = none set (calls get no fit). */
  readonly requirements: JobRequirements | null;  /**
   * Documents a call placed now would cut (too long) or skip (still being read, failed).
   * Sent by GET /jobs/:id only; empty means everything attached reaches the call.
   */
  readonly knowledgeWarnings?: readonly KnowledgeIssue[];
}

export interface JobKnowledgeSourceRow {
  readonly id: string;
  readonly name: string;
  readonly readyDocs: number;
  readonly pendingDocs: number;
  readonly failedDocs: number;
}

export interface JobCandidateRow {
  readonly id: string;
  readonly candidateId: string;
  readonly status: string;
  readonly fullName: string;
  readonly source: string;
  readonly phone: string | null;
  /**
   * Derived from the latest live phone screen for this job/candidate.
   * not_called | calling | completed | failed — never invented.
   */
  readonly callStatus: 'not_called' | 'calling' | 'completed' | 'failed';
  /** True only when a phone screen ended successfully (candidate was reached). */
  readonly callReceived: boolean;
  /** Fit of the latest scored call against the job's requirements; null = not screened. */
  readonly fit: CallFit | null;
}

/** Board lanes: the latest scored call's overall, or not_screened. */
/** The number an incoming call came in on, from the session's frozen snapshot; null for calls we placed. */
function incomingToOf(snapshot: unknown): string | null {
  const s = snapshot && typeof snapshot === 'object' ? (snapshot as Record<string, unknown>) : {};
  if (s['direction'] !== 'inbound') return null;
  const n = s['answeredNumber'] ?? s['callerNumber'];
  return typeof n === 'string' ? n : null;
}

export const FIT_LANES = ['meets_all', 'check', 'doesnt_meet', 'not_screened'] as const;
export type FitLane = (typeof FIT_LANES)[number];

export interface CandidateScreeningResults {
  readonly voiceSessionId: string | null;
  readonly status: string | null;
  readonly transcript: ReadonlyArray<{ role?: string; message?: string }> | null;
  readonly summary: string | null;
  readonly structuredAnswers: Readonly<Record<string, unknown>> | null;
  readonly costCredits: number | null;
  /** True when a recording may be available (ended screen with provider conversation). */
  readonly recordingAvailable: boolean;
  /**
   * Must-ask coverage (0–100). null when no criteria, or when structured
   * answers have not landed yet — never invent a market-standard score.
   */
  readonly fitPercent: number | null;
  /** Fit against the job's requirements; null when none were set or not scored yet. */
  readonly fit: CallFit | null;
  readonly startedAt: string | null;
  readonly durationSeconds: number | null;
  /** The candidate rang us: the number they dialled (the company's own number when forwarded). Null for calls we placed. */
  readonly incomingTo: string | null;
  /** Why the call did not connect (no_answer, busy, voicemail, callback_requested…); null when it did. */
  readonly failureReason: string | null;
  /** callback_requested: the time the person asked to be called, when they named one. */
  readonly callbackAt: string | null;
  /** A practice call (you played the candidate), not a call to them. */
  readonly isPractice: boolean;
}

export interface CandidateScreeningPacket {
  /** Latest screen (back-compat for existing clients). */
  readonly results: CandidateScreeningResults;
  /** All screens for this job/candidate, newest first. */
  readonly sessions: readonly CandidateScreeningResults[];
}

export interface JobsService {
  list(actor: Actor): Promise<readonly JobRow[]>;
  get(actor: Actor, jobId: string): Promise<JobRow>;
  /** `get` plus knowledgeWarnings (what a call placed now would cut or skip). For GET /jobs/:id. */
  getDetail(actor: Actor, jobId: string): Promise<JobRow>;
  /** Delete the Sample job (not found for any other job) with its person and calls. */
  deleteSample(actor: Actor, jobId: string): Promise<void>;
  create(
    actor: Actor,
    input: {
      title: string;
      description?: string;
      agentId?: string;
      mustAskQuestions?: readonly string[];
      screeningLanguage?: ScreeningLanguage;
      /** The voice for this job; left out, the job follows the workspace's default voice. */
      voicePersona?: VoicePersona;
      voiceStyle?: VoiceStyle;
      /** Marks the job as created by a test API key. */
      isTest?: boolean;
    },
  ): Promise<{ id: string }>;
  update(
    actor: Actor,
    jobId: string,
    input: {
      title?: string;
      description?: string;
      status?: string;
      agentId?: string | null;
      mustAskQuestions?: readonly string[];
      screeningLanguage?: ScreeningLanguage;
      /** null = follow the workspace's default voice again. */
      voicePersona?: VoicePersona | null;
      /** null = back to warm. */
      voiceStyle?: VoiceStyle | null;
    },
  ): Promise<void>;
  attachKnowledge(actor: Actor, jobId: string, sourceId: string): Promise<void>;
  listKnowledge(
    actor: Actor,
    jobId: string,
  ): Promise<readonly JobKnowledgeSourceRow[]>;
  assignCandidate(
    actor: Actor,
    jobId: string,
    candidateId: string,
  ): Promise<{ id: string }>;
  listCandidates(
    actor: Actor,
    jobId: string,
    opts?: {
      limit?: number;
      cursor?: string;
      status?: string;
      q?: string;
      fit?: FitLane;
      /** Latest phone call's state, derived exactly as `callStatus` on each row. */
      call?: CallStatus;
    },
  ): Promise<{
    candidates: readonly JobCandidateRow[];
    nextCursor: string | null;
    /** Stage counts under the same search and call status (not the stage or lane filter). */
    totals: {
      all: number;
      new: number;
      screening: number;
      reviewed: number;
      declined: number;
    };
    /** Lane counts under the same search and call status (not the stage or lane filter). */
    fitTotals: Record<FitLane, number>;
  }>;
  getRequirements(actor: Actor, jobId: string): Promise<JobRequirements | null>;
  /** null clears them (calls stop getting a fit). */
  setRequirements(actor: Actor, jobId: string, requirements: JobRequirements | null): Promise<void>;
  /**
   * Result of the "is this a hiring role" check (hiring/job-purpose.ts); 'flagged' blocks real calls.
   * `onlyIfUnset` writes only when the job has never been checked.
   */
  setPurposeCheck(actor: Actor, jobId: string, check: 'ok' | 'flagged', onlyIfUnset?: boolean): Promise<void>;
  /** One row of listCandidates; 404 when the candidate is not on this job. */
  getJobCandidate(
    actor: Actor,
    jobId: string,
    candidateId: string,
  ): Promise<JobCandidateRow>;
  updateCandidateStatus(
    actor: Actor,
    jobId: string,
    candidateId: string,
    status: string,
  ): Promise<{ previous: string; status: string }>;
  updateCandidateStatuses(
    actor: Actor,
    jobId: string,
    updates: readonly { candidateId: string; status: string }[],
  ): Promise<
    readonly { candidateId: string; previous: string; status: string }[]
  >;
  listCandidateStageHistory(
    actor: Actor,
    jobId: string,
    candidateId: string,
  ): Promise<
    readonly {
      id: string;
      previous: string | null;
      status: string | null;
      reason: string | null;
      /** True when the system made the change (auto-advance), not a person. */
      automatic: boolean;
      actorUserId: string | null;
      actorName: string | null;
      createdAt: string;
    }[]
  >;
  getCandidateResults(
    actor: Actor,
    jobId: string,
    candidateId: string,
  ): Promise<CandidateScreeningPacket>;
}

type JobRecord = {
  id: string;
  title: string;
  description: string;
  status: string;
  agent_id: string | null;
  screening_questions: unknown;
  screening_language: string;
  voice_engine?: string | null;
  voice_persona?: string | null;
  voice_style?: string | null;
  org_default_voice?: string | null;
  tts_model?: string | null;
  is_sample?: boolean | null;
  purpose_check?: string | null;
  created_at: string;
  updated_at: string;
  has_jd_docs?: boolean | string | number | null;
  requirements?: unknown;
};

const JOB_STATUSES = ['draft', 'open', 'closed'] as const;
type JobStatus = (typeof JOB_STATUSES)[number];

/** Pipeline stages; `declined` = "Not moving forward" (migration 0026). */
export const CANDIDATE_STAGES = ['new', 'screening', 'reviewed', 'declined'] as const;
const ASSIGNMENT_STATUSES = CANDIDATE_STAGES;
type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

/** The latest scored call's fit for candidate `c` (alias vf). */
const LATEST_FIT = sql`
  left join lateral (
    select v.fit
    from voice_sessions v
    where v.organization_id = c.organization_id
      and v.job_id = c.job_id
      and v.candidate_id = c.id
      and v.fit is not null
    order by v.started_at desc nulls last, v.created_at desc
    limit 1
  ) vf on true`;
const FIT_LANE = sql`coalesce(vf.fit->>'overall', 'not_screened')`;
/** The latest phone call of candidate `c` (alias vs): the call status every list and count reads. */
const LATEST_PHONE_CALL = sql`
  left join lateral (
    select v.status
    from voice_sessions v
    join agent_sessions s on s.id = v.session_id
    where v.organization_id = c.organization_id
      and v.job_id = c.job_id
      and v.candidate_id = c.id
      and s.channel = 'phone'
    order by v.started_at desc nulls last, v.created_at desc
    limit 1
  ) vs on true`;


type JobCandidateRecord = {
  id: string;
  candidate_id: string;
  status: string;
  full_name: string;
  source: string;
  phone: string | null;
  phone_call_status: string | null;
  fit: unknown;
  created_at: string;
};

export const CALL_STATUSES = ['completed', 'failed', 'calling', 'not_called'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

/** deriveCallFlags in SQL, over the latest phone call's status (`vs.status`). */
const CALL_STATUS_SQL = sql`case when vs.status = 'ended' then 'completed'
  when vs.status = 'failed' then 'failed'
  when vs.status in ('pending', 'active') then 'calling'
  else 'not_called' end`;

function deriveCallFlags(phoneCallStatus: string | null): {
  callStatus: JobCandidateRow['callStatus'];
  callReceived: boolean;
} {
  if (phoneCallStatus === 'pending' || phoneCallStatus === 'active') {
    return { callStatus: 'calling', callReceived: false };
  }
  if (phoneCallStatus === 'ended') {
    return { callStatus: 'completed', callReceived: true };
  }
  if (phoneCallStatus === 'failed') {
    return { callStatus: 'failed', callReceived: false };
  }
  return { callStatus: 'not_called', callReceived: false };
}

function toJobCandidate(r: JobCandidateRecord): JobCandidateRow {
  const flags = deriveCallFlags(r.phone_call_status);
  return {
    id: r.id,
    candidateId: r.candidate_id,
    status: r.status,
    fullName: r.full_name,
    source: r.source,
    phone: r.phone,
    callStatus: flags.callStatus,
    callReceived: flags.callReceived,
    fit: parseStoredFit(r.fit),
  };
}

function parseScreeningQuestions(raw: unknown): ScreeningQuestion[] {
  if (!Array.isArray(raw)) return [];
  const out: ScreeningQuestion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    const label = typeof row.label === 'string' ? row.label.trim() : '';
    if (!id || !label) continue;
    out.push({ id, label });
  }
  return out;
}

/** string[] from API → stored { id: qN, label } */
export function toStoredScreeningQuestions(
  labels: readonly string[],
): ScreeningQuestion[] {
  return labels
    .map((label) => label.trim())
    .filter(Boolean)
    .map((label, i) => ({ id: `q${i + 1}`, label }));
}

function toJob(r: JobRecord): JobRow {
  const lang = (SCREENING_LANGUAGES as readonly string[]).includes(
    r.screening_language,
  )
    ? (r.screening_language as ScreeningLanguage)
    : 'en';
  const hasJdDocs =
    r.has_jd_docs === true ||
    r.has_jd_docs === 1 ||
    r.has_jd_docs === '1' ||
    r.has_jd_docs === 't' ||
    r.has_jd_docs === 'true';
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    status: r.status,
    agentId: r.agent_id,
    screeningQuestions: parseScreeningQuestions(r.screening_questions),
    screeningLanguage: lang,
    voiceEngine: r.voice_engine ?? DEFAULT_VOICE_ENGINE,
    voicePersona: resolveVoice(r.voice_persona, r.org_default_voice),
    voiceStyle: resolveVoiceStyle(r.voice_style),
    ttsModel: r.tts_model ?? 'gemini_flash',
    isSample: r.is_sample === true,
    purposeCheck: r.purpose_check === 'ok' || r.purpose_check === 'flagged' ? r.purpose_check : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    hasJdDocs,
    requirements: parseStoredRequirements(r.requirements),
  };
}

function assertJobStatus(status: string): JobStatus {
  if (!(JOB_STATUSES as readonly string[]).includes(status)) {
    throw ApiError.validation([
      { field: 'status', message: `Must be one of: ${JOB_STATUSES.join(', ')}` },
    ]);
  }
  return status as JobStatus;
}

function assertAssignmentStatus(status: string): AssignmentStatus {
  if (!(ASSIGNMENT_STATUSES as readonly string[]).includes(status)) {
    throw ApiError.validation([
      {
        field: 'status',
        message: `Must be one of: ${ASSIGNMENT_STATUSES.join(', ')}`,
      },
    ]);
  }
  return status as AssignmentStatus;
}

function assertScreeningLanguage(lang: string): ScreeningLanguage {
  if (!(SCREENING_LANGUAGES as readonly string[]).includes(lang)) {
    throw ApiError.validation([
      {
        field: 'screeningLanguage',
        message: `Must be one of: ${SCREENING_LANGUAGES.join(', ')}`,
      },
    ]);
  }
  return lang as ScreeningLanguage;
}

/** What saving a job needs to check its purpose; without it (readers like the webhook emitter) nothing is checked. */
export interface PurposeScreenDeps {
  readonly audit: AuditService;
  readonly llm: LlmConfig;
}

export function createJobsService(
  database: Database,
  purpose?: PurposeScreenDeps,
  /** Recordings of a deleted sample job's calls go with it. */
  recordings?: Pick<RecordingStore, 'erase'>,
  /** The workspace's one hiring engine; a job made with no agent uses it. */
  workspaceEngine?: WorkspaceEngine,
): JobsService {
  async function updateCandidateStatuses(
    actor: Actor,
    jobId: string,
    updates: readonly { candidateId: string; status: string }[],
  ): Promise<
    readonly { candidateId: string; previous: string; status: string }[]
  > {
    if (updates.length === 0) return [];
    const normalized = updates.map((u) => ({
      candidateId: u.candidateId,
      status: assertAssignmentStatus(u.status),
    }));

    return withTenantContext(
      database.db,
      { organizationId: actor.organizationId, userId: actor.userId },
      async (tx) => {
        await loadJob(tx, actor, jobId, true);
        const results: {
          candidateId: string;
          previous: string;
          status: string;
        }[] = [];

        for (const u of normalized) {
          const current = await tx.execute<{ screening_status: string }>(sql`
            select screening_status
            from candidates
            where id = ${u.candidateId}
              and job_id = ${jobId}
              and organization_id = ${actor.organizationId}
            limit 1
          `);
          if (current.length === 0) throw ApiError.notFound('Job candidate');
          const previous = current[0]!.screening_status;
          if (previous === u.status) {
            results.push({
              candidateId: u.candidateId,
              previous,
              status: u.status,
            });
            continue;
          }
          const rows = await tx.execute<{ id: string }>(sql`
            update candidates set
              screening_status = ${u.status},
              updated_at = now()
            where id = ${u.candidateId}
              and job_id = ${jobId}
              and organization_id = ${actor.organizationId}
            returning id
          `);
          if (rows.length === 0) throw ApiError.notFound('Job candidate');
          results.push({
            candidateId: u.candidateId,
            previous,
            status: u.status,
          });
        }
        return results;
      },
    );
  }

  async function loadAgent(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    actor: Actor,
    agentId: string,
  ): Promise<void> {
    const rows = await tx.execute<{ id: string }>(sql`
      select id from agents
      where id = ${agentId} and organization_id = ${actor.organizationId}
    `);
    if (rows.length === 0) throw ApiError.notFound('Agent');
  }

  async function loadJob(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    actor: Actor,
    jobId: string,
    forUpdate = false,
  ): Promise<JobRecord> {
    const rows = await tx.execute<JobRecord>(sql`
      select id, title, description, status, agent_id,
             screening_questions, screening_language, voice_engine, voice_persona, voice_style, tts_model, is_sample, purpose_check,
             requirements, created_at::text, updated_at::text,
             (select o.default_voice_id from organizations o where o.id = jobs.organization_id) as org_default_voice,
             exists (
               select 1
               from job_knowledge_sources jks
               join knowledge_documents d
                 on d.source_id = jks.source_id
                and d.organization_id = jks.organization_id
                and d.status <> 'deleted'
               where jks.job_id = jobs.id
                 and jks.organization_id = ${actor.organizationId}
             ) as has_jd_docs
      from jobs
      where id = ${jobId} and organization_id = ${actor.organizationId}
      ${forUpdate ? sql`for update` : sql``}
    `);
    const job = rows[0];
    if (!job) throw ApiError.notFound('Job');
    return job;
  }

  async function loadJobCandidate(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    actor: Actor,
    jobId: string,
    candidateId: string,
  ): Promise<void> {
    const rows = await tx.execute<{ id: string }>(sql`
      select id from candidates
      where id = ${candidateId}
        and job_id = ${jobId}
        and organization_id = ${actor.organizationId}
    `);
    if (rows.length === 0) throw ApiError.notFound('Job candidate');
  }

  async function loadAgentCriteria(
    tx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
    actor: Actor,
    agentId: string,
  ): Promise<{ id: string; label: string }[]> {
    const agentRows = await tx.execute<{
      configuration: unknown;
    }>(sql`
      select av.configuration
      from agents a
      join agent_versions av
        on av.id = a.current_version_id
       and av.organization_id = a.organization_id
      where a.id = ${agentId}
        and a.organization_id = ${actor.organizationId}
    `);
    const parsed = AgentConfiguration.safeParse(agentRows[0]?.configuration);
    if (!parsed.success) return [];
    return parsed.data.evaluation.criteria.map((c) => ({
      id: c.id,
      label: c.label,
    }));
  }

  /** Never throws (screenJobPurpose catches); a flagged job cannot place real calls. */
  const screen = async (actor: Actor, jobId: string): Promise<void> => {
    if (purpose) await screenJobPurpose({ jobs: service, ...purpose }, actor, jobId);
  };

  const service: JobsService = {
    async list(actor) {
      const rows = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) =>
          tx.execute<JobRecord>(sql`
            select id, title, description, status, agent_id,
                   screening_questions, screening_language, voice_engine, voice_persona, voice_style, tts_model, is_sample, purpose_check,
                   requirements, created_at::text, updated_at::text,
                   (select o.default_voice_id from organizations o where o.id = jobs.organization_id) as org_default_voice,
                   exists (
                     select 1
                     from job_knowledge_sources jks
                     join knowledge_documents d
                       on d.source_id = jks.source_id
                      and d.organization_id = jks.organization_id
                      and d.status <> 'deleted'
                     where jks.job_id = jobs.id
                       and jks.organization_id = ${actor.organizationId}
                   ) as has_jd_docs
            from jobs
            where organization_id = ${actor.organizationId}
            order by created_at desc
          `),
      );
      return rows.map(toJob);
    },

    async deleteSample(actor, jobId) {
      // Recordings first: the delete unlinks the calls from the job, and the audio is personal data.
      await recordings?.erase(actor, { jobId });
      // Each person goes through the one erase, so no call row keeps their words, answers or contact.
      const people = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        (tx) => tx.execute<{ id: string }>(sql`
          select c.id from candidates c join jobs j on j.id = c.job_id
          where c.job_id = ${jobId} and c.organization_id = ${actor.organizationId} and j.is_sample`),
      );
      for (const p of people) await eraseCandidate({ database, recordings }, actor, p.id);
      await deleteSampleJob(database, actor, jobId);
    },

    async get(actor, jobId) {
      const job = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadJob(tx, actor, jobId),
      );
      return toJob(job);
    },

    async getDetail(actor, jobId) {
      return withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const row = await loadJob(tx, actor, jobId);
          const knowledgeWarnings = await jobKnowledgeIssues(tx, actor.organizationId, jobId, row.description ?? '');
          return { ...toJob(row), knowledgeWarnings };
        },
      );
    },

    async create(actor, input) {
      const agentId = input.agentId ?? (workspaceEngine ? await workspaceEngine(actor) : null);
      const created = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          if (input.agentId) await loadAgent(tx, actor, input.agentId);

          const questions = toStoredScreeningQuestions(
            input.mustAskQuestions ?? [],
          );
          const language = input.screeningLanguage
            ? assertScreeningLanguage(input.screeningLanguage)
            : 'en';

          const rows = await tx.execute<{ id: string }>(sql`
            insert into jobs
              (organization_id, title, description, agent_id,
               screening_questions, screening_language, voice_persona, voice_style, created_by_user_id, is_test)
            values (${actor.organizationId}, ${input.title},
                    ${input.description ?? ''},
                    ${agentId},
                    ${JSON.stringify(questions)}::jsonb,
                    ${language},
                    ${input.voicePersona ?? null},
                    ${input.voiceStyle ?? null},
                    ${actor.userId}, ${input.isTest ?? false})
            returning id
          `);
          const id = rows[0]?.id;
          if (!id) throw new Error('job insert returned no id');
          return { id };
        },
      );
      await screen(actor, created.id);
      return created;
    },

    async update(actor, jobId, input) {
      if (input.status !== undefined) {
        assertJobStatus(input.status);
      }
      if (input.screeningLanguage !== undefined) {
        assertScreeningLanguage(input.screeningLanguage);
      }

      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadJob(tx, actor, jobId, true);

          if (input.agentId) {
            await loadAgent(tx, actor, input.agentId);
          }

          const questionsJson =
            input.mustAskQuestions !== undefined
              ? JSON.stringify(
                  toStoredScreeningQuestions(input.mustAskQuestions),
                )
              : null;

          await tx.execute(sql`
            update jobs set
              title = coalesce(${input.title ?? null}, title),
              description = coalesce(${input.description ?? null}, description),
              status = coalesce(${input.status ?? null}, status),
              agent_id = case
                when ${input.agentId !== undefined} then ${input.agentId ?? null}::uuid
                else agent_id
              end,
              screening_questions = case
                when ${questionsJson !== null} then ${questionsJson}::jsonb
                else screening_questions
              end,
              screening_language = coalesce(
                ${input.screeningLanguage ?? null},
                screening_language
              ),
              voice_persona = case
                when ${input.voicePersona !== undefined} then ${input.voicePersona ?? null}
                else voice_persona
              end,
              voice_style = case
                when ${input.voiceStyle !== undefined} then ${input.voiceStyle ?? null}
                else voice_style
              end,
              updated_at = now()
            where id = ${jobId} and organization_id = ${actor.organizationId}
          `);
        },
      );
      // Saved text, or set Active: check it is a hiring role.
      if (input.title !== undefined || input.description !== undefined || input.status === 'open') {
        await screen(actor, jobId);
      }
    },

    async attachKnowledge(actor, jobId, sourceId) {
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadJob(tx, actor, jobId);

          const source = await tx.execute<{ id: string }>(sql`
            select id from knowledge_sources
            where id = ${sourceId} and organization_id = ${actor.organizationId}
              and status <> 'archived'
          `);
          if (source.length === 0) throw ApiError.notFound('Knowledge source');

          await tx.execute(sql`
            insert into job_knowledge_sources (organization_id, job_id, source_id)
            values (${actor.organizationId}, ${jobId}, ${sourceId})
            on conflict (job_id, source_id) do nothing
          `);
        },
      );
    },

    async listKnowledge(actor, jobId) {
      return withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadJob(tx, actor, jobId);
          const rows = await tx.execute<{
            id: string;
            name: string;
            ready_docs: string;
            pending_docs: string;
            failed_docs: string;
          }>(sql`
            select
              s.id,
              s.name,
              count(d.id) filter (where d.status = 'ready')::text as ready_docs,
              count(d.id) filter (
                where d.status in ('pending', 'processing')
              )::text as pending_docs,
              count(d.id) filter (where d.status = 'failed')::text as failed_docs
            from job_knowledge_sources j
            join knowledge_sources s
              on s.id = j.source_id and s.organization_id = j.organization_id
            left join knowledge_documents d
              on d.source_id = s.id
             and d.organization_id = s.organization_id
             and d.status <> 'deleted'
            where j.job_id = ${jobId}
              and j.organization_id = ${actor.organizationId}
              and s.status <> 'archived'
            group by s.id, s.name
            order by s.name
          `);
          return rows.map((r) => ({
            id: r.id,
            name: r.name,
            readyDocs: Number(r.ready_docs),
            pendingDocs: Number(r.pending_docs),
            failedDocs: Number(r.failed_docs),
          }));
        },
      );
    },

    async assignCandidate(actor, jobId, _candidateId) {
      // M4: job_candidates is read-only archive — no new writes.
      // Still resolve the job so cross-tenant probes stay 404 (IDOR hygiene).
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadJob(tx, actor, jobId);
        },
      );
      throw ApiError.validation([
        {
          field: 'candidateId',
          message:
            'Assigning from a directory is no longer supported. Create the candidate under this job (POST /candidates with jobId).',
        },
      ]);
    },

    async listCandidates(actor, jobId, opts) {
      const limit =
        opts?.limit != null
          ? Math.min(Math.max(Math.floor(opts.limit), 1), 200)
          : null;
      const statusFilter =
        opts?.status &&
        (ASSIGNMENT_STATUSES as readonly string[]).includes(opts.status)
          ? opts.status
          : null;
      const fitFilter =
        opts?.fit && (FIT_LANES as readonly string[]).includes(opts.fit) ? opts.fit : null;
      const callFilter =
        opts?.call && (CALL_STATUSES as readonly string[]).includes(opts.call) ? opts.call : null;
      const after = opts?.cursor ? decodeCursor(opts.cursor) : null;
      const qRaw = opts?.q?.trim() ?? '';
      const q =
        qRaw.length > 0 && qRaw.length <= 120
          ? qRaw.replace(/[%_\\]/g, '')
          : null;
      const qLike = q ? `%${q}%` : null;

      return withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadJob(tx, actor, jobId);

          const search = qLike
            ? sql`and (c.full_name ilike ${qLike} or coalesce(c.phone, '') ilike ${qLike})`
            : sql``;

          // The counts follow the search and the call status, as the list does, so a tab that
          // lists only answered calls (Review) counts only them.
          const totalsRows = await tx.execute<{
            status: string;
            n: string;
          }>(sql`
            select c.screening_status as status, count(*)::text as n
            from candidates c
            ${callFilter ? LATEST_PHONE_CALL : sql``}
            where c.job_id = ${jobId}
              and c.organization_id = ${actor.organizationId}
              ${search}
              ${callFilter ? sql`and ${CALL_STATUS_SQL} = ${callFilter}` : sql``}
            group by c.screening_status
          `);
          const totals = {
            all: 0,
            new: 0,
            screening: 0,
            reviewed: 0,
            declined: 0,
          };
          for (const row of totalsRows) {
            const n = Number(row.n) || 0;
            totals.all += n;
            if (row.status === 'new') totals.new = n;
            else if (row.status === 'screening') totals.screening = n;
            else if (row.status === 'reviewed') totals.reviewed = n;
            else if (row.status === 'declined') totals.declined = n;
          }

          const laneRows = await tx.execute<{ lane: string; n: string }>(sql`
            select ${FIT_LANE} as lane, count(*)::text as n
            from candidates c
            ${LATEST_FIT}
            ${callFilter ? LATEST_PHONE_CALL : sql``}
            where c.job_id = ${jobId}
              and c.organization_id = ${actor.organizationId}
              ${search}
              ${callFilter ? sql`and ${CALL_STATUS_SQL} = ${callFilter}` : sql``}
            group by 1
          `);
          const fitTotals: Record<FitLane, number> = { meets_all: 0, check: 0, doesnt_meet: 0, not_screened: 0 };
          for (const row of laneRows) {
            if ((FIT_LANES as readonly string[]).includes(row.lane)) fitTotals[row.lane as FitLane] = Number(row.n) || 0;
          }

          const rows = await tx.execute<JobCandidateRecord>(sql`
            select c.id, c.id as candidate_id, c.screening_status as status,
                   c.full_name, c.source, c.phone, c.created_at::text,
                   vs.status as phone_call_status, vf.fit
            from candidates c
            ${LATEST_PHONE_CALL}
            ${LATEST_FIT}
            where c.job_id = ${jobId}
              and c.organization_id = ${actor.organizationId}
              ${
                statusFilter
                  ? sql`and c.screening_status = ${statusFilter}`
                  : sql``
              }
              ${fitFilter ? sql`and ${FIT_LANE} = ${fitFilter}` : sql``}
              ${callFilter ? sql`and ${CALL_STATUS_SQL} = ${callFilter}` : sql``}
              ${
                qLike
                  ? sql`and (
                      c.full_name ilike ${qLike}
                      or coalesce(c.phone, '') ilike ${qLike}
                    )`
                  : sql``
              }
              ${
                after
                  ? sql`and (c.created_at, c.id) > (${after.createdAt}::timestamptz, ${after.id}::uuid)`
                  : sql``
              }
            order by c.created_at, c.id
            ${limit != null ? sql`limit ${limit + 1}` : sql``}
          `);

          let nextCursor: string | null = null;
          const pageRows =
            limit != null && rows.length > limit
              ? rows.slice(0, limit)
              : [...rows];
          if (limit != null && rows.length > limit) {
            const last = pageRows[pageRows.length - 1];
            if (last) {
              nextCursor = encodeCursor({
                createdAt: last.created_at,
                id: last.id,
              });
            }
          }

          return {
            candidates: pageRows.map(toJobCandidate),
            nextCursor,
            totals,
            fitTotals,
          };
        },
      );
    },

    async getJobCandidate(actor, jobId, candidateId) {
      return withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadJob(tx, actor, jobId);
          const rows = await tx.execute<JobCandidateRecord>(sql`
            select c.id, c.id as candidate_id, c.screening_status as status,
                   c.full_name, c.source, c.phone, c.created_at::text,
                   vs.status as phone_call_status, vf.fit
            from candidates c
            left join lateral (
              select v.status
              from voice_sessions v
              join agent_sessions s on s.id = v.session_id
              where v.organization_id = c.organization_id
                and v.job_id = c.job_id
                and v.candidate_id = c.id
                and s.channel = 'phone'
              order by v.started_at desc nulls last, v.created_at desc
              limit 1
            ) vs on true
            ${LATEST_FIT}
            where c.id = ${candidateId}
              and c.job_id = ${jobId}
              and c.organization_id = ${actor.organizationId}
          `);
          const row = rows[0];
          if (!row) throw ApiError.notFound('Job candidate');
          return toJobCandidate(row);
        },
      );
    },

    async updateCandidateStatus(actor, jobId, candidateId, status) {
      const [row] = await updateCandidateStatuses(actor, jobId, [
        { candidateId, status },
      ]);
      if (!row) throw ApiError.notFound('Job candidate');
      return { previous: row.previous, status: row.status };
    },

    updateCandidateStatuses,

    async listCandidateStageHistory(actor, jobId, candidateId) {
      return withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadJob(tx, actor, jobId);
          await loadJobCandidate(tx, actor, jobId, candidateId);
          const rows = await tx.execute<{
            id: string;
            actor_user_id: string | null;
            actor_name: string | null;
            metadata: unknown;
            created_at: string;
          }>(sql`
            select e.id, e.actor_user_id, e.metadata, e.created_at::text,
                   coalesce(nullif(u.name, ''), u.email) as actor_name
            from audit_events e
            left join users u on u.id = e.actor_user_id
            where e.organization_id = ${actor.organizationId}
              and e.event_type = 'hiring.candidate_status_changed'
              and e.resource_type = 'candidate'
              and e.resource_id = ${candidateId}
              and coalesce(e.metadata->>'jobId', '') = ${jobId}
            order by e.created_at desc, e.id desc
            limit 50
          `);
          return rows.map((r) => {
            const meta =
              r.metadata &&
              typeof r.metadata === 'object' &&
              !Array.isArray(r.metadata)
                ? (r.metadata as Record<string, unknown>)
                : {};
            return {
              id: r.id,
              previous: typeof meta.from === 'string' ? meta.from : null,
              status: typeof meta.to === 'string' ? meta.to : null,
              reason: typeof meta.reason === 'string' ? meta.reason : null,
              automatic: meta.automatic === true,
              actorUserId: r.actor_user_id,
              actorName: r.actor_name,
              createdAt: r.created_at,
            };
          });
        },
      );
    },

    async getRequirements(actor, jobId) {
      const job = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => loadJob(tx, actor, jobId),
      );
      return parseStoredRequirements(job.requirements);
    },

    async setPurposeCheck(actor, jobId, check, onlyIfUnset = false) {
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await tx.execute(sql`
            update jobs set purpose_check = ${check}
            where id = ${jobId} and organization_id = ${actor.organizationId}
              ${onlyIfUnset ? sql`and purpose_check is null` : sql``}
          `);
        },
      );
    },

    async setRequirements(actor, jobId, requirements) {
      await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          await loadJob(tx, actor, jobId, true);
          await tx.execute(sql`
            update jobs set
              requirements = ${requirements ? JSON.stringify(requirements) : null}::jsonb,
              updated_at = now()
            where id = ${jobId} and organization_id = ${actor.organizationId}
          `);
        },
      );
    },

    async getCandidateResults(actor, jobId, candidateId) {
      const empty: CandidateScreeningResults = {
        voiceSessionId: null,
        status: null,
        transcript: null,
        summary: null,
        structuredAnswers: null,
        costCredits: null,
        recordingAvailable: false,
        fitPercent: null,
        fit: null,
        startedAt: null,
        durationSeconds: null,
        incomingTo: null,
        failureReason: null,
        callbackAt: null,
        isPractice: false,
      };

      const packet = await withTenantContext(
        database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx) => {
          const job = await loadJob(tx, actor, jobId);
          await loadJobCandidate(tx, actor, jobId, candidateId);

          const rows = await tx.execute<{
            id: string;
            status: string;
            transcript: unknown;
            summary: string | null;
            structured_answers: unknown;
            cost_credits: string | null;
            external_conversation_id: string | null;
            recording_key: string | null;
            started_at: string;
            duration_seconds: number | null;
            provision_snapshot: unknown;
            fit: unknown;
            failure_reason: string | null;
            callback_at: string | null;
            is_test: boolean;
          }>(sql`
            select vs.id, vs.status, vs.transcript, vs.summary, vs.structured_answers,
                   vs.cost_credits::text, vs.external_conversation_id, vs.recording_key,
                   vs.started_at::text, vs.duration_seconds, vs.provision_snapshot, vs.fit,
                   vs.failure_reason, vs.callback_at::text, vs.is_test
            from voice_sessions vs
            join agent_sessions s on s.id = vs.session_id
            where vs.organization_id = ${actor.organizationId}
              and vs.job_id = ${jobId}
              and vs.candidate_id = ${candidateId}
              and s.channel = 'phone'
              and not (vs.is_test and vs.status = 'failed')
            order by vs.started_at desc
            limit 50
          `);

          // Live Job/Agent criteria only for legacy sessions without a snapshot.
          let liveCriteria = parseScreeningQuestions(job.screening_questions);
          if (liveCriteria.length === 0 && job.agent_id) {
            liveCriteria = await loadAgentCriteria(tx, actor, job.agent_id);
          }

          const sessions: CandidateScreeningResults[] = rows.map((row) => {
            const structuredAnswers =
              row.structured_answers &&
              typeof row.structured_answers === 'object' &&
              !Array.isArray(row.structured_answers)
                ? (row.structured_answers as Record<string, unknown>)
                : null;
            const frozen = criteriaFromProvisionSnapshot(row.provision_snapshot);
            const criteria = frozen ?? liveCriteria;
            return {
              voiceSessionId: row.id,
              status: row.status,
              transcript: Array.isArray(row.transcript)
                ? (row.transcript as ReadonlyArray<{
                    role?: string;
                    message?: string;
                  }>)
                : null,
              summary: row.summary,
              structuredAnswers,
              costCredits:
                row.cost_credits !== null ? Number(row.cost_credits) : null,
              // An own-loop call keeps its own file; the provider's calls are fetched by conversation id.
              recordingAvailable:
                Boolean(row.recording_key) ||
                (Boolean(row.external_conversation_id) && (row.status === 'ended' || row.status === 'active')),
              fitPercent: computeFitPercent(criteria, structuredAnswers),
              fit: parseStoredFit(row.fit),
              startedAt: row.started_at,
              durationSeconds: row.duration_seconds,
              incomingTo: incomingToOf(row.provision_snapshot),
              failureReason: row.failure_reason,
              callbackAt: row.callback_at ? new Date(row.callback_at).toISOString() : null,
              isPractice: row.is_test,
            };
          });

          return {
            results: sessions[0] ?? empty,
            sessions,
          };
        },
      );

      return packet;
    },
  };
  return service;
}
