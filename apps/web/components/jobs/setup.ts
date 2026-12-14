import { VOICE_STYLES } from '../../lib/voices';
import { SCREENING_LANGUAGE_LABEL, VOICE_LABEL, type Job, type JobKnowledgeSource, type KnowledgeWarning } from '../../lib/api';
import { requirementLines } from '../candidates/fit';

/**
 * Whether a job is ready for calls, from saved data only: text typed but not saved never
 * counts. Mirrors the backend (CallContextCompiler): a description of 20 characters or more
 * goes into every call, and so do files attached to the job.
 */

export const MIN_DESCRIPTION = 20;

/** Calls for this job carry its description: saved text of 20+ characters, or attached files. */
export function hasJobDescription(job: Pick<Job, 'description' | 'hasJdDocs'>): boolean {
  return job.hasJdDocs || (job.description ?? '').trim().length >= MIN_DESCRIPTION;
}

/** The questions as they will be saved: trimmed, blanks dropped. */
export function cleanQuestions(questions: readonly string[]): string[] {
  return questions.map((q) => q.trim()).filter(Boolean);
}

export function sameQuestions(a: readonly string[], b: readonly string[]): boolean {
  const x = cleanQuestions(a);
  const y = cleanQuestions(b);
  return x.length === y.length && x.every((q, i) => q === y[i]);
}

export interface Readiness {
  /** preparing: only files, still being read. */
  description: 'saved' | 'preparing' | 'missing';
  questions: number;
  /** How many requirements calls are checked against (optional). */
  requirements: number;
  /** The workspace's calling number, as the telephony status reports it. unknown: it couldn't be read. */
  line: 'connected' | 'not-connected' | 'checking' | 'unknown';
  status: string;
  /** The description is in: test calls can start. */
  ready: boolean;
  /** Ready, and the calling number is connected: phone calls can start too. */
  phoneReady: boolean;
}

export function jobReadiness(
  job: Pick<Job, 'description' | 'hasJdDocs' | 'status' | 'screeningQuestions' | 'requirements'>,
  sources: readonly Pick<JobKnowledgeSource, 'readyDocs' | 'pendingDocs'>[],
  line: Readiness['line'] = 'checking',
): Readiness {
  const description =
    hasJobDescription(job) || sources.some((s) => s.readyDocs > 0)
      ? 'saved'
      : sources.some((s) => s.pendingDocs > 0)
        ? 'preparing'
        : 'missing';
  const ready = description === 'saved';
  return {
    description,
    questions: job.screeningQuestions?.length ?? 0,
    requirements: requirementLines(job.requirements).length,
    line,
    status: job.status,
    ready,
    phoneReady: ready && line === 'connected',
  };
}

/** What the job's "The call" card says about readiness. */
export function callCardText(line: Readiness['line']): string {
  return line === 'connected' ? 'Ready to call.' : 'Ready for test calls in your browser.';
}

/** "Kore (female) · Warm · English": the voice, style and language of the call, in the words HR uses. */
export function callVoiceLine(job: Pick<Job, 'voicePersona' | 'voiceStyle' | 'screeningLanguage'>): string {
  return [
    job.voicePersona ? VOICE_LABEL[job.voicePersona] : '',
    job.voiceStyle ? VOICE_STYLES[job.voiceStyle].label : '',
    SCREENING_LANGUAGE_LABEL[job.screeningLanguage],
  ]
    .filter(Boolean)
    .join(' · ');
}

function joinAnd(parts: string[]): string {
  return parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** The job's status in words: an open job without a calling number can only take test calls. */
export function jobStatusLabel(r: Pick<Readiness, 'status' | 'line'>): string | null {
  return r.status === 'open' && r.line !== 'connected' && r.line !== 'checking' ? 'Active · browser test calls only' : null;
}

/** One line for the job's header. Null while the agent or the line is still being checked, so it never flips. */
export function readinessLine(r: Readiness): string | null {
  if (r.line === 'checking') return null;
  if (r.status === 'closed') return 'This job is closed.';
  if (r.phoneReady) {
    return r.status === 'open' ? 'Ready for calls.' : 'Set up for calls. Make the job active when you start calling.';
  }
  if (r.ready) {
    const why =
      r.line === 'unknown'
        ? 'Test calls in your browser work now. Phone calls need your calling number connected.'
        : 'Phone calls start once your calling number is connected. Test calls in your browser work now.';
    return r.status === 'open' ? why : `${why} Make the job active when you start calling.`;
  }
  const todo: string[] = [];
  if (r.description === 'missing') todo.push('add the job description');
  if (r.description === 'preparing') todo.push('wait for the description file to be read');
  return `Before calling, ${joinAnd(todo)}.`;
}

/** One plain sentence per document a call placed now would cut or skip. */
export function knowledgeWarningLines(warnings: readonly KnowledgeWarning[] | undefined): string[] {
  return (warnings ?? []).map((w) =>
    w.reason === 'too_long'
      ? `Part of your documents won’t reach the call: ${w.document} is too long. Shorten it or split it.`
      : w.reason === 'processing'
        ? `${w.document} is still being read. Calls placed now won’t use it.`
        : `${w.document} couldn’t be read. Calls placed now won’t use it. Try uploading it again.`,
  );
}
