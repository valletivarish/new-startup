import { describe, expect, it } from 'vitest';

import type { Env } from '../src/config.js';
import { signCallReference, verifyCallReference } from '../src/telephony/call-reference.js';
import { dialFailure, NumberPool, Telephony, TransientDialError, type PhoneProvider } from '../src/telephony/phone-provider.js';
import { PlivoProvider, plivoFailureReason } from '../src/telephony/plivo.js';
import { PlivoWebhookController } from '../src/telephony/plivo-webhook.controller.js';

function fakeProvider(id: 'exotel' | 'plivo', results: Array<Error | string>, numbers = ['+918000000001']) {
  const dials: string[] = [];
  const provider: PhoneProvider = {
    id,
    isConfigured: () => true,
    numbers: () => numbers,
    async dial(req) {
      dials.push(req.from);
      const next = results.shift() ?? new Error('no more results');
      if (next instanceof Error) throw next;
      return { callId: next };
    },
    getCallOutcome: async () => ({ final: true, failureReason: null, durationSeconds: 30, priceInr: 1 }),
  };
  return { provider, dials };
}

describe('Telephony router', () => {
  it('retries a transient failure once on the same provider', async () => {
    const a = fakeProvider('plivo', [new TransientDialError('429'), 'call-1']);
    const t = new Telephony([a.provider], 1, 1);
    await expect(t.placeCall('+919000000000', 60, 'vs')).resolves.toMatchObject({ callId: 'call-1', provider: 'plivo' });
    expect(a.dials).toHaveLength(2);
  });

  it('fails over at once on a permanent refusal', async () => {
    const a = fakeProvider('plivo', [dialFailure('Plivo', 400, 'invalid number')]);
    const b = fakeProvider('exotel', ['call-2']);
    const t = new Telephony([a.provider, b.provider], 1, 1);
    await expect(t.placeCall('+919000000000', 60, 'vs')).resolves.toMatchObject({ callId: 'call-2', provider: 'exotel' });
    expect(a.dials).toHaveLength(1);
  });

  it('throws the last error when every provider refuses', async () => {
    const a = fakeProvider('plivo', [dialFailure('Plivo', 400, 'first')]);
    const b = fakeProvider('exotel', [dialFailure('Exotel', 403, 'second')]);
    await expect(new Telephony([a.provider, b.provider], 0, 1).placeCall('+91', 60, 'vs')).rejects.toThrow('second');
  });

  it('does not redial after a timeout, which the carrier may have accepted', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const a = fakeProvider('plivo', [timeout]);
    const b = fakeProvider('exotel', ['call-2']);
    await expect(new Telephony([a.provider, b.provider], 1, 1).placeCall('+91', 60, 'vs')).rejects.toThrow('timed out');
    expect(b.dials).toHaveLength(0);
  });

  it('asks the next carrier when one does not know the call', async () => {
    const a = fakeProvider('plivo', []);
    a.provider.getCallOutcome = async () => ({ final: false, failureReason: null, durationSeconds: null, priceInr: null });
    const b = fakeProvider('exotel', []);
    await expect(new Telephony([a.provider, b.provider]).getCallOutcome('CA1', null)).resolves.toMatchObject({ final: true });
  });

  it('skips providers without numbers', () => {
    expect(new Telephony([fakeProvider('plivo', [], []).provider]).isConfigured()).toBe(false);
  });

  it('rotates caller IDs round robin', () => {
    const pool = new NumberPool(['a', 'b']);
    expect([pool.take(), pool.take(), pool.take()]).toEqual(['a', 'b', 'a']);
  });
});

describe('call references', () => {
  it('round-trips and rejects tampering', () => {
    const signed = signCallReference('secret', 'vs-123');
    expect(verifyCallReference('secret', signed)).toBe('vs-123');
    expect(verifyCallReference('other', signed)).toBeNull();
    expect(verifyCallReference('secret', signed.replace('vs-123', 'vs-999'))).toBeNull();
    expect(verifyCallReference('secret', 'garbage')).toBeNull();
  });
});

describe('Plivo', () => {
  it('maps hangup causes', () => {
    expect(plivoFailureReason('Busy Line', 0)).toBe('busy');
    expect(plivoFailureReason('No Answer', 0)).toBe('no_answer');
    expect(plivoFailureReason('Unallocated Number', 0)).toBe('network');
    expect(plivoFailureReason('Normal Hangup', 42)).toBeNull();
    expect(plivoFailureReason('Normal Hangup', 0)).toBe('no_answer');
  });

  const env = {
    PLIVO_AUTH_ID: 'MA1',
    PLIVO_AUTH_TOKEN: 'tok',
    PLIVO_PHONE_NUMBERS: '+918000000001',
    VOICE_INTERNAL_TOKEN: 'secret',
    API_URL: 'https://api.test/',
  } as Env;

  it('dials with signed answer and hangup URLs and returns the request uuid', async () => {
    let sent: Record<string, unknown> = {};
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ request_uuid: 'req-abc123' }), { status: 201 });
    }) as typeof fetch;
    const plivo = new PlivoProvider(env, fetchFn);
    await expect(
      plivo.dial({ to: '+919000000000', from: '+918000000001', timeLimitSeconds: 660, reference: 'vs-1' }),
    ).resolves.toEqual({ callId: 'req-abc123' });
    expect(sent['to']).toBe('919000000000');
    const ref = new URL(String(sent['answer_url'])).searchParams.get('ref')!;
    expect(verifyCallReference('secret', ref)).toBe('vs-1');
  });

  it('marks a rate-limited dial as transient', async () => {
    const fetchFn = (async () => new Response('{"error":"slow down"}', { status: 429 })) as unknown as typeof fetch;
    await expect(
      new PlivoProvider(env, fetchFn).dial({ to: '+91', from: '+91', timeLimitSeconds: 1, reference: 'r' }),
    ).rejects.toBeInstanceOf(TransientDialError);
  });

  function controller(opts: { live?: { direction: string; from: string } | null; rekey?: boolean[]; configured?: boolean }) {
    const rekeys = [...(opts.rekey ?? [true])];
    const calls: string[] = [];
    const ownLoop = {
      rekeyCall: async () => rekeys.shift() ?? false,
      refreshCarrier: async (id: string) => (calls.push(id), true),
    };
    const plivo = {
      isConfigured: () => opts.configured ?? true,
      numbers: () => ['+918000000001'],
      getLiveCall: async () => (opts.live === undefined ? { direction: 'outbound', from: '918000000001' } : opts.live),
    };
    const c = new PlivoWebhookController(ownLoop as never, plivo as never, env);
    let out = '';
    const reply = { type: () => reply, send: (x: string) => ((out = x), reply) };
    return { c, reply: reply as never, out: () => out, calls };
  }
  const body = { RequestUUID: 'req-abc123', CallUUID: 'call-abc123' };
  const ref = signCallReference('secret', 'vs-1');

  it('streams an answered call of ours to the voice loop', async () => {
    const t = controller({});
    await t.c.answer(ref, body, t.reply);
    expect(t.out()).toContain('<Stream');
    expect(t.out()).toContain('wss://api.test/voice/plivo');
  });

  it('waits once when the answer beats the session write', async () => {
    const t = controller({ rekey: [false, true] });
    await t.c.answer(ref, body, t.reply);
    expect(t.out()).toContain('<Stream');
  });

  it('hangs up when the line is switched off', async () => {
    const t = controller({ configured: false });
    await t.c.answer(ref, body, t.reply);
    expect(t.out()).toContain('<Hangup/>');
  });

  it('hangs up on a bad ref, a call that is not ours, or an unknown session', async () => {
    for (const [r, live, rekey] of [
      ['bad.ref', undefined, [true]],
      [ref, { direction: 'inbound', from: '918000000001' }, [true]],
      [ref, { direction: 'outbound', from: '917777777777' }, [true]],
      [ref, null, [true]],
      [ref, undefined, [false, false]],
    ] as const) {
      const t = controller({ live: live as never, rekey: [...rekey] });
      await t.c.answer(r, body, t.reply);
      expect(t.out()).toContain('<Hangup/>');
    }
  });

  it('acknowledges a hangup and refreshes the call in the background', async () => {
    const t = controller({});
    expect(await t.c.hangup(ref, body)).toEqual({ received: true });
    await new Promise((r) => setTimeout(r, 10));
    expect(t.calls).toEqual(['call-abc123']);
  });
});
