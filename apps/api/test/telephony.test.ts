import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { ExotelProvider } from '../src/telephony/exotel.js';
import { verifyPlivoV3 } from '../src/telephony/plivo-signature.js';

import type { Env } from '../src/config.js';
import { checkCode, signCallReference, verifyCallReference } from '../src/telephony/call-reference.js';
import { dialFailure, NumberPool, Telephony, TransientDialError, type PhoneProvider } from '../src/telephony/phone-provider.js';
import { PlivoProvider, plivoFailureReason } from '../src/telephony/plivo.js';
import { PlivoWebhookController } from '../src/telephony/plivo-webhook.controller.js';

function fakeProvider(id: 'exotel' | 'plivo', results: Array<Error | string>, numbers = ['+918000000001']) {
  const dials: string[] = [];
  const hangUps: string[] = [];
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
    hangUp: async (callId) => void hangUps.push(`${id}:${callId}`),
  };
  return { provider, dials, hangUps };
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
    PLIVO_VERIFY_SIGNATURE: 'enforce',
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
  /** A request as Plivo would sign it (V3), computed here from the documented method with the node crypto module. */
  const signedReq = (route: 'answer' | 'hangup', r: string | undefined, params: Record<string, string>, token = 'tok') => {
    const query = r === undefined ? '' : `?ref=${encodeURIComponent(r)}`;
    const nonce = '987654321';
    const text = `https://api.test/webhooks/plivo/${route}?${r === undefined ? '' : `ref=${r}.`}${Object.keys(params).sort().map((k) => k + params[k]).join('')}.${nonce}`;
    const signature = createHmac('sha256', token).update(text).digest('base64');
    return { url: `/webhooks/plivo/${route}${query}`, headers: { 'x-plivo-signature-v3': signature, 'x-plivo-signature-v3-nonce': nonce } } as never;
  };

  it('streams an answered call of ours to the voice loop', async () => {
    const t = controller({});
    await t.c.answer(ref, body, t.reply, signedReq('answer', ref, body));
    expect(t.out()).toContain('<Stream');
    expect(t.out()).toContain('wss://api.test/voice/plivo');
  });

  it('waits once when the answer beats the session write', async () => {
    const t = controller({ rekey: [false, true] });
    await t.c.answer(ref, body, t.reply, signedReq('answer', ref, body));
    expect(t.out()).toContain('<Stream');
  });

  it('hangs up when the line is switched off', async () => {
    const t = controller({ configured: false });
    await t.c.answer(ref, body, t.reply, signedReq('answer', ref, body));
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
      await t.c.answer(r, body, t.reply, signedReq('answer', r, body));
      expect(t.out()).toContain('<Hangup/>');
    }
  });

  it('acknowledges a hangup and refreshes the call in the background', async () => {
    const t = controller({});
    expect(await t.c.hangup(ref, body, signedReq('hangup', ref, body))).toEqual({ received: true });
    await new Promise((r) => setTimeout(r, 10));
    expect(t.calls).toEqual(['call-abc123']);
  });
});

describe('a dial the carrier certainly did not take', () => {
  it('becomes phone_line_unavailable, so the request can wait and try again', async () => {
    const a = fakeProvider('plivo', [new TransientDialError('429'), new TransientDialError('429')]);
    await expect(new Telephony([a.provider], 1, 1).placeCall('+91', 60, 'vs')).rejects.toMatchObject({ code: 'phone_line_unavailable' });
    // Never sent (nothing listening) is the same.
    const never = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    await expect(new Telephony([fakeProvider('plivo', [never]).provider], 0, 1).placeCall('+91', 60, 'vs')).rejects.toMatchObject({ code: 'phone_line_unavailable' });
  });

  it('is not said of a 5xx, which may have rung', async () => {
    const a = fakeProvider('plivo', [dialFailure('Plivo', 502, 'bad gateway')]);
    const err = await new Telephony([a.provider], 1, 1).placeCall('+91', 60, 'vs').catch((e: unknown) => e);
    expect((err as { code?: string }).code).toBeUndefined();
    expect(a.dials).toHaveLength(1);
  });
});

describe('hanging up', () => {
  it('goes to the carrier that placed the call, or each connected one when none is named', async () => {
    const a = fakeProvider('plivo', []);
    const b = fakeProvider('exotel', []);
    const t = new Telephony([a.provider, b.provider]);
    await t.hangUp('C1', 'exotel');
    expect(b.hangUps).toEqual(['exotel:C1']);
    await t.hangUp('C2');
    expect(a.hangUps).toEqual(['plivo:C2']);
  });

  it('fails when no carrier could end it', async () => {
    const a = fakeProvider('plivo', []);
    a.provider.hangUp = async () => {
      throw new Error('down');
    };
    await expect(new Telephony([a.provider]).hangUp('C1', 'plivo')).rejects.toThrow('down');
  });

  const env = {
    PLIVO_AUTH_ID: 'MA1',
    PLIVO_AUTH_TOKEN: 'tok',
    PLIVO_PHONE_NUMBERS: '+918000000001',
    EXOTEL_ACCOUNT_SID: 'acc',
    EXOTEL_API_SUBDOMAIN: 'api.exotel.test',
    EXOTEL_API_KEY: 'k',
    EXOTEL_API_TOKEN: 't',
  } as Env;
  const recorder = (statuses: number[], body = '{}') => {
    const seen: { url: string; method: string; body?: string }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      seen.push({ url, method: init?.method ?? 'GET', ...(init?.body ? { body: String(init.body) } : {}) });
      const status = statuses.shift() ?? 204;
      return new Response(status === 204 ? null : body, { status });
    }) as typeof fetch;
    return { seen, fetchFn };
  };

  it('Plivo: deletes the live call, and cancels it by request id when it was never answered', async () => {
    const live = recorder([204]);
    await new PlivoProvider(env, live.fetchFn).hangUp('call-1');
    expect(live.seen).toEqual([{ url: 'https://api.plivo.com/v1/Account/MA1/Call/call-1/', method: 'DELETE' }]);
    const ringing = recorder([404, 204]);
    await new PlivoProvider(env, ringing.fetchFn).hangUp('req-1');
    expect(ringing.seen.map((r) => r.url)).toEqual([
      'https://api.plivo.com/v1/Account/MA1/Call/req-1/',
      'https://api.plivo.com/v1/Account/MA1/Request/req-1/',
    ]);
    // Already over everywhere: nothing to do.
    await expect(new PlivoProvider(env, recorder([404, 404]).fetchFn).hangUp('gone')).resolves.toBeUndefined();
    await expect(new PlivoProvider(env, recorder([500]).fetchFn).hangUp('x')).rejects.toThrow('HTTP 500');
  });

  it('Exotel: sets the call to completed; a refusal for a call that already ended is fine', async () => {
    const ok = recorder([200]);
    await new ExotelProvider(env, ok.fetchFn).hangUp('sid1');
    expect(ok.seen[0]).toMatchObject({ method: 'POST', body: 'Status=completed' });
    expect(ok.seen[0]!.url).toContain('/Calls/sid1.json');
    const ended = recorder([400, 200], JSON.stringify({ Call: { Sid: 'sid1', Status: 'completed' } }));
    await expect(new ExotelProvider(env, ended.fetchFn).hangUp('sid1')).resolves.toBeUndefined();
    const live = recorder([400, 200], JSON.stringify({ Call: { Sid: 'sid1', Status: 'in-progress' } }));
    await expect(new ExotelProvider(env, live.fetchFn).hangUp('sid1')).rejects.toThrow('hangup failed');
  });
});

describe('Plivo V3 signature', () => {
  // Computed outside this code, with Python's hmac, over the string Plivo's own SDK builds (plivo-python signature_v3.py).
  const params = { RequestUUID: 'req-abc123', CallUUID: 'call-abc123' };
  // tok over: https://api.test/webhooks/plivo/answer?ref=a/b=c.CallUUIDcall-abc123RequestUUIDreq-abc123.12345
  const url = 'https://api.test/webhooks/plivo/answer?ref=a%2Fb%3Dc';
  const vector = 'GJINQNmba/Ab+g9tSamvUhbnwtuh0xCovuE4EdH86Sg=';
  // tok over: https://api.test/webhooks/plivo/answer?CallUUIDcall-abc123RequestUUIDreq-abc123.12345
  const bare = 'https://api.test/webhooks/plivo/answer';
  const bareVector = '3UbqDqR4Qz5M15rLK39b7nyRSJRPQQeLB1adhnSeu2I=';

  it('accepts a call we placed, someone ringing in (no query), and a list of signatures', () => {
    expect(verifyPlivoV3('tok', url, params, '12345', vector)).toBe(true);
    expect(verifyPlivoV3('tok', bare, params, '12345', bareVector)).toBe(true);
    expect(verifyPlivoV3('tok', url, params, '12345', `AAAA, ${vector}`)).toBe(true);
  });

  it('refuses another token, nonce, query, body, or no signature', () => {
    expect(verifyPlivoV3('other', url, params, '12345', vector)).toBe(false);
    expect(verifyPlivoV3('tok', url, params, '12346', vector)).toBe(false);
    expect(verifyPlivoV3('tok', bare, params, '12345', vector)).toBe(false);
    expect(verifyPlivoV3('tok', url, { ...params, CallUUID: 'x' }, '12345', vector)).toBe(false);
    expect(verifyPlivoV3('tok', url, params, '12345', '')).toBe(false);
  });
});

describe('Plivo routes check the signature', () => {
  const env = { PLIVO_VERIFY_SIGNATURE: 'enforce', PLIVO_AUTH_ID: 'MA1', PLIVO_AUTH_TOKEN: 'tok', PLIVO_PHONE_NUMBERS: '+918000000001', VOICE_INTERNAL_TOKEN: 'secret', API_URL: 'https://api.test/' } as Env;
  const make = (token = 'tok') => {
    const refreshed: string[] = [];
    const ownLoop = { rekeyCall: async () => true, refreshCarrier: async (id: string) => (refreshed.push(id), true) };
    const plivo = { isConfigured: () => true, numbers: () => ['+918000000001'], getLiveCall: async () => ({ direction: 'outbound', from: '918000000001' }) };
    const c = new PlivoWebhookController(ownLoop as never, plivo as never, { ...env, PLIVO_AUTH_TOKEN: token } as Env);
    let out = '';
    const reply = { type: () => reply, send: (x: string) => ((out = x), reply) };
    return { c, reply: reply as never, out: () => out, refreshed };
  };
  const body = { RequestUUID: 'req-abc123', CallUUID: 'call-abc123' };
  const ref = signCallReference('secret', 'vs-1');
  const sign = (route: string, params: Record<string, string>, token: string) => {
    const nonce = 'n1';
    const text = `https://api.test/webhooks/plivo/${route}?ref=${ref}.${Object.keys(params).sort().map((k) => k + params[k]).join('')}.${nonce}`;
    return {
      url: `/webhooks/plivo/${route}?ref=${encodeURIComponent(ref)}`,
      headers: { 'x-plivo-signature-v3': createHmac('sha256', token).update(text).digest('base64'), 'x-plivo-signature-v3-nonce': nonce },
    } as never;
  };

  it('answers a signed call and hangs up on a forged or unsigned one', async () => {
    const good = make();
    await good.c.answer(ref, body, good.reply, sign('answer', body, 'tok'));
    expect(good.out()).toContain('<Stream');
    for (const req of [sign('answer', body, 'wrong'), undefined]) {
      const bad = make();
      await bad.c.answer(ref, body, bad.reply, req);
      expect(bad.out()).toContain('<Hangup/>');
      expect(bad.out()).not.toContain('<Stream');
    }
  });

  it('ignores a forged hangup, and takes a signed one', async () => {
    const t = make();
    await expect(t.c.hangup(ref, body, sign('hangup', body, 'wrong'))).rejects.toMatchObject({ status: 403 });
    expect(t.refreshed).toEqual([]);
    expect(await t.c.hangup(ref, body, sign('hangup', body, 'tok'))).toEqual({ received: true });
  });

  it('in log mode a bad signature is let through, in off mode nothing is checked', async () => {
    for (const mode of ['log', 'off'] as const) {
      const ownLoop = { rekeyCall: async () => true, refreshCarrier: async () => true };
      const plivo = { isConfigured: () => true, numbers: () => ['+918000000001'], getLiveCall: async () => ({ direction: 'outbound', from: '918000000001' }) };
      const c = new PlivoWebhookController(ownLoop as never, plivo as never, { ...env, PLIVO_VERIFY_SIGNATURE: mode } as Env);
      let out = '';
      const reply = { type: () => reply, send: (x: string) => ((out = x), reply) };
      await c.answer(ref, body, reply as never, sign('answer', body, 'wrong'));
      expect(out).toContain('<Stream');
    }
  });

  it('checks nothing while no auth token is set', async () => {
    const t = make('');
    await t.c.answer(ref, body, t.reply);
    expect(t.out()).toContain('<Stream');
  });

  it('reads a check code out twice when the call we placed for it is answered', async () => {
    const t = make('');
    const code = signCallReference('secret', 'pv-0b7f3c1e-5d2a-4e8b-9c11-2f6a7d8e9b01');
    await t.c.answer(code, body, t.reply);
    const spoken = checkCode('secret', '0b7f3c1e-5d2a-4e8b-9c11-2f6a7d8e9b01').split('').join(', ');
    expect(t.out().match(new RegExp(spoken, 'g'))).toHaveLength(2);
    expect(t.out()).toContain('automated call');
    expect(t.out()).not.toContain('<Stream');
  });
});
