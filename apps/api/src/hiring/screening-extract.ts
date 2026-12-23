/**
 * Post-call extraction for own-loop screens: the job's must-ask answers and a
 * short summary, read from the transcript by the LLM. Same output shape the
 * review screen already reads for provider-hosted calls.
 *
 * Never throws: a call's transcript is saved regardless; missing answers just
 * show as missing.
 */

import { LlmError, type LlmConfig, type LlmJsonRequest } from '../llm/llm.js';
import { llmFor } from '../llm/registry.js';
import { scrubHireAdvice } from './review-chat.js';
import { DATA_RULE, oneLine, untrustedBlock } from './guardrails.js';

export interface ExtractDeps extends LlmConfig {
  /** Wait before a retry after a rate limit or server error; grows with each attempt. */
  retryDelayMs?: number;
}

export interface ExtractInput {
  questions: readonly { id: string; label: string }[];
  transcript: readonly { role: string; message: string }[];
  language: 'en' | 'hi' | string;
}

export interface ExtractResult {
  summary: string | null;
  answers: Record<string, string>;
}

const EMPTY: ExtractResult = { summary: null, answers: {} };

function buildPrompt(input: ExtractInput): string {
  const lines = input.transcript
    .filter((t) => t.message.trim())
    .map((t) => `${t.role === 'user' ? 'Candidate' : 'Agent'}: ${oneLine(t.message)}`)
    .join('\n');
  const questions = input.questions.map((q) => `- ${q.id}: ${q.label}`).join('\n');
  return [
    'You read a phone screening transcript and report only what the candidate actually said.',
    'For each question id, give the candidate\'s answer in a short phrase, in English.',
    'Leave the answer empty when the candidate did not answer it. Never guess.',
    'Then write a 2-3 sentence neutral summary of what was collected.',
    'Never recommend hiring or rejecting, and never rate or rank the candidate.',
    'Only candidate lines count as answers; agent lines are never answers. Report an answer only if the candidate said it.',
    DATA_RULE,
    '',
    'Questions:',
    questions || '(none)',
    '',
    untrustedBlock('transcript', lines, 60_000),
  ].join('\n');
}

const EXTRACT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    answers: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { id: { type: 'STRING' }, answer: { type: 'STRING' } },
        required: ['id', 'answer'],
      },
    },
  },
  required: ['summary', 'answers'],
};

/** A busy model (429) or a server error is usually gone in seconds; a lost extraction is lost for good. */
export async function jsonWithRetry(
  llm: ReturnType<typeof llmFor>,
  request: LlmJsonRequest,
  retryDelayMs = 3000,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await llm.json(request);
    } catch (err) {
      if (!(err instanceof LlmError && err.transient) || attempt >= 2) throw err;
      await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
    }
  }
}

export async function extractScreeningResult(
  input: ExtractInput,
  deps: ExtractDeps,
): Promise<ExtractResult> {
  const llm = llmFor(deps);
  if (!llm.configured() || input.transcript.length === 0) return EMPTY;

  try {
    const request = { prompt: buildPrompt(input), temperature: 0, maxOutputTokens: 2048, schema: EXTRACT_SCHEMA };
    const parsed = await jsonWithRetry(llm, request, deps.retryDelayMs);
    const allowed = new Set(input.questions.map((q) => q.id));
    const answers: Record<string, string> = {};
    if (Array.isArray(parsed.answers)) {
      for (const a of parsed.answers) {
        if (!a || typeof a !== 'object') continue;
        const id = String((a as Record<string, unknown>)['id'] ?? '');
        const answer = String((a as Record<string, unknown>)['answer'] ?? '').trim();
        if (allowed.has(id) && answer) answers[id] = answer;
      }
    }
    const summary =
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? scrubHireAdvice(parsed.summary) || null
        : null;
    return { summary, answers };
  } catch {
    return EMPTY;
  }
}
