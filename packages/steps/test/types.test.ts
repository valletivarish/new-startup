import { describe, expect, it } from 'vitest';
import { begin, next, type AnswerType, type Event, type Step, type Steps } from '../src/index.js';
import { facts, items, play } from './helpers.js';

const end = (id: string, outcome = 'done'): Step => ({ id, type: 'end', name: `End ${id}`, outcome, closing: 'Bye.' });
const ask = (answer: AnswerType, extra: Partial<Extract<Step, { type: 'ask' }>> = {}): Step =>
  ({ id: 's1', type: 'ask', name: 'Q', text: 'Question?', save_as: 'v', answer, next: 's2', on_unclear: 's3', ...extra }) as Step;
const after = (...mid: Step[]): Steps => items(...mid, end('s2', 'done'), end('s3', 'call_back'), end('s4', 'other'));
const ev = (type: Event['type'], rest: object = {}) => ({ type, ...rest }) as Event;

describe('Ask (D2, D11)', () => {
  const years = after(ask({ type: 'number', min: 0, max: 60 }));
  it('reads numbers given as text; a wrong value is unclear; exactly 3 asks', () => {
    expect(play(years, [ev('answer', { value: '5' })]).last.state.saved).toEqual({ v: 5 });
    expect(play(after(ask({ type: 'number' })), [ev('answer', { value: '1,499' })]).last.state.saved).toEqual({ v: 1499 });
    const r = play(years, [ev('answer', { value: 'a lot' }), ev('answer', { value: 'seventy' }), ev('answer', { value: 70 })]);
    expect(r.moves.filter((m) => m.then.do === 'listen')).toHaveLength(3);
    expect(r.last.state.path[0]!.arrow).toBe('unclear');
    expect(r.last.then).toMatchObject({ do: 'end', outcome: 'call_back' });
  });
  it('attempts count asks: 1 attempt takes the unclear arrow at once', () => {
    const r = play(after(ask({ type: 'text' }, { attempts: 1 })), [ev('unclear')]);
    expect(r.last.then).toMatchObject({ outcome: 'call_back' });
  });
  it('choice, yes/no and text limits', () => {
    expect(play(after(ask({ type: 'yes_no' })), [ev('answer', { value: 'Yeah' })]).last.state.saved).toEqual({ v: true });
    expect(play(after(ask({ type: 'yes_no' })), [ev('answer', { value: 'perhaps' })]).last.then).toMatchObject({ do: 'listen' });
    expect(play(after(ask({ type: 'text', max_chars: 5 })), [ev('answer', { value: 'toolong' })]).last.then).toMatchObject({ do: 'listen' });
    expect(play(after(ask({ type: 'choice', options: ['Red', 'Dark Blue'] })), [ev('answer', { value: 'darkblue' })]).last.state.saved).toEqual({ v: 'Dark Blue' });
  });
  it('reads a date back once; yes saves it, no counts as unclear', () => {
    const date = after(ask({ type: 'date' }));
    const r = play(date, [ev('answer', { value: '2026-12-28' })]);
    expect(r.last.then).toMatchObject({ do: 'listen', question: 'Monday 28 December, is that right?', readBack: true, answer: { type: 'yes_no' } });
    expect(r.last.state.saved).toEqual({});
    expect(play(date, [ev('answer', { value: '2026-12-28' }), ev('confirmed', { yes: true })]).last.state.saved).toEqual({ v: '2026-12-28' });
    const no = play(date, [ev('answer', { value: '2026-12-28' }), ev('confirmed', { yes: false })]);
    expect(no.last.then).toMatchObject({ do: 'listen', readBack: false, question: expect.stringContaining('Question?') });
    expect(no.last.state.tries).toBe(2);
    expect(play(date, [ev('answer', { value: '2026-02-31' })]).last.state.readBack).toBeNull();
  });
  it('optional: declined saves nothing and moves on', () => {
    const r = play(after(ask({ type: 'text' }, { required: false })), [ev('declined')]);
    expect(r.last.then).toMatchObject({ outcome: 'done' });
    expect(r.last.state.saved).toEqual({});
    expect(r.moves[0]!.then).toMatchObject({ optional: true });
    expect(play(after(ask({ type: 'text' })), [ev('declined')]).last.then).toMatchObject({ do: 'listen' });
  });
  it('first silence asks once more, second takes no_reply; empty arrows take the safety net', () => {
    const r = play(after(ask({ type: 'text' }, { on_no_reply: 's4' })), [ev('no_reply')]);
    expect(r.last.then).toMatchObject({ do: 'listen', question: expect.stringContaining('Sorry') });
    expect(play(after(ask({ type: 'text' }, { on_no_reply: 's4' })), [ev('no_reply'), ev('no_reply')]).last.then).toMatchObject({ outcome: 'other', system: false });
    const net = (e: Event[]) => play(after(ask({ type: 'text' }, { on_unclear: undefined })), e).last;
    expect(net([ev('no_reply'), ev('no_reply')]).then).toEqual({ do: 'end', outcome: 'no_reply', closing: 'Thanks. Someone from Acme will follow up.', system: true });
    expect(net([ev('unclear'), ev('unclear'), ev('unclear')]).then).toMatchObject({ outcome: 'unclear', system: true });
    expect(net([ev('timeout')]).then).toMatchObject({ outcome: 'timed_out', system: true });
  });
  it('a skipped question (empty after words) moves on', () => {
    const r = play(after(ask({ type: 'text' }, { text: 'Is {{missing}} right?' })), []);
    expect(r.last.then).toMatchObject({ do: 'end', outcome: 'done' });
  });
});

describe('Say (D3)', () => {
  it('exact Says run on together; guided waits for spoken; empty text is left out', () => {
    const s = items(
      { id: 's1', type: 'say', name: 'A', mode: 'exact', interruptible: false, text: 'Your order is {{order_number}}.', next: 's2' },
      { id: 's2', type: 'say', name: 'B', mode: 'exact', interruptible: true, text: 'Hmm {{nothing}}.', next: 's3' },
      { id: 's3', type: 'say', name: 'C', mode: 'guided', text: 'Tell them the total {{order_total}}', next: 's4' },
      end('s4'),
    );
    const m = begin(s, facts());
    expect(m.say).toEqual([{ text: 'Your order is 4821.', interruptible: false }]);
    expect(m.then).toEqual({ do: 'guide', stepId: 's3', instruction: 'Tell them the total 1,499', interruptible: true });
    expect(next(s, m.state, ev('answer', { value: 'x' }), facts()).then).toEqual(m.then);
    expect(next(s, m.state, ev('spoken'), facts()).then).toMatchObject({ do: 'end', outcome: 'done' });
    expect(m.state.path.map((e) => e.stepId)).toEqual(['s1', 's2']);
  });
});

describe('Check (D4)', () => {
  const chk = (rule: object, otherwise = 's3') =>
    items({ id: 's1', type: 'say', name: 'Hi', mode: 'exact', interruptible: true, text: 'Hi.', next: 's2' }, { id: 's2', type: 'check', name: 'Check', rules: [{ if: rule, go: 's4' }], otherwise } as Step, end('s3', 'a'), end('s4', 'b'));
  const outcome = (rule: object, f = facts()) => (begin(chk(rule), f).then as { outcome: string }).outcome;
  it('uses details, with a missing detail counting as empty', () => {
    expect(outcome({ detail: 'age', op: 'less_than', value: 18 }, facts({ details: { age: '17' } }))).toBe('b');
    expect(outcome({ detail: 'age', op: 'less_than', value: 18 })).toBe('a');
    expect(outcome({ detail: 'nothing', op: 'is_empty' })).toBe('b');
    expect(outcome({ detail: 'nothing', op: 'less_than', value: 18 })).toBe('a');
    expect(outcome({ detail: 'age', op: 'between', value: [18, 40] })).toBe('b');
    expect(outcome({ detail: 'age', op: 'one_of', value: ['1', '30'] })).toBe('b');
    expect(outcome({ detail: 'age', op: 'is_not', value: 30 })).toBe('a');
    expect(outcome({ detail: 'age', op: 'more_than', value: 29 })).toBe('b');
    expect(outcome({ detail: 'age', op: 'not_empty' })).toBe('b');
  });
  it('uses the time now in the time zone: after 6 pm', () => {
    const rule = { time: 'now', op: 'after', value: '18:00' };
    expect(outcome(rule, facts({ now: new Date('2026-12-22T13:30:00Z') }))).toBe('b');
    expect(outcome(rule, facts({ now: new Date('2026-12-22T05:30:00Z') }))).toBe('a');
    expect(outcome({ time: 'now', op: 'weekday', value: ['tuesday'] })).toBe('b');
    expect(outcome({ time: 'now', op: 'between', value: ['15:00', '16:00'] })).toBe('b');
    expect(outcome({ time: 'now', op: 'before', value: '15:00' })).toBe('a');
  });
  it('says nothing and takes no wait', () => {
    const m = begin(chk({ detail: 'age', op: 'is', value: 30 }), facts());
    expect(m.say).toEqual([{ text: 'Hi.', interruptible: true }]);
    expect(m.state.path[1]).toMatchObject({ type: 'check', arrow: 'rule 1', reason: 'Rule 1: age is 30' });
  });
});

describe('Save an answer (D5)', () => {
  const s = after({ id: 's1', type: 'save', name: 'Date', find: 'delivery date', save_as: 'delivery_date', answer: { type: 'date' }, next: 's2', on_unclear: 's3' });
  it('saves a typed value, or takes unclear at once', () => {
    expect(play(s, [ev('answer', { value: '2026-12-23' })]).last.state.saved).toEqual({ delivery_date: '2026-12-23' });
    expect(begin(s, facts()).then).toEqual({ do: 'find', stepId: 's1', find: 'delivery date', answer: { type: 'date' } });
    expect(play(s, [ev('unclear')]).last.then).toMatchObject({ outcome: 'call_back' });
    expect(play(s, [ev('answer', { value: 'soon' })]).last.then).toMatchObject({ outcome: 'call_back' });
  });
  it('a later Say does not speak a gap for an empty answer', () => {
    const t = items({ id: 's1', type: 'ask', name: 'Q', text: 'Date?', save_as: 'd', required: false, answer: { type: 'text' }, next: 's2' },
      { id: 's2', type: 'say', name: 'S', mode: 'exact', interruptible: true, text: 'Thanks. We will deliver on {{d}}. Bye.', next: 's3' }, end('s3'));
    expect(play(t, [ev('declined')]).last.say).toEqual([{ text: 'Thanks. Bye.', interruptible: true }]);
  });
});

describe('Web, docs, book, person (failure rows)', () => {
  const web = (extra: object = {}): Steps => items(
    { id: 's1', type: 'say', name: 'Hi', mode: 'exact', interruptible: true, text: 'Hi.', next: 's2' },
    { id: 's2', type: 'web', name: 'Look up', action_id: 'a1', inputs: { order: 'order_number' }, keep: { eta: { save_as: 'eta', type: { type: 'text' } } }, next: 's3', on_timeout: 's4', on_failure: 's5', ...extra } as Step,
    end('s3', 'ok'), end('s4', 'slow'), end('s5', 'broken'));
  const result = (s: Steps, outcome: string, fields?: object) => play(s, [ev('result', { outcome, fields })]).last;
  it('web: ok keeps fields; timeout, error, bad data and a missing field take their arrows', () => {
    expect(begin(web(), facts()).then).toEqual({ do: 'web', stepId: 's2', actionId: 'a1', inputs: { order: '4821' } });
    const ok = result(web(), 'ok', { eta: 'Thursday', other: 1 });
    expect(ok.state.saved).toEqual({ eta: 'Thursday' });
    expect(ok.state.path[1]!.saved).toEqual({ key: 'eta', value: 'Thursday' });
    expect(ok.then).toMatchObject({ outcome: 'ok' });
    expect(result(web(), 'timeout').then).toMatchObject({ outcome: 'slow' });
    expect(result(web(), 'failed').then).toMatchObject({ outcome: 'broken' });
    expect(result(web(), 'ok', {}).then).toMatchObject({ outcome: 'broken' });
    expect(result(web(), 'ok', { eta: { x: 1 } }).then).toMatchObject({ outcome: 'broken' });
    expect(result(web({ on_timeout: undefined }), 'timeout').then).toMatchObject({ outcome: 'timed_out', system: true });
    expect(result(web({ on_failure: undefined }), 'failed').then).toMatchObject({ outcome: 'step_failed', system: true });
  });
  it('a write action never runs twice: later events for it change nothing and no second run is asked', () => {
    const first = play(web(), [ev('result', { outcome: 'timeout' })]);
    const again = next(web(), first.last.state, ev('result', { outcome: 'ok', fields: { eta: 'x' } }), facts());
    expect(again.state).toEqual(first.last.state);
    expect(first.moves.filter((m) => m.then.do === 'web')).toHaveLength(1);
  });
  it('docs', () => {
    const d = (extra: object = {}) => items({ id: 's1', type: 'docs', name: 'Docs', source_ids: ['d1'], question: 'Return for {{first_name}}', next: 's2', on_not_found: 's3', on_failure: 's4', ...extra } as Step, end('s2', 'found'), end('s3', 'none'), end('s4', 'broken'));
    expect(begin(d(), facts()).then).toEqual({ do: 'docs', stepId: 's1', sourceIds: ['d1'], question: 'Return for Asha' });
    expect(result(d(), 'ok').then).toMatchObject({ outcome: 'found' });
    expect(result(d(), 'not_found').then).toMatchObject({ outcome: 'none' });
    expect(result(d(), 'failed').then).toMatchObject({ outcome: 'broken' });
    expect(result(d(), 'timeout').then).toMatchObject({ outcome: 'broken' });
    expect(result(d({ on_not_found: undefined }), 'not_found').then).toMatchObject({ outcome: 'step_failed', system: true });
  });
  it('book', () => {
    const b = (extra: object = {}) => items(
      { id: 's0', type: 'ask', name: 'Day', text: 'Which day?', save_as: 'day', answer: { type: 'text' }, next: 's1' },
      { id: 's1', type: 'book', name: 'Book', action: 'book', minutes: 30, day_from: 'day', save_as: 'slot', next: 's2', on_no_times: 's3', on_failure: 's4', ...extra } as Step, end('s2', 'booked'), end('s3', 'none'), end('s4', 'broken'));
    const asked = play(b(), [ev('answer', { value: 'Tuesday' })]);
    expect(asked.last.then).toEqual({ do: 'book', stepId: 's1', action: 'book', minutes: 30, day: 'Tuesday', time: null });
    const run = (o: string, fields?: object) => play(b(), [ev('answer', { value: 'Tuesday' }), ev('result', { outcome: o, fields })]).last;
    expect(run('ok', { time: '2026-12-29T15:00' }).state.saved).toEqual({ day: 'Tuesday', slot: '2026-12-29T15:00' });
    expect(run('ok', {}).then).toMatchObject({ outcome: 'booked' });
    expect(run('no_times').then).toMatchObject({ outcome: 'none' });
    expect(run('failed').then).toMatchObject({ outcome: 'broken' });
    expect(run('timeout').then).toMatchObject({ outcome: 'broken' });
  });
  it('person', () => {
    const p = (extra: object = {}) => items({ id: 's1', type: 'person', name: 'Hand', numbers: ['+919811111111'], whisper: 'Order call for {{first_name}}', on_failure: 's2', ...extra } as Step, end('s2', 'left_message'));
    expect(begin(p(), facts()).then).toEqual({ do: 'person', stepId: 's1', numbers: ['+919811111111'], whisper: 'Order call for Asha', ringSeconds: 25 });
    expect(result(p(), 'failed').then).toMatchObject({ outcome: 'left_message', system: false });
    expect(result(p(), 'timeout').then).toMatchObject({ outcome: 'left_message' });
    expect(result(p({ on_failure: undefined }), 'failed').then).toMatchObject({ outcome: 'needs_person', system: true });
    expect(result(p(), 'ok').then).toMatchObject({ do: 'end', outcome: 'handed_over', system: true });
    expect(begin(p({ hours: { from: '20:00', to: '21:00' } }), facts()).then).toMatchObject({ outcome: 'left_message' });
  });
  it('End: the call still ends and the outcome is saved; time_up ends every kind of step', () => {
    expect(begin(items(end('s1', 'x')), facts()).then).toEqual({ do: 'end', outcome: 'x', closing: 'Bye.', system: false });
    for (const s of [web(), items({ id: 's1', type: 'person', name: 'P', numbers: ['1'], whisper: 'w' } as Step), items({ id: 's1', type: 'say', name: 'G', mode: 'guided', text: 'x' } as Step)]) {
      expect(play(s, [ev('time_up')]).last.then).toMatchObject({ outcome: 'timed_out', system: true });
    }
  });
});
