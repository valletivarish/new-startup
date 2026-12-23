/**
 * The words and small rules of the assistant screens, kept apart from the components so they can be tested:
 * the state line, the one next step, which setup step a publish problem belongs to, and what changed between
 * two versions. Plain English for people who are not technical (.claude/skills/website-copy).
 */

import { SCREENING_LANGUAGE_LABEL, type ScreeningLanguage } from '../../lib/api';
import { isPremiumVoice, PREMIUM_LANGUAGES, VOICES, VOICE_STYLES, DEFAULT_VOICE, type VoicePersona } from '../../lib/voices';
import type { AssistantConfig, PublishProblem } from './assistants-api';

export const PREMIUM_MINUTES = 'A 2-minute call uses 3 minutes';

/** The free practice allowance the server counts in seconds, as "9 minutes" or "45 seconds". */
export function minutesLeft(seconds: number): string {
  if (seconds < 60) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  const m = Math.floor(seconds / 60);
  return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
}

export const languageCode = (tag: string): string => tag.trim().toLowerCase().slice(0, 2);
export const isLanguage = (code: string): code is ScreeningLanguage => code in SCREENING_LANGUAGE_LABEL;

/** Premium comes from the voice or the language, never from a setting, and counts once. */
export function premiumReason(config: Pick<AssistantConfig, 'identity'>): string | null {
  const voice = config.identity.voice ?? DEFAULT_VOICE;
  const language = languageCode(config.identity.primaryLanguage);
  const parts = [
    isPremiumVoice(voice) ? `the ${VOICES[voice].name} voice` : null,
    PREMIUM_LANGUAGES.includes(language) && isLanguage(language) ? SCREENING_LANGUAGE_LABEL[language] : null,
  ].filter(Boolean);
  return parts.length ? `This costs a bit more: with ${parts.join(' and ')}, a 2-minute call is charged as 3 minutes.` : null;
}

/** Where the next click leads: Set up while it is a draft, its results once it is live. */
export const openPath = (a: { id: string; status: string }) => `/assistants/${a.id}/${a.status === 'draft' ? 'setup' : 'results'}`;

export const FALLBACK_LABEL: Record<AssistantConfig['fallback'], string> = {
  take_message: 'Take a message',
  offer_callback: 'Offer a callback',
  pass_to_person: 'Pass to a person',
};

/** A document set's line: how many documents, how big, and whether they are ready. */
export function sourceLine(s: { documentCount: number; totalBytes: number; readyDocs: number; pendingDocs: number; failedDocs: number }): { text: string; state: 'ready' | 'reading' | 'failed' | 'empty' } {
  const n = `${s.documentCount} ${s.documentCount === 1 ? 'document' : 'documents'}`;
  const kb = s.totalBytes < 1024 ? `${s.totalBytes} B` : s.totalBytes < 1048576 ? `${Math.round(s.totalBytes / 1024)} KB` : `${(s.totalBytes / 1048576).toFixed(1)} MB`;
  const state = s.documentCount === 0 ? 'empty' : s.pendingDocs > 0 ? 'reading' : s.failedDocs > 0 ? 'failed' : 'ready';
  return { text: `${n}, ${kb}`, state };
}
export const SOURCE_STATE_LABEL = { ready: 'Ready', reading: 'Being read', failed: 'Some could not be read', empty: 'No documents yet' } as const;

export const DIRECTION_LABEL = { outgoing: 'Calls people', incoming: 'Answers calls' } as const;

/**
 * Each problem the publish check can name belongs to one control and one setup step. The control's id is
 * `field-` and the dotted path with dashes; the step is the card that holds it.
 */
export const controlId = (path: string) => `field-${path.replace(/[^a-z0-9]+/gi, '-')}`;

export type StepKey = 'goal' | 'questions' | 'knowledge' | 'actions' | 'sound';
export function stepOf(path: string): StepKey {
  if (/^(fields|outcomes|evaluation)/.test(path)) return 'questions';
  if (/^(fallback|handover|knowledge)/.test(path)) return 'knowledge';
  if (/^(actions|calendar)/.test(path)) return 'actions';
  if (/^(identity|conversation\.(style|pace|formality|maxCallSeconds))/.test(path) && !/^identity\.displayName/.test(path)) return 'sound';
  return 'goal';
}

/** The control a problem points at. A problem about a list ("outcomes") points at the list's own box. */
export function targetOf(problem: Pick<PublishProblem, 'field'>): { step: StepKey; id: string } {
  const f = problem.field.replace(/^configuration\./, '');
  // The language problems point at the language box, whichever of the two paths names them.
  const path = /^identity\.(primaryLanguage|languages)$/.test(f) ? 'identity.primaryLanguage' : f;
  return { step: stepOf(path), id: controlId(path || 'purpose') };
}

export interface NextStepInput {
  canEdit: boolean;
  dirty: boolean;
  status: string;
  hasDraft: boolean;
  hasUnpublishedChanges: boolean;
  problems: readonly PublishProblem[] | null;
  incoming: boolean;
}

/** The one thing to do next, as one line. It never says more than the page already knows. */
export function nextStep(i: NextStepInput): string {
  if (i.status === 'archived') return 'This assistant is archived. Copy it to make a new one.';
  if (!i.canEdit) return i.status === 'draft' ? 'Not live yet. Someone who can edit it will finish setting it up.' : 'You can look at it and read its results.';
  if (i.dirty) return 'Next: save your changes.';
  if (i.problems?.length) {
    // The panel lists each problem right below, so this line only counts them.
    return i.problems.length === 1 ? 'Next: one thing needs fixing before you can make it live.' : `Next: ${i.problems.length} things need fixing before you can make it live. Start with the first.`;
  }
  if (i.status === 'draft') return 'Next: hear a practice call, then make it live.';
  if (i.hasUnpublishedChanges) return 'Next: hear a practice call of your changes, then make them live.';
  if (i.status === 'paused') return 'Paused. Switch it back on when you want it to take calls again.';
  return i.incoming ? 'It is live. It answers the numbers you choose for it in Settings, Calling.' : 'It is live. Add people and call them from the Contacts tab.';
}

// What changed between two versions, as rows a person can read. ----------------------------------------

const yesNo = (v: boolean | null) => (v === null ? 'Not answered' : v ? 'Yes' : 'No');
const text = (s: string) => (s.trim() ? s.trim() : 'Empty');

/** Every setting a person can change, as label and value. Questions and results get one row each, named by their key. */
export function settingRows(c: AssistantConfig): { label: string; value: string }[] {
  const voice = (c.identity.voice ?? DEFAULT_VOICE) as VoicePersona;
  const language = languageCode(c.identity.primaryLanguage);
  const rows: { label: string; value: string }[] = [
    { label: 'Goal', value: text(c.purpose) },
    { label: 'Greeting', value: text(c.conversation.greeting) },
    { label: 'Closing', value: text(c.conversation.closing) },
    { label: 'Extra instructions', value: text(c.conversation.instructions) },
    { label: 'How it should sound', value: text(c.identity.persona) },
    { label: 'Language', value: isLanguage(language) ? SCREENING_LANGUAGE_LABEL[language] : c.identity.primaryLanguage },
    { label: 'Voice', value: VOICES[voice]?.name ?? String(voice) },
    { label: 'Speaking style', value: VOICE_STYLES[c.conversation.style]?.label ?? c.conversation.style },
    { label: 'Pace', value: c.conversation.pace },
    { label: 'Formality', value: c.conversation.formality },
    { label: 'Call length', value: c.conversation.maxCallSeconds ? minutesLeft(c.conversation.maxCallSeconds) : 'The longest call your company allows' },
    { label: 'Kind of call', value: c.callPurpose === 'promotional' ? 'Sales and marketing' : c.callPurpose === 'service' ? 'Service' : 'Not chosen' },
    { label: 'Decides a job, loan, medical care or house', value: yesNo(c.affectsAPerson) },
    { label: 'When it cannot answer', value: FALLBACK_LABEL[c.fallback] ?? 'Take a message' },
    { label: 'Actions', value: c.actions?.length ? `${c.actions.length} ${c.actions.length === 1 ? 'action' : 'actions'}` : 'None' },
    { label: 'Calendar', value: c.calendar ? `On, ${c.calendar.meetingMinutes} minutes, ${c.calendar.noticeHours} hours notice` : 'Off' },
  ];
  for (const f of c.fields) {
    rows.push({ label: `Question ${f.key}`, value: `${f.label} (${f.type.replace('_', ' ')}${f.required ? ', must ask' : f.ask ? '' : ', not asked'})` });
  }
  for (const o of c.outcomes) rows.push({ label: `Result ${o.code}`, value: `${o.label}${o.when ? `: ${o.when}` : ''}` });
  return rows;
}

export interface Change {
  label: string;
  before: string | null;
  after: string | null;
}

/** The settings that differ, in the order they are shown. A row missing on one side is shown as "Not there". */
export function compareVersions(a: AssistantConfig, b: AssistantConfig): Change[] {
  const left = new Map(settingRows(a).map((r) => [r.label, r.value]));
  const right = new Map(settingRows(b).map((r) => [r.label, r.value]));
  const labels = [...new Set([...left.keys(), ...right.keys()])];
  return labels
    .filter((l) => left.get(l) !== right.get(l))
    .map((label) => ({ label, before: left.get(label) ?? null, after: right.get(label) ?? null }));
}

/** Longest call a person may set, in whole minutes, against the company's own limit. null: fine. */
export function callLengthProblem(minutes: number | null, longestSeconds: number | null): string | null {
  if (minutes === null) return null;
  if (!Number.isFinite(minutes) || minutes < 1) return 'The shortest call is 1 minute.';
  const cap = Math.min(30, longestSeconds ? Math.floor(longestSeconds / 60) : 30);
  if (minutes > cap) return `The longest call is ${cap} ${cap === 1 ? 'minute' : 'minutes'}.`;
  return null;
}

/** A survey or feedback assistant (or any promotional one) can be heard in the browser; nothing rings yet. */
export const NOT_RINGING = 'You can hear it in your browser. Ringing people with it is not available yet.';

/** The one next step on an assistant's row, with where it leads. null for an archived one. */
export function rowNext(a: { id: string; status: string; hasUnpublishedChanges: boolean; callsLast7Days: number; direction: string }): { label: string; href: string } | null {
  const at = (tab: string) => `/assistants/${a.id}/${tab}`;
  if (a.status === 'archived') return null;
  if (a.status === 'draft') return { label: 'Finish setting up', href: at('setup') };
  if (a.hasUnpublishedChanges) return { label: 'Make changes live', href: at('setup') };
  if (a.status === 'paused') return { label: 'Switch it back on', href: at('setup') };
  return a.callsLast7Days > 0 ? { label: 'See results', href: at('results') } : { label: a.direction === 'incoming' ? 'Hear a practice call' : 'Add people', href: at(a.direction === 'incoming' ? 'practice' : 'people') };
}

// The limits a save must meet (BRD 01 section 4). Over-long text is named, never cut. ---------------------------

interface Limit {
  path: string;
  max: number;
  what: string;
}
const LIMITS: Limit[] = [
  { path: 'purpose', max: 500, what: 'The goal' },
  { path: 'identity.persona', max: 500, what: 'How it should sound' },
  { path: 'conversation.greeting', max: 300, what: 'The greeting' },
  { path: 'conversation.closing', max: 300, what: 'The closing' },
  { path: 'conversation.instructions', max: 4000, what: 'Extra instructions' },
];
export const limitOf = (path: string): number | null => LIMITS.find((l) => l.path === path)?.max ?? null;

const pick = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);

/** Problems by control path, in the words the server uses on save. Empty when the settings fit. */
export function limitProblems(c: AssistantConfig): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of LIMITS) {
    const v = pick(c, l.path);
    if (typeof v === 'string' && v.trim().length > l.max) out[l.path] = `${l.what} can be up to ${l.max.toLocaleString('en-US')} characters.`;
  }
  if (c.fields.length > 15) out['fields'] = 'Ask up to 15 questions.';
  c.fields.forEach((f, i) => {
    if (f.label.length > 300) out[`fields.${i}.label`] = 'A question can be up to 300 characters.';
  });
  if (c.outcomes.length > 8) out['outcomes'] = 'Use up to 8 results.';
  c.outcomes.forEach((o, i) => {
    if (o.label.length > 40) out[`outcomes.${i}.label`] = 'A result name can be up to 40 characters.';
    if (o.when.length > 200) out[`outcomes.${i}.when`] = 'The rule for a result can be up to 200 characters.';
  });
  return out;
}

/** What is sent on save: blank choices and blank lines dropped, so typing a new line never makes a bad option. */
export function cleanConfig(c: AssistantConfig): AssistantConfig {
  return {
    ...c,
    fields: c.fields.map((f) => ({ ...f, options: f.type === 'choice' ? f.options.map((o) => o.trim()).filter(Boolean) : [] })),
  };
}

/** A key made from a question's words: lower case, underscores, 40 characters at most, never one already taken. */
export function slugKey(label: string, taken: readonly string[], fallback: string): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || fallback;
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`;
  return key;
}

/** The key a new question or result gets until its words decide it. */
export const isAutoKey = (key: string, prefix: string) => new RegExp(`^${prefix}_\\d+$`).test(key);

const SAMPLE: Record<string, string> = {
  first_name: 'Priya',
  name: 'Priya Sharma',
  company: 'City Foods',
  appointment_time: 'Friday at 4 pm',
  order_number: 'A1042',
  items: 'two pizzas and a salad',
  amount: '640',
  address: '12 MG Road',
};

/** The text as a call would say it for a sample person. A name nobody can fill in stays in its braces so it is seen. */
export function preview(text: string, keys: readonly string[]): string {
  return text.replace(/\{\{\s*([A-Za-z0-9_]*)\s*\}\}/g, (whole, key: string) => {
    const k = key.toLowerCase();
    return SAMPLE[k] ?? (keys.includes(k) ? `[${k.replace(/_/g, ' ')}]` : whole);
  });
}

export interface PersonLine {
  id: string;
  name: string;
  phone: string | null;
  calls: number;
  lastAt: string;
  lastResult: string | null;
  direction: 'in' | 'out';
}

/** One line per person from a newest-first list of calls. A call with nobody behind it (an unknown caller) has no line. */
export function peopleFromCalls(calls: readonly { startedAt: string; direction: 'in' | 'out'; who: { id: string; name: string; phone: string | null } | null; result: { label: string } | null }[]): PersonLine[] {
  const seen = new Map<string, PersonLine>();
  for (const c of calls) {
    if (!c.who) continue;
    const found = seen.get(c.who.id);
    if (found) found.calls += 1;
    else seen.set(c.who.id, { id: c.who.id, name: c.who.name, phone: c.who.phone, calls: 1, lastAt: c.startedAt, lastResult: c.result?.label ?? null, direction: c.direction });
  }
  return [...seen.values()];
}

/** The question asked once before a call to someone with no usable agreement (03 G10). */
export const consentQuestion = (reason: string) => (reason === 'consent_expired' ? 'Is it still OK to call them?' : 'Is it OK to call this person?');

/** Added beside the server's problems: the starting point answers from documents, and this assistant has chosen none. */
export const NO_DOCUMENTS_CHOSEN: PublishProblem = {
  code: 'documents_not_chosen',
  field: 'knowledge',
  message: 'This assistant answers from your documents. Add a group of documents under “Files it can read”.',
};

/** The server's problems plus this one when the starting point needs documents and none are chosen (null while either is unknown). */
export function withDocumentsCheck(problems: PublishProblem[] | null, needsDocuments: boolean, chosen: number | undefined): PublishProblem[] | null {
  if (!problems || !needsDocuments || chosen !== 0 || problems.some((p) => p.code === 'documents_missing' || p.code === NO_DOCUMENTS_CHOSEN.code)) return problems;
  return [...problems, NO_DOCUMENTS_CHOSEN];
}
