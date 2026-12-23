/**
 * What a calling number does with a call (04 F5): the rules by time of day, days and caller list, tested with an
 * injected clock to the minute; the first match wins; a paused assistant passes the call to the next rule; no match
 * keeps the number's own assistant; and the routes that save them. Then F6: passing a live call to a person, on a fake
 * phone line (there is no real adapter yet, so on a real number it says "not available yet").
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { createCallGate } from '../src/integrations/call-gate.js';
import { createHandover, RING_SECONDS, type HandoverLine } from '../src/telephony/handover.js';
import { createNumberRules, firstMatch, ruleMatches, type NumberRule } from '../src/telephony/number-rules.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { startApi, type ApiHarness } from './setup/api-harness.js';
import { closeLinesDb, incomingCall, linesAgent, linesDb, linesSetup } from './setup/lines-fixtures.js';

// 2026-12-23 is a Wednesday. India time is UTC+05:30, so these are wall-clock times there.
const ist = (day: string, time: string) => new Date(`2026-12-${day}T${time}:00+05:30`);
const WED = '23';
const FRI = '25';
const SAT = '26';

const rule = (over: Partial<NumberRule> = {}): NumberRule => ({
  id: 'r', days: null, fromMinute: null, toMinute: null, timeZone: null, listId: null, action: 'assistant', agentId: 'a', personNumber: null, ...over,
});
const none = new Set<string>();

describe('when a rule matches (pure, clock given)', () => {
  it('"after 8 pm until 9 am": 7:55 pm no, exactly 8:00 pm yes, 8:05 pm yes, 8:59 am yes, exactly 9:00 am no', () => {
    const night = rule({ fromMinute: 20 * 60, toMinute: 9 * 60 });
    expect(ruleMatches(night, ist(WED, '19:55'), none)).toBe(false);
    expect(ruleMatches(night, ist(WED, '20:00'), none)).toBe(true);
    expect(ruleMatches(night, ist(WED, '20:05'), none)).toBe(true);
    expect(ruleMatches(night, ist(WED, '08:59'), none)).toBe(true);
    expect(ruleMatches(night, ist(WED, '09:00'), none)).toBe(false);
  });

  it('a window inside one day ends at its end minute and includes its start minute', () => {
    const lunch = rule({ fromMinute: 13 * 60, toMinute: 14 * 60 });
    expect(ruleMatches(lunch, ist(WED, '12:59'), none)).toBe(false);
    expect(ruleMatches(lunch, ist(WED, '13:00'), none)).toBe(true);
    expect(ruleMatches(lunch, ist(WED, '13:59'), none)).toBe(true);
    expect(ruleMatches(lunch, ist(WED, '14:00'), none)).toBe(false);
  });

  it('days: a window across midnight belongs to the day it started on', () => {
    const fridayNight = rule({ days: [5], fromMinute: 20 * 60, toMinute: 8 * 60 });
    expect(ruleMatches(fridayNight, ist(FRI, '21:00'), none)).toBe(true);
    expect(ruleMatches(fridayNight, ist(SAT, '03:00'), none)).toBe(true); // still Friday night
    expect(ruleMatches(fridayNight, ist(SAT, '21:00'), none)).toBe(false);
    expect(ruleMatches(fridayNight, ist(FRI, '03:00'), none)).toBe(false); // Thursday night
    expect(ruleMatches(fridayNight, ist(SAT, '08:00'), none)).toBe(false);
  });

  it('days alone mean the whole day', () => {
    const weekend = rule({ days: [0, 6] });
    expect(ruleMatches(weekend, ist(SAT, '00:00'), none)).toBe(true);
    expect(ruleMatches(weekend, ist(SAT, '23:59'), none)).toBe(true);
    expect(ruleMatches(weekend, ist(WED, '12:00'), none)).toBe(false);
  });

  it('the rule\'s own time zone decides the clock', () => {
    const newYorkMorning = rule({ timeZone: 'America/New_York', fromMinute: 9 * 60, toMinute: 10 * 60 });
    expect(ruleMatches(newYorkMorning, new Date('2026-12-23T14:00:00Z'), none)).toBe(true); // 9:00 in New York (UTC-5)
    expect(ruleMatches(newYorkMorning, new Date('2026-12-23T09:00:00Z'), none)).toBe(false); // 14:30 in India, 4:00 in New York
  });

  it('a list rule needs the caller on that list; a rule with no condition always matches', () => {
    expect(ruleMatches(rule({ listId: 'vip' }), ist(WED, '12:00'), new Set(['vip']))).toBe(true);
    expect(ruleMatches(rule({ listId: 'vip' }), ist(WED, '12:00'), none)).toBe(false);
    expect(ruleMatches(rule(), ist(WED, '12:00'), none)).toBe(true);
  });

  it('first match wins, an unusable target passes to the next rule, no match is the default', () => {
    const rules = [
      rule({ id: '1', agentId: 'paused', listId: 'vip' }),
      rule({ id: '2', agentId: 'closed', fromMinute: 20 * 60, toMinute: 9 * 60 }),
      rule({ id: '3', agentId: 'other' }),
    ];
    const live = (r: NumberRule) => r.agentId !== 'paused';
    expect(firstMatch(rules, ist(WED, '21:00'), new Set(['vip']), live)).toEqual({ kind: 'assistant', agentId: 'closed' });
    expect(firstMatch(rules, ist(WED, '12:00'), new Set(['vip']), live)).toEqual({ kind: 'assistant', agentId: 'other' });
    expect(firstMatch(rules.slice(0, 2), ist(WED, '12:00'), none, live)).toEqual({ kind: 'default' });
    expect(firstMatch([], ist(WED, '12:00'), none, live)).toEqual({ kind: 'default' });
    // A rule that passes to a person is passed over while hand-over is off.
    expect(firstMatch([rule({ action: 'person', agentId: null, personNumber: '+919810000701' })], ist(WED, '12:00'), none, (r) => r.action !== 'person')).toEqual({ kind: 'default' });
  });
});

let api: ApiHarness;
beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'stub',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      VOICE_OWN_LOOP_ENABLED: 'true',
      VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789',
    },
    createStubVoiceSessionAdapter(),
  );
}, 120_000);
afterAll(async () => {
  await api?.close();
  await closeLinesDb();
});

const setup = () => linesSetup(api);
type T = Awaited<ReturnType<typeof setup>>;
const makeAgent = (owner: { cookie: string }, name: string) => linesAgent(api, owner, name);
const incoming = (t: T, at: Date, caller?: string) => incomingCall(api, t, at, caller);
const answeredBy = async (t: T, at: Date, caller?: string) => (await incoming(t, at, caller)).agentId;

const putRules = (t: T, rules: unknown[]) =>
  api.request({ method: 'PUT', url: `/calling-numbers/${t.numberId}/rules`, cookie: t.owner.cookie, payload: { rules } });

describe('a number with rules', () => {
  it('after 8 pm the Closed assistant answers; at 7:55 pm the normal one; exactly 8:00 pm the Closed one', async () => {
    const t = await setup();
    const saved = await putRules(t, [{ action: 'assistant', agentId: t.closed, fromMinute: 20 * 60, toMinute: 9 * 60 }]);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(await answeredBy(t, ist(WED, '19:55'))).toBe(t.normal);
    expect(await answeredBy(t, ist(WED, '20:00'))).toBe(t.closed);
    expect(await answeredBy(t, ist(WED, '20:05'))).toBe(t.closed);
    expect(await answeredBy(t, ist(WED, '09:00'))).toBe(t.normal);
  });

  it('a caller on a list reaches the assistant of that list; the first matching rule wins', async () => {
    const t = await setup();
    const vip = await makeAgent(t.owner, 'Regulars');
    const sup = linesDb().sup;
    const list = (await sup.db.execute<{ id: string }>(sql`insert into contact_lists (organization_id, name) values (${t.orgId}, 'Regulars') returning id`))[0]!;
    const contact = (await sup.db.execute<{ id: string }>(sql`insert into contacts (organization_id, name, phone) values (${t.orgId}, 'Asha Rao', '+919811855556') returning id`))[0]!;
    await sup.db.execute(sql`insert into contact_list_members (organization_id, list_id, contact_id) values (${t.orgId}, ${list.id}, ${contact.id})`);
    expect((await putRules(t, [
      { action: 'assistant', agentId: vip, listId: list.id },
      { action: 'assistant', agentId: t.closed, fromMinute: 20 * 60, toMinute: 9 * 60 },
    ])).statusCode).toBe(200);
    expect(await answeredBy(t, ist(WED, '21:00'), '919811855556')).toBe(vip); // listed, at night: the first rule
    expect(await answeredBy(t, ist(WED, '21:00'))).toBe(t.closed); // not listed: the second
    expect(await answeredBy(t, ist(WED, '12:00'))).toBe(t.normal); // neither: today's behaviour
  });

  it('a paused or archived assistant is passed over: the next rule, then the number\'s own assistant', async () => {
    const t = await setup();
    const spare = await makeAgent(t.owner, 'Spare');
    expect((await putRules(t, [
      { action: 'assistant', agentId: t.closed },
      { action: 'assistant', agentId: spare },
    ])).statusCode).toBe(200);
    const sup = linesDb().sup;
    await sup.db.execute(sql`update agents set status = 'paused' where id = ${t.closed}`);
    expect(await answeredBy(t, ist(WED, '12:00'))).toBe(spare);
    await sup.db.execute(sql`update agents set status = 'archived' where id = ${spare}`);
    expect(await answeredBy(t, ist(WED, '12:00'))).toBe(t.normal);
  });
});

describe('the routes', () => {
  it('lists the workspace\'s numbers and saves, reads and replaces a number\'s rules in order', async () => {
    const t = await setup();
    const numbers = JSON.parse((await api.request({ method: 'GET', url: '/calling-numbers', cookie: t.owner.cookie })).body) as { numbers: { id: string; number: string }[]; handoverAvailable: boolean };
    expect(numbers.numbers).toMatchObject([{ id: t.numberId, number: `+${t.digits}` }]);
    expect(numbers.handoverAvailable).toBe(false);
    const saved = JSON.parse((await putRules(t, [
      { action: 'assistant', agentId: t.closed, days: [6, 0] },
      { action: 'assistant', agentId: t.normal, fromMinute: 600, toMinute: 660, timeZone: 'Asia/Kolkata' },
    ])).body) as { rules: { position: number; agentId: string; days: number[] | null }[] };
    expect(saved.rules.map((r) => [r.position, r.agentId])).toEqual([[0, t.closed], [1, t.normal]]);
    expect(saved.rules[0]!.days).toEqual([0, 6]);
    const again = JSON.parse((await api.request({ method: 'GET', url: `/calling-numbers/${t.numberId}/rules`, cookie: t.owner.cookie })).body) as { rules: unknown[] };
    expect(again.rules).toHaveLength(2);
    expect(JSON.parse((await putRules(t, [])).body).rules).toEqual([]);
  });

  it('saves at the same moment leave one list, not several', async () => {
    const t = await setup();
    const two = [{ action: 'assistant', agentId: t.closed, days: [1] }, { action: 'assistant', agentId: t.normal, days: [2] }];
    await Promise.all(Array.from({ length: 6 }, () => putRules(t, two)));
    const rows = await linesDb().sup.db.execute(sql`select 1 from number_rules where calling_number_id = ${t.numberId}`);
    expect(rows).toHaveLength(2);
  });

  it('refuses a bad rule in plain terms, and says "not available yet" for passing to a person', async () => {
    const t = await setup();
    const person = await putRules(t, [{ action: 'person', personNumber: '+919810000701' }]);
    expect(person.statusCode).toBe(409);
    expect(person.body).toContain('not available yet');
    expect((await putRules(t, [{ action: 'assistant', agentId: t.closed, fromMinute: 600, toMinute: 600 }])).statusCode).toBe(422);
    expect((await putRules(t, [{ action: 'assistant', agentId: t.closed, fromMinute: 600 }])).statusCode).toBe(422);
    expect((await putRules(t, [{ action: 'assistant', agentId: t.closed, timeZone: 'Nowhere/Land' }])).statusCode).toBe(422);
    expect((await putRules(t, [{ action: 'assistant' }])).statusCode).toBe(422);
    expect((await putRules(t, Array.from({ length: 21 }, () => ({ action: 'assistant', agentId: t.closed })))).statusCode).toBe(422);
    // Another workspace's assistant or list cannot be named.
    const other = await setup();
    expect((await putRules(t, [{ action: 'assistant', agentId: other.closed }])).statusCode).toBe(422);
  });

  it('one workspace cannot see or change another\'s number', async () => {
    const t = await setup();
    const other = await setup();
    expect((await api.request({ method: 'GET', url: `/calling-numbers/${other.numberId}/rules`, cookie: t.owner.cookie })).statusCode).toBe(404);
    expect((await api.request({ method: 'PUT', url: `/calling-numbers/${other.numberId}/rules`, cookie: t.owner.cookie, payload: { rules: [] } })).statusCode).toBe(404);
    expect(JSON.parse((await api.request({ method: 'GET', url: '/calling-numbers', cookie: t.owner.cookie })).body).numbers).toHaveLength(1);
  });

  it('changing the rules writes "routing.changed" to the activity log', async () => {
    const t = await setup();
    await putRules(t, [{ action: 'assistant', agentId: t.closed }]);
    const rows = await linesDb().sup.db.execute<{ n: number }>(sql`
      select count(*)::int as n from audit_events where organization_id = ${t.orgId} and event_type = 'routing.changed'`);
    expect(rows[0]!.n).toBe(1);
  });
});

describe('passing a live call to a person (fake phone line)', () => {
  type Req = Parameters<HandoverLine['connect']>[0];
  const fakeLine = (answer: 'connected' | 'busy' | 'no_answer' | 'failed' | 'never' = 'connected') => {
    const asked: Req[] = [];
    const line: HandoverLine = {
      connect: async (req) => {
        asked.push(req);
        return answer === 'never' ? new Promise(() => undefined) : answer;
      },
    };
    return { asked, line };
  };
  const make = (line: HandoverLine | null, enabled = true, waitMs?: number) => {
    const db = linesDb().app;
    return createHandover({ database: db, gate: createCallGate({ database: db, hoursEnforced: true }), enabled, line, ...(waitMs ? { waitMs } : {}) });
  };
  const live = async () => {
    const t = await setup();
    const call = await incoming(t, ist(WED, '12:00'));
    return { t, call: { organizationId: t.orgId, voiceSessionId: call.voiceSessionId } };
  };
  const row = async (id: string) =>
    (await linesDb().sup.db.execute<{ handover: string | null; system: string | null; mode: string | null }>(sql`
      select (select status from call_handovers where voice_session_id = vs.id order by started_at desc limit 1) as handover,
             vs.results->>'systemResult' as system,
             (select mode from call_handovers where voice_session_id = vs.id order by started_at desc limit 1) as mode
      from voice_sessions vs where vs.id = ${id}`))[0]!;

  it('is off: with no line, or the switch off, it says not available and rings nothing', async () => {
    const { call } = await live();
    const { asked, line } = fakeLine();
    expect(make(null).available()).toBe(false);
    expect(make(line, false).available()).toBe(false);
    expect(await make(line, false).request(call, '+919810000701', 'straight')).toMatchObject({ ok: false, reason: 'not_available' });
    expect(asked).toHaveLength(0);
    expect((await row(call.voiceSessionId)).handover).toBeNull();
  });

  it('straight across: rings the number for at most 20 seconds, from the number that was rung, and joins them', async () => {
    const { call, t } = await live();
    const { asked, line } = fakeLine('connected');
    expect(await make(line).request(call, '+919810000701', 'straight')).toEqual({ ok: true });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ provider: 'plivo', to: '+919810000701', from: `+${t.digits}`, ringSeconds: RING_SECONDS, introduce: false });
    expect(RING_SECONDS).toBe(20);
    expect(await row(call.voiceSessionId)).toEqual({ handover: 'connected', system: null, mode: 'straight' });
  });

  it('introduced first: the line is asked to have the assistant introduce the caller', async () => {
    const { call } = await live();
    const { asked, line } = fakeLine();
    await make(line).request(call, '+919810000701', 'introduced');
    expect(asked[0]!.introduce).toBe(true);
  });

  it.each(['busy', 'no_answer', 'failed'] as const)('%s: the caller is back with the assistant and the call reads "Needs a person"', async (outcome) => {
    const { call } = await live();
    const { line } = fakeLine(outcome);
    expect(await make(line).request(call, '+919810000701', 'straight')).toEqual({ ok: false, reason: outcome, backWithAssistant: true });
    expect(await row(call.voiceSessionId)).toMatchObject({ handover: outcome, system: 'needs_person' });
  });

  it('a line that never answers does not hold the caller: it counts as not answered', async () => {
    const { call } = await live();
    const { line } = fakeLine('never');
    expect(await make(line, true, 200).request(call, '+919810000701', 'straight')).toMatchObject({ ok: false, reason: 'no_answer' });
    // The line is given one more wait before the row is closed, and until then no second number is rung.
    expect((await row(call.voiceSessionId)).handover).toBe('ringing');
    expect(await make(line, true, 200).request(call, '+919810000702', 'straight')).toMatchObject({ ok: false, reason: 'already_ringing' });
    await new Promise((r) => setTimeout(r, 400));
    expect((await row(call.voiceSessionId)).handover).toBe('no_answer');
  });

  it('a line that connects after the wait is recorded as connected, not no_answer', async () => {
    const { call } = await live();
    const line: HandoverLine = { connect: () => new Promise((r) => setTimeout(() => r('connected'), 300)) };
    expect(await make(line, true, 100).request(call, '+919810000701', 'straight')).toMatchObject({ ok: false, reason: 'no_answer' });
    await new Promise((r) => setTimeout(r, 500));
    expect((await row(call.voiceSessionId)).handover).toBe('connected');
  });

  it('one hand-over per call at a time: two asks together ring once', async () => {
    const { call } = await live();
    let release: (v: 'connected') => void = () => undefined;
    const asked: Req[] = [];
    const line: HandoverLine = { connect: (req) => (asked.push(req), new Promise((r) => (release = r))) };
    const handover = make(line);
    const first = handover.request(call, '+919810000701', 'straight');
    await new Promise((r) => setTimeout(r, 300));
    expect(await handover.request(call, '+919810000702', 'straight')).toMatchObject({ ok: false, reason: 'already_ringing' });
    release('connected');
    expect(await first).toEqual({ ok: true });
    expect(asked).toHaveLength(1);
    // A connected call is never handed over again.
    expect(await handover.request(call, '+919810000702', 'straight')).toMatchObject({ ok: false, reason: 'already_ringing' });
  });

  it('never to the caller\'s own number, and never to a number the gate refuses', async () => {
    const { call, t } = await live();
    const { asked, line } = fakeLine();
    const handover = make(line);
    expect(await handover.request(call, '+919811855555', 'straight')).toMatchObject({ ok: false, reason: 'own_number' });
    expect(await handover.request(call, '98118 55555', 'straight')).toMatchObject({ ok: false, reason: 'own_number' });
    expect(await handover.request(call, '+14155550123', 'straight')).toMatchObject({ ok: false, reason: 'number_refused' }); // country not called
    expect(await handover.request(call, 'not a number', 'straight')).toMatchObject({ ok: false, reason: 'bad_number' });
    const sup = linesDb().sup;
    await sup.db.execute(sql`insert into platform_blocked_numbers (phone, reason) values ('+919810000797', 'test') on conflict do nothing`);
    await sup.db.execute(sql`insert into suppressions (organization_id, phone, source) values (${t.orgId}, '+919810000798', 'added_by_team')`);
    expect(await handover.request(call, '+919810000797', 'straight')).toMatchObject({ ok: false, reason: 'number_refused' });
    expect(await handover.request(call, '+919810000798', 'straight')).toMatchObject({ ok: false, reason: 'number_refused' });
    expect(asked).toHaveLength(0);
  });

  it('a rule that passes the call to a person: while hand-over is on, the call opens and the person\'s phone is rung once', async () => {
    const t = await setup();
    const { asked, line } = fakeLine('connected');
    const db = linesDb().app;
    const handover = make(line);
    const rules = createNumberRules({ database: db, audit: { record: async () => {} }, handoverAvailable: () => handover.available() });
    await rules.replace(t.actor, t.numberId, [{ action: 'person', personNumber: '+919810000701', fromMinute: 20 * 60, toMinute: 9 * 60 }]);
    await incomingCall(api, t, ist(WED, '12:00'), '919811855555', { rules, handover }); // daytime: no rule matches, the assistant only
    await new Promise((r) => setTimeout(r, 300));
    expect(asked).toHaveLength(0);
    await incomingCall(api, t, ist(WED, '21:00'), '919811855555', { rules, handover });
    for (let i = 0; i < 40 && asked.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ to: '+919810000701', introduce: false });
    // With hand-over off the same rule is passed over and the number's own assistant answers.
    const off = createNumberRules({ database: db, audit: { record: async () => {} }, handoverAvailable: () => false });
    expect((await incomingCall(api, t, ist(WED, '21:00'), '919811855555', { rules: off })).agentId).toBe(t.normal);
  });

  it('a call that is over cannot be handed over', async () => {
    const { call } = await live();
    await linesDb().sup.db.execute(sql`update voice_sessions set status = 'ended' where id = ${call.voiceSessionId}`);
    expect(await make(fakeLine().line).request(call, '+919810000701', 'straight')).toMatchObject({ ok: false, reason: 'call_not_live' });
  });

  it('another workspace\'s call cannot be handed over', async () => {
    const { call } = await live();
    const other = await setup();
    expect(await make(fakeLine().line).request({ organizationId: other.orgId, voiceSessionId: call.voiceSessionId }, '+919810000701', 'straight')).toMatchObject({ ok: false, reason: 'call_not_live' });
  });
});
