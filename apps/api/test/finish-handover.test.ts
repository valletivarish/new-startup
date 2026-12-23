/**
 * Passing a call to a person from an assistant's call (04 F6, 01 C16), on the fake phone line: the third fallback choice, the
 * call tool that only that choice has, what the model is told when nobody answers, and the "Needs a person" list.
 * Publishing it is refused while the real line is not proven. City Foods; made-up numbers.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { AgentConfiguration, defaultConfiguration } from '../src/agents/configuration.js';
import { publishProblems } from '../src/agents/publish-check.js';
import { compilePlan } from '../src/calls/compile-plan.js';
import { NOT_PASSED_ON } from '../src/calls/call-tools.js';
import type { Env } from '../src/config.js';
import { createAgentCallsService } from '../src/calls/agent-calls.service.js';
import { createAgentsService } from '../src/agents/agents.service.js';
import type { CreditsService } from '../src/credits/credits.service.js';
import { CREDITS_SERVICE } from '../src/tokens.more.js';
import { createCallGate } from '../src/integrations/call-gate.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { createHandover, type HandoverLine } from '../src/telephony/handover.js';
import { ENV } from '../src/tokens.js';
import { startApi, type ApiHarness } from './setup/api-harness.js';
import { closeLinesDb, incomingCall, linesDb, linesSetup } from './setup/lines-fixtures.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let api: ApiHarness;
beforeAll(async () => {
  api = await startApi(
    { ELEVENLABS_ENABLED: 'true', ELEVENLABS_API_KEY: 'stub', ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx', VOICE_OWN_LOOP_ENABLED: 'true', VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789' },
    createStubVoiceSessionAdapter(),
  );
}, 120_000);
afterAll(async () => {
  await api?.close();
  await closeLinesDb();
});

const PERSON = '+919810000801';
const passing = (over: Record<string, unknown> = {}) =>
  AgentConfiguration.parse({
    ...defaultConfiguration('Maya', 'Answer calls for City Foods.'),
    fallback: 'pass_to_person',
    handover: { number: PERSON, mode: 'introduced' },
    ...over,
  });
const compile = (config: AgentConfiguration) => compilePlan({ config, contact: null, company: 'City Foods' });

describe('the choice in the settings and the plan', () => {
  it('only the choice "pass to a person" pins the tool and changes the sentence about a human; the other assistants keep their words', () => {
    const pass = compile(passing());
    expect(pass.tools).toEqual(['take_message', 'pass_to_person']);
    expect(pass.handover).toEqual({ to: PERSON, mode: 'introduced' });
    expect(pass.fallback).toBe('take_message');
    expect(pass.prompt).toContain('use pass_to_person');
    expect(pass.prompt).toContain('offer to take a message with take_message');
    expect(pass.prompt).not.toContain('cannot connect them on this call');

    for (const fallback of ['take_message', 'offer_callback']) {
      const other = compile(AgentConfiguration.parse({ ...defaultConfiguration('Maya', 'Answer calls for City Foods.'), fallback }));
      expect(other.handover).toBeNull();
      expect(other.tools).not.toContain('pass_to_person');
      expect(other.prompt).not.toContain('pass_to_person');
      expect(other.prompt).toContain('say you are an automated assistant and cannot connect them on this call, then use the fallback. Never pretend to pass the call on.');
    }
    // A number saved while another choice is on is not used.
    const stale = compile(AgentConfiguration.parse({ ...defaultConfiguration('Maya', 'x'), handover: { number: PERSON, mode: 'straight' } }));
    expect(stale.handover).toBeNull();
    expect(stale.tools).not.toContain('pass_to_person');
  });

  it('an older stored configuration still loads: no handover, the same choices as before', () => {
    const parsed = AgentConfiguration.parse({ ...defaultConfiguration('Maya', 'x'), handover: undefined });
    expect(parsed.handover).toBeNull();
    expect(AgentConfiguration.safeParse({ ...parsed, handover: { number: '', mode: 'straight' } }).success).toBe(false);
    expect(AgentConfiguration.safeParse({ ...parsed, handover: { number: PERSON, mode: 'sideways' } }).success).toBe(false);
  });

  const ctx = { workspaceFieldKeys: [], hasIncomingNumber: true };
  it('publishing is refused with a plain message while hand-over is not available, and checks the number once it is', () => {
    const codes = (c: AgentConfiguration, available: boolean | undefined) =>
      publishProblems({ ...c, purpose: 'Answer', callPurpose: 'service', affectsAPerson: false, outcomes: [{ code: 'done', label: 'Done', when: '', flag: null }], conversation: { ...c.conversation, greeting: 'Hello.' } } as AgentConfiguration, { ...ctx, ...(available === undefined ? {} : { handoverAvailable: available }) })
        .filter((p) => p.code.startsWith('handover'));
    expect(codes(passing(), false)).toMatchObject([{ code: 'handover_not_available', field: 'fallback', message: expect.stringMatching(/^Passing a call to a person is not available yet\./) }]);
    expect(codes(passing(), undefined)).toMatchObject([{ code: 'handover_not_available' }]);
    expect(codes(passing(), true)).toEqual([]);
    expect(codes(passing({ handover: null }), true)).toMatchObject([{ code: 'handover_number_missing' }]);
    expect(codes(passing({ handover: { number: '12345', mode: 'straight' } }), true)).toMatchObject([{ code: 'handover_number_invalid' }]);
    // Other choices are never asked about it.
    expect(codes(AgentConfiguration.parse(defaultConfiguration('Maya', 'x')), false)).toEqual([]);
  });

  it('is saved on the draft, reported unavailable to the screens, and refused at publish by the app', async () => {
    const t = await linesSetup(api);
    const starting = await api.request({ method: 'GET', url: '/agents/starting-points', cookie: t.owner.cookie });
    expect(JSON.parse(starting.body).handoverAvailable).toBe(false);

    const created = await api.request({ method: 'POST', url: '/agents', cookie: t.owner.cookie, payload: { name: 'Passer', startingPoint: 'blank', affectsAPerson: false } });
    expect(created.statusCode, created.body).toBe(201);
    const { id, draft } = JSON.parse(created.body) as { id: string; draft: { revision: number; configuration: Any } };
    const saved = await api.request({
      method: 'PUT',
      url: `/agents/${id}/draft`,
      cookie: t.owner.cookie,
      payload: {
        revision: draft.revision,
        configuration: {
          ...draft.configuration,
          purpose: 'Answer calls for City Foods.',
          conversation: { ...draft.configuration.conversation, greeting: 'Hello, this is City Foods.' },
          outcomes: [{ code: 'answered', label: 'Answered', when: 'The question was answered' }],
          fallback: 'pass_to_person',
          handover: { number: PERSON, mode: 'straight' },
        },
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const revision = JSON.parse(saved.body).revision as number;
    const check = JSON.parse((await api.request({ method: 'GET', url: `/agents/${id}/publish-check`, cookie: t.owner.cookie })).body) as { ok: boolean; problems: { code: string }[] };
    expect(check.problems.map((p) => p.code)).toContain('handover_not_available');
    const pub = await api.request({ method: 'POST', url: `/agents/${id}/publish-draft`, cookie: t.owner.cookie, payload: { revision } });
    expect(pub.statusCode).toBe(422);
    expect(pub.body).toContain('Passing a call to a person is not available yet.');
  });
});

describe('when hand-over is available', () => {
  it('publishes, and a call from it pins the tool and the person; another assistant\'s call pins neither', async () => {
    const t = await linesSetup(api);
    const db = linesDb().app;
    const agents = createAgentsService(db, { record: async () => {} } as never, 10, () => true);
    const actor = { organizationId: t.orgId, userId: t.owner.userId };
    const made = async (name: string, fallback: string) => {
      const res = await api.request({ method: 'POST', url: '/agents', cookie: t.owner.cookie, payload: { name, startingPoint: 'blank', affectsAPerson: false } });
      const { id, draft } = JSON.parse(res.body) as { id: string; draft: { revision: number; configuration: Any } };
      const saved = await api.request({
        method: 'PUT',
        url: `/agents/${id}/draft`,
        cookie: t.owner.cookie,
        payload: {
          revision: draft.revision,
          configuration: {
            ...draft.configuration,
            purpose: 'Answer calls for City Foods.',
            conversation: { ...draft.configuration.conversation, greeting: 'Hello, this is City Foods.' },
            outcomes: [{ code: 'answered', label: 'Answered', when: 'The question was answered' }],
            callPurpose: 'service',
            affectsAPerson: false,
            fallback,
            handover: fallback === 'pass_to_person' ? { number: PERSON, mode: 'introduced' } : null,
          },
        },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      await agents.publishDraft(actor, id, JSON.parse(saved.body).revision);
      return id;
    };
    expect(agents.handoverAvailable()).toBe(true);
    const passer = await made('Passer', 'pass_to_person');
    const plain = await made('Plain', 'take_message');
    const calls = createAgentCallsService({
      database: db,
      env: api.built.app.get<Env>(ENV),
      gate: createCallGate({ database: db, hoursEnforced: false }),
      telephony: null,
      credits: api.built.app.get<CreditsService>(CREDITS_SERVICE),
      audit: { record: async () => {} },
      queue: null,
    });
    const snapshot = async (agentId: string) => {
      const { voiceSessionId } = await calls.startBrowser(actor, agentId);
      return (await linesDb().sup.db.execute<{ s: Any }>(sql`select provision_snapshot as s from voice_sessions where id = ${voiceSessionId}`))[0]!.s;
    };
    expect(await snapshot(passer)).toMatchObject({ tools: ['take_message', 'pass_to_person'], handover: { to: PERSON, mode: 'introduced' }, fallback: 'take_message' });
    const other = await snapshot(plain);
    expect(other.tools).toEqual(['take_message']);
    expect('handover' in other).toBe(false);
  });
});

describe('the call tool, on the fake line', () => {
  type Req = Parameters<HandoverLine['connect']>[0];
  const fakeLine = (answer: 'connected' | 'busy' | 'no_answer' | 'failed') => {
    const asked: Req[] = [];
    const line: HandoverLine = { connect: async (req) => (asked.push(req), answer) };
    return { asked, line };
  };
  const loopWith = (line: HandoverLine | null, enabled = true) => {
    const db = linesDb().app;
    const handover = createHandover({ database: db, gate: createCallGate({ database: db, hoursEnforced: false }), enabled, line });
    return createOwnLoopService(db, api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, undefined, null, null, null, null, { handover });
  };
  /** A live assistant call whose plan pinned the tool, as compiling a "pass to a person" assistant does. */
  async function liveCall(pinned = true) {
    const t = await linesSetup(api);
    const call = await incomingCall(api, t, new Date('2026-12-23T12:00:00+05:30'));
    const plan = compile(passing());
    await linesDb().sup.db.execute(sql`
      update voice_sessions set status = 'active',
        provision_snapshot = provision_snapshot || ${JSON.stringify(pinned ? { tools: plan.tools, handover: plan.handover } : { tools: ['take_message'] })}::jsonb
      where id = ${call.voiceSessionId}`);
    return { t, call };
  }
  const state = async (id: string) =>
    (await linesDb().sup.db.execute<{ system: string | null; runs: { name: string; status: string }[] | null }>(sql`
      select results->>'systemResult' as system, results->'toolRuns' as runs from voice_sessions where id = ${id}`))[0]!;

  it('connects the pinned person the pinned way, and the model is told nothing that lets it choose another', async () => {
    const { call } = await liveCall();
    const { asked, line } = fakeLine('connected');
    const told = await loopWith(line).runCallTool(call.callId, 'pass_to_person', {});
    expect(told).toMatchObject({ ok: true });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ to: PERSON, introduce: true });
    expect(await state(call.voiceSessionId)).toMatchObject({ system: null, runs: [{ name: 'pass_to_person', status: 'ok' }] });
    // The model cannot name another number: the tool has no inputs, and an extra argument is ignored.
    const { asked: more, line: second } = fakeLine('connected');
    const again = await liveCall();
    await loopWith(second).runCallTool(again.call.callId, 'pass_to_person', { number: '+919810000899', to: '+919810000899' });
    expect(more[0]!.to).toBe(PERSON);
  });

  it('asking again after the person is connected changes nothing: still ok, and the call is not marked "Needs a person"', async () => {
    const { call } = await liveCall();
    const { asked, line } = fakeLine('connected');
    const loop = loopWith(line);
    expect(await loop.runCallTool(call.callId, 'pass_to_person', {})).toMatchObject({ ok: true });
    expect(await loop.runCallTool(call.callId, 'pass_to_person', {})).toMatchObject({ ok: true });
    expect(asked).toHaveLength(1);
    expect(await state(call.voiceSessionId)).toMatchObject({ system: null });
  });

  it('when nobody answers: the model is told to offer a message, take_message still works, and the call is marked "Needs a person"', async () => {
    for (const answer of ['no_answer', 'busy', 'failed'] as const) {
      const { call, t } = await liveCall();
      await linesDb().sup.db.execute(sql`update voice_sessions set provision_snapshot = provision_snapshot || '{"tools":["take_message","pass_to_person"]}'::jsonb where id = ${call.voiceSessionId}`);
      const { line } = fakeLine(answer);
      const loop = loopWith(line);
      const told = await loop.runCallTool(call.callId, 'pass_to_person', {});
      expect(told).toEqual({ ok: false, say: NOT_PASSED_ON });
      expect(NOT_PASSED_ON).toMatch(/offer to take a message/);
      expect(await loop.runCallTool(call.callId, 'take_message', { message: 'Please call me about the order.' })).toMatchObject({ ok: true });
      expect(await state(call.voiceSessionId)).toMatchObject({ system: 'needs_person', runs: [{ name: 'pass_to_person', status: 'failed' }, { name: 'take_message', status: 'ok' }] });

      // Once the call has ended it is on the list the team reads.
      await linesDb().sup.db.execute(sql`update voice_sessions set status = 'ended', ended_at = now(), duration_seconds = 40 where id = ${call.voiceSessionId}`);
      const listed = JSON.parse((await api.request({ method: 'GET', url: '/calls?needsPerson=true', cookie: t.owner.cookie })).body) as { items: { id: string; needsPerson: boolean }[] };
      expect(listed.items.find((i) => i.id === call.voiceSessionId)).toMatchObject({ needsPerson: true });
    }
  });

  it('with no line behind it (switched off), it says so the same way and still marks the call', async () => {
    const { call } = await liveCall();
    expect(await loopWith(null).runCallTool(call.callId, 'pass_to_person', {})).toEqual({ ok: false, say: NOT_PASSED_ON });
    expect((await state(call.voiceSessionId)).system).toBe('needs_person');
  });

  it('an assistant that did not choose it cannot run the tool, even if the model asks', async () => {
    const { call } = await liveCall(false);
    const { asked, line } = fakeLine('connected');
    await expect(loopWith(line).runCallTool(call.callId, 'pass_to_person', {})).rejects.toMatchObject({ status: 404 });
    expect(asked).toHaveLength(0);
  });
});
