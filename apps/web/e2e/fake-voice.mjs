/* global setTimeout, URL */
/**
 * A stand-in for the voice service (apps/voice) on the practice line: takes POST /internal/test-call, waits as long as a
 * short call, and reports a result the way the real one does. No supplier, no audio, no cost. For the browser suite and for
 * looking at screens that need finished calls; how a call really sounds is tested on the real service.
 *
 * How the call ends comes from a word at the end of the person's name (it is in the call's prompt), as in "Neha Voicemail":
 *   Voicemail · Later (asks to be called later) · Stop (asks not to be called again) · Quiet (never speaks) ·
 *   Error (our side fails) · anything else: a finished conversation with the assistant's results in turn.
 * Three more finish the same way after running what the assistant was given, as the real service would:
 *   Order (each web action, once; one that asks first gets a yes) · Booking (the first free time tomorrow) ·
 *   Question (asks the documents "What does it cost and when are you open?", and leaves a message when they do not say).
 */
import { createServer } from 'node:http';

const PORT = Number(process.env.FAKE_VOICE_PORT ?? 8766);
const API = process.env.NEST_INTERNAL_URL;
const TOKEN = process.env.VOICE_INTERNAL_TOKEN ?? '';
const CALL_MS = Number(process.env.FAKE_CALL_MS ?? 2500);
let turn = 0;

const api = (path, body) =>
  fetch(new URL(path, API), {
    method: body ? 'POST' : 'GET',
    headers: { 'x-voice-token': TOKEN, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

/** Runs the plan's tools for the words above. `turns` is how often the person has spoken: a yes is the next turn. */
async function useTools(callId, plan, word) {
  const run = async (name, args, turns = 1) => {
    const res = await api(`/internal/voice/calls/${callId}/tools/${name}`, { ...args, _user_turns: turns });
    const answer = await res.json().catch(() => ({}));
    console.log(`${callId} ${name} ${res.status} ${JSON.stringify(answer).slice(0, 300)}`);
    return answer;
  };
  const has = (name) => plan.tools.some((t) => t.name === name);
  if (word === 'Order') {
    for (const t of plan.tools.filter((x) => !/^(calendar_.*|take_message|look_up|stop_calling)$/.test(x.name))) {
      const args = Object.fromEntries(Object.entries(t.properties).map(([k, p]) => [k, p.type === 'number' ? 1042 : p.type === 'boolean' ? true : p.pattern ? p.pattern.replace(/^\^\(|\)\$$/g, '').split('|')[0] : '1042']));
      const first = await run(t.name, args);
      if (first.needsConfirmation) await run(t.name, args, 2);
    }
  }
  if (word === 'Booking' && has('calendar_find_times')) {
    const day = new Date(Date.now() + 330 * 60_000 + 864e5).toISOString().slice(0, 10);
    const free = (await run('calendar_find_times', { date: day })).free ?? [];
    if (free[0]) await run('calendar_book', { start: free[0].start }, 2);
  }
  if (word === 'Question') {
    const found = has('look_up') ? await run('look_up', { question: 'What does it cost and when are you open?', search_words: 'price cost open hours' }) : { found: false };
    if (found.found === false && has('take_message')) await run('take_message', { message: 'Wants to know the price.', question: 'What does it cost?' });
  }
}

async function carry(callId) {
  const res = await api(`/internal/voice/calls/${callId}`);
  if (!res.ok) throw new Error(`plan ${res.status}`);
  const plan = await res.json();
  await new Promise((r) => setTimeout(r, CALL_MS));
  const word = /\b[A-Z][a-z]+ (Voicemail|Later|Stop|Quiet|Error|Order|Booking|Question)\b/.exec(plan.prompt)?.[1];
  await useTools(callId, plan, word).catch((err) => console.error(`tools failed: ${err.message}`));
  const outcome = plan.outcomes?.length ? plan.outcomes[turn++ % plan.outcomes.length].code : null;
  const hello = { role: 'agent', message: plan.firstMessage, timeInCallSecs: 0 };
  const talk = [
    hello,
    { role: 'user', message: 'Yes, that works for me.', timeInCallSecs: 9 },
    { role: 'agent', message: plan.closing || 'Thank you. Goodbye.', timeInCallSecs: 14 },
  ];
  const end = {
    Voicemail: { endedReason: 'voicemail', durationSeconds: 6, transcript: [hello] },
    Later: { endedReason: 'callback_requested', durationSeconds: 14, transcript: [hello, { role: 'user', message: 'Please call me later.', timeInCallSecs: 6 }], callbackAt: null },
    Stop: { endedReason: 'completed', durationSeconds: 12, stopCalling: true, transcript: [hello, { role: 'user', message: 'Do not call me again.', timeInCallSecs: 5 }] },
    Quiet: { endedReason: 'silence', durationSeconds: 15, transcript: [hello] },
    Error: { endedReason: 'engine_error', durationSeconds: 0, transcript: [] },
  }[word] ?? { endedReason: 'completed', durationSeconds: 20 + ((turn * 7) % 40), transcript: talk, outcome };
  const result = {
    ...end,
    usage: { sttSeconds: 0, llmInputTokens: 0, llmOutputTokens: 0, llmCachedInputTokens: 0, ttsCharacters: 0, ttsFallbackCharacters: 0, responseP50Ms: 800, responseP90Ms: 1200, interruptions: 0 },
  };
  // The real service keeps a result it cannot deliver and sends it again (apps/voice/nest.py), so an API restart loses none.
  for (let n = 1; ; n++) {
    const saved = await api(`/internal/voice/calls/${callId}/result`, result).catch(() => null);
    if (saved?.ok || n === 30) return console.log(`${callId} ${end.endedReason} ${saved?.status ?? 'not delivered'}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

createServer((req, res) => {
  const answer = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (req.method === 'GET' && req.url === '/health') return answer(200, { status: 'ok', liveCalls: 0 });
  if (req.method !== 'POST' || req.url !== '/internal/test-call' || !TOKEN || req.headers['x-voice-token'] !== TOKEN) return answer(404, {});
  let text = '';
  req.on('data', (d) => (text += d)).on('end', () => {
    answer(202, { status: 'started' });
    carry(JSON.parse(text).callId).catch((err) => console.error(`test call failed: ${err.message}`));
  });
}).listen(PORT, () => console.log(`fake voice on ${PORT}`));
