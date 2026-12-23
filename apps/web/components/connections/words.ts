/**
 * The words and small rules of Connections, kept apart from the components so they can be tested: names a person
 * types against the names the server keeps, the state of a connection, how a run went, and who uses what.
 * Plain English for people who are not technical (.claude/skills/website-copy).
 */

import type { ActionBody, ActionInput, Connection, SecretKind, WebAction } from './api';

/** The inputs the system fills from the call. The assistant is never asked for them. */
export const BUILT_IN = [
  { name: 'callerNumber', label: 'The caller’s number' },
  { name: 'callId', label: 'The call’s id' },
] as const;
export const isBuiltIn = (name: string) => BUILT_IN.some((b) => b.name === name);
export const builtInLabel = (name: string) => BUILT_IN.find((b) => b.name === name)?.label ?? name;

/** "find_order" as people read it: "Find order". */
export function plainName(name: string): string {
  const t = name.replace(/_+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** What a person typed ("Find order") as the name the server wants ("find_order"). Empty when nothing usable was typed. */
export function nameFromText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 40)
    .replace(/_+$/, '');
}

/** The {names} in a web address, each once, in order. */
export function placeholdersIn(url: string): string[] {
  return [...new Set([...url.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((m) => m[1]!))];
}

/** Placeholders that are neither an input nor filled by the system: the form offers to add them. */
export const missingInputs = (url: string, inputs: readonly { name: string }[]): string[] =>
  placeholdersIn(url).filter((p) => !isBuiltIn(p) && !inputs.some((i) => i.name === p));

export const KIND_LABEL = { read: 'Look something up', write: 'Change something' } as const;
export const INPUT_TYPE_LABEL: Record<ActionInput['type'], string> = { text: 'Words', number: 'A number', yes_no: 'Yes or no', choice: 'One of a list' };
export const SECRET_KIND_LABEL: Record<SecretKind, string> = { bearer: 'Token', header: 'Header value', basic: 'User name and password' };

/** How an action's run went, from the call's own words (outcome) or, for older runs, its status. */
export function outcomeKey(run: { outcome?: string | null; status?: string | null }): 'done' | 'failed' | 'denied' | 'not_confirmed' | 'too_slow' | null {
  const o = run.outcome ?? run.status ?? '';
  if (o === 'done' || o === 'ok') return 'done';
  if (o === 'failed') return 'failed';
  if (o === 'denied') return 'denied';
  if (o === 'not_confirmed') return 'not_confirmed';
  if (o === 'too_slow' || o === 'timed_out') return 'too_slow';
  return null;
}
export const OUTCOME_LABEL = { done: 'Done', failed: 'Did not work', denied: 'Not allowed', not_confirmed: 'Not confirmed', too_slow: 'Too slow' } as const;
export const OUTCOME_TONE = { done: 'success', failed: 'danger', denied: 'warning', not_confirmed: 'warning', too_slow: 'warning' } as const;
export const outcomeText = (run: { outcome?: string | null; status?: string | null }): string => {
  const k = outcomeKey(run);
  return k ? OUTCOME_LABEL[k] : '';
};

/** "Appointment reminders", "A and B" or "A, B and 2 more". */
export function listNames(names: readonly string[], max = 2): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length <= max) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  const rest = names.length - max;
  return `${names.slice(0, max).join(', ')} and ${rest} more`;
}

/** Which assistants use an action, or that none does. */
export const usedByText = (usedBy: readonly { name: string }[]): string =>
  usedBy.length ? `Used by ${listNames(usedBy.map((u) => u.name))}` : 'No assistant uses it yet';

export function deleteActionBody(a: Pick<WebAction, 'name' | 'usedBy'>): string {
  return a.usedBy.length
    ? `${listNames(a.usedBy.map((u) => u.name), 5)} ${a.usedBy.length === 1 ? 'uses' : 'use'} “${plainName(a.name)}”. They stop having it as soon as you delete it. Calls already in progress finish as they are.`
    : `Nothing uses “${plainName(a.name)}”. This can’t be undone.`;
}

/** What the secret is used for, or why it cannot be deleted. */
export const secretUsedText = (usedBy: readonly { name: string }[]): string =>
  usedBy.length ? `Used by ${listNames(usedBy.map((u) => plainName(u.name)))}` : 'Not used by an action yet';

export const STATE_LABEL = { connected: 'Connected', needs_attention: 'Needs attention', not_connected: 'Not connected yet' } as const;
export const STATE_TONE = { connected: 'success', needs_attention: 'warning', not_connected: 'neutral' } as const;

/** The row's title. The hiring system keeps its plain name; the server's own name for it is used in its message. */
export const connectionTitle = (c: Pick<Connection, 'kind' | 'label'>): string => (c.kind === 'records' ? 'Hiring system' : c.label);

/** What to do about a connection, in one sentence. The server's sentence wins; messaging is not built. */
export function connectionAdvice(c: Pick<Connection, 'status' | 'message'>): string | null {
  if (c.status === 'connected') return null;
  return c.message;
}

/** "Checked 24 Dec, 10:00 am", or that it has not been checked. */
export const checkedText = (iso: string | null, format: (iso: string) => string): string => (iso ? `Last checked ${format(iso)}` : 'Not checked yet');

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** [1,2,3,4,5,6] as "Monday to Saturday"; other sets as a list of short names. */
export function daysText(days: readonly number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return 'Every day';
  const full = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  if (d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1]! + 1)) return `${full[d[0]! - 1]} to ${full[d.at(-1)! - 1]}`;
  return d.map((x) => WEEK[x - 1]).join(', ');
}

/** Moves the item at `from` one place up or down. Returns the same list when it cannot move. */
export function moveItem<T>(list: readonly T[], from: number, by: -1 | 1): T[] {
  const to = from + by;
  if (to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/** The fields a saved action keeps, as a draft the form edits: one line each for the parts kept of the reply. */
export const keepFieldsText = (f: readonly string[]): string => f.join('\n');
export const keepFieldsFrom = (text: string): string[] => text.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);

/** Whether two bodies say the same thing: the form is "changed" only when they differ. */
export const sameBody = (a: ActionBody, b: ActionBody): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The place a request goes to, without its path, for the warning before a change is sent. */
export function hostOf(url: string): string {
  const m = /^https?:\/\/([^/?#]+)/i.exec(url.trim());
  return m?.[1] ?? '';
}

/** Where in the form a server message about this field belongs. Fields the form has no box for go to the top. */
export function fieldKey(field: string): string {
  const f = field.replace(/^configuration\./, '');
  if (f === '(body)') return 'form';
  return f;
}
