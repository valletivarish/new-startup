/**
 * One request of an action: built from the settings and the inputs, sent through safe-fetch, and the reply judged.
 * A call and the Test button both go through here, so what is tested is what runs.
 *
 * Nothing in what this returns carries a secret: the values are scrubbed out of every text, and `reason` is always
 * one of the plain sentences below, never the supplier's own error text.
 */

import { createHash } from 'node:crypto';

import type { SafeFetchRequest, SafeFetchResult } from '../net/safe-fetch.js';
import { BUILT_IN_INPUTS, type ActionInputDef, type ActionSettings } from './schema.js';

export type Value = string | number | boolean;
export type Values = Record<string, Value>;

export const MAX_BODY_BYTES = 10 * 1024;
export const MAX_REPLY_BYTES = 64 * 1024;
export const ANSWER_CHARS = 2000;

/** A secret opened for one request. */
export interface OpenSecret {
  kind: 'bearer' | 'header' | 'basic';
  /** bearer token, header value or the password. */
  value: string;
  username?: string;
}

export interface Prepared {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
  /** Every text that must never be shown: the secret, its parts and its encoded forms. */
  hide: string[];
}

export const isBuiltIn = (name: string) => (BUILT_IN_INPUTS as readonly string[]).includes(name);

/** The text with every secret form replaced. Short values are scrubbed too: a leak of "1234" is still a leak. */
export function scrub(text: string, hide: readonly string[]): string {
  let out = text;
  // The JSON-escaped form too: a secret with a quote or backslash comes back escaped in a JSON reply.
  // Some encoders (PHP) also write "/" as "\/".
  const forms = hide.flatMap((h) => (h ? [h, JSON.stringify(h).slice(1, -1), JSON.stringify(h).slice(1, -1).replaceAll('/', '\\/')] : []));
  for (const h of [...new Set(forms)].sort((a, b) => b.length - a.length)) out = out.split(h).join('[hidden]');
  return out;
}

/** What `kind` of failure: one plain sentence for the person, never the supplier's words. */
export const REASONS = {
  not_public: 'That address is not public.',
  bad_address: 'We could not use that address.',
  unreachable: 'We could not reach that address.',
  too_large: 'The reply was too large (over 64 KB).',
  wrong_type: 'The reply was not JSON or text.',
  unreadable: 'The reply could not be read.',
  redirect: 'Your system sent us to another address. We do not follow that.',
  body_too_large: 'What would be sent is over 10 KB.',
  no_secret: 'The secret this action uses is missing. Save it again.',
  secrets_off: 'Secrets are not set up on this server yet.',
} as const;
export const tookLonger = (seconds: number) => `Your system took longer than ${seconds} second${seconds === 1 ? '' : 's'}.`;
export const said = (status: number, hasSecret = true) =>
  status === 401 || status === 403
    ? `Your system said no (code ${status}).${hasSecret ? ' Check the secret.' : ' This action has no sign-in set. Check whether your system needs one.'}`
    : status === 404 ? `Your system could not find it (code ${status}).`
    : status >= 500 ? `Your system had a problem (code ${status}).` : `Your system said no (code ${status}).`;

/** Make the input values the action takes: only the ones it defines, checked against their type. Returns what is wrong, if anything. */
export function checkInputs(defs: readonly ActionInputDef[], raw: Record<string, unknown>, url = ''): { values: Values; problems: string[] } {
  const values: Values = {};
  const problems: string[] = [];
  for (const d of defs) {
    if (isBuiltIn(d.name)) continue; // set by the system, never by the assistant
    const v = raw[d.name];
    if (v === undefined || v === null || v === '') {
      if (d.required) problems.push(`${d.name} is missing${d.description ? ` (${d.description})` : ''}.`);
      continue;
    }
    if (d.type === 'number') {
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
      if (Number.isFinite(n)) values[d.name] = n;
      else problems.push(`${d.name} must be a number.`);
    } else if (d.type === 'yes_no') {
      const yes = v === true || (typeof v === 'string' && /^(yes|true)$/i.test(v.trim()));
      const no = v === false || (typeof v === 'string' && /^(no|false)$/i.test(v.trim()));
      if (yes || no) values[d.name] = yes;
      else problems.push(`${d.name} must be yes or no.`);
    } else {
      const s = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : null;
      if (s === null || s === '') problems.push(`${d.name} must be text.`);
      // eslint-disable-next-line no-control-regex
      else if (/[\u0000-\u001f\u007f]/.test(s)) problems.push(`${d.name} has characters that cannot be sent.`);
      else if (d.type === 'choice' ? !d.choices.includes(s) : s.length > d.maxLength) {
        problems.push(d.type === 'choice' ? `${d.name} must be one of: ${d.choices.join(', ')}.` : `${d.name} can be up to ${d.maxLength} characters.`);
      } else values[d.name] = s;
    }
  }
  // '.' and '..' in the address would move the request to another path of the same host.
  for (const m of url.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)) {
    if (/^\.{1,2}$/.test(String(values[m[1]!] ?? ''))) problems.push(`${m[1]} has characters that cannot be sent.`);
  }
  return { values, problems };
}

/** The same inputs always make the same text, whatever order they came in. */
export const canonical = (v: Values) => JSON.stringify(Object.keys(v).sort().map((k) => [k, v[k]]));

/** Made from the call, the action and the exact inputs: every try, and every repeat in one call, sends the same one. */
export const idempotencyKey = (voiceSessionId: string, actionName: string, v: Values) =>
  createHash('sha256').update(`${voiceSessionId}\n${actionName.toLowerCase()}\n${canonical(v)}`).digest('hex').slice(0, 40);

/**
 * The request for these settings and values. `system` holds callerNumber and callId when the call has them;
 * an input the action defines as built-in is filled from there only. Null with a reason when it cannot be built.
 */
export function prepare(
  a: ActionSettings,
  values: Values,
  ctx: { callId: string; key: string; system: Partial<Record<(typeof BUILT_IN_INPUTS)[number], string>> },
  secret: OpenSecret | null,
): { ok: true; req: Prepared } | { ok: false; reason: string } {
  const all: Values = { ...values };
  for (const d of a.inputs) {
    if (!isBuiltIn(d.name)) continue;
    const v = ctx.system[d.name as (typeof BUILT_IN_INPUTS)[number]];
    if (v === undefined || v === '') return { ok: false, reason: d.name === 'callerNumber' ? 'This call has no caller number.' : 'This call has no id.' };
    all[d.name] = v;
  }
  const inPath = new Set<string>();
  const gaps: string[] = [];
  const filled = a.url.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (_m, n: string) => {
    inPath.add(n);
    const v = all[n];
    // '.' and '..' would move the request to another path of the same host.
    if (v === undefined || /^\.{1,2}$/.test(String(v))) gaps.push(n);
    return encodeURIComponent(String(v));
  });
  if (gaps.length) return { ok: false, reason: `${gaps[0]} is needed in the address.` };
  const rest = Object.entries(all).filter(([k]) => !inPath.has(k));

  let url: URL;
  try {
    url = new URL(filled);
    // Whatever the parser makes of the address, a value from the call never chooses where the request (and its secret) goes.
    if (url.origin !== new URL(a.url.replace(/\{[A-Za-z][A-Za-z0-9_]*\}/g, 'x')).origin) return { ok: false, reason: REASONS.bad_address };
  } catch {
    return { ok: false, reason: REASONS.bad_address };
  }
  let body: string | undefined;
  if (a.kind === 'read') for (const [k, v] of rest) url.searchParams.append(k, String(v));
  else if (rest.length > 0) body = JSON.stringify(Object.fromEntries(rest));
  if (body !== undefined && Buffer.byteLength(body) > MAX_BODY_BYTES) return { ok: false, reason: REASONS.body_too_large };

  const headers: Record<string, string> = {
    'user-agent': 'Nexstopp-Action/1',
    accept: 'application/json, text/plain;q=0.9',
    'idempotency-key': ctx.key,
    'x-call-id': ctx.callId,
  };
  for (const h of a.headers) headers[h.name.toLowerCase()] = h.value;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const hide: string[] = [];
  if (a.access.type !== 'none') {
    if (!secret) return { ok: false, reason: REASONS.no_secret };
    if (a.access.type === 'bearer') headers['authorization'] = `Bearer ${secret.value}`;
    else if (a.access.type === 'basic') {
      const pair = Buffer.from(`${secret.username ?? ''}:${secret.value}`).toString('base64');
      headers['authorization'] = `Basic ${pair}`;
      hide.push(pair, secret.username ?? '');
    } else if (a.access.headerName) headers[a.access.headerName.toLowerCase()] = secret.value;
    hide.push(secret.value, encodeURIComponent(secret.value));
  }
  return { ok: true, req: { method: a.method, url: url.toString(), headers, body, hide: hide.filter((h) => h.length > 0) } };
}

/** What the Test button shows was sent: the same request with every secret hidden. */
export function shown(req: Prepared) {
  const u = new URL(req.url);
  return {
    method: req.method,
    url: scrub(u.toString(), req.hide),
    headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, scrub(v, req.hide)])),
    body: req.body === undefined ? null : scrub(req.body, req.hide),
  };
}

export type Outcome =
  | { status: 'done'; httpStatus: number; kept: string; excerpt: string; tries: number }
  | { status: 'failed' | 'too_slow' | 'not_confirmed'; reason: string; httpStatus: number | null; sent: boolean; tries: number };

// JSON or plain text. A web page (text/html) is usually a sign-in page or an error page, not the answer.
const TEXTUAL = /^(text\/(plain|csv)|application\/([a-z0-9.+-]*\+)?json)(\s*;|\s*$)/i;

/** The value at a path like `items.0.name`, or undefined. */
function pick(root: unknown, path: string): unknown {
  let cur = root;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const asText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v) ?? '');

/** Only the fields the person chose; with none chosen, the reply cut short. */
function keep(a: ActionSettings, text: string, json: unknown, isJson: boolean, hide: readonly string[]): string {
  // Scrub before cutting, so a secret that straddles the cut is not left half-shown.
  const s = (t: string) => scrub(t, hide);
  if (a.keepFields.length === 0) return s(isJson ? JSON.stringify(json) : text).slice(0, ANSWER_CHARS);
  if (!isJson) return s(text).slice(0, ANSWER_CHARS);
  const lines = a.keepFields.flatMap((f) => {
    const v = pick(json, f);
    return v === undefined ? [] : [`${f}: ${s(asText(v)).slice(0, 500)}`];
  });
  return (lines.length ? lines.join('\n') : 'The reply had none of the fields to keep.').slice(0, ANSWER_CHARS);
}

function judge(a: ActionSettings, res: Extract<SafeFetchResult, { ok: true }>, hide: readonly string[], tries: number): Outcome {
  const write = a.kind === 'write';
  const seen = { httpStatus: res.status, sent: true, tries };
  if (res.status >= 300 && res.status < 400) {
    return { status: write ? 'not_confirmed' : 'failed', reason: REASONS.redirect, ...seen };
  }
  if (res.status >= 400) {
    // A refusal means nothing changed; a server fault after a change was sent means we cannot tell.
    return { status: write && res.status >= 500 ? 'not_confirmed' : 'failed', reason: said(res.status, a.access.type !== 'none'), ...seen };
  }
  const text = res.body.toString('utf8');
  const isJson = /json/i.test(res.contentType ?? '');
  let json: unknown;
  let problem: string | null = null;
  if (text.length > 0 && !TEXTUAL.test(res.contentType ?? '')) problem = REASONS.wrong_type;
  else if (isJson && text.length > 0) {
    try {
      json = JSON.parse(text);
    } catch {
      problem = REASONS.unreadable;
    }
  }
  // A change the system accepted (2xx) is done, whatever its reply looks like.
  if (problem && !write) return { status: 'failed', reason: problem, ...seen };
  const kept = problem ? '' : keep(a, text, json, isJson, hide);
  return { status: 'done', httpStatus: res.status, kept: scrub(kept, hide), excerpt: problem ? '' : scrub(isJson && json !== undefined ? JSON.stringify(json) : text, hide).slice(0, ANSWER_CHARS), tries };
}

const RETRY_STATUS = new Set([502, 503, 504]);

/**
 * Send it, trying again where the settings allow. All tries share the time limit and carry the same
 * Idempotency-Key (it is a header of `req`). A write is tried again only when the person ticked that
 * their system ignores repeated requests.
 */
export async function execute(
  a: ActionSettings,
  req: Prepared,
  deps: { safeFetch: (r: SafeFetchRequest) => Promise<SafeFetchResult>; now?: () => number },
  signal?: AbortSignal,
): Promise<Outcome> {
  const now = deps.now ?? Date.now;
  const deadline = now() + a.timeoutSeconds * 1000;
  const write = a.kind === 'write';
  const maxTries = write && !a.retryWrites ? 1 : a.tries;
  let tries = 0;
  let sentEver = false;

  for (;;) {
    const left = deadline - now();
    if (left <= 0 || signal?.aborted) {
      return write && sentEver
        ? { status: 'not_confirmed', reason: tookLonger(a.timeoutSeconds), httpStatus: null, sent: true, tries }
        : { status: write ? 'failed' : 'too_slow', reason: tookLonger(a.timeoutSeconds), httpStatus: null, sent: sentEver, tries };
    }
    tries += 1;
    const res = await deps.safeFetch({
      url: req.url,
      method: a.method,
      headers: req.headers,
      ...(req.body === undefined ? {} : { body: req.body }),
      timeoutMs: left,
      maxBytes: MAX_REPLY_BYTES,
      ...(signal ? { signal } : {}),
    });
    sentEver ||= !res.ok ? res.sent : true;
    const more = tries < maxTries;

    if (res.ok) {
      if (more && RETRY_STATUS.has(res.status)) continue;
      return judge(a, res, req.hide, tries);
    }
    // Refused before anything was sent: never a reason to retry, and a write has not happened.
    if (res.reason === 'not_public' || res.reason === 'bad_address') {
      return { status: 'failed', reason: REASONS[res.reason], httpStatus: null, sent: false, tries };
    }
    if (res.reason === 'unreachable' && more) continue;
    const unsure = write && res.sent;
    if (res.reason === 'timed_out') {
      return { status: unsure ? 'not_confirmed' : write ? 'failed' : 'too_slow', reason: tookLonger(a.timeoutSeconds), httpStatus: null, sent: res.sent, tries };
    }
    const reason = res.reason === 'too_large' ? REASONS.too_large : res.reason === 'redirect' ? REASONS.redirect : REASONS.unreachable;
    return { status: unsure ? 'not_confirmed' : 'failed', reason, httpStatus: null, sent: res.sent, tries };
  }
}
