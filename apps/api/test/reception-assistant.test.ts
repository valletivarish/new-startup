/**
 * M10: the Receptionist settings and the Reception assistant are one thing. The business facts (notes, hours, who is emailed) are
 * read and written in one place by both screens; how the call sounds, opens and ends comes from the published Reception assistant.
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import type { Env } from '../src/config.js';
import { createSealer } from '../src/connectors/zoho/seal.js';
import { createSuppressions } from '../src/contacts/suppressions.service.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { createReceptionistService } from '../src/receptionist/receptionist.service.js';
import { ENV } from '../src/tokens.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { publishedAgent } from './setup/agent-fixtures.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

let api: ApiHarness;
beforeAll(async () => {
  api = await startApi({ ELEVENLABS_ENABLED: 'false', VOICE_OWN_LOOP_ENABLED: 'true', VOICE_INTERNAL_TOKEN: 'internal-voice-token-for-tests-0123456789' });
}, 120_000);
afterAll(async () => {
  await api?.close();
});

describe('the Reception assistant and the Receptionist settings', () => {
  it('share the saved data: the entry finds the assistant, and a call follows the assistant\'s words and the settings\' facts', async () => {
    const owner = await registerUser(api, 'ra');
    const orgId = await createOrganization(api, owner, `ra-org-${Math.floor(Math.random() * 1e9)}`);
    const created = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Reception', purpose: 'Answer the phone', description: 'x' } });
    const { id: agentId, versionId } = JSON.parse(created.body) as { id: string; versionId: string };
    const configuration = {
      startingPoint: 'reception',
      direction: 'incoming',
      identity: { displayName: 'Maya', voice: 'kore', persona: 'Calm, like a good front desk.' },
      purpose: 'Answer the company phone.',
      conversation: { greeting: 'Welcome to City Foods, this is Maya, the automated assistant.', closing: 'Thanks for calling City Foods.', style: 'upbeat', pace: 'slower', maxCallSeconds: 120 },
    };
    expect((await api.request({ method: 'PATCH', url: `/agents/${agentId}/versions/${versionId}`, cookie: owner.cookie, payload: { configuration } })).statusCode).toBe(200);
    expect((await api.request({ method: 'POST', url: `/agents/${agentId}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} })).statusCode).toBe(201);

    const own = `9180${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const sup = superDatabase();
    await sup.db.execute(sql`update organizations set company_phone = ${own}, engine_agent_id = ${agentId} where id = ${orgId}`);

    const db = appDatabase();
    const receptionist = createReceptionistService({
      database: db, providers: [], sealer: createSealer('test-secret-for-reception-assistant'), redirectUri: 'https://web.test/cb',
      notifications: { sendEmail: async () => {} } as never, allowUnprovenCompanyPhone: true,
    });
    const actor = { organizationId: orgId, userId: owner.userId };
    expect((await receptionist.get(actor)).assistantId).toBe(agentId);

    // A change on the Receptionist page...
    await receptionist.update(actor, { enabled: true, notes: 'Closed on Sundays.' });
    // ...is what the call reads, and the assistant's own settings decide how it sounds, opens and ends.
    const loop = createOwnLoopService(db, api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, undefined, null, null, receptionist, null, { suppressions: createSuppressions(db) });
    const callId = `call-${randomUUID()}`;
    expect(await loop.answerIncomingCall({ provider: 'plivo', callId, from: '+919812345678', to: `+${own}` })).toBe('reception');
    const plan = await loop.getCallPlan(callId);
    expect(plan.kind).toBe('receptionist');
    expect(plan.prompt).toContain('Closed on Sundays.');
    expect(plan.prompt).toContain('Calm, like a good front desk.');
    expect(plan.prompt).toContain('slower pace');
    // The company is always named: the greeting did not carry this workspace's name, so it is added after the assistant's own name.
    expect(plan.firstMessage).toMatch(/^Welcome to City Foods, this is Maya from ra-org-\d+, the automated assistant\.$/);
    expect(plan.closing).toBe('Thanks for calling City Foods.');
    expect(plan.voiceStyle).toBe('upbeat');
    expect(plan.pace).toBe('slower');
    expect(plan.maxCallSeconds).toBeLessThanOrEqual(120);
    const session = (await sup.db.execute<{ agent_id: string }>(sql`
      select s.agent_id from voice_sessions vs join agent_sessions s on s.id = vs.session_id where vs.external_conversation_id = ${callId}`))[0]!;
    expect(session.agent_id).toBe(agentId);
    await sup.close();
  });

  it('a workspace with no Reception assistant answers exactly as before', async () => {
    const owner = await registerUser(api, 'rb');
    const orgId = await createOrganization(api, owner, `rb-org-${Math.floor(Math.random() * 1e9)}`);
    const receptionist = createReceptionistService({
      database: appDatabase(), providers: [], sealer: createSealer('test-secret-for-reception-assistant'), redirectUri: 'https://web.test/cb',
      notifications: { sendEmail: async () => {} } as never,
    });
    expect((await receptionist.get({ organizationId: orgId, userId: owner.userId })).assistantId).toBeNull();
  });

  it('a receptionist that has no Reception assistant keeps the standard voice, not the premium default', async () => {
    const world = await publishedAgent(api, 'rc-voice');
    const orgId = world.organizationId;
    const owner = { userId: world.owner.userId };
    const own = `9180${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const sup = superDatabase();
    await sup.db.execute(sql`update organizations set company_phone = ${own}, engine_agent_id = ${world.agentId}, default_voice_id = null where id = ${orgId}`);
    const db = appDatabase();
    const receptionist = createReceptionistService({
      database: db, providers: [], sealer: createSealer('test-secret-for-reception-assistant'), redirectUri: 'https://web.test/cb',
      notifications: { sendEmail: async () => {} } as never, allowUnprovenCompanyPhone: true,
    });
    await receptionist.update({ organizationId: orgId, userId: owner.userId }, { enabled: true, notes: 'Open daily.' });
    const loop = createOwnLoopService(db, api.built.app.get<Env>(ENV), { recordCallCost: async () => {} }, null, undefined, null, null, receptionist, null, { suppressions: createSuppressions(db) });
    const callId = `call-${randomUUID()}`;
    expect(await loop.answerIncomingCall({ provider: 'plivo', callId, from: '+919812345678', to: `+${own}` })).toBe('reception');
    const snap = (await sup.db.execute<{ premium: string | null }>(sql`
      select provision_snapshot->>'premium' as premium from voice_sessions where external_conversation_id = ${callId}`))[0]!;
    expect(snap.premium).toBeNull();
    await sup.close();
  });
});
