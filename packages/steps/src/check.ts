import { parseSteps } from './parse.js';
import { ARROW_KEYS, SYSTEM_OUTCOMES, type AnswerType, type Known, type Problem, type Rule, type Step, type Steps } from './types.js';
import { isDate, isObj, norm, num } from './util.js';

const WORD = /\{\{\s*([^{}]*?)\s*\}\}/g;
export const wordsIn = (t: string): string[] => [...t.matchAll(WORD)].map((m) => m[1] ?? '');

/** Keys a step saves when it finishes normally. */
export function savedBy(st: Step): string[] {
  if (st.type === 'ask' || st.type === 'save') return [st.save_as];
  if (st.type === 'web') return Object.values(st.keep).map((k) => k.save_as);
  return st.type === 'book' && st.save_as ? [st.save_as] : [];
}

/** Arrows out of a step; `saves` is true when the step's own answers are in place on that arrow. */
export function edgesOf(st: Step): { to: string; saves: boolean }[] {
  const out: { to: string; saves: boolean }[] = [];
  for (const k of ARROW_KEYS) if (st[k]) out.push({ to: st[k]!, saves: k === 'next' || k === 'otherwise' });
  for (const r of rulesOf(st)) if (r.go) out.push({ to: r.go, saves: true });
  return out;
}

const textsOf = (st: Step): string[] => (
  st.type === 'say' || st.type === 'ask' ? [st.text] : st.type === 'end' ? [st.closing] : st.type === 'person' ? [st.whisper] : st.type === 'docs' && st.question ? [st.question] : []
).filter((t) => typeof t === 'string'); // wrong-typed values are the shape check's to report

const rulesOf = (st: Step): Rule[] => ((st.type === 'ask' || st.type === 'check') && Array.isArray(st.rules) ? st.rules : []).filter((r) => r && typeof r === 'object' && r.if && typeof r.if === 'object');

function internal(address: string): boolean | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]+)/i.exec(address.trim());
  if (!m) return null;
  const h = m[1]!.toLowerCase().replace(/^\[|\]$/g, '');
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (v4) { const [a, b] = [Number(v4[1]), Number(v4[2])]; return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168); }
  return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') || h === '::1' || /^(fc|fd|fe80|::ffff)/.test(h);
}

export function checkSteps(input: unknown, known: Known): Problem[] {
  try { return run(input, known); } catch {
    return [{ stepId: null, step: null, code: 'unreadable', message: 'The steps could not be checked.', blocks: true }];
  }
}

function run(input: unknown, known: Known): Problem[] {
  const parsed = parseSteps(input);
  if (!('problems' in parsed)) return meaning(parsed.steps, known);
  // List the meaning problems too, reading around what has the wrong shape.
  let more: Problem[] = [];
  try { more = meaning(readable(input), known); } catch { /* too broken to read further */ }
  return [...parsed.problems, ...more].sort((a, b) => Number(b.blocks) - Number(a.blocks));
}

/** A copy the meaning checks can read: a list or a set of the wrong type becomes an empty one (the shape check has already said so). */
function readable(input: unknown): Steps {
  const raw = input as { start: string; items: unknown[] };
  const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  const answer = (a: unknown) => (isObj(a) && (a.type !== 'choice' || Array.isArray(a.options)) ? a : undefined);
  const items = raw.items.map((v, i) => {
    if (!isObj(v)) return { id: `?${i}`, type: '?', name: '' }; // keeps the rows' numbers right
    return {
      ...v,
      ...(typeof v.id === 'string' ? {} : { id: `?${i}` }),
      ...('answer' in v ? { answer: answer(v.answer) } : {}),
      ...(v.type === 'web' ? {
        inputs: isObj(v.inputs) ? Object.fromEntries(Object.entries(v.inputs).filter(([, x]) => typeof x === 'string')) : {},
        keep: isObj(v.keep) ? Object.fromEntries(Object.entries(v.keep).filter(([, k]) => isObj(k) && typeof k.save_as === 'string' && answer(k.type))) : {},
      } : {}),
      ...(v.type === 'docs' ? { source_ids: texts(v.source_ids) } : {}),
      ...(v.type === 'person' ? { numbers: texts(v.numbers) } : {}),
    };
  });
  return { start: raw.start, items } as unknown as Steps;
}

function meaning(steps: Steps, known: Known): Problem[] {
  const items = steps.items;
  const by = new Map(items.map((s) => [s.id, s]));
  const row = new Map(items.map((s, i) => [s.id, i + 1]));
  const out: Problem[] = [];
  const add = (st: Step | null, code: string, message: string, blocks = true, field?: string) =>
    out.push({ stepId: st?.id ?? null, step: st ? row.get(st.id)! : null, field, code, message, blocks });
  const L = (st: Step) => `Step ${row.get(st.id)}`;
  const nice = (k: string) => k.replace(/_/g, ' ');

  // Which answers each key is saved with, and their types.
  const types = new Map<string, AnswerType>();
  const savers: [Step, string][] = [];
  const kind = (st: Step, k: string, t: AnswerType) => {
    const was = types.get(k);
    if (!was) types.set(k, t);
    else if (was.type !== t.type) add(st, 'answer_kind', `${L(st)} saves '${nice(k)}' as a different kind of answer than an earlier step. Rules may not match on every path.`, false, 'save_as');
  };
  for (const st of items) {
    for (const k of savedBy(st)) savers.push([st, k]);
    if (st.type === 'ask' || st.type === 'save') kind(st, st.save_as, st.answer ?? { type: 'text' });
    if (st.type === 'web') for (const k of Object.values(st.keep)) kind(st, k.save_as, k.type);
  }
  const fields = new Set(known.fields), saved = new Set(savers.map(([, k]) => k));

  // Start.
  const start = by.get(steps.start);
  if (!start) add(null, 'start', 'The first step is missing. Pick a step that says or asks something.');
  else if (start.type !== 'say' && start.type !== 'ask') add(start, 'start', `${L(start)} must say or ask something.`);

  // Arrows and finishing.
  for (const st of items) {
    for (const k of ARROW_KEYS) if (st[k] && !by.has(st[k]!)) add(st, 'missing_target', `${L(st)} goes to a step that was deleted.`, true, k);
    if (st.type === 'ask' || st.type === 'check') {
      for (const r of rulesOf(st)) if (!r.go) add(st, 'missing_target', `${L(st)} has a rule that does not go anywhere yet.`, true, 'rules');
      for (const r of rulesOf(st)) if (r.go && !by.has(r.go)) add(st, 'missing_target', `${L(st)} goes to a step that was deleted.`, true, 'rules');
      if ((st.type === 'check' || st.rules?.length) && !st.otherwise) add(st, 'needs_otherwise', `${L(st)} needs an Otherwise.`, true, 'otherwise');
      else if (st.type === 'ask' && !st.rules?.length && !st.next && !st.otherwise) add(st, 'no_end', `${L(st)}, ${st.name}, has no way to finish the call.`);
    } else if ((st.type === 'say' || st.type === 'save' || st.type === 'web' || st.type === 'docs' || st.type === 'book') && !st.next) {
      add(st, 'no_end', `${L(st)}, ${st.name}, has no way to finish the call.`, true, 'next');
    }
  }

  // Reachability, loops and what is saved when a step is reached.
  const post: string[] = [], gray = new Set<string>(), black = new Set<string>(), preds = new Map<string, { from: Step; saves: boolean }[]>();
  const seenLoop = new Set<string>();
  const dfs = (st: Step) => {
    gray.add(st.id);
    for (const e of edgesOf(st)) {
      const to = by.get(e.to);
      if (!to) continue;
      preds.set(to.id, [...(preds.get(to.id) ?? []), { from: st, saves: e.saves }]);
      if (gray.has(to.id)) {
        if (!seenLoop.has(st.id + to.id)) { seenLoop.add(st.id + to.id); add(st, 'loop', `${L(st)} goes back to step ${row.get(to.id)}. Repeats are not allowed.`); }
      } else if (!black.has(to.id)) dfs(to);
    }
    gray.delete(st.id); black.add(st.id); post.push(st.id);
  };
  if (start) {
    dfs(start);
    for (const st of items) if (!black.has(st.id) && !st.id.startsWith('?')) add(st, 'unreachable', `${L(st)}, ${st.name}, is never used.`);
  }
  const defined = new Map<string, Set<string>>();
  for (const id of [...post].reverse()) {
    let acc: Set<string> | null = id === start?.id ? new Set() : null;
    for (const { from, saves } of preds.get(id) ?? []) {
      const d = defined.get(from.id);
      if (!d) continue;
      const here = saves ? new Set([...d, ...savedBy(from)]) : d;
      acc = acc ? new Set([...acc].filter((k) => here.has(k))) : here;
    }
    defined.set(id, acc ?? new Set());
  }

  // What each step uses.
  const used = new Set<string>();
  for (const st of items) {
    const uses: ['word' | 'detail' | 'input', string][] = [];
    for (const t of textsOf(st)) for (const w of wordsIn(t)) uses.push(['word', w]);
    for (const r of rulesOf(st)) if ('detail' in r.if) uses.push(['detail', r.if.detail]);
    if (st.type === 'web') for (const v of Object.values(st.inputs)) uses.push(['input', v]);
    if (st.type === 'book') for (const v of [st.day_from, st.time_from]) if (v) uses.push(['input', v]);
    const seen = new Set<string>();
    for (const [kind, k] of uses) {
      used.add(k);
      if (seen.has(k)) continue;
      seen.add(k);
      if (k === 'name' || k === 'company' || fields.has(k)) continue;
      if (!saved.has(k)) {
        add(st, 'unknown_word', kind === 'word' ? `${L(st)} uses {{${k}}}, which is not known.` : `${L(st)} uses '${k}', which is not known.`);
      } else if (black.has(st.id) && !defined.get(st.id)?.has(k) && !(kind === 'detail' && st.type === 'ask' && st.save_as === k)) {
        add(st, 'used_before_saved', `${L(st)} uses the ${nice(k)} before it is saved.`);
      }
    }
  }

  // Names of saved answers.
  for (const [st, k] of savers) {
    if (k === 'name' || k === 'company') add(st, 'reserved_answer', `${L(st)} saves an answer called '${k}', which the system uses. Pick another name.`, true, 'save_as');
    else if (fields.has(k)) add(st, 'reserved_answer', `${L(st)} saves an answer called '${k}', which is already a detail of the contact. Pick another name.`, true, 'save_as');
  }

  // Rule values.
  for (const st of items) for (const r of rulesOf(st)) {
    if (!('detail' in r.if) || r.if.op === 'is_empty' || r.if.op === 'not_empty') continue;
    const t = types.get(r.if.detail);
    if (!t) continue;
    const exact = ['is', 'is_not', 'one_of'].includes(r.if.op); // these compare words, so '05' would never equal 5
    for (const v of [r.if.value].flat()) {
      const bad = t.type === 'choice' ? !t.options.some((o) => norm(o) === norm(v))
        : t.type === 'number' ? isNaN(num(v)) || (exact && String(num(v)) !== String(v).trim()) : t.type === 'yes_no' ? !['yes', 'no'].includes(norm(v)) : t.type === 'date' ? !isDate(String(v)) : false;
      if (!bad) continue;
      const what = t.type === 'choice' ? 'an option' : t.type === 'number' ? 'a number' : t.type === 'yes_no' ? 'yes or no' : 'a date like 2026-12-28';
      add(st, 'rule_value', `${L(st)} checks for '${String(v)}', which is not ${what}.`, true, 'rules');
    }
  }

  // Text, secrets, outcomes.
  const listed = new Set(known.outcomes.map((o) => o.code));
  for (const st of items) {
    if ((st.type === 'say' || st.type === 'ask') && typeof st.text === 'string' && !st.text.trim()) add(st, 'empty_text', `${L(st)} has nothing to say.`, true, 'text');
    if (st.type === 'end' && typeof st.closing === 'string' && !st.closing.trim()) add(st, 'empty_text', `${L(st)} has nothing to say.`, true, 'closing');
    if (st.type === 'save' && typeof st.find === 'string' && !st.find.trim()) add(st, 'empty_text', `${L(st)} needs to know what to find.`, true, 'find');
    for (const t of st.type === 'save' ? [st.find].filter((f) => typeof f === 'string') : textsOf(st)) {
      const what = known.forbidden(t);
      if (what) { add(st, 'secret', `${L(st)} asks for ${what}. The assistant must never ask for it.`); break; }
    }
    if (st.type === 'say' && typeof st.text === 'string' && st.text.length > 600) add(st, 'long_say', `${L(st)} is long to hear. Consider splitting it.`, false);
    if (st.type === 'end') {
      if (typeof st.outcome !== 'string') continue;
      if (!st.outcome.trim()) add(st, 'needs_outcome', `${L(st)} needs an outcome.`, true, 'outcome');
      else if (SYSTEM_OUTCOMES.includes(st.outcome)) add(st, 'system_outcome', `${L(st)} uses '${st.outcome}', which the system keeps. Pick another name.`, true, 'outcome');
      else if (!listed.has(st.outcome)) add(st, 'unknown_outcome', `${L(st)} uses '${st.outcome}', which is not on the assistant's list of outcomes.`, true, 'outcome');
    }
  }

  // Things the step depends on.
  const allowed = new Set(known.allowedNumbers.map((n) => n.replace(/[\s()-]/g, '')));
  for (const st of items) {
    if (st.type === 'web') {
      const a = Object.hasOwn(known.actions, st.action_id) ? known.actions[st.action_id] : undefined;
      if (!a) { add(st, 'web_action', `${L(st)} uses a web action that was deleted or changed. Pick it again.`, true, 'action_id'); continue; }
      for (const i of a.inputs) if (i.required && !st.inputs[i.name]) add(st, 'web_input', `${L(st)} does not fill '${i.name}', which the web action needs.`, true, 'inputs');
      for (const n of Object.keys(st.inputs)) if (!a.inputs.some((i) => i.name === n)) add(st, 'web_input', `${L(st)} fills '${n}', which the web action does not take.`, true, 'inputs');
      if (a.address !== undefined) {
        const priv = internal(a.address);
        if (priv === null) add(st, 'web_address', `${L(st)} has a web address that cannot be read.`);
        else if (priv) add(st, 'web_address', `${L(st)} points to an internal address.`);
        else if (!a.address.toLowerCase().startsWith('https://')) add(st, 'web_address', `${L(st)} must use a secure (https) address.`);
      }
    } else if (st.type === 'docs') {
      if (st.source_ids.some((s) => !known.sources.includes(s))) add(st, 'docs_missing', `${L(st)} uses a document that is no longer there.`, true, 'source_ids');
    } else if (st.type === 'book') {
      if (!known.calendarConnected) add(st, 'needs_calendar', `${L(st)} needs a calendar. Connect one in Settings.`);
    } else if (st.type === 'person') {
      if (!known.handoverAvailable) add(st, 'needs_handover', `${L(st)} passes the call to a person. Your phone line cannot hand a call over yet.`);
      for (const n of st.numbers) if (!allowed.has(n.replace(/[\s()-]/g, ''))) add(st, 'number_not_allowed', `${L(st)} uses ${n}, which is not on your allowed list.`, true, 'numbers');
    }
  }

  // Warnings.
  const results = new Set(known.results), warned = new Set<string>();
  for (const [st, k] of savers) {
    if (used.has(k) || results.has(k) || warned.has(k)) continue;
    warned.add(k);
    add(st, 'unused_answer', `'${k}' is saved but never used.`, false);
  }
  return out.sort((a, b) => Number(b.blocks) - Number(a.blocks));
}
