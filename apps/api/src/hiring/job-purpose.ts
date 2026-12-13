/**
 * "Is this a real hiring role?" check (docs/security/ai-guardrails.md, threat 2).
 *
 * Run when a job is saved or set Active. A cheap Gemini JSON call reads the title and description.
 * Clearly not a hiring role (a sales pitch, a collection notice, a survey, a message campaign, a
 * fee-for-a-job scam) flags the job: it can't place real candidate calls, and the platform admin
 * sees an audit event. Sales and collections JOBS are hiring roles and pass.
 *
 * Never throws. A model error or an unsure answer is "unclear": the job passes, and the audit
 * trail logs it.
 */

import type { AuditService } from '../audit/audit.service.js';
import { DATA_RULE, untrustedBlock } from './guardrails.js';
import type { JobsService, Actor } from './jobs.service.js';
import type { LlmConfig } from '../llm/llm.js';
import { modelJson } from './requirements.js';

export type PurposeVerdict = 'hiring' | 'not_hiring' | 'unclear';

export const JOB_PURPOSE_BLOCKED_MESSAGE =
  "This job doesn't look like a hiring role, so HRVoice won't call candidates for it. Contact support if this is a mistake.";

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    verdict: { type: 'STRING', enum: ['hiring', 'not_hiring', 'unclear'] },
    reason: { type: 'STRING' },
  },
  required: ['verdict', 'reason'],
};

function purposePrompt(input: { title: string; description: string }): string {
  return [
    'You check whether the text below describes a real job that a company is hiring for in India, so that a phone screening of applicants makes sense.',
    'hiring: any real role someone could be employed in, including sales, telecalling, customer support, field, loan, collections or recovery jobs. The role itself may involve selling or collecting; that is still hiring.',
    'not_hiring: the text is clearly something else: a product or service pitch, an offer or advertisement, a debt-collection or payment demand aimed at the person called, a survey or poll, a political or religious message, a harassment or threat, or a "job" where applicants must pay a fee, deposit or share bank, OTP or ID details.',
    'unclear: too little text to tell, or you are not sure. When in doubt, answer hiring or unclear, never not_hiring.',
    'reason: one short sentence.',
    DATA_RULE,
    '',
    untrustedBlock('job title', input.title, 300),
    untrustedBlock('job description', input.description, 8_000),
  ].join('\n');
}

/** Never throws; a missing key, model error or unreadable answer is "unclear". */
export async function classifyJobPurpose(
  input: { title: string; description: string },
  deps: LlmConfig,
): Promise<{ verdict: PurposeVerdict; reason: string }> {
  if (!deps.apiKey.trim()) return { verdict: 'unclear', reason: 'not configured' };
  try {
    const raw = await modelJson(purposePrompt(input), SCHEMA, deps);
    const verdict = raw['verdict'];
    const reason = typeof raw['reason'] === 'string' ? raw['reason'].slice(0, 200) : '';
    if (verdict === 'hiring' || verdict === 'not_hiring') return { verdict, reason };
    return { verdict: 'unclear', reason };
  } catch (err) {
    return { verdict: 'unclear', reason: `check failed: ${err instanceof Error ? err.message : 'error'}`.slice(0, 200) };
  }
}

/**
 * Check one job and store the result. 'not_hiring' flags it; 'hiring' passes; 'unclear' passes but keeps
 * any stored result (unclear is logged). Never throws: saving a job never fails because of this check.
 */
export async function screenJobPurpose(
  deps: { jobs: Pick<JobsService, 'get' | 'setPurposeCheck'>; audit: AuditService; llm: LlmConfig },
  actor: Actor,
  jobId: string,
): Promise<PurposeVerdict> {
  try {
    const job = await deps.jobs.get(actor, jobId);
    const { verdict, reason } = await classifyJobPurpose(
      { title: job.title, description: job.description },
      deps.llm,
    );
    // Only a definite answer overwrites. An unsure answer (or a model error) must not clear a flag.
    if (verdict === 'unclear') await deps.jobs.setPurposeCheck(actor, jobId, 'ok', true);
    else await deps.jobs.setPurposeCheck(actor, jobId, verdict === 'not_hiring' ? 'flagged' : 'ok');
    if (verdict !== 'hiring') {
      await deps.audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: verdict === 'not_hiring' ? 'hiring.job_purpose_flagged' : 'hiring.job_purpose_unclear',
        resourceType: 'job',
        resourceId: jobId,
        metadata: { reason, title: job.title.slice(0, 120) },
      });
    }
    return verdict;
  } catch {
    return 'unclear';
  }
}
