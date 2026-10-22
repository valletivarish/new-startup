/**
 * The Sample job: a callable demo job a NEW workspace starts with, so the owner can hear a
 * screening call in minutes. Only the workspace-creation path makes one (never a migration), it
 * is flagged `jobs.is_sample`, and the one person on it has a number from the fake-line range
 * (9000000xxx) that can never reach a real human. Real calls to it are refused elsewhere; it is
 * only ever tried with a test call in the browser.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import type { AgentsService } from '../agents/agents.service.js';
import { ApiError } from '../errors.js';
import type { Actor } from './jobs.service.js';

export const SAMPLE_JOB_TITLE = 'Sample: Software engineer';
export const SAMPLE_CANDIDATE_NAME = 'Asha Rao (sample)';
/** The fake-line test range the e2e uses: never a real person. */
export const SAMPLE_PHONE = '9000000001';
/** Browser test calls on the Sample job per workspace per day (founder decision 6). */
export const SAMPLE_TEST_CALLS_PER_DAY = 3;

const DESCRIPTION =
  'We are hiring a software engineer for our product team in Bengaluru. You will build and run backend services, ' +
  'review code with the team and work with product managers. About 3 years of backend experience is expected. ' +
  'This is a sample job: it shows how HRVoice screens people.';

const QUESTIONS = [
  'What is your notice period?',
  'What is your current salary, and what do you expect in your next role?',
  'Which city do you live in, and can you work from the office three days a week?',
  'How many years have you worked on backend services, and with which tools?',
];

const REQUIREMENTS = {
  salaryMinLakh: 12,
  salaryMaxLakh: 20,
  salaryFlexible: false,
  maxNoticeDays: 60,
  workMode: 'hybrid',
  officeDaysPerWeek: 3,
  city: 'Bengaluru',
  mustHaves: ['At least 3 years of backend experience'],
  nightShiftRequired: false,
  replyWithinWorkingDays: 3,
};

/** Creates the Sample job, its one person and the screening setup a test call needs. */
export async function createSampleJob(database: Database, agents: AgentsService, actor: Actor): Promise<{ id: string }> {
  // A test call needs a published screening setup; HR never sees it by name.
  const agent = await agents.create(actor, {
    name: 'HRVoice screening',
    purpose: 'Screen candidates against the job description and requirements.',
    agentType: 'hiring',
    mustAskQuestions: [],
    transferPhones: [],
    knowledgeSourceIds: [],
  });
  await agents.publish(actor, agent.id, agent.versionId);

  const questions = QUESTIONS.map((label, i) => ({ id: `q${i + 1}`, label }));
  return withTenantContext(
    database.db,
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const rows = await tx.execute<{ id: string }>(sql`
        insert into jobs
          (organization_id, title, description, status, agent_id, screening_questions,
           requirements, created_by_user_id, is_sample)
        values (${actor.organizationId}, ${SAMPLE_JOB_TITLE}, ${DESCRIPTION}, 'open', ${agent.id},
                ${JSON.stringify(questions)}::jsonb, ${JSON.stringify(REQUIREMENTS)}::jsonb,
                ${actor.userId}, true)
        returning id`);
      const id = rows[0]?.id;
      if (!id) throw new Error('sample job insert returned no id');
      await tx.execute(sql`
        insert into candidates
          (organization_id, job_id, full_name, phone, country_code, source, screening_status,
           consent_at, consent_source)
        values (${actor.organizationId}, ${id}, ${SAMPLE_CANDIDATE_NAME}, ${SAMPLE_PHONE}, '+91',
                'manual', 'new', now(), 'customer')`);
      return { id };
    },
  );
}

/** True when the job is the Sample job of this workspace. */
export async function isSampleJob(database: Database, actor: Actor, jobId: string): Promise<boolean> {
  const rows = await withTenantContext(
    database.db,
    { organizationId: actor.organizationId, userId: actor.userId },
    (tx) =>
      tx.execute(sql`
        select 1 from jobs where id = ${jobId} and organization_id = ${actor.organizationId} and is_sample`),
  );
  return rows.length > 0;
}

/** Real calls (phone, /v1, careers form, links) never go to the Sample job: its person is not real. */
export async function assertNotSampleForRealCall(database: Database, actor: Actor, jobId: string): Promise<void> {
  if (await isSampleJob(database, actor, jobId)) {
    throw ApiError.conflict('The sample job can only be tried with a test call in your browser. It never phones anyone.');
  }
}

/**
 * One tap: removes the Sample job and its person. Its test calls are kept only as the cost
 * ledger's rows (which the app cannot delete), emptied of content and unlinked from the job, and
 * hidden from the calls list by the `deletedSample` mark. Anything that is not a sample job in
 * this workspace is a plain not-found.
 */
export async function deleteSampleJob(database: Database, actor: Actor, jobId: string): Promise<void> {
  await withTenantContext(
    database.db,
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const found = await tx.execute(sql`
        select 1 from jobs
        where id = ${jobId} and organization_id = ${actor.organizationId} and is_sample
        for update`);
      if (found.length === 0) throw ApiError.notFound('Job');
      await tx.execute(sql`
        update voice_sessions
        set transcript = null, summary = null, structured_answers = null, fit = null,
            job_id = null, candidate_id = null,
            provision_snapshot = coalesce(provision_snapshot, '{}'::jsonb) || '{"deletedSample": true}'::jsonb
        where job_id = ${jobId} and organization_id = ${actor.organizationId}`);
      // Candidates, knowledge links and the rest follow by foreign key.
      await tx.execute(sql`delete from jobs where id = ${jobId} and organization_id = ${actor.organizationId}`);
    },
  );
}
