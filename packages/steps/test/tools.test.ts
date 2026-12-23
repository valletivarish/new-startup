import { describe, expect, it } from 'vitest';
import { arrange, checkSteps, compareSteps, copySteps, fromQuestions, newStepId, parseSteps, type Step } from '../src/index.js';
import { clone, known, order } from './helpers.js';

describe('fromQuestions (D16)', () => {
  const config = {
    questions: [{ text: 'What is your name?' }, { text: 'How many years have you driven?', type: 'number' }, { text: 'Can you start Monday?', type: 'yes_no', required: false }, { text: 'Pick a city', type: 'choice', options: ['Pune', 'Delhi'] }],
    closing: 'Thanks, goodbye.', outcomes: [{ code: 'done', label: 'Done' }],
  };
  it('makes one Ask per question and one End that pass every check', () => {
    const s = fromQuestions(config);
    expect(s.items.map((i) => i.type)).toEqual(['ask', 'ask', 'ask', 'ask', 'end']);
    expect(s.items.map((i) => (i as { save_as?: string }).save_as)).toEqual(['what_is_your_name', 'how_many_years_have_you_driven', 'can_you_start_monday', 'pick_a_city', undefined]);
    expect(s.items[2]).toMatchObject({ required: false, answer: { type: 'yes_no' } });
    expect(s.items[4]).toMatchObject({ outcome: 'done', closing: 'Thanks, goodbye.' });
    expect(checkSteps(s, known({ fields: [], results: ['what_is_your_name', 'how_many_years_have_you_driven', 'can_you_start_monday', 'pick_a_city'] }))).toEqual([]);
    expect(Object.keys(s.layout!)).toHaveLength(5);
  });
  it('keeps keys unique and handles no questions', () => {
    const s = fromQuestions({ ...config, questions: [{ text: 'Name?', key: 'name_x' }, { text: 'Name?', key: 'name_x' }] });
    expect(s.items.map((i) => (i as { save_as?: string }).save_as)).toEqual(['name_x', 'name_x_2', undefined]);
    expect(fromQuestions({ ...config, questions: [] }).items).toEqual([]);
  });
});

describe('arrange, newStepId, copySteps, compareSteps', () => {
  it('puts every step in its own place, each below the step that leads to it', () => {
    const s = order(), pos = arrange(s);
    expect(new Set(Object.values(pos).map((p) => `${p.x},${p.y}`)).size).toBe(8);
    expect(pos.s1).toEqual({ x: 0, y: 0 });
    for (const st of s.items) for (const to of [st.next, st.otherwise].filter(Boolean) as string[]) expect(pos[to]!.y).toBeGreaterThan(pos[st.id]!.y);
    expect(arrange({ start: 's1', items: [{ id: 's1', type: 'say', name: 'A', text: 'x', next: 's1' }] })).toEqual({ s1: { x: 0, y: 0 } });
  });
  it('makes a new id that is never reused', () => {
    expect(newStepId(order())).toBe('s9');
    expect(newStepId(order(), ['s12'])).toBe('s13');
  });
  it('copies with new ids, keeping arrows inside the group and emptying the rest', () => {
    const s = order(), before = clone(s);
    const copy = copySteps([s.items[1]!, s.items[2]!], s);
    expect(copy.map((c) => c.id)).toEqual(['s9', 's10']);
    expect(copy[0]).toMatchObject({ rules: [{ go: '' }, { go: '' }, { go: 's10' }] });
    expect(copy[0]).not.toHaveProperty('otherwise');
    expect(copy[0]).not.toHaveProperty('on_no_reply');
    expect(copy[1]).not.toHaveProperty('next');
    expect(s).toEqual(before);
    const again = copySteps(copy, { ...s, items: [...s.items, ...copy] });
    expect(again.map((c) => c.id)).toEqual(['s11', 's12']);
  });
  it('lists what changed between two versions', () => {
    const a = order(), b = clone(a);
    (b.items[0] as { text: string }).text = 'Hello there.';
    b.items.splice(3, 1);
    b.items.push({ id: 's9', type: 'end', name: 'New', outcome: 'done', closing: 'Bye.' } as Step);
    expect(compareSteps(a, b)).toEqual([
      { stepId: 's1', name: 'Greeting', change: 'changed', fields: [{ field: 'text', was: "Hi {{first_name}}, I'm calling about your order {{order_number}} from {{company}}.", now: 'Hello there.' }] },
      { stepId: 's9', name: 'New', change: 'added', fields: [] },
      { stepId: 's4', name: 'Reason', change: 'removed', fields: [] },
    ]);
    expect(compareSteps(a, a)).toEqual([]);
  });
});

describe('parseSteps', () => {
  it('accepts the example and refuses unknown keys, limits and bad shapes', () => {
    expect(parseSteps(order())).toHaveProperty('steps');
    const bad = (edit: (s: ReturnType<typeof order>) => void) => { const s = clone(order()); edit(s); const r = parseSteps(s); return 'problems' in r ? r.problems.map((p) => p.message) : []; };
    expect(bad((s) => { (s.items[0] as unknown as Record<string, unknown>).tone = 'x'; })).toEqual(["Step 1 has a setting 'tone' that is not known."]);
    expect(bad((s) => { (s.items[1] as { attempts: number }).attempts = 4; })).toEqual(['Step 2 needs 1 to 3 attempts.']);
    expect(bad((s) => { (s.items[2] as { timeout_seconds: number }).timeout_seconds = 10; })).toEqual(['Step 3 needs a time limit of 30 to 300 seconds.']);
    expect(bad((s) => { (s.items[2] as { save_as: string }).save_as = 'Bad Name'; })[0]).toContain('Step 3 needs');
    expect(bad((s) => { s.items[1]!.id = 's1'; })[0]).toContain('Step 2 uses an id that another step already has.');
    expect(bad((s) => { s.items.length = 0; })).toEqual(['A set of steps needs 1 to 40 steps.']);
    expect(bad((s) => { (s.items[0] as { interruptible: boolean; text: string }).interruptible = false; (s.items[0] as { text: string }).text = 'x'.repeat(301); })[0]).toContain('cannot be interrupted');
    expect(bad((s) => { (s.items[1] as { answer: unknown }).answer = { type: 'choice', options: ['only'] }; })[0]).toContain('answer type');
    expect(bad((s) => { (s as unknown as Record<string, unknown>).extra = 1; })).toEqual(["The steps have a setting 'extra' that is not known."]);
    expect(parseSteps(null)).toHaveProperty('problems');
    expect(parseSteps({ start: 's1', items: [], layout: { s1: { x: 'a' } } })).toHaveProperty('problems');
  });
});
