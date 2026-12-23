import { ARROW_KEYS, type AnswerType, type Ask, type End, type Step, type Steps } from './types.js';
import { edgesOf } from './check.js';
import { norm } from './util.js';

const TYPES = ['text', 'number', 'yes_no', 'date', 'choice'];

/** D16: a first list of steps from the current questions and closing line. */
export function fromQuestions(config: {
  questions: { text: string; key?: string; type?: string; options?: string[]; required?: boolean }[];
  closing: string;
  fields?: string[]; // contact field keys, which a question's key may not reuse
  outcomes: { code: string; label: string }[];
}): Steps {
  const qs = config.questions.slice(0, 30);
  if (!qs.length) return { start: '', items: [] };
  const used = new Set<string>(['name', 'company', ...(config.fields ?? [])]);
  const items: Step[] = qs.map((q, i): Ask => {
    const base = (q.key ?? q.text).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 36) || 'answer';
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
    used.add(key);
    const type = TYPES.includes(q.type ?? '') ? (q.type as AnswerType['type']) : 'text';
    const options = [...new Map((q.options ?? []).map((o) => o.slice(0, 40)).filter(Boolean).map((o) => [norm(o), o])).values()].slice(0, 10);
    const answer: AnswerType = type === 'choice' ? (options.length >= 2 ? { type, options } : { type: 'text' }) : type === 'number' ? { type } : type === 'text' ? { type, max_chars: 300 } : { type };
    return {
      id: `s${i + 1}`, type: 'ask', name: `Question ${i + 1}`, text: q.text.slice(0, 1000), save_as: key, required: q.required !== false,
      answer, attempts: 3, timeout_seconds: 90, next: `s${i + 2}`,
    };
  });
  const end: End = {
    id: `s${qs.length + 1}`, type: 'end', name: 'End', closing: config.closing.slice(0, 300),
    outcome: (config.outcomes.find((o) => o.code === 'completed') ?? config.outcomes[0])?.code ?? 'completed',
  };
  const all = [...items, end];
  return { start: 's1', items: all, layout: arrange({ start: 's1', items: all }) };
}

/** D1: a row for each depth (the longest way from the start), boxes spread across the row. */
export function arrange(steps: Steps): Record<string, { x: number; y: number }> {
  const items = steps.items, depth = new Map<string, number>(items.map((s) => [s.id, 0]));
  const seen = new Set<string>();
  const reach = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const s = items.find((i) => i.id === id);
    if (s) for (const e of edgesOf(s)) reach(e.to);
  };
  reach(steps.start);
  // Steps never loop, so n passes of "one deeper than the deepest step that leads here" settle it; a loop only stops at n.
  for (let pass = 0; pass < items.length; pass++) {
    for (const s of items) if (seen.has(s.id)) for (const e of edgesOf(s)) if (depth.has(e.to) && e.to !== steps.start) depth.set(e.to, Math.max(depth.get(e.to)!, depth.get(s.id)! + 1));
  }
  const last = Math.max(0, ...[...seen].map((id) => depth.get(id) ?? 0));
  const rows = new Map<number, string[]>();
  for (const s of items) {
    const d = seen.has(s.id) ? Math.min(depth.get(s.id)!, items.length) : last + 1;
    rows.set(d, [...(rows.get(d) ?? []), s.id]);
  }
  const out: Record<string, { x: number; y: number }> = {};
  for (const [d, ids] of rows) ids.forEach((id, i) => { out[id] = { x: Math.round((i - (ids.length - 1) / 2) * 200), y: d * 140 }; });
  return out;
}

/** The next free id. `used` holds ids deleted earlier, which are never reused. */
export function newStepId(steps: Steps, used: string[] = []): string {
  let top = 0;
  for (const id of [...steps.items.map((s) => s.id), ...used]) top = Math.max(top, Number(/^s(\d+)$/.exec(id)?.[1] ?? 0));
  return `s${top + 1}`;
}

/** D15: copies with new ids. Arrows inside the group are kept; arrows out of it are emptied. */
export function copySteps(items: Step[], into: Steps): Step[] {
  const ids = new Map<string, string>(), used: string[] = [];
  for (const s of items) {
    const id = newStepId(into, used);
    used.push(id);
    ids.set(s.id, id);
  }
  return items.map((s) => {
    const c = JSON.parse(JSON.stringify(s)) as Step & Record<string, unknown>;
    c.id = ids.get(s.id)!;
    for (const k of ARROW_KEYS) {
      const to = c[k];
      if (to === undefined) continue;
      if (typeof to === 'string' && ids.has(to)) c[k] = ids.get(to)!;
      else delete c[k];
    }
    if (c.type === 'ask' || c.type === 'check') for (const r of c.rules ?? []) r.go = ids.get(r.go) ?? '';
    return c;
  });
}

const sorted = (_k: string, x: unknown) => (typeof x === 'object' && x !== null && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);
const show = (v: unknown) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v, sorted));

/** D14: what changed between two versions, step by step. */
export function compareSteps(a: Steps, b: Steps): { stepId: string; name: string; change: 'added' | 'removed' | 'changed'; fields: { field: string; was: string; now: string }[] }[] {
  const was = new Map(a.items.map((s) => [s.id, s as unknown as Record<string, unknown>]));
  const out: ReturnType<typeof compareSteps> = [];
  for (const s of b.items) {
    const old = was.get(s.id), now = s as unknown as Record<string, unknown>;
    if (!old) { out.push({ stepId: s.id, name: s.name, change: 'added', fields: [] }); continue; }
    const fields = [...new Set([...Object.keys(old), ...Object.keys(now)])]
      .filter((k) => show(old[k]) !== show(now[k]))
      .map((field) => ({ field, was: show(old[field]), now: show(now[field]) }));
    if (fields.length) out.push({ stepId: s.id, name: s.name, change: 'changed', fields });
  }
  const kept = new Set(b.items.map((s) => s.id));
  for (const s of a.items) if (!kept.has(s.id)) out.push({ stepId: s.id, name: s.name, change: 'removed', fields: [] });
  return out;
}
