import { DEFAULTS, type AnswerType, type Ask, type ArrowKey, type Event, type Facts, type Move, type PathEntry, type State, type Step, type Steps, type Then, type Value } from './types.js';
import { clock, describe, holds, spoken, str, validate } from './util.js';

export const ENGINE_FAULT = 'The call hit a fault and took the safety net';
type Kind = 'no_reply' | 'unclear' | 'timeout' | 'failure' | 'not_found' | 'no_times';
const CODE: Record<Kind, string> = { no_reply: 'no_reply', unclear: 'unclear', timeout: 'timed_out', failure: 'step_failed', not_found: 'step_failed', no_times: 'step_failed' };

interface Ctx { steps: Steps; by: Map<string, Step>; f: Facts; s: State; left: Set<string>; out: Move['say'] }

const ctx = (steps: Steps, f: Facts, s: State): Ctx =>
  ({ steps, by: new Map(steps.items.map((i) => [i.id, i])), f, s, left: new Set(s.path.map((e) => e.stepId)), out: [] });
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);
const look = (c: Ctx, k: string) => { const v = own(c.s.saved, k); return v === undefined ? own(c.f.details, k) : str(v); };
const iso = (d: Date) => (isNaN(+d) ? '' : d.toISOString());
const fill = (c: Ctx, t: string | undefined) =>
  c.f.fill(t ?? '', { ...c.f.details, ...Object.fromEntries(Object.entries(c.s.saved).map(([k, v]) => [k, str(v)])) });
const net = (c: Ctx) => fill(c, c.f.say.cannotAnswer);
const ans = (st: Step): AnswerType => copy(('answer' in st && st.answer) || { type: 'text' as const });
const mv = (c: Ctx, then: Then): Move => ({ state: c.s, say: c.out, then });
const arrowOf = (st: Step, k: ArrowKey) => st[k];

function finish(c: Ctx, outcome: string, closing: string, system: boolean): Move {
  c.s.ended = true;
  c.s.at = null;
  c.s.end = { outcome, closing, system };
  return mv(c, { do: 'end', outcome, closing, system });
}

function leave(c: Ctx, st: Step, arrow: string, reason?: string, saved?: PathEntry['saved']) {
  c.left.add(st.id);
  c.s.path.push({ stepId: st.id, name: st.name, type: st.type, arrow, ...(saved && { saved }), at: iso(c.f.now), ...(reason && { reason }) });
}

/** Records the arrow taken. Returns the next step's id, or the move that ends the call when the arrow is empty. */
function go(c: Ctx, from: Step, arrow: string, target: string | undefined, reason?: string, saved?: PathEntry['saved'], code = 'step_failed'): string | Move {
  leave(c, from, arrow, reason, saved);
  return target && c.by.has(target) && !c.left.has(target) ? target : finish(c, code, net(c), true);
}
const proceed = (c: Ctx, r: string | Move): Move => (typeof r === 'string' ? enter(c, r) : r);

const WHY: Record<Kind, string> = {
  no_reply: 'The person did not answer after two tries', unclear: 'The answer was not clear', timeout: 'The step ran out of time',
  failure: 'The step could not finish', not_found: 'Nothing fit what was asked', no_times: 'There were no free times',
};
function fail(c: Ctx, st: Step, kind: Kind, reason = WHY[kind]): Move {
  const code = st.type === 'person' && kind === 'failure' ? 'needs_person' : CODE[kind];
  return proceed(c, go(c, st, kind, arrowOf(st, `on_${kind}` as ArrowKey), reason, undefined, code));
}

/** The arrow after a good answer: the first rule that holds, else Otherwise, else Next. */
function pick(c: Ctx, st: Step): { arrow: string; target?: string; reason?: string } {
  const rules = st.type === 'ask' || st.type === 'check' ? st.rules ?? [] : [];
  const ck = clock(c.f.now, c.f.timeZone);
  for (const [i, r] of rules.entries()) {
    if (holds(r.if, (k) => look(c, k), ck)) return { arrow: `rule ${i + 1}`, target: r.go, reason: `Rule ${i + 1}: ${describe(r.if)}` };
  }
  return rules.length || st.type === 'check'
    ? { arrow: 'otherwise', target: st.otherwise, reason: rules.length ? 'No rule matched' : undefined }
    : { arrow: 'next', target: st.next ?? st.otherwise };
}

function route(c: Ctx, st: Step, saved?: PathEntry['saved'], reason?: string): Move {
  const p = pick(c, st);
  return proceed(c, go(c, st, p.arrow, p.target, p.reason ?? reason, saved));
}

function then(c: Ctx, st: Step): Then {
  const s = c.s;
  switch (st.type) {
    case 'ask': {
      const q = fill(c, st.text);
      return {
        do: 'listen', stepId: st.id,
        question: s.readBack ? c.f.say.dateReadBack(spoken(s.readBack, c.f.locale)) : s.tries > 1 ? c.f.say.retry(q) : q,
        answer: s.readBack ? { type: 'yes_no' } : ans(st), optional: st.required === false, readBack: s.readBack !== null,
        silenceSeconds: DEFAULTS.silence_seconds, limitSeconds: st.timeout_seconds ?? DEFAULTS.timeout_seconds,
      };
    }
    case 'save': return { do: 'find', stepId: st.id, find: st.find, answer: ans(st) };
    case 'web': return { do: 'web', stepId: st.id, actionId: st.action_id, inputs: Object.fromEntries(Object.entries(st.inputs).map(([n, k]) => [n, look(c, k) ?? ''])) };
    case 'docs': return { do: 'docs', stepId: st.id, sourceIds: [...st.source_ids], question: st.question ? fill(c, st.question) : null };
    case 'book': {
      const at = (k?: string): Value | null => (k ? (own(c.s.saved, k) ?? own(c.f.details, k) ?? null) : null);
      return { do: 'book', stepId: st.id, action: st.action, minutes: st.minutes, day: at(st.day_from), time: at(st.time_from) };
    }
    case 'person': return { do: 'person', stepId: st.id, numbers: [...st.numbers], whisper: fill(c, st.whisper), ringSeconds: st.ring_seconds ?? DEFAULTS.ring_seconds };
    default: return { do: 'guide', stepId: st.id, instruction: fill(c, (st as { text: string }).text), interruptible: (st as { interruptible?: boolean }).interruptible !== false };
  }
}

/** Walks into a step. Exact Says and Checks run on at once; the walk stops at a step that waits, or at the end. */
function enter(c: Ctx, first: string): Move {
  let id: string | undefined = first;
  for (let n = 0; n <= c.by.size; n++) {
    const st = id === undefined ? undefined : c.by.get(id);
    if (!st || c.left.has(st.id)) return finish(c, 'step_failed', net(c), true);
    let r: string | Move | null = null;
    switch (st.type) {
      case 'check': { const p = pick(c, st); r = go(c, st, p.arrow, p.target, p.reason); break; }
      case 'end': leave(c, st, 'end'); return finish(c, st.outcome, fill(c, st.closing).trim() ? fill(c, st.closing) : net(c), false);
      case 'say': {
        const text = fill(c, st.text);
        if (!text.trim()) { r = go(c, st, 'next', st.next, 'There was nothing to say'); break; }
        if (st.mode === 'guided') break;
        c.out.push({ text, interruptible: st.interruptible !== false });
        r = go(c, st, 'next', st.next);
        break;
      }
      case 'ask':
        if (!fill(c, st.text).trim()) { r = route(c, st, undefined, 'There was nothing to ask'); break; }
        break;
      case 'person': {
        const h = st.hours, ck = clock(c.f.now, c.f.timeZone);
        if (h && !holds({ time: 'now', op: 'between', value: [h.from, h.to] }, () => undefined, ck)) {
          r = go(c, st, 'failure', st.on_failure, 'It was outside the hours for passing to a person', undefined, 'needs_person');
        }
        break;
      }
      default:
    }
    if (r === null) {
      c.s.at = st.id; c.s.tries = st.type === 'ask' ? 1 : 0; c.s.silences = 0; c.s.readBack = null;
      return mv(c, then(c, st));
    }
    if (typeof r !== 'string') return r;
    id = r;
  }
  return finish(c, 'step_failed', net(c), true);
}

/** The step's own answer to a good value. */
function accept(c: Ctx, st: Ask, v: Value | undefined, reason?: string): Move {
  if (v !== undefined) c.s.saved[st.save_as] = v;
  return route(c, st, v === undefined ? undefined : { key: st.save_as, value: v }, reason);
}

function unclear(c: Ctx, st: Ask): Move {
  c.s.readBack = null;
  if (c.s.tries < (st.attempts ?? DEFAULTS.attempts)) { c.s.tries++; return mv(c, then(c, st)); }
  return st.required === false ? accept(c, st, undefined, 'The answer was skipped') : fail(c, st, 'unclear', `The answer was not clear after ${c.s.tries} tries`);
}

function onAsk(c: Ctx, st: Ask, ev: Event): Move | null {
  const s = c.s, reading = s.readBack !== null;
  switch (ev.type) {
    case 'answer': {
      if (reading) return null;
      const v = validate(ans(st), ev.value);
      if (v === undefined) return unclear(c, st);
      if (ans(st).type !== 'date') return accept(c, st, v);
      s.readBack = String(v);
      return mv(c, then(c, st));
    }
    case 'confirmed': {
      if (!reading) return null;
      const d = s.readBack!;
      s.readBack = null;
      return ev.yes ? accept(c, st, d) : unclear(c, st);
    }
    case 'unclear': return unclear(c, st);
    case 'declined': s.readBack = null; return st.required === false ? accept(c, st, undefined, 'The person chose not to answer') : unclear(c, st);
    case 'no_reply':
      if (++s.silences >= 2) return fail(c, st, 'no_reply'); // the first silence always gets one more ask
      s.tries++;
      return mv(c, then(c, st));
    case 'timeout': return fail(c, st, 'timeout');
    default: return null;
  }
}

function onResult(c: Ctx, st: Step, ev: Event): Move | null {
  if (ev.type !== 'result') return null;
  const ok = ev.outcome === 'ok', f = ev.fields ?? {};
  switch (st.type) {
    case 'web': {
      if (ev.outcome === 'timeout') return fail(c, st, 'timeout');
      if (!ok) return fail(c, st, 'failure');
      const got: [string, Value][] = [];
      for (const [field, k] of Object.entries(st.keep)) {
        const v = validate(k.type, f[field]);
        if (v === undefined) return fail(c, st, 'failure', 'The reply did not have what was needed');
        got.push([k.save_as, v]);
      }
      for (const [k, v] of got) c.s.saved[k] = v;
      const first = got[0];
      return proceed(c, go(c, st, 'next', st.next, undefined, first && { key: first[0], value: first[1] }));
    }
    case 'docs':
      return ok ? proceed(c, go(c, st, 'next', st.next)) : fail(c, st, ev.outcome === 'not_found' ? 'not_found' : 'failure');
    case 'book': {
      if (ev.outcome === 'no_times') return fail(c, st, 'no_times');
      if (!ok) return fail(c, st, 'failure');
      const t = f.time ?? (st.save_as ? f[st.save_as] : undefined);
      const v = typeof t === 'string' || typeof t === 'number' || typeof t === 'boolean' ? t : undefined;
      if (st.save_as && v !== undefined) c.s.saved[st.save_as] = v;
      return proceed(c, go(c, st, 'next', st.next, undefined, st.save_as && v !== undefined ? { key: st.save_as, value: v } : undefined));
    }
    case 'person':
      if (!ok) return fail(c, st, 'failure');
      leave(c, st, 'end', 'The call was passed to a person');
      return finish(c, 'handed_over', '', true);
    default: return null;
  }
}

/** How a stored state that lost `end` ended: from the last step it left. */
function endOf(c: Ctx): NonNullable<State['end']> {
  const e = c.s.path[c.s.path.length - 1], st = e && c.by.get(e.stepId);
  if (st?.type === 'end') return { outcome: st.outcome, closing: fill(c, st.closing).trim() ? fill(c, st.closing) : net(c), system: false };
  if (st?.type === 'person' && e?.arrow === 'end') return { outcome: 'handed_over', closing: '', system: true };
  const code = st?.type === 'person' ? 'needs_person' : CODE[e?.arrow as Kind];
  return { outcome: code ?? 'step_failed', closing: net(c), system: true };
}

function step(c: Ctx, ev: Event): Move {
  const s = c.s;
  const st = s.at === null ? undefined : c.by.get(s.at);
  if (s.ended || !st) {
    if (s.ended) return { repeat: true, ...mv(c, { do: 'end', ...(s.end ?? endOf(c)) }) };
    return finish(c, 'step_failed', net(c), true); // a state that points nowhere takes the safety net
  }
  if (ev.type === 'time_up') {
    leave(c, st, 'timeout', 'The call reached its time limit');
    return finish(c, 'timed_out', net(c), true);
  }
  let m: Move | null = null;
  if (ev.type === 'result' && ev.stepId !== st.id) return { repeat: true, state: s, say: [], then: then(c, st) }; // a late or repeated result
  if (st.type === 'ask') m = onAsk(c, st, ev);
  else if (st.type === 'say') m = ev.type === 'spoken' && st.mode === 'guided' ? proceed(c, go(c, st, 'next', st.next)) : null;
  else if (st.type === 'save') {
    if (ev.type === 'answer') {
      const v = validate(ans(st), ev.value);
      if (v !== undefined) { s.saved[st.save_as] = v; m = proceed(c, go(c, st, 'next', st.next, undefined, { key: st.save_as, value: v })); }
      else m = fail(c, st, 'unclear', 'Nothing was found in what the person said');
    } else if (ev.type === 'unclear') m = fail(c, st, 'unclear', 'Nothing was found in what the person said');
  } else m = onResult(c, st, ev);
  // An event that does not fit the step the call is on changes nothing.
  return m ?? { repeat: true, state: s, say: [], then: then(c, st) };
}

export function begin(steps: Steps, f: Facts): Move {
  let c: Ctx | undefined;
  try {
    const s: State = { at: null, saved: {}, tries: 0, silences: 0, readBack: null, startedAt: iso(f.now), path: [], ended: false };
    c = ctx(steps, f, s);
    return enter(c, steps.start);
  } catch { return fault(c); }
}

/** Never changes `state` (works on a copy) and never throws. */
export function next(steps: Steps, state: State, event: Event, f: Facts): Move {
  let c: Ctx | undefined;
  try {
    const s = copy(state);
    s.saved ??= {};
    s.path ??= [];
    c = ctx(steps, f, s);
    return step(c, event);
  } catch { return fault(c); }
}

function fault(c?: Ctx): Move {
  try {
    if (!c) throw new Error('no context');
    const st = c.s.at === null ? undefined : c.by.get(c.s.at);
    if (st && !c.left.has(st.id)) leave(c, st, 'failure', ENGINE_FAULT);
    c.out = [];
    return finish(c, 'step_failed', net(c), true);
  } catch {
    const end = { outcome: 'step_failed', closing: '', system: true };
    return { state: { at: null, saved: {}, tries: 0, silences: 0, readBack: null, startedAt: '', path: [], ended: true, end }, say: [], then: { do: 'end', ...end } };
  }
}
