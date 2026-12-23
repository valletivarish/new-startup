import { describe, expect, it } from 'vitest';
import { checkSteps, begin, next, type Steps } from '../src/index.js';
import { clone, facts, known, order, pathIds, play } from './helpers.js';

const yes = { type: 'answer', value: 'yes' } as const;

describe('order example paths', () => {
  it('passes every check with no problems', () => {
    expect(checkSteps(order(), known())).toEqual([]);
  });

  it('starts with the greeting, run on to the first question', () => {
    const m = begin(order(), facts());
    expect(m.say).toEqual([{ text: "Hi Asha, I'm calling about your order 4821 from Acme.", interruptible: true }]);
    expect(m.then).toMatchObject({ do: 'listen', stepId: 's2', optional: false, readBack: false, silenceSeconds: 7, limitSeconds: 90 });
  });

  it('yes: Greeting, Confirm, Order confirmed', () => {
    const { last } = play(order(), [yes]);
    expect(pathIds(last)).toEqual(['s1', 's2', 's5']);
    expect(last.state.path.map((e) => e.arrow)).toEqual(['next', 'rule 1', 'end']);
    expect(last.then).toEqual({ do: 'end', outcome: 'confirmed', closing: 'Thank you. Your order 4821 will ship today.', system: false });
    expect(last.state.saved).toEqual({ confirm: 'yes' });
  });

  it('"Yes" with other case and spaces is saved as the option is written', () => {
    expect(play(order(), [{ type: 'answer', value: '  CHANGE  Address ' }, { type: 'answer', value: '5 High St' }]).last.state.saved).toEqual({ confirm: 'change address', new_address: '5 High St' });
  });

  it('no: asks the optional reason, then cancelled; declining still goes on', () => {
    const a = play(order(), [{ type: 'answer', value: 'no' }, { type: 'answer', value: 'too dear' }]).last;
    expect(pathIds(a)).toEqual(['s1', 's2', 's4', 's6']);
    expect(a.state.saved).toEqual({ confirm: 'no', cancel_reason: 'too dear' });
    const b = play(order(), [{ type: 'answer', value: 'no' }, { type: 'declined' }]).last;
    expect(pathIds(b)).toEqual(['s1', 's2', 's4', 's6']);
    expect(b.state.saved).toEqual({ confirm: 'no' });
    const c = play(order(), [{ type: 'answer', value: 'no' }, { type: 'unclear' }]).last;
    expect(pathIds(c)).toEqual(['s1', 's2', 's4', 's6']);
  });

  it('change address: New address, Address changed', () => {
    const { last } = play(order(), [{ type: 'answer', value: 'change address' }, { type: 'answer', value: '12 Lake Road' }]);
    expect(pathIds(last)).toEqual(['s1', 's2', 's3', 's7']);
    expect(last.then).toMatchObject({ outcome: 'address_changed', system: false });
  });

  it('two silences, three unclear answers and a timeout all go to Call back', () => {
    const silent = play(order(), [{ type: 'no_reply' }, { type: 'no_reply' }]);
    expect(silent.moves[1]!.then).toMatchObject({ do: 'listen', question: expect.stringContaining('Sorry, I did not catch that.') });
    expect(pathIds(silent.last)).toEqual(['s1', 's2', 's8']);
    expect(silent.last.state.path[1]!.arrow).toBe('no_reply');
    const unclear = play(order(), [{ type: 'unclear' }, { type: 'answer', value: 'maybe' }, { type: 'unclear' }]);
    expect(unclear.moves.filter((m) => m.then.do === 'listen')).toHaveLength(3);
    expect(unclear.last.state.path[1]).toMatchObject({ arrow: 'unclear', reason: 'The answer was not clear after 3 tries' });
    expect(unclear.last.then).toMatchObject({ outcome: 'call_back', system: false });
    expect(pathIds(play(order(), [{ type: 'timeout' }]).last)).toEqual(['s1', 's2', 's8']);
  });

  it('10 scripted calls take the right path', () => {
    const script: [string[], string[]][] = [
      [['yes'], ['s1', 's2', 's5']], [['no', 'x'], ['s1', 's2', 's4', 's6']], [['change address', 'a b'], ['s1', 's2', 's3', 's7']],
      [['YES'], ['s1', 's2', 's5']], [['No', 'because'], ['s1', 's2', 's4', 's6']], [['changeaddress', 'here'], ['s1', 's2', 's3', 's7']],
      [['yes'], ['s1', 's2', 's5']], [['no', 'later'], ['s1', 's2', 's4', 's6']], [['change address', 'there'], ['s1', 's2', 's3', 's7']], [['yes'], ['s1', 's2', 's5']],
    ];
    for (const [say, path] of script) expect(pathIds(play(order(), say.map((value) => ({ type: 'answer' as const, value }))).last)).toEqual(path);
  });

  it('a call keeps its steps: events after the end change nothing', () => {
    const { last } = play(order(), [yes]);
    for (const e of [yes, { type: 'unclear' }, { type: 'time_up' }, { type: 'spoken' }] as const) {
      const m = next(order(), last.state, e, facts());
      expect(m.state).toEqual(last.state);
      expect(m.say).toEqual([]);
      expect(m.then).toEqual(last.then);
    }
  });

  it('time_up ends as timed_out from any step', () => {
    const { last } = play(order(), [{ type: 'time_up' }]);
    expect(last.then).toEqual({ do: 'end', outcome: 'timed_out', closing: 'Thanks. Someone from Acme will follow up.', system: true });
    expect(last.state.path.at(-1)).toMatchObject({ stepId: 's2', arrow: 'timeout' });
  });
});

describe('12 faults (D12)', () => {
  const faults: [string, (s: Steps) => void, string, Partial<ReturnType<typeof known>>?][] = [
    ['dead step', (s) => { (s.items[1] as { rules: { go: string }[] }).rules[1]!.go = 's6'; }, 'Step 4, Reason, is never used.'],
    ['no end', (s) => { delete (s.items[2] as { next?: string }).next; }, 'Step 3, New address, has no way to finish the call.'],
    ['arrow to missing step', (s) => { (s.items[2] as { next: string }).next = 's99'; }, 'Step 3 goes to a step that was deleted.'],
    ['Check with no Otherwise', (s) => {
      s.items.push({ id: 's9', type: 'check', name: 'Age', rules: [{ if: { detail: 'age', op: 'less_than', value: 18 }, go: 's8' }] });
      (s.items[2] as { next: string }).next = 's9';
    }, 'Step 9 needs an Otherwise.'],
    ['answer used before saved', (s) => { (s.items[0] as { text: string }).text = 'Hello. You said {{confirm}}.'; }, 'Step 1 uses the confirm before it is saved.'],
    ['End with no outcome', (s) => { (s.items[4] as { outcome: string }).outcome = ''; }, 'Step 5 needs an outcome.'],
    ['rule value not an option', (s) => { (s.items[1] as { rules: { if: { value: string } }[] }).rules[0]!.if.value = 'maybe'; }, "Step 2 checks for 'maybe', which is not an option."],
    ['loop', (s) => { (s.items[2] as { next: string }).next = 's2'; }, 'Step 3 goes back to step 2. Repeats are not allowed.'],
    ['private network address', (s) => {
      s.items.push({ id: 's9', type: 'web', name: 'Look up', action_id: 'a1', inputs: {}, keep: {}, next: 's7' });
      (s.items[2] as { next: string }).next = 's9';
    }, 'Step 9 points to an internal address.', { actions: { a1: { name: 'Look up', kind: 'read', inputs: [], address: 'https://192.168.1.4/orders' } } }],
    ['number off the list', (s) => {
      s.items.push({ id: 's9', type: 'person', name: 'Hand over', numbers: ['+919000000000'], whisper: 'Order call' });
      (s.items[2] as { next: string }).next = 's9';
    }, 'Step 9 uses +919000000000, which is not on your allowed list.'],
    ['empty text', (s) => { (s.items[2] as { text: string }).text = ''; }, 'Step 3 has nothing to say.'],
    ['asks for an OTP', (s) => { (s.items[2] as { text: string }).text = 'Please tell me your OTP.'; }, 'Step 3 asks for an OTP. The assistant must never ask for it.'],
  ];
  for (const [name, edit, message, k] of faults) {
    it(`blocks: ${name}`, () => {
      const s = clone(order());
      edit(s);
      const p = checkSteps(s, known(k));
      expect(p.filter((x) => x.blocks).map((x) => x.message)).toContain(message);
      expect(p[0]!.blocks).toBe(true);
    });
  }

  it('lists a saved answer that is never used as a warning only', () => {
    const s = clone(order());
    const p = checkSteps(s, known({ results: [] }));
    expect(p.filter((x) => x.blocks)).toEqual([]);
    expect(p.map((x) => x.message)).toContain("'cancel_reason' is saved but never used.");
  });

  it('warns about a long Say and blocks reserved names, bad words and a missing start', () => {
    const s = clone(order());
    (s.items[0] as { text: string }).text = 'Hello. '.repeat(100);
    expect(checkSteps(s, known()).find((x) => x.code === 'long_say')).toMatchObject({ blocks: false, message: 'Step 1 is long to hear. Consider splitting it.' });
    const t = clone(order());
    (t.items[2] as { save_as: string }).save_as = 'company';
    (t.items[0] as { text: string }).text = 'Hi {{foo}}, {{first_name|there}}.';
    const m = checkSteps(t, known()).map((x) => x.message);
    expect(m).toContain('Step 3 saves an answer called \'company\', which the system uses. Pick another name.');
    expect(m).toContain('Step 1 uses {{foo}}, which is not known.');
    expect(m).toContain('Step 1 uses {{first_name|there}}, which is not known.');
    expect(checkSteps({ ...order(), start: 's5' }, known()).map((x) => x.message)).toContain('Step 5 must say or ask something.');
    const u = clone(order());
    (u.items[4] as { outcome: string }).outcome = 'needs_person';
    expect(checkSteps(u, known()).map((x) => x.message)).toContain("Step 5 uses 'needs_person', which the system keeps. Pick another name.");
  });

  it('reports step rows from 1 with the step id, blocking problems first', () => {
    const s = clone(order());
    (s.items[2] as { text: string }).text = '';
    (s.items[4] as { closing: string }).closing = 'x {{foo}}';
    const p = checkSteps(s, known({ results: [] }));
    expect(p.findIndex((x) => !x.blocks)).toBeGreaterThan(p.findLastIndex((x) => x.blocks));
    expect(p.find((x) => x.code === 'empty_text')).toMatchObject({ stepId: 's3', step: 3, field: 'text' });
  });

  it('checks the things a step depends on', () => {
    const s = clone(order());
    s.items.push(
      { id: 's9', type: 'book', name: 'Book', action: 'book', minutes: 30, save_as: 'slot', next: 's7' },
      { id: 's10', type: 'docs', name: 'Docs', source_ids: ['zzz'], next: 's9' },
      { id: 's11', type: 'web', name: 'Web', action_id: 'a1', inputs: { order_id: 'order_number', extra: 'age' }, keep: {}, next: 's10' },
    );
    (s.items[2] as { next: string }).next = 's11';
    const m = checkSteps(s, known({ calendarConnected: false, actions: { a1: { name: 'x', kind: 'write', inputs: [{ name: 'order_id', required: true }, { name: 'zip', required: true }], address: 'http://example.com' } } })).map((x) => x.message);
    expect(m).toContain('Step 9 needs a calendar. Connect one in Settings.');
    expect(m).toContain('Step 10 uses a document that is no longer there.');
    expect(m).toContain("Step 11 does not fill 'zip', which the web action needs.");
    expect(m).toContain("Step 11 fills 'extra', which the web action does not take.");
    expect(m).toContain('Step 11 must use a secure (https) address.');
    expect(checkSteps(s, known({ actions: {} })).map((x) => x.message)).toContain('Step 11 uses a web action that was deleted or changed. Pick it again.');
  });
});
