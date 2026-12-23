import { describe, expect, it } from 'vitest';
import { begin, checkSteps, next, type AnswerType, type Event, type Move, type Step, type Steps } from '../src/index.js';
import { ENGINE_FAULT } from '../src/run.js';
import { clone, facts, known, order } from './helpers.js';

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
type R = () => number;
const int = (r: R, n: number) => Math.floor(r() * n);
const pick = <T>(r: R, a: T[]): T => a[int(r, a.length)]!;
const K = known({
  actions: { a1: { name: 'Lookup', kind: 'write', inputs: [], address: 'https://api.example.com/x' } },
});
const ANSWERS: AnswerType[] = [{ type: 'text' }, { type: 'number', min: 0, max: 60 }, { type: 'yes_no' }, { type: 'date' }, { type: 'choice', options: ['a', 'b'] }];

function gen(r: R): Steps {
  const n = 3 + int(r, 10), tails = 1 + int(r, 3), mid = Math.max(1, n - tails), total = mid + tails;
  const id = (i: number) => `s${i + 1}`, extra = (i: number) => (r() < 0.6 && i + 2 < total ? id(i + 2 + int(r, total - i - 2)) : undefined);
  const items: Step[] = [];
  for (let i = 0; i < mid; i++) {
    const base = { id: id(i), name: `Step ${i + 1}` }, primary = id(i + 1);
    const earlier = items.flatMap((s) => ('save_as' in s ? [s.save_as as string] : []));
    const say = `Hello {{first_name}}.${earlier.length && r() < 0.3 ? ` About {{${pick(r, earlier)}}}.` : ''}`;
    const kind = i === 0 ? pick(r, ['say', 'ask']) : pick(r, ['say', 'ask', 'ask', 'check', 'save', 'web', 'docs', 'book', 'person']);
    const fail = { on_failure: extra(i) };
    switch (kind) {
      case 'say': items.push({ ...base, type: 'say', text: say, mode: pick(r, ['exact', 'guided']), interruptible: r() < 0.5, next: primary }); break;
      case 'ask': {
        const key = `a${i}`, rule = extra(i);
        items.push({
          ...base, type: 'ask', text: say, save_as: key, required: r() < 0.7, answer: pick(r, ANSWERS), attempts: 1 + int(r, 3),
          ...(rule ? { rules: [{ if: { detail: key, op: pick(r, ['is_empty', 'not_empty']) as 'is_empty' }, go: rule }], otherwise: primary } : { next: primary }),
          on_no_reply: extra(i), on_unclear: extra(i), on_timeout: extra(i),
        });
        break;
      }
      case 'check': items.push({ ...base, type: 'check', rules: [{ if: { detail: 'age', op: 'less_than', value: 18 }, go: extra(i) ?? primary }], otherwise: primary }); break;
      case 'save': items.push({ ...base, type: 'save', find: 'a thing', save_as: `a${i}`, answer: pick(r, ANSWERS), next: primary, on_unclear: extra(i) }); break;
      case 'web': items.push({ ...base, type: 'web', action_id: 'a1', inputs: {}, keep: { f: { save_as: `a${i}`, type: pick(r, ANSWERS) } }, next: primary, on_timeout: extra(i), ...fail }); break;
      case 'docs': items.push({ ...base, type: 'docs', source_ids: ['d1'], next: primary, on_not_found: extra(i), ...fail }); break;
      case 'book': items.push({ ...base, type: 'book', action: 'book', minutes: 30, save_as: `a${i}`, next: primary, on_no_times: extra(i), ...fail }); break;
      default: items.push({ ...base, type: 'person', numbers: ['+919811111111'], whisper: 'Call', ...fail });
    }
  }
  for (let i = mid; i < total; i++) items.push({ id: id(i), name: `End ${i + 1}`, type: 'end', outcome: 'done', closing: 'Bye {{first_name}}.' });
  return { start: 's1', items };
}

const good = (a: AnswerType): Event['type'] extends never ? never : unknown =>
  a.type === 'number' ? 5 : a.type === 'yes_no' ? 'yes' : a.type === 'date' ? '2026-12-28' : a.type === 'choice' ? a.options[0] : 'hello';
const events = (r: R, m: Move): Event => {
  if (r() < 0.04) return { type: 'time_up' };
  const t = m.then, result = (): Event => ({ type: 'result', stepId: 'stepId' in t ? t.stepId : '', outcome: pick(r, ['ok', 'ok', 'timeout', 'failed', 'not_found', 'no_times'] as const), fields: { f: r() < 0.5 ? 'x' : undefined, time: 't' } });
  switch (t.do) {
    case 'listen':
      if (t.readBack) return pick(r, [{ type: 'confirmed', yes: true }, { type: 'confirmed', yes: false }, { type: 'no_reply' }, { type: 'unclear' }] as Event[]);
      return pick(r, [{ type: 'answer', value: good(t.answer) as string }, { type: 'answer', value: 'zzz' }, { type: 'unclear' }, { type: 'declined' }, { type: 'no_reply' }, { type: 'timeout' }] as Event[]);
    case 'guide': return { type: 'spoken' };
    case 'find': return r() < 0.6 ? { type: 'answer', value: good(t.answer) as string } : { type: 'unclear' };
    case 'end': return { type: 'spoken' };
    default: return result();
  }
};
const misfit = (m: Move): Event => (m.then.do === 'guide' ? { type: 'timeout' } : m.then.do === 'listen' && !m.then.readBack ? { type: 'confirmed', yes: true } : { type: 'spoken' });

describe('2,000 random sets of steps', () => {
  it('always end, never loop, never repeat a step, and change nothing they were given', () => {
    const r = rng(42), f = facts();
    let made = 0, tries = 0, finished = 0;
    const kinds = new Set<string>();
    while (made < 2000 && tries < 200000) {
      tries++;
      const steps = gen(r);
      if (checkSteps(steps, K).some((p) => p.blocks)) continue;
      made++;
      for (const st of steps.items) kinds.add(st.type);
      const frozen = JSON.stringify(steps);
      let m = begin(steps, f);
      expect(JSON.stringify(begin(steps, f))).toBe(JSON.stringify(m));
      let count = 0;
      while (!m.state.ended) {
        expect(++count).toBeLessThanOrEqual(steps.items.length * 10);
        const left = m.state.path.map((e) => e.stepId);
        expect(new Set(left).size).toBe(left.length);
        const t = m.then as { stepId?: string };
        if (t.stepId) expect(left).not.toContain(t.stepId);
        if (r() < 0.3) {
          const bad = next(steps, m.state, misfit(m), f);
          expect(bad.state).toEqual(m.state);
          expect(bad.say).toEqual([]);
          expect(bad.then).toEqual(m.then);
        }
        const e = events(r, m), before = JSON.stringify(m.state);
        const a = next(steps, m.state, e, f);
        expect(JSON.stringify(next(steps, m.state, e, f))).toBe(JSON.stringify(a));
        expect(JSON.stringify(m.state)).toBe(before);
        m = a;
      }
      const ids = m.state.path.map((e) => e.stepId);
      expect(new Set(ids).size).toBe(ids.length);
      expect(m.state.path.some((e) => e.reason === ENGINE_FAULT)).toBe(false);
      expect(m.then.do).toBe('end');
      expect(next(steps, m.state, { type: 'answer', value: 'late' }, f)).toEqual({ repeat: true, state: m.state, say: [], then: m.then });
      expect(JSON.stringify(steps)).toBe(frozen);
      finished++;
    }
    expect(finished).toBe(2000);
    expect(tries).toBeLessThan(100000);
    expect(kinds.size).toBeGreaterThan(6);
  });
});

describe('checkSteps on garbage', () => {
  it('never throws and always returns a list', () => {
    const r = rng(7);
    const junk = (d = 0): unknown => {
      const k = int(r, d > 3 ? 5 : 9);
      return [null, undefined, int(r, 100) - 50, 'x{{y}}', true, () => 1, [], {}, d > 3 ? 0 : { id: 's1', type: pick(r, ['say', 'ask', 'end', 'web', 'zzz']), items: [junk(d + 1)], next: junk(d + 1), rules: [junk(d + 1)] }][k] ?? (k === 8 ? [junk(d + 1), junk(d + 1)] : null);
    };
    const mutate = (v: unknown, d = 0): unknown => {
      if (typeof v !== 'object' || v === null) return v;
      const o = Array.isArray(v) ? [...v] : { ...(v as object) } as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length && r() < 0.5) (o as Record<string, unknown>)[pick(r, keys)] = r() < 0.5 ? junk() : undefined;
      for (const k of keys) if (r() < 0.2 && d < 4) (o as Record<string, unknown>)[k] = mutate((o as Record<string, unknown>)[k], d + 1);
      return o;
    };
    const circular: Record<string, unknown> = { start: 's1', items: [] };
    (circular.items as unknown[]).push(circular);
    const proto = JSON.parse('{"start":"__proto__","items":[{"id":"s1","type":"web","name":"w","action_id":"constructor","inputs":{},"keep":{}}]}') as unknown;
    for (const v of [circular, proto, null, 5, 'x', [], {}]) expect(Array.isArray(checkSteps(v, K))).toBe(true);
    for (let i = 0; i < 4000; i++) {
      const input = i % 2 ? junk() : mutate(clone(order()));
      expect(Array.isArray(checkSteps(input, i % 5 ? K : ({} as never)))).toBe(true);
    }
  });
  it('checks 40 steps in under 50 ms', () => {
    const items: Step[] = [];
    for (let i = 1; i <= 38; i++) {
      items.push({ id: `s${i}`, type: 'ask', name: `Q${i}`, text: `Question ${i} for {{first_name}}?`, save_as: `a${i % 25}`, answer: { type: 'text' }, rules: [{ if: { detail: `a${i % 25}`, op: 'is_empty' }, go: `s${i + 2 > 40 ? 40 : i + 2}` }], otherwise: `s${i + 1}` });
    }
    items.push({ id: 's39', type: 'say', name: 'Last', text: 'Done.', mode: 'exact', interruptible: true, next: 's40' }, { id: 's40', type: 'end', name: 'End', outcome: 'done', closing: 'Bye.' });
    const steps = { start: 's1', items };
    checkSteps(steps, K);
    const t = performance.now();
    const p = checkSteps(steps, K);
    expect(performance.now() - t).toBeLessThan(50);
    expect(p.filter((x) => x.blocks)).toEqual([]);
  });
});
