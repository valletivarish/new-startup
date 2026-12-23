/**
 * R4 bookings rows that are not the calendar tools or the connections screens themselves:
 *   M4 and M5   two starting points, and publish checks that say in plain words what is missing
 *   J8          a call set for later is placed at that time on the contact's own clock, inside the company's hours
 *   J11         the Zoho and calendar tokens move to the secrets key, and old ones still open
 */

import 'reflect-metadata';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { publishProblems } from '../src/agents/publish-check.js';
import { getStartingPoint, listStartingPoints, startingPointConfiguration } from '../src/agents/starting-points.js';
import { createAgentCallsService } from '../src/calls/agent-calls.service.js';
import { compilePlan } from '../src/calls/compile-plan.js';
import type { Env } from '../src/config.js';
import { createSealer, createTokenSealer } from '../src/connectors/zoho/seal.js';
import { createCallGate } from '../src/integrations/call-gate.js';
import { istMidnight } from '../src/integrations/calling-hours.js';
import { callBackAt } from '../src/integrations/follow-ups.js';
import { calendarNote } from '../src/receptionist/calendar-tools.js';
import { localString, zonedInstant } from '../src/receptionist/zones.js';
import type { CreditsService } from '../src/credits/credits.service.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { ENV } from '../src/tokens.js';
import { CREDITS_SERVICE } from '../src/tokens.more.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

const OPEN = { workspaceFieldKeys: [], hasIncomingNumber: true };
const codes = (name: string, ctx: Record<string, unknown> = {}) =>
  publishProblems(startingPointConfiguration(getStartingPoint(name)!, 'City Foods helper'), { ...OPEN, ...ctx });

describe('M4 and M5 are starting points, and publishing says what is missing', () => {
  it('appear in the chooser with their own words, results and needs', () => {
    const list = Object.fromEntries(listStartingPoints().map((s) => [s.key, s]));
    expect(list['support']).toMatchObject({ direction: 'incoming', callable: true, needs: ['documents'], sharedSettings: null });
    expect(list['support']!.configuration.fallback).toBe('take_message');
    expect(list['support']!.configuration.outcomes.map((o) => o.label)).toEqual(['Answered', 'Message taken', 'Needs you']);
    expect(list['appointment_booking']).toMatchObject({ direction: 'outgoing', callable: true, needs: ['calendar'] });
    expect(list['appointment_booking']!.configuration.calendar).toEqual({ enabled: true, meetingMinutes: 30, noticeHours: 2, title: 'Appointment' });
    // Only data: a plain assistant has no calendar.
    expect(list['reception']!.configuration.calendar).toBeNull();
    // The words are plain: no hiring words, no supplier names, no "agent".
    for (const k of ['support', 'appointment_booking']) {
      expect(JSON.stringify(list[k]).toLowerCase(), k).not.toMatch(/candidate|recruit|\bjob\b|\bagent\b|eleven|gemini|exotel|plivo/);
    }
  });

  it('the calendar one will not publish without the calendar turned on, nor without one connected', () => {
    expect(codes('appointment_booking')).toEqual([]);
    expect(codes('appointment_booking', { calendarConnected: true })).toEqual([]);
    expect(codes('appointment_booking', { calendarConnected: false }).map((p) => p.code)).toEqual(['calendar_not_connected']);
    expect(codes('appointment_booking', { calendarConnected: false })[0]!.message).toBe('Connect your calendar first: open Settings, then Connections. This assistant books into it.');
    const off = { ...startingPointConfiguration(getStartingPoint('appointment_booking')!, 'x'), calendar: null };
    expect(publishProblems(off, OPEN).map((p) => p.code)).toEqual(['calendar_off']);
    // Any assistant with a calendar needs one connected, not only this starting point.
    expect(publishProblems({ ...startingPointConfiguration(getStartingPoint('survey')!, 'x'), calendar: { enabled: true, meetingMinutes: 15, noticeHours: 0, title: 'Call' } }, { ...OPEN, calendarConnected: false }).map((p) => p.code)).toEqual([
      'calendar_not_connected',
    ]);
  });

  it('the support one will not publish before a company document exists', () => {
    const chosen = { ...startingPointConfiguration(getStartingPoint('support')!, 'x'), knowledge: [{ knowledgeSourceId: '11111111-1111-4111-8111-111111111111', label: 'Menu' }] };
    expect(publishProblems(chosen, { ...OPEN, hasDocuments: true })).toEqual([]);
    // Documents exist, but none are chosen for this assistant: blocked here too, not only on the screen.
    expect(codes('support', { hasDocuments: true }).map((x) => x.code)).toEqual(['documents_not_chosen']);
    // Sets chosen on the screen are saved apart from the draft: they count.
    expect(codes('support', { hasDocuments: true, documentSetsChosen: true })).toEqual([]);
    const p = codes('support', { hasDocuments: false });
    expect(p.map((x) => x.code)).toEqual(['documents_missing']);
    expect(p[0]!.message).toMatch(/Add a company document first.*Settings, then Company documents/);
  });

  it('a calendar assistant\'s instructions say what it may do, in the person\'s own time', () => {
    const note = calendarNote({ enabled: true, meetingMinutes: 30, noticeHours: 2, title: 'Site visit' }, new Date('2026-12-15T03:30:00Z'), 'Europe/London');
    expect(note).toContain('30 minutes and must start at least 2 hours from now');
    expect(note).toContain('Site visit');
    expect(note).toMatch(/Today is Tue, 15 Dec/);
    expect(note).toContain('(Europe/London)');
    expect(note).toContain('calendar_find_times');
    // An assistant with a calendar pins the five calendar tools and carries the note; one without has neither.
    const booking = compilePlan({ config: startingPointConfiguration(getStartingPoint('appointment_booking')!, 'Maya'), contact: null, company: 'City Foods' });
    expect(booking.tools).toEqual(expect.arrayContaining(['calendar_find_times', 'calendar_book', 'calendar_find_booking', 'calendar_move', 'calendar_cancel']));
    expect(booking.prompt).toContain('calendar_find_times');
    // The compiled call script of an assistant without a calendar is untouched by any of this.
    const plain = compilePlan({ config: startingPointConfiguration(getStartingPoint('survey')!, 'Maya'), contact: null, company: 'City Foods' });
    expect(plain.prompt).not.toContain('calendar');
    expect(plain.tools.filter((t) => t.startsWith('calendar_'))).toEqual([]);
  });
});

describe('publishing through the app', () => {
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
  });

  it('refuses an assistant with a calendar until the workspace has one connected, and says how to fix it', async () => {
    const owner = await registerUser(api, 'pub');
    const orgId = await createOrganization(api, owner, `pub-org-${Math.floor(Math.random() * 1e9)}`);
    const made = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Booker', startingPoint: 'appointment_booking', affectsAPerson: false } });
    expect(made.statusCode, made.body).toBe(201);
    const { id, draft } = JSON.parse(made.body) as { id: string; draft: { revision: number } };
    const check = JSON.parse((await api.request({ method: 'GET', url: `/agents/${id}/publish-check`, cookie: owner.cookie })).body) as { ok: boolean; problems: { code: string; field: string }[] };
    expect(check.ok).toBe(false);
    expect(check.problems).toEqual([expect.objectContaining({ code: 'calendar_not_connected', field: 'calendar' })]);
    const refused = await api.request({ method: 'POST', url: `/agents/${id}/publish-draft`, cookie: owner.cookie, payload: { revision: draft.revision } });
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toContain('Connect your calendar first');

    await superDatabase().db.execute(sql`
      insert into receptionists (organization_id, work_days, account_provider, account_email, account_token)
      values (${orgId}, '{1,2,3,4,5,6}', 'google', 'owner@city-foods.example.test', 'x')`);
    const again = await api.request({ method: 'POST', url: `/agents/${id}/publish-draft`, cookie: owner.cookie, payload: { revision: draft.revision } });
    expect(again.statusCode, again.body).toBe(201);
  });

  it('the support starting point needs a company document before it publishes', async () => {
    const owner = await registerUser(api, 'sup');
    await createOrganization(api, owner, `sup-org-${Math.floor(Math.random() * 1e9)}`);
    const made = JSON.parse((await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Help desk', startingPoint: 'support', affectsAPerson: false } })).body) as { id: string };
    const check = JSON.parse((await api.request({ method: 'GET', url: `/agents/${made.id}/publish-check`, cookie: owner.cookie })).body) as { problems: { code: string }[] };
    expect(check.problems.map((p) => p.code)).toContain('documents_missing');
    const source = await api.request({ method: 'POST', url: '/knowledge/sources', cookie: owner.cookie, payload: { name: 'Company', type: 'text' } });
    expect(source.statusCode, source.body).toBe(201);
    const after = JSON.parse((await api.request({ method: 'GET', url: `/agents/${made.id}/publish-check`, cookie: owner.cookie })).body) as { problems: { code: string }[] };
    expect(after.problems.map((p) => p.code)).not.toContain('documents_missing');
  });

  describe('J8: a call set for later', () => {
    const IST = 'Asia/Kolkata';
    const window = { startHour: 9, endHour: 20 };
    const now = new Date('2026-12-15T03:30:00Z'); // 9:00 India time
    const at = (hour: number, dayOffset = 1) => new Date(istMidnight(now).getTime() + dayOffset * 86_400_000 + hour * 3_600_000);

    it('is placed at the time named for a contact in India, inside the hours', () => {
      expect(callBackAt(at(10), now, window, IST)).toEqual(at(10));
      expect(callBackAt(at(10), now, window, null)).toEqual(at(10));
    });

    it('waits for the next opening when the time is outside the hours', () => {
      expect(callBackAt(at(22), now, window, IST)).toEqual(at(9, 2));
      expect(callBackAt(at(7), now, window, IST)).toEqual(at(9, 1));
      // Closing time itself is outside.
      expect(callBackAt(at(20), now, window, IST)).toEqual(at(9, 2));
    });

    it('reads the time on the contact\'s own clock, and still keeps to the company\'s hours', () => {
      // "10" for a contact in London is 10:00 there; in December that is 15:30 India time, inside 9 to 8.
      const london = callBackAt(at(10), now, window, 'Europe/London');
      expect(localString(london, 'Europe/London')).toBe(`${localString(at(10), IST).slice(0, 10)}T10:00`);
      // "10" for a contact in New York is 20:30 India time: outside the hours, so it waits for the next 9:00.
      expect(callBackAt(at(10), now, window, 'America/New_York')).toEqual(at(9, 2));
      // A zone nobody knows is read as India time.
      expect(callBackAt(at(10), now, window, 'Not/AZone')).toEqual(at(10));
    });

    it('never sooner than five minutes, never later than a week', () => {
      expect(callBackAt(new Date(now.getTime() + 60_000), now, { startHour: 0, endHour: 24 }, IST)).toEqual(new Date(now.getTime() + 5 * 60_000));
      expect(callBackAt(at(10, 30), now, { startHour: 0, endHour: 24 }, IST)).toEqual(new Date(now.getTime() + 7 * 86_400_000));
    });

    it('a call back asked for on a real call is queued at that time on the contact\'s clock', async () => {
      const owner = await registerUser(api, 'cb');
      const orgId = await createOrganization(api, owner, `cb-org-${Math.floor(Math.random() * 1e9)}`);
      const created = await api.request({ method: 'POST', url: '/agents', cookie: owner.cookie, payload: { name: 'Caller', purpose: 'Call', description: 'x' } });
      const { id: agentId, versionId } = JSON.parse(created.body) as { id: string; versionId: string };
      const cfg = {
        identity: { displayName: 'Maya', voice: 'kore' },
        purpose: 'Call back.',
        conversation: { greeting: 'Hello.', closing: 'Thanks.' },
        outcomes: [{ code: 'done', label: 'Done' }],
        fallback: 'offer_callback',
      };
      await api.request({ method: 'PATCH', url: `/agents/${agentId}/versions/${versionId}`, cookie: owner.cookie, payload: { configuration: cfg } });
      const pub = await api.request({ method: 'POST', url: `/agents/${agentId}/versions/${versionId}/publish`, cookie: owner.cookie, payload: {} });
      expect(pub.statusCode, pub.body).toBe(201);
      const sup = superDatabase();
      const db = appDatabase();
      const calls = createAgentCallsService({
        database: db,
        env: api.built.app.get<Env>(ENV),
        gate: createCallGate({ database: db, hoursEnforced: false }),
        telephony: { isConfigured: () => true, placeCall: async (_t: string, _s: number, ref: string) => ({ callId: `call-${ref}`, provider: 'exotel', from: '+918000000000' }) } as never,
        credits: api.built.app.get<CreditsService>(CREDITS_SERVICE),
        audit: { record: async () => {} },
        queue: { enqueueCall: async () => {} },
      });
      const placed: Record<string, Date | null> = {};
      for (const [label, zone] of [['kolkata', 'Asia/Kolkata'], ['london', 'Europe/London']] as const) {
        const phone = `+9198${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
        const c = (await sup.db.execute<{ id: string }>(sql`insert into contacts (organization_id, name, phone, time_zone) values (${orgId}, 'Asha Rao', ${phone}, ${zone}) returning id`))[0]!;
        await sup.db.execute(sql`insert into contact_consents (organization_id, contact_id, purpose, granted, source) values (${orgId}, ${c.id}, 'service', true, 'customer')`);
        const { voiceSessionId } = await calls.dial({ organizationId: orgId, userId: owner.userId }, { agentId, contactId: c.id, purpose: 'service' });
        // The call has ended: only then is a call back placed.
        await sup.db.execute(sql`update voice_sessions set status = 'ended', ended_at = now() where id = ${voiceSessionId}`);
        const today = new Date();
        // "Call me at 10 tomorrow", as the voice service sends it: India time.
        const asked = new Date(istMidnight(today).getTime() + 34 * 3_600_000);
        const answer = await calls.callBack(orgId, voiceSessionId, asked);
        placed[label] = answer?.notBefore ? new Date(answer.notBefore) : null;
        // The request that will be dialled carries the same time.
        const row = await sup.db.execute<{ not_before: string }>(sql`select not_before::text from call_requests where contact_id = ${c.id}`);
        expect(new Date(row[0]!.not_before).getTime()).toBe(placed[label]!.getTime());
        if (label === 'kolkata') expect(placed[label]!.getTime()).toBe(asked.getTime());
        else expect(placed[label]!.getTime()).toBe(callBackAt(asked, new Date(), { startHour: 9, endHour: 20 }, zone).getTime());
      }
      // The London contact's 10:00 is a different instant from the Kolkata contact's.
      expect(placed['london']!.getTime()).not.toBe(placed['kolkata']!.getTime());
      expect(zonedInstant(localString(placed['london']!, 'Europe/London'), 'Europe/London')).toEqual(placed['london']);
      await sup.close();
    });
  });
});

describe('J11: Zoho and calendar tokens move to the secrets key', () => {
  const was = { key: process.env['SECRETS_KEY'], old: process.env['SECRETS_KEY_OLD'] };
  afterEach(() => {
    for (const [k, v] of [['SECRETS_KEY', was.key], ['SECRETS_KEY_OLD', was.old]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  const LOGIN = 'login-secret-login-secret-login-secret';

  it('with no secrets key the old form is kept, so nothing stops working', () => {
    delete process.env['SECRETS_KEY'];
    const sealer = createTokenSealer(LOGIN);
    const sealed = sealer.seal('refresh-token');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(createSealer(LOGIN).open(sealed)).toBe('refresh-token');
    expect(sealer.open(sealed)).toBe('refresh-token');
  });

  it('reads the old form, writes the new at the next save, and then survives a change of the login secret', () => {
    delete process.env['SECRETS_KEY'];
    const old = createSealer(LOGIN).seal('refresh-token');
    process.env['SECRETS_KEY'] = 'the-secrets-key-the-secrets-key-0001';
    const sealer = createTokenSealer(LOGIN);
    expect(sealer.open(old)).toBe('refresh-token');
    const saved = sealer.seal(sealer.open(old));
    expect(saved).toMatch(/^[0-9a-f]{8}\./);
    expect(saved).not.toContain('refresh-token');
    // The login secret is rotated: the new form still opens, the old one is what would have been lost.
    const rotated = createTokenSealer('another-login-secret-another-login-secret');
    expect(rotated.open(saved)).toBe('refresh-token');
    expect(() => rotated.open(old)).toThrow();
  });

  it('a rotated secrets key still opens what the old one sealed', () => {
    process.env['SECRETS_KEY'] = 'the-secrets-key-the-secrets-key-0001';
    const saved = createTokenSealer(LOGIN).seal('access');
    process.env['SECRETS_KEY_OLD'] = 'the-secrets-key-the-secrets-key-0001';
    process.env['SECRETS_KEY'] = 'the-secrets-key-the-secrets-key-0002';
    expect(createTokenSealer(LOGIN).open(saved)).toBe('access');
  });
});
