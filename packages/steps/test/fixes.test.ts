import { describe, expect, it } from 'vitest';
import { begin, checkSteps, compareSteps, fromQuestions, next, parseSteps, type Step, type Steps } from '../src/index.js';
import { clone, facts, known, order, play } from './helpers.js';

const ask = (over: Record<string, unknown> = {}): Step => ({ id: 's1', type: 'ask', name: 'Q', text: 'Question?', save_as: 'x', required: true, next: 's9', ...over }) as Step;
const end = (id: string, outcome = 'done'): Step => ({ id, type: 'end', name: 'End ' + id, outcome, closing: 'Bye.' });
const blocks = (s: unknown) => checkSteps(s, known()).filter((p) => p.blocks).map((p) => p.code);
const rules = (detail: string, value: string) => ({ rules: [{ if: { detail, op: 'is', value }, go: 's2' }], otherwise: 's3', next: undefined });
const hi = (to: string): Step => ({ id: 's1', type: 'say', name: 'Hello', text: 'Hello.', next: to });
const two = (a: Step): Steps => ({ start: 's1', items: [a, end('s2'), end('s3')] });

describe('review fixes', () => {
  it('blocks rule values that can never match', () => {
    for (const [answer, value] of [[{ type: 'yes_no' }, 'true'], [{ type: 'number' }, '05'], [{ type: 'number' }, '1,499']] as const) {
      expect(blocks(two(ask({ answer, ...rules('x', value) })))).toContain('rule_value');
    }
    expect(blocks(two(ask({ answer: { type: 'yes_no' }, ...rules('x', 'yes') })))).toEqual([]);
  });
  it('refuses choice options that differ only by case or spaces', () => {
    expect('problems' in parseSteps(two(ask({ answer: { type: 'choice', options: ['Yes', 'y es'] }, ...rules('x', 'Yes') })))).toBe(true);
  });
  it('marks an event that does not fit as a repeat', () => {
    const s: Steps = { start: 's1', items: [{ id: 's1', type: 'web', name: 'W', action_id: 'a', inputs: {}, keep: {}, next: 's2' }, end('s2')] };
    const m = begin(s, facts());
    expect(m.then.do).toBe('web');
    expect(next(s, m.state, { type: 'spoken' }, facts()).repeat).toBe(true);
  });
  it('fills the safety-net line when the engine faults', () => {
    const o = order();
    expect((next(o, begin(o, facts()).state, null as never, facts()).then as { closing: string }).closing).toBe('Thanks. Someone from Acme will follow up.');
  });
  it('does not read inherited properties as saved answers', () => {
    const s: Steps = { start: 's1', items: [ask({ save_as: 'constructor', required: false, next: undefined, ...{ rules: [{ if: { detail: 'constructor', op: 'is_empty' }, go: 's2' }], otherwise: 's3' } }), end('s2'), end('s3')] };
    expect(play(s, [{ type: 'declined' }]).last.state.path.at(-1)?.stepId).toBe('s2');
  });
  it('lists meaning problems together with shape problems; a missing outcome has its own sentence', () => {
    const o = clone(order());
    (o.items[0] as { text: string }).text = 'x'.repeat(1001);
    (o.items[6] as { next?: string }).next = 's1';
    o.items.push({ id: 's9', type: 'end', name: 'Lone', closing: 'Bye' } as never);
    const codes = checkSteps(o, known()).map((p) => p.code);
    expect(codes).toEqual(expect.arrayContaining(['limit', 'unreachable', 'needs_outcome']));
    expect(checkSteps(o, known()).find((p) => p.code === 'needs_outcome')?.message).toBe('Step 9 needs an outcome.');
  });
  it('never leaves an End silent', () => {
    const s: Steps = { start: 's1', items: [{ id: 's1', type: 'end', name: 'E', outcome: 'done', closing: 'Thanks {{nothing}}.' }] };
    expect((begin(s, facts()).then as { closing: string }).closing).not.toBe('');
  });
  it('asks no more than attempts times', () => {
    const s = two(ask({ attempts: 3, next: 's2' }));
    const { last } = play(s, [{ type: 'unclear' }, { type: 'unclear' }, { type: 'unclear' }]);
    expect(last.state.tries).toBe(3);
    expect(last.then.do).toBe('end');
  });
  it('takes the safety net when the state points at no step, and never throws', () => {
    const o = order(), st = begin(o, facts()).state;
    expect(next(o, { ...st, at: 's99' }, { type: 'spoken' }, facts()).then.do).toBe('end');
    expect(() => next(o, { ...st, path: undefined } as never, { type: 'spoken' }, facts())).not.toThrow();
    expect(() => begin(o, facts({ now: new Date('x') }))).not.toThrow();
  });
  it('hands out copies, not the published steps', () => {
    const o = order();
    (begin(o, facts()).then as { answer: { options: string[] } }).answer.options.push('HACK');
    expect((o.items[1] as { answer: { options: string[] } }).answer.options).toHaveLength(3);
  });
  it('reads only real numbers', () => {
    const s = two(ask({ answer: { type: 'number' }, next: 's2' }));
    for (const v of ['1,4,9,9', '1 0']) expect(play(s, [{ type: 'answer', value: v }]).last.state.saved.x).toBeUndefined();
    expect(play(s, [{ type: 'answer', value: '12,34,567' }]).last.state.saved.x).toBe(1234567);
  });
  it('keeps question keys off the reserved names', () => {
    const f = fromQuestions({ questions: [{ text: 'Name?', key: 'name' }, { text: 'Hi', key: 'first_name' }], fields: ['first_name'], closing: 'Bye', outcomes: [{ code: 'completed', label: 'C' }] });
    expect(checkSteps(f, known({ outcomes: [{ code: 'completed', label: 'C' }] })).filter((p) => p.code === 'reserved_answer')).toEqual([]);
  });
  it('compare ignores key order', () => {
    const o = order(), c = clone(o);
    (c.items[1] as { rules: unknown[] }).rules = (o.items[1] as { rules: { if: object; go: string }[] }).rules.map((r) => ({ go: r.go, if: Object.fromEntries(Object.entries(r.if).reverse()) }));
    expect(compareSteps(o, c)).toEqual([]);
  });
  it('refuses unknown keys in keep, hours and layout points', () => {
    const w = { id: 's1', type: 'web', name: 'W', action_id: 'a', inputs: {}, keep: { x: { save_as: 'x', type: { type: 'text' }, junk: 1 } }, next: 's2' };
    expect('problems' in parseSteps({ start: 's1', items: [w, end('s2')] })).toBe(true);
    expect('problems' in parseSteps({ start: 's1', items: [ask({ next: 's2' }), end('s2')], layout: { s1: { x: 1, y: 2, z: 3 } } })).toBe(true);
  });
  it('warns when one key is saved as two kinds of answer', () => {
    const s: Steps = { start: 's1', items: [ask({ next: 's2' }), ask({ id: 's2', answer: { type: 'number' }, next: 's3' }), end('s3')] };
    expect(checkSteps(s, known()).map((p) => p.code)).toContain('answer_kind');
  });
  it('treats a blank contact detail as empty', () => {
    const s: Steps = { start: 's1', items: [{ id: 's1', type: 'say', name: 'S', text: 'Hi', next: 's2' }, { id: 's2', type: 'check', name: 'C', rules: [{ if: { detail: 'first_name', op: 'is_empty' }, go: 's3' }], otherwise: 's4' }, end('s3'), end('s4')] };
    expect(play(s, [], facts({ details: { first_name: '   ' } })).last.state.path.at(-1)?.stepId).toBe('s3');
  });
});

describe('engine-fix-2', () => {
  const web = (id: string, to: string, v: string): Step => ({ id, type: 'web', name: id, action_id: 'a', inputs: {}, keep: { v: { save_as: v, type: { type: 'text' } } }, next: to }) as Step;
  const say = (next: string): Step => ({ id: 's1', type: 'say', name: 'Hi', text: 'Hello.', next }) as Step;
  it('treats a result for another step as a repeat', () => {
    const s: Steps = { start: 's1', items: [say('s2'), web('s2', 's3', 'v'), web('s3', 's4', 'v3'), end('s4')] };
    const a = begin(s, facts()), b = next(s, a.state, { type: 'result', outcome: 'ok', stepId: 's2', fields: { v: 'one' } }, facts());
    const c = next(s, b.state, { type: 'result', outcome: 'ok', stepId: 's2', fields: { v: 'one' } }, facts());
    expect(c.repeat).toBe(true);
    expect(c.state.at).toBe('s3');
  });
  it('marks an event after the end as a repeat, even if the stored end is lost', () => {
    const done = play(order(), [{ type: 'answer', value: 'yes' }]).last;
    const again = next(order(), done.state, { type: 'spoken' }, facts());
    expect(again.repeat).toBe(true);
    const lost = clone(done.state); delete lost.end;
    expect(next(order(), lost, { type: 'spoken' }, facts()).then).toMatchObject({ outcome: 'confirmed', system: false });
  });
  it('lists the other problems when a value has the wrong type', () => {
    const o = clone(order());
    (o.items[0] as unknown as { text: unknown }).text = 5;
    (o.items[4] as unknown as { closing: unknown }).closing = 5;
    (o.items[5] as unknown as { outcome: unknown }).outcome = 7;
    (o.items[1] as unknown as { rules: unknown[] }).rules.push(5);
    o.items.push(end('s9'));
    expect(checkSteps(o, known()).map((p) => p.code)).toContain('unreachable');
  });
  it('asks once more after the first silence even when attempts are used', () => {
    const s = two(ask({ attempts: 1, next: 's2' }));
    expect(play(s, [{ type: 'no_reply' }]).last.then.do).toBe('listen');
    expect(play(s, [{ type: 'no_reply' }, { type: 'no_reply' }]).last.then.do).toBe('end');
  });
  it('makes valid choice options from questions', () => {
    const s = fromQuestions({ questions: [{ text: 'Pick?', type: 'choice', options: ['Yes', 'yes', 'No', 'x'.repeat(50)] }], closing: 'Bye', outcomes: [{ code: 'done', label: 'D' }] });
    expect('steps' in parseSteps(s)).toBe(true);
    const one = fromQuestions({ questions: [{ text: 'Pick?', type: 'choice', options: ['Yes', 'yes'] }], closing: 'Bye', outcomes: [{ code: 'done', label: 'D' }] });
    expect('steps' in parseSteps(one)).toBe(true);
  });
  it('lists every problem whatever has the wrong type', () => {
    const bad: object[] = [
      { type: 'web', action_id: 'a', inputs: null, keep: {} }, { type: 'web', action_id: 'a', inputs: {}, keep: null }, { type: 'web', action_id: 'a', inputs: {}, keep: { f: 5 } },
      { type: 'docs', source_ids: 'd1' }, { type: 'person', numbers: 5, whisper: 'x' },
      { type: 'ask', text: 'Q?', save_as: 'q', answer: { type: 'choice', options: 5 }, rules: [{ if: { detail: 'q', op: 'is', value: 'a' }, go: 's4' }] }, { type: 'ask', text: 'Q?', save_as: 'q', answer: null },
    ];
    for (const b of bad) {
      const s = { start: 's1', items: [hi('s2'), { id: 's2', name: 'Two', next: 's4', ...b }, end('s4'), end('s9')] };
      const codes = checkSteps(s, known()).map((p) => `${p.step}:${p.code}`);
      expect(codes, JSON.stringify(b)).toContain('4:unreachable');
    }
    const hole = checkSteps({ start: 's1', items: [hi('s4'), null, end('s4'), end('s9')] }, known());
    expect(hole.map((p) => `${p.step}:${p.code}`)).toEqual(expect.arrayContaining(['2:shape', '4:unreachable']));
    expect(hole.filter((p) => p.step === 2)).toHaveLength(1);
  });
  it('keeps the outcome of a passed call for the system', () => {
    const s = { start: 's1', items: [hi('s2'), { ...end('s2'), outcome: 'handed_over' }] };
    expect(checkSteps(s, known({ outcomes: [{ code: 'handed_over', label: 'Handed over' }] })).map((p) => p.code)).toContain('system_outcome');
  });
  it('says how a call ended even when the stored end is lost', () => {
    const out = play(order(), [{ type: 'time_up' }]).last, lost = clone(out.state);
    delete lost.end;
    expect(next(order(), lost, { type: 'spoken' }, facts()).then).toMatchObject({ outcome: 'timed_out', system: true });
  });
  it('takes no number too long to say, no braces from an answer, and no day that is not one', () => {
    const num = two(ask({ save_as: 'q', answer: { type: 'number' }, next: 's2' }));
    expect(play(num, [{ type: 'answer', value: '12345678901234567890' }]).last.state.saved).toEqual({});
    const text = two(ask({ save_as: 'q', next: 's2' }));
    expect(play(text, [{ type: 'answer', value: 'It is {{company}} }}' }]).last.state.saved).toEqual({ q: 'It is company' });
    for (const [value, ok] of [['monday', true], [['Mon', 'tue'], true], ['tomorrow', false], [['tuefoo'], false], [5, false]] as const) {
      const s = { start: 's1', items: [hi('s2'), { id: 's2', type: 'check', name: 'Day', rules: [{ if: { time: 'now', op: 'weekday', value }, go: 's3' }], otherwise: 's4' }, end('s3'), end('s4')] };
      expect(checkSteps(s, known()).some((p) => p.blocks), String(value)).toBe(!ok);
    }
  });
  it('never takes a result that does not say which step it is for', () => {
    const s = two({ id: 's1', type: 'docs', name: 'Look', source_ids: ['d1'], next: 's2' } as never);
    const a = begin(s, facts());
    expect(next(s, a.state, { type: 'result', outcome: 'ok' } as never, facts()).repeat).toBe(true);
  });
});
