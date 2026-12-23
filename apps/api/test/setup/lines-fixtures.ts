/** Shared by the number-rule and event tests: a workspace with two assistants and a calling number, and an incoming call on it. */
import { expect } from 'vitest';
import { sql } from '@platform/db';

import { createAgentCallsService, type AgentCallsDeps } from '../../src/calls/agent-calls.service.js';
import type { Env } from '../../src/config.js';
import type { CallActor } from '../../src/contacts/types.js';
import type { CreditsService } from '../../src/credits/credits.service.js';
import { createCallGate } from '../../src/integrations/call-gate.js';
import { createNumberRules } from '../../src/telephony/number-rules.js';
import { ENV } from '../../src/tokens.js';
import { CREDITS_SERVICE } from '../../src/tokens.more.js';
import { createOrganization, registerUser, type ApiHarness } from './api-harness.js';
import type { Database } from '@platform/db';
import { appDatabase, superDatabase } from './fixtures.js';

/** One pool of each for a whole test file: opening one per call runs the test database out of connections. */
let pools: { app: Database; sup: Database } | null = null;
export const linesDb = () => (pools ??= { app: appDatabase(), sup: superDatabase() });
export async function closeLinesDb() {
  const p = pools;
  pools = null;
  await p?.app.close();
  await p?.sup.close();
}

const CONFIG = {
  identity: { displayName: 'Maya', voice: 'kore' },
  purpose: 'Answer calls for City Foods.',
  conversation: { greeting: 'Hello, this is City Foods.', style: 'professional', closing: 'Thank you.' },
  fields: [{ key: 'reason', label: 'Why are you calling?', type: 'text', required: false }],
  outcomes: [{ code: 'answered', label: 'Answered', when: 'The question was answered' }],
  fallback: 'take_message',
};

export async function linesAgent(api: ApiHarness, owner: { cookie: string }, name: string) {
  const created = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name, purpose: 'Answer calls', description: 'x' } });
  const { id, versionId } = JSON.parse(created.body) as { id: string; versionId: string };
  expect((await api.request({ method: 'PATCH', url: `/agents/${id}/versions/${versionId}`, cookie: owner.cookie, payload: { configuration: CONFIG } })).statusCode).toBe(200);
  expect((await api.request({ method: 'POST', url: `/agents/${id}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} })).statusCode).toBe(201);
  return id;
}

export async function linesSetup(api: ApiHarness) {
  const owner = await registerUser(api, 'nr');
  const orgId = await createOrganization(api, owner, `nr-org-${Math.floor(Math.random() * 1e9)}`);
  const normal = await linesAgent(api, owner, 'Normal');
  const closed = await linesAgent(api, owner, 'Closed');
  const digits = `91801${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
  const sup = linesDb().sup;
  const number = (await sup.db.execute<{ id: string }>(sql`
    insert into calling_numbers (number, provider, organization_id, agent_id) values (${digits}, 'plivo', ${orgId}, ${normal}) returning id`))[0]!;
  return { owner, orgId, normal, closed, digits, numberId: number.id, actor: { organizationId: orgId, userId: owner.userId } satisfies CallActor };
}

/** The incoming path with the clock set: the call that is open, and who answers it. */
export async function incomingCall(
  api: ApiHarness,
  t: { digits: string },
  at: Date,
  caller = '919811855555',
  extra: Partial<Pick<AgentCallsDeps, 'onStarted' | 'rules' | 'handover'>> = {},
) {
  const db = linesDb().app;
  const calls = createAgentCallsService({
    database: db,
    env: api.built.app.get<Env>(ENV),
    gate: createCallGate({ database: db, hoursEnforced: false }),
    telephony: null,
    credits: api.built.app.get<CreditsService>(CREDITS_SERVICE),
    audit: { record: async () => {} },
    queue: null,
    now: () => at,
    rules: createNumberRules({ database: db, audit: { record: async () => {} }, handoverAvailable: () => false }),
    ...extra,
  });
  const callId = `in-${Math.random().toString(36).slice(2)}`;
  expect(await calls.answerIncoming({ provider: 'plivo', callId, callerPhone: caller, calledNumber: t.digits })).toBe('answered');
  const rows = await linesDb().sup.db.execute<{ agent_id: string; id: string }>(sql`
    select s.agent_id, vs.id from voice_sessions vs join agent_sessions s on s.id = vs.session_id where vs.external_conversation_id = ${callId}`);
  return { agentId: rows[0]!.agent_id, voiceSessionId: rows[0]!.id, callId };
}
