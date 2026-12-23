import type { Problem, Steps } from './types.js';
import { hm, isObj, norm, weekday } from './util.js';

const COMMON = ['id', 'type', 'name'];
const KEYS: Record<string, string[]> = {
  say: ['text', 'mode', 'interruptible', 'next'],
  ask: ['text', 'save_as', 'required', 'answer', 'attempts', 'timeout_seconds', 'rules', 'otherwise', 'next', 'on_no_reply', 'on_unclear', 'on_timeout'],
  check: ['rules', 'otherwise'],
  save: ['find', 'save_as', 'answer', 'next', 'on_unclear'],
  web: ['action_id', 'inputs', 'keep', 'next', 'on_timeout', 'on_failure'],
  docs: ['source_ids', 'question', 'next', 'on_not_found', 'on_failure'],
  person: ['numbers', 'whisper', 'ring_seconds', 'hours', 'on_failure'],
  book: ['action', 'minutes', 'day_from', 'time_from', 'save_as', 'next', 'on_no_times', 'on_failure'],
  end: ['outcome', 'closing'],
};
const ARROWS = ['next', 'otherwise', 'on_no_reply', 'on_unclear', 'on_timeout', 'on_failure', 'on_not_found', 'on_no_times'];
const OPS = ['is', 'is_not', 'more_than', 'less_than', 'between', 'one_of', 'is_empty', 'not_empty'];
const TIME_OPS = ['before', 'after', 'between', 'weekday'];
const SAVE_AS = /^[a-z][a-z0-9_]{0,39}$/;
const scalar = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v);
const within = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

function answerOk(a: unknown): boolean {
  if (!isObj(a)) return false;
  const only = (...k: string[]) => Object.keys(a).every((x) => x === 'type' || k.includes(x));
  switch (a.type) {
    case 'text': return only('max_chars') && (a.max_chars === undefined || within(a.max_chars, 1, 300));
    case 'number': {
      const ok = (x: unknown) => x === undefined || (typeof x === 'number' && Number.isFinite(x));
      return only('min', 'max') && ok(a.min) && ok(a.max) && (a.min === undefined || a.max === undefined || (a.min as number) <= (a.max as number));
    }
    case 'yes_no': case 'date': return only();
    case 'choice':
      return only('options') && Array.isArray(a.options) && a.options.length >= 2 && a.options.length <= 10 &&
        a.options.every((o) => typeof o === 'string' && o.length >= 1 && o.length <= 40) &&
        new Set(a.options.map(norm)).size === a.options.length;
    default: return false;
  }
}

function ruleOk(r: unknown): boolean {
  if (!isObj(r) || typeof r.go !== 'string' || Object.keys(r).some((k) => k !== 'if' && k !== 'go') || !isObj(r.if)) return false;
  const c = r.if, v = c.value;
  const arr = (n?: number) => Array.isArray(v) && v.length > 0 && (n === undefined || v.length === n) && v.every(scalar);
  if ('time' in c) {
    if (c.time !== 'now' || typeof c.op !== 'string' || !TIME_OPS.includes(c.op) || Object.keys(c).length !== 3) return false;
    if (c.op === 'weekday') return arr() ? (v as unknown[]).every((d) => weekday(d) !== '') : weekday(v) !== '';
    return c.op === 'between' ? arr(2) && (v as unknown[]).every((x) => !isNaN(hm(x))) : !isNaN(hm(v));
  }
  if (typeof c.detail !== 'string' || typeof c.op !== 'string' || !OPS.includes(c.op)) return false;
  if (Object.keys(c).some((k) => !['detail', 'op', 'value'].includes(k))) return false;
  if (c.op === 'is_empty' || c.op === 'not_empty') return v === undefined;
  return c.op === 'between' ? arr(2) : c.op === 'one_of' ? arr() : scalar(v);
}

export function parseSteps(input: unknown): { steps: Steps } | { problems: Problem[] } {
  const out: Problem[] = [];
  const add = (stepId: string | null, step: number | null, message: string, field?: string, code = 'shape') =>
    out.push({ stepId, step, field, code, message, blocks: true });
  if (!isObj(input) || !Array.isArray(input.items)) return { problems: [{ stepId: null, step: null, code: 'shape', message: 'The steps could not be read.', blocks: true }] };
  for (const k of Object.keys(input)) if (!['start', 'items', 'layout'].includes(k)) add(null, null, `The steps have a setting '${k}' that is not known.`, k, 'unknown_key');
  if (typeof input.start !== 'string') add(null, null, 'The steps need a first step.', 'start');
  if (input.items.length < 1 || input.items.length > 40) add(null, null, 'A set of steps needs 1 to 40 steps.', 'items', 'limit');
  if (input.layout !== undefined && !(isObj(input.layout) && Object.values(input.layout).every((p) => isObj(p) && Object.keys(p).length === 2 && Number.isFinite(p.x) && Number.isFinite(p.y)))) add(null, null, 'The positions of the steps could not be read.', 'layout');
  const ids = new Set<string>(), saved = new Set<string>();
  input.items.forEach((raw: unknown, i: number) => {
    const row = i + 1, L = `Step ${row}`;
    if (!isObj(raw)) { add(null, row, `${L} could not be read.`); return; }
    const id = typeof raw.id === 'string' ? raw.id : null;
    const p = (msg: string, field?: string, code = 'shape') => add(id, row, `${L} ${msg}`, field, code);
    if (id === null || !/^s\d+$/.test(id) || id.length > 12) p("needs an id of 's' and digits, up to 12 characters.", 'id');
    else if (ids.has(id)) p('uses an id that another step already has.', 'id', 'duplicate_id');
    else ids.add(id);
    const type = raw.type;
    if (typeof type !== 'string' || !KEYS[type]) { p('has a type that is not known.', 'type'); return; }
    for (const k of Object.keys(raw)) if (!COMMON.includes(k) && !KEYS[type]!.includes(k)) p(`has a setting '${k}' that is not known.`, k, 'unknown_key');
    if (typeof raw.name !== 'string' || raw.name.length < 1 || raw.name.length > 60) p('needs a name of 1 to 60 characters.', 'name', 'limit');
    const text = (k: string, max = 1000, required = true) => {
      const v = raw[k];
      if (v === undefined && !required) return;
      if (typeof v !== 'string') p(`needs '${k}' as text.`, k);
      else if (v.length > max) p(`has more than ${max} characters in '${k}'.`, k, 'limit');
    };
    const key = (k: string, required = true) => {
      if (raw[k] === undefined && !required) return;
      if (typeof raw[k] !== 'string' || !SAVE_AS.test(raw[k] as string)) p(`needs '${k}' with lowercase letters, digits and _, starting with a letter, up to 40 characters.`, k, 'limit');
      else saved.add(raw[k] as string);
    };
    const answer = () => { if (raw.answer !== undefined && !answerOk(raw.answer)) p("has an answer type that is not valid.", 'answer'); };
    const rules = (required: boolean) => {
      const r = raw.rules;
      if (r === undefined && !required) return;
      if (!Array.isArray(r) || r.length > 8) p('needs a list of up to 8 rules.', 'rules', 'limit');
      else if (!r.every(ruleOk)) p('has a rule that is not complete or not valid.', 'rules');
    };
    for (const a of ARROWS) if (raw[a] !== undefined && typeof raw[a] !== 'string') p(`has '${a}' that is not a step.`, a);
    switch (type) {
      case 'say':
        text('text');
        if (raw.mode !== undefined && raw.mode !== 'exact' && raw.mode !== 'guided') p("needs 'mode' to be exact or guided.", 'mode');
        if (raw.interruptible !== undefined && typeof raw.interruptible !== 'boolean') p("needs 'interruptible' to be true or false.", 'interruptible');
        if (raw.interruptible === false && typeof raw.text === 'string' && raw.text.length > 300) p('cannot be interrupted and has more than 300 characters.', 'text', 'limit');
        break;
      case 'ask':
        text('text'); key('save_as'); answer(); rules(false);
        if (raw.required !== undefined && typeof raw.required !== 'boolean') p("needs 'required' to be true or false.", 'required');
        if (raw.attempts !== undefined && !within(raw.attempts, 1, 3)) p('needs 1 to 3 attempts.', 'attempts', 'limit');
        if (raw.timeout_seconds !== undefined && !within(raw.timeout_seconds, 30, 300)) p('needs a time limit of 30 to 300 seconds.', 'timeout_seconds', 'limit');
        break;
      case 'check': rules(true); break;
      case 'save': text('find'); key('save_as'); answer(); break;
      case 'web': {
        if (typeof raw.action_id !== 'string' || !raw.action_id) p('needs a web action.', 'action_id');
        const flat = isObj(raw.inputs) && Object.values(raw.inputs).every((v) => typeof v === 'string');
        if (!flat) p("needs 'inputs' as names and saved answers.", 'inputs');
        const keep = raw.keep;
        if (!isObj(keep) || Object.keys(keep).length > 20) p('keeps up to 20 reply fields.', 'keep', 'limit');
        else for (const k of Object.values(keep)) {
          if (!isObj(k) || Object.keys(k).some((x) => x !== 'save_as' && x !== 'type') || typeof k.save_as !== 'string' || !SAVE_AS.test(k.save_as) || !answerOk(k.type)) p('keeps a reply field that is not valid.', 'keep');
          else saved.add(k.save_as);
        }
        break;
      }
      case 'docs':
        if (!Array.isArray(raw.source_ids) || raw.source_ids.length < 1 || raw.source_ids.length > 5 || !raw.source_ids.every((s) => typeof s === 'string')) p('needs 1 to 5 documents.', 'source_ids', 'limit');
        text('question', 1000, false);
        break;
      case 'person':
        if (!Array.isArray(raw.numbers) || raw.numbers.length < 1 || raw.numbers.length > 2 || !raw.numbers.every((s) => typeof s === 'string')) p('needs 1 or 2 numbers.', 'numbers', 'limit');
        text('whisper', 200);
        if (raw.ring_seconds !== undefined && !within(raw.ring_seconds, 15, 45)) p('needs a ring time of 15 to 45 seconds.', 'ring_seconds', 'limit');
        if (raw.hours !== undefined && !(isObj(raw.hours) && Object.keys(raw.hours).every((x) => x === 'from' || x === 'to') && !isNaN(hm(raw.hours.from)) && !isNaN(hm(raw.hours.to)))) p("needs 'hours' as times like 09:00.", 'hours');
        break;
      case 'book':
        if (!['book', 'move', 'cancel', 'message'].includes(raw.action as string)) p('needs an action: book, move, cancel or message.', 'action');
        if (!within(raw.minutes, 1, 480)) p('needs a length of 1 to 480 minutes.', 'minutes', 'limit');
        key('save_as', false);
        for (const k of ['day_from', 'time_from']) if (raw[k] !== undefined && typeof raw[k] !== 'string') p(`needs '${k}' as a saved answer.`, k);
        break;
      default:
        if (typeof raw.outcome !== 'string') p('needs an outcome.', 'outcome', 'needs_outcome'); else text('outcome', 60);
        text('closing', 300);
    }
  });
  if (saved.size > 30) add(null, null, 'An assistant can save up to 30 answers.', 'save_as', 'limit');
  return out.length ? { problems: out } : { steps: input as unknown as Steps };
}
