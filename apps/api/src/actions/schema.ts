/**
 * A web action's settings (BRD 05 4.2): what a person can save, and the pinned copy a published version keeps.
 *
 * `ActionInput` is what the screen sends and what the database keeps; `PinnedAction` is the same settings plus the
 * action's id, copied into a published version and into a call's plan. A secret's value is never in either:
 * `access.secretId` points at it, and the value is opened only at the moment of a request.
 */

import { z } from 'zod';

import { forbiddenSentences } from '../agents/publish-check.js';
import type { FieldError } from '../errors.js';
import { addressProblem } from '../net/safe-fetch.js';
import { CALENDAR_TOOL_NAMES } from '../receptionist/calendar-tools.js';
import { TOOL_SCHEMAS, type ToolSchema } from '../receptionist/tools.js';

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
/** Inputs the system fills from the call; the assistant is never given them and cannot choose them. */
export const BUILT_IN_INPUTS = ['callerNumber', 'callId'] as const;
export const MAX_INPUTS = 10;
export const MAX_FIXED_HEADERS = 5;
export const MAX_KEPT_FIELDS = 20;
export const MAX_ACTIONS_PER_ASSISTANT = 10;

/** Names an action cannot take: the call's own tools. */
const RESERVED = new Set(['take_message', 'look_up', 'stop_calling', 'end_call', ...TOOL_SCHEMAS.map((t) => t.name), ...CALENDAR_TOOL_NAMES]);

const Input = z.object({
  name: z.string().regex(NAME, 'Start with a letter, then letters, numbers and underscores, up to 40.'),
  type: z.enum(['text', 'number', 'yes_no', 'choice']).default('text'),
  required: z.boolean().default(true),
  description: z.string().trim().max(200).default(''),
  /** Text only: 1 to 1,000. */
  maxLength: z.number().int().min(1).max(1000).default(200),
  /** Choice only: up to 20. */
  choices: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
});
export type ActionInputDef = z.infer<typeof Input>;

const FixedHeader = z.object({
  name: z.string().trim().regex(/^[A-Za-z0-9-]{1,60}$/, 'A header name has letters, numbers and hyphens.'),
  value: z.string().max(300).regex(/^[\x20-\x7e]*$/, 'A header value has plain characters only.'),
});

const Access = z.object({
  type: z.enum(['none', 'bearer', 'basic', 'header']).default('none'),
  /** The secret to send. Its kind must match: bearer, basic or header. */
  secretId: z.string().uuid().nullable().default(null),
  /** For type header: the header the secret goes in. */
  headerName: z.string().trim().regex(/^[A-Za-z0-9-]{1,60}$/).nullable().default(null),
});

export const ActionInput = z
  .object({
    name: z.string().trim(),
    description: z.string().trim().min(1, 'Say what it does and when to use it.').max(300, 'The description can be up to 300 characters.'),
    kind: z.enum(['read', 'write']).default('read'),
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
    // A URL parser drops tabs and line breaks, so "https://<tab>/{h}" would make the placeholder the host.
    // eslint-disable-next-line no-control-regex
    url: z.string().trim().min(1).max(2000, 'The address can be up to 2,000 characters.').refine((u) => !/[\u0000-\u0020\u007f]/.test(u), 'The address cannot have spaces or line breaks.'),
    inputs: z.array(Input).max(MAX_INPUTS, 'Use up to 10 inputs.').default([]),
    access: Access.prefault({}),
    headers: z.array(FixedHeader).max(MAX_FIXED_HEADERS, 'Add up to 5 fixed headers.').default([]),
    timeoutSeconds: z.number().int().min(1).max(8).default(5),
    tries: z.number().int().min(1).max(3).optional(),
    retryWrites: z.boolean().default(false),
    keepFields: z.array(z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/, 'A field is a name, or a path like items.0.name.')).max(MAX_KEPT_FIELDS, 'Keep up to 20 fields.').default([]),
    failureLine: z.string().trim().max(200, 'The failure line can be up to 200 characters.').default(''),
    confirmFirst: z.boolean().optional(),
  })
  .strict();
export type ActionInput = z.infer<typeof ActionInput>;

/** The action as stored and as pinned: defaults filled in. */
export interface ActionSettings {
  name: string;
  description: string;
  kind: 'read' | 'write';
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  inputs: ActionInputDef[];
  access: { type: 'none' | 'bearer' | 'basic' | 'header'; secretId: string | null; headerName: string | null };
  headers: { name: string; value: string }[];
  timeoutSeconds: number;
  tries: number;
  retryWrites: boolean;
  keepFields: string[];
  failureLine: string;
  confirmFirst: boolean;
}
export type PinnedAction = ActionSettings & { id: string };

/** Defaults the person did not choose: a read tries twice, a write once and asks first. */
export function withDefaults(i: ActionInput): ActionSettings {
  return {
    ...i,
    tries: i.tries ?? (i.kind === 'read' ? 2 : 1),
    confirmFirst: i.confirmFirst ?? i.kind === 'write',
  };
}

const NEVER_HEADER = /^(host|content-length|connection|transfer-encoding|authorization|upgrade|te|trailer|cookie|idempotency-key|user-agent|x-call-id|content-type|proxy-.*)$/i;
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;
const WORDS = 'Callers cannot be asked for this over the phone.';

/** Every placeholder of an address template. */
export const placeholdersOf = (url: string) => [...url.matchAll(PLACEHOLDER)].map((m) => m[1]!);

/**
 * What is wrong with these settings, in words for the form. `allowPrivate` is the local test setting: it lets
 * an http address and a port through; the address is still checked in full at every run.
 */
export function problemsWith(s: ActionSettings, opts: { allowPrivate: boolean }): FieldError[] {
  const out: FieldError[] = [];
  const bad = (field: string, message: string) => out.push({ field, message });

  if (!NAME.test(s.name)) bad('name', 'Start with a letter, then letters, numbers and underscores, up to 40.');
  else if (RESERVED.has(s.name.toLowerCase())) bad('name', 'The assistant already has something called that. Choose another name.');
  if (s.kind === 'read' && s.method !== 'GET') bad('method', 'Looking something up uses GET.');
  if (s.kind === 'write' && s.method === 'GET') bad('method', 'A change uses POST, PUT, PATCH or DELETE.');
  if (s.kind === 'write' && s.tries > 1 && !s.retryWrites) bad('tries', 'A change is tried once unless you tick "My system ignores repeated requests".');

  // The address: no placeholder in the host, every placeholder is an input, https and a public host.
  const names = new Set(s.inputs.map((i) => i.name));
  const authority = /^https?:\/\/(?![/\\])([^/?#]*)/i.exec(s.url)?.[1];
  // Without a literal "https://" a parser may still read a host out of the rest ("https:{h}"), so it is refused.
  if (authority === undefined) bad('url', 'Enter a full address that starts with https://');
  else if (authority.includes('{')) bad('url', 'The part of the address before the first / cannot have a {placeholder}.');
  for (const p of placeholdersOf(s.url)) if (!names.has(p) && !(BUILT_IN_INPUTS as readonly string[]).includes(p)) bad('url', `{${p}} is not one of the inputs.`);
  const probe = s.url.replace(PLACEHOLDER, 'x');
  if (opts.allowPrivate) {
    if (!/^https?:\/\/[^/?#\s]+/i.test(probe)) bad('url', 'Enter a full address that starts with https://');
  } else {
    const p = addressProblem(probe);
    if (p) bad('url', p);
  }

  const seen = new Set<string>();
  s.inputs.forEach((i, n) => {
    const f = `inputs.${n}`;
    if (seen.has(i.name.toLowerCase())) bad(`${f}.name`, 'Each input needs its own name.');
    seen.add(i.name.toLowerCase());
    if (i.type === 'choice' && i.choices.length < 2) bad(`${f}.choices`, 'A choice needs at least two values.');
    // A caller must never be asked for a code, PIN, password, card, bank or ID number.
    if (forbiddenSentences(`${i.name.replace(/_/g, ' ')}. ${i.description}`).length) bad(`${f}.description`, WORDS);
  });
  if (forbiddenSentences(`${s.name.replace(/_/g, ' ')}. ${s.description}`).length) bad('description', WORDS);
  if (forbiddenSentences(s.failureLine).length) bad('failureLine', WORDS);

  if (s.access.type === 'none') {
    if (s.access.secretId) bad('access.secretId', 'Choose how to send the secret, or remove it.');
  } else if (!s.access.secretId) bad('access.secretId', 'Choose a secret.');
  if (s.access.type === 'header') {
    if (!s.access.headerName) bad('access.headerName', 'Say which header the secret goes in.');
    else if (NEVER_HEADER.test(s.access.headerName) && s.access.headerName.toLowerCase() !== 'authorization') bad('access.headerName', 'That header is set by the system.');
  }
  s.headers.forEach((h, n) => {
    if (NEVER_HEADER.test(h.name)) bad(`headers.${n}.name`, h.name.toLowerCase() === 'authorization' ? 'Use "How to sign in" for the authorization header.' : 'That header is set by the system.');
  });
  return out;
}

/** What the model is told about an action: its name, what it does, and only the inputs it may choose. */
export function toolSchemaOf(a: ActionSettings): ToolSchema {
  const chosen = a.inputs.filter((i) => !(BUILT_IN_INPUTS as readonly string[]).includes(i.name));
  const regex = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    name: a.name,
    description: a.description,
    properties: Object.fromEntries(
      chosen.map((i) => {
        const type = i.type === 'number' ? 'number' : i.type === 'yes_no' ? 'boolean' : 'string';
        const how = i.type === 'choice' ? ` One of: ${i.choices.join(', ')}.` : '';
        return [
          i.name,
          {
            type,
            description: `${i.description}${how}`.trim() || i.name,
            ...(type === 'string' ? { maxLength: i.type === 'choice' ? 100 : i.maxLength } : {}),
            ...(i.type === 'choice' ? { pattern: `^(${i.choices.map(regex).join('|')})$` } : {}),
          },
        ];
      }),
    ),
    required: chosen.filter((i) => i.required).map((i) => i.name),
  };
}
