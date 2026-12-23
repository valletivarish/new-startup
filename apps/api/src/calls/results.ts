/**
 * What a call about any subject leaves behind, read from the transcript (ADR-012 point 7):
 * the agent's saved fields (validated by type), ONE outcome from its list, and a neutral summary.
 *
 * Every saved value must rest on the person's own words: the model has to quote them, and a value
 * whose quote is not in one of the person's lines is dropped. Nothing is guessed.
 * Never throws: a call's transcript is kept regardless; missing results show as missing.
 */

import type { AgentConfiguration } from '../agents/configuration.js';
import { DATA_RULE, oneLine, untrustedBlock } from '../hiring/guardrails.js';
import { jsonWithRetry, type ExtractDeps } from '../hiring/screening-extract.js';
import { llmFor } from '../llm/registry.js';

export type SavedValue = string | number | boolean;

export interface CallResults {
  /** Only the fields the person actually answered. */
  fields: Record<string, SavedValue>;
  outcome: string | null;
  summary: string | null;
  /** They asked to speak to a person instead of the assistant (E13). */
  askedForPerson: boolean;
}

export interface ResultsInput {
  fields: AgentConfiguration['fields'];
  outcomes: AgentConfiguration['outcomes'] | readonly { code: string; label: string; when: string }[];
  transcript: readonly { role: string; message: string }[];
}

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    outcome: { type: 'STRING' },
    asked_for_person: { type: 'STRING' },
    fields: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { key: { type: 'STRING' }, value: { type: 'STRING' }, quote: { type: 'STRING' } },
        required: ['key', 'value', 'quote'],
      },
    },
  },
  required: ['summary', 'outcome', 'asked_for_person', 'fields'],
};

/** Letters and digits only, lower-case: a quote matches however punctuation or spacing was written. */
const squash = (t: string) => t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** One value in the field's type, or undefined when it does not fit (the field then stays empty). */
export function coerce(field: ResultsInput['fields'][number], raw: string): SavedValue | undefined {
  const v = raw.trim();
  if (!v) return undefined;
  switch (field.type) {
    case 'text':
      return v.slice(0, 500);
    case 'number': {
      const n = Number(v.replace(/,/g, ''));
      return Number.isFinite(n) ? n : undefined;
    }
    case 'yes_no': {
      const t = v.toLowerCase();
      return ['yes', 'true', 'y'].includes(t) ? true : ['no', 'false', 'n'].includes(t) ? false : undefined;
    }
    case 'date': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
      if (!m) return undefined;
      const d = new Date(`${v}T00:00:00Z`);
      return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() + 1 === Number(m[2]) && d.getUTCDate() === Number(m[3]) ? v : undefined;
    }
    case 'rating': {
      const n = Number(v);
      return Number.isInteger(n) && n >= 1 && n <= 5 ? n : undefined;
    }
    case 'choice':
      return field.options.find((o) => o.toLowerCase() === v.toLowerCase());
  }
}

const transcriptLines = (transcript: ResultsInput['transcript']) =>
  transcript
    .filter((t) => t.message.trim())
    .map((t) => `${t.role === 'user' ? 'Person' : 'Assistant'}: ${oneLine(t.message)}`)
    .join('\n');

function prompt(input: ResultsInput): string {
  const fields = input.fields.map((f) => {
    const how = f.type === 'choice' ? `one of: ${f.options.join(' | ')}` : { text: 'short text', number: 'a number, digits only', yes_no: 'yes or no', date: 'a date as YYYY-MM-DD', rating: 'a whole number from 1 to 5' }[f.type];
    return `- ${f.key}: ${f.label} (${how})`;
  });
  const outcomes = input.outcomes.map((o) => `- ${o.code}: ${o.label}${o.when ? `. ${o.when}` : ''}`);
  return [
    'You read a phone call transcript and report only what the person actually said.',
    'For each field, give the value and in "quote" the exact words from a Person line that it rests on, copied as spoken. Leave a field out when the person did not say it. Never guess, never infer from the Assistant lines.',
    'Choose exactly one outcome code from the list that best describes how the call ended, or an empty string if none fits.',
    'In "asked_for_person" copy the exact words from a Person line where they asked to speak to a human, or to someone at the company, instead of the assistant. Leave it empty when they did not; asking whether they are talking to a machine, or asking for a call back, is not that.',
    'Write a 2-3 sentence neutral summary in plain words of what was said and agreed. No opinion of the person and no advice about them.',
    DATA_RULE,
    '',
    'Fields:',
    fields.join('\n') || '(none)',
    '',
    'Outcomes:',
    outcomes.join('\n') || '(none)',
    '',
    untrustedBlock('transcript', transcriptLines(input.transcript), 60_000),
  ].join('\n');
}

export async function extractCallResults(input: ResultsInput, deps: ExtractDeps): Promise<CallResults | null> {
  const llm = llmFor(deps);
  const said = input.transcript.filter((t) => t.role === 'user' && t.message.trim());
  if (!llm.configured() || said.length === 0) return null;
  try {
    const parsed = await jsonWithRetry(llm, { prompt: prompt(input), temperature: 0, maxOutputTokens: 2048, schema: SCHEMA }, deps.retryDelayMs);
    const spoken = squash(said.map((t) => t.message).join(' '));
    const byKey = new Map(input.fields.map((f) => [f.key, f]));
    const fields: Record<string, SavedValue> = {};
    for (const item of Array.isArray(parsed['fields']) ? parsed['fields'] : []) {
      const r = (item ?? {}) as Record<string, unknown>;
      const field = byKey.get(String(r['key'] ?? ''));
      const quote = squash(String(r['quote'] ?? ''));
      // No quote, or a quote the person never said: the field stays empty.
      if (!field || quote.length < 1 || !spoken.includes(quote) || field.key in fields) continue;
      const value = coerce(field, String(r['value'] ?? ''));
      if (value !== undefined) fields[field.key] = value;
    }
    const code = String(parsed['outcome'] ?? '').trim();
    const summary = typeof parsed['summary'] === 'string' ? parsed['summary'].trim().slice(0, 1500) : '';
    const askedFor = squash(String(parsed['asked_for_person'] ?? ''));
    return {
      fields,
      outcome: input.outcomes.some((o) => o.code === code) ? code : null,
      summary: summary || null,
      askedForPerson: askedFor.length > 0 && spoken.includes(askedFor),
    };
  } catch {
    return null;
  }
}

const STOP_SCHEMA = {
  type: 'OBJECT',
  properties: { asked: { type: 'BOOLEAN' }, quote: { type: 'STRING' } },
  required: ['asked', 'quote'],
};

/**
 * Did the person ask not to be called again? A second look after every call, because during a call the model
 * sometimes says "we won't call you again" without using stop_calling, and then nothing is saved.
 * Rests on the person's own words, like every saved value. Throws when the model can't be reached,
 * so the caller can try again: a request like this must not be lost to an outage.
 */
export async function askedNotToBeCalled(transcript: ResultsInput['transcript'], deps: ExtractDeps): Promise<boolean> {
  const llm = llmFor(deps);
  const said = transcript.filter((t) => t.role === 'user' && t.message.trim());
  if (!llm.configured() || said.length === 0) return false;
  const parsed = await jsonWithRetry(
    llm,
    {
      prompt: [
        'You read a phone call transcript, in any language, and answer one question: did the person ask not to be phoned again?',
        'Yes when they clearly asked not to be called any more, to be taken off the list, or not to be contacted again, and did not take it back later in the call.',
        'No when they only ended this call, were busy, asked to be called at another time, said they are not interested, or complained without asking for the calls to stop. No when only the Assistant said it.',
        'In "quote" copy the exact words from a Person line that asked for it, as spoken; leave it empty for no.',
        DATA_RULE,
        '',
        untrustedBlock('transcript', transcriptLines(transcript), 60_000),
      ].join('\n'),
      temperature: 0,
      maxOutputTokens: 512,
      schema: STOP_SCHEMA,
    },
    deps.retryDelayMs,
  );
  const quote = squash(String(parsed['quote'] ?? ''));
  return parsed['asked'] === true && quote.length > 0 && squash(said.map((t) => t.message).join(' ')).includes(quote);
}
