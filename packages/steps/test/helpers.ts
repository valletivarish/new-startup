import { begin, next, type Event, type Facts, type Known, type Move, type Step, type Steps } from '../src/index.js';

export const fill = (text: string, v: Record<string, string>): string =>
  text.split(/(?<=[.!?])\s+/).map((s) => s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => v[k] || '\u0000')).filter((s) => !s.includes('\u0000')).join(' ');

export const facts = (over: Partial<Facts> = {}): Facts => ({
  now: new Date('2026-12-22T10:00:00Z'), timeZone: 'Asia/Kolkata', locale: 'en-IN',
  details: { first_name: 'Asha', name: 'Asha Rao', company: 'Acme', order_number: '4821', order_total: '1,499', age: '30' },
  fill,
  say: { dateReadBack: (d) => `${d}, is that right?`, cannotAnswer: 'Thanks. Someone from {{company}} will follow up.', retry: (q) => `Sorry, I did not catch that. ${q}` },
  ...over,
});

export const known = (over: Partial<Known> = {}): Known => ({
  fields: ['first_name', 'order_number', 'order_total', 'age'],
  outcomes: [{ code: 'confirmed', label: 'Confirmed' }, { code: 'cancelled', label: 'Cancelled' }, { code: 'address_changed', label: 'Address changed' }, { code: 'call_back', label: 'Call back' }, { code: 'done', label: 'Done' }],
  results: ['confirm', 'new_address', 'cancel_reason'],
  actions: {}, sources: ['d1'], calendarConnected: true, handoverAvailable: true, allowedNumbers: ['+919811111111'],
  forbidden: (t) => (/\botp\b/i.test(t) ? 'an OTP' : /\bpin\b/i.test(t) ? 'a PIN' : /password/i.test(t) ? 'a password' : /card number/i.test(t) ? 'a card number' : /aadhaar/i.test(t) ? 'an Aadhaar number' : null),
  ...over,
});

export const order = (): Steps => ({
  start: 's1',
  items: [
    { id: 's1', type: 'say', name: 'Greeting', mode: 'exact', interruptible: true, text: "Hi {{first_name}}, I'm calling about your order {{order_number}} from {{company}}.", next: 's2' },
    { id: 's2', type: 'ask', name: 'Confirm the order', text: 'Shall we go ahead and ship it today? Or would you like to change the address?', save_as: 'confirm', required: true,
      answer: { type: 'choice', options: ['yes', 'no', 'change address'] }, attempts: 3, timeout_seconds: 90,
      rules: [{ if: { detail: 'confirm', op: 'is', value: 'yes' }, go: 's5' }, { if: { detail: 'confirm', op: 'is', value: 'no' }, go: 's4' }, { if: { detail: 'confirm', op: 'is', value: 'change address' }, go: 's3' }],
      otherwise: 's8', on_no_reply: 's8', on_unclear: 's8', on_timeout: 's8' },
    { id: 's3', type: 'ask', name: 'New address', text: 'What address should we send it to?', save_as: 'new_address', required: true, answer: { type: 'text', max_chars: 300 }, attempts: 3, timeout_seconds: 90, next: 's7', on_no_reply: 's8', on_unclear: 's8', on_timeout: 's8' },
    { id: 's4', type: 'ask', name: 'Reason', text: "Is there a reason you'd like to cancel? You can skip this.", save_as: 'cancel_reason', required: false, answer: { type: 'text', max_chars: 300 }, attempts: 1, timeout_seconds: 60, next: 's6' },
    { id: 's5', type: 'end', name: 'Order confirmed', outcome: 'confirmed', closing: 'Thank you. Your order {{order_number}} will ship today.' },
    { id: 's6', type: 'end', name: 'Order cancelled', outcome: 'cancelled', closing: "Understood, I've noted the cancellation. Thank you." },
    { id: 's7', type: 'end', name: 'Address changed', outcome: 'address_changed', closing: "Thank you, I've noted the new address." },
    { id: 's8', type: 'end', name: 'Call back', outcome: 'call_back', closing: 'Thanks. Someone from {{company}} will call you back.' },
  ],
});

/** Starts a call and feeds the events one by one. */
export function play(steps: Steps, events: Event[], f: Facts = facts()): { moves: Move[]; last: Move } {
  const moves = [begin(steps, f)];
  // A result carries the step it belongs to, as the server sends it; a test may leave it out.
  for (const e of events) {
    const was = moves[moves.length - 1]!, at = 'stepId' in was.then ? was.then.stepId : '';
    moves.push(next(steps, was.state, e.type === 'result' && !e.stepId ? { ...e, stepId: at } : e, f));
  }
  return { moves, last: moves[moves.length - 1]! };
}

export const pathIds = (m: Move): string[] => m.state.path.map((e) => e.stepId);
export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const items = (...s: Step[]): Steps => ({ start: s[0]!.id, items: s });
