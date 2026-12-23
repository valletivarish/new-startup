/**
 * Billing in minutes.
 *   rules       rating by the second, free outcomes, spend order, term discounts, the price floor
 *   settle      one debit per call however often it is settled, adjustments, the first-call grant
 *   reserve     parallel dials cannot overdraw; an overdraft is at most one call; one "run out" email
 *   orders      checkout needs the terms accepted; a payment is fulfilled once; GST invoice; held calls
 *               resume when it is paid
 *   membership  cycles grant minutes that end with the cycle; pause moves the cycle and membership end
 *               by whole days only, freezes minutes, stops dialling and holds calls; the pause-day
 *               allowance; upgrade proration; cancel and undo; renewal reminders; a renewal queues
 *   catalog     swapping packs for memberships leaves the ledger and settle unchanged
 */

import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';

import { CatalogSchema, currentCatalog, type Catalog } from '../src/credits/catalog.js';
import { createCreditsService, type CreditsService } from '../src/credits/credits.service.js';
import { financialYear } from '../src/credits/invoices.js';
import { allocate, grant } from '../src/credits/ledger.js';
import { endOfDayIst, prepaidTerm } from '../src/credits/membership.js';
import { meterCall, rate } from '../src/credits/rating.js';
import { effectiveRates, priceCall, type Rates } from '../src/costs/pricing.js';
import { CALL_REQUESTS_SERVICE, COST_SERVICE, CREDITS_SERVICE, VOICE_SESSION_SERVICE } from '../src/tokens.more.js';
import { createOwnLoopService } from '../src/providers/own-loop/own-loop.service.js';
import { ENV as ENV_TOKEN } from '../src/tokens.js';
import type { Env } from '../src/config.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { isPremiumCall } from '../src/providers/elevenlabs/voice-session.service.js';
import { createOrganization, registerUser, startApi, type ApiHarness, type TestActor } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

const ADMIN_EMAIL = `credits-admin-${Math.floor(Math.random() * 1e9)}@example.test`;
let api: ApiHarness;
let db: Database;
let sup: Database;

beforeAll(async () => {
  api = await startApi(
    {
      ELEVENLABS_ENABLED: 'true',
      ELEVENLABS_API_KEY: 'stub',
      ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
      PLATFORM_ADMIN_EMAILS: ADMIN_EMAIL,
      CREDITS_ENFORCED: 'true',
    },
    createStubVoiceSessionAdapter(),
  );
  db = appDatabase();
  sup = superDatabase();
}, 120_000);

afterAll(async () => {
  await db?.close();
  await sup?.close();
  await api?.close();
});

const credits = () => api.built.app.get<CreditsService>(CREDITS_SERVICE);
const superSql = <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) =>
  withoutTenantContext(sup.db, (tx) => tx.execute<T>(q));
const catalog = currentCatalog();
const hiring = catalog.rating.hiring!;
const milli = (seconds: number) => rate(hiring, { product: 'hiring', unit: 'connected_second', qty: seconds, sessionId: 'x', outcome: 'connected' }).milli;

type Org = { owner: TestActor; orgId: string; agentId: string; versionId: string; jobId: string; candidateId: string };

async function setupOrg(label: string, opts: { empty?: boolean } = {}): Promise<Org> {
  const owner = await registerUser(api, label);
  const orgId = await createOrganization(api, owner, `${label} Co`);
  const agentRes = await api.request({
    method: 'POST',
    url: '/agents',
    cookie: owner.cookie,
    payload: { name: 'Screen', purpose: 'Screen', description: 'credits test', agentType: 'hiring' },
  });
  const agent = JSON.parse(agentRes.body) as { id: string; versionId: string };
  await api.request({ method: 'POST', url: `/agents/${agent.id}/versions/${agent.versionId}/publish`, cookie: owner.cookie, payload: {} });
  const job = await api.request({ method: 'POST', url: '/jobs', cookie: owner.cookie, payload: { title: 'Cashier' } });
  expect(job.statusCode, job.body).toBe(201);
  const jobId = (JSON.parse(job.body) as { job?: { id: string }; id?: string }).job?.id ?? JSON.parse(job.body).id;
  await superSql(sql`update jobs set agent_id = ${agent.id} where id = ${jobId}`);
  const candidateId = randomUUID();
  await superSql(sql`
    insert into candidates (id, organization_id, job_id, full_name, phone, consent_at)
    values (${candidateId}, ${orgId}, ${jobId}, 'Asha', ${`+9190000${Math.floor(10000 + Math.random() * 89999)}`}, now())`);
  if (opts.empty) {
    await superSql(sql`delete from credit_ledger where organization_id = ${orgId}`);
    await superSql(sql`delete from credit_entitlements where organization_id = ${orgId}`);
  }
  return { owner, orgId, agentId: agent.id, versionId: agent.versionId, jobId, candidateId };
}

/** A real phone call's session (or a browser/test one), shaped by `o`. */
async function seedCall(
  org: Org,
  o: { status?: string; seconds?: number; isTest?: boolean; channel?: 'phone' | 'browser'; failure?: string; jobId?: string } = {},
): Promise<string> {
  const sessionId = randomUUID();
  const vsId = randomUUID();
  await superSql(sql`
    insert into agent_sessions (id, organization_id, agent_id, agent_version_id, channel)
    values (${sessionId}, ${org.orgId}, ${org.agentId}, ${org.versionId}, ${o.channel ?? 'phone'})`);
  await superSql(sql`
    insert into voice_sessions (id, organization_id, session_id, provider, engine, status, duration_seconds, is_test, failure_reason, job_id)
    values (${vsId}, ${org.orgId}, ${sessionId}, 'own_loop', 'own_loop_google_voice', ${o.status ?? 'ended'},
            ${o.seconds ?? null}, ${o.isTest ?? false}, ${o.failure ?? null}, ${o.jobId ?? null})`);
  return vsId;
}

async function ledger(orgId: string) {
  return superSql<{ kind: string; source: string | null; milli: number; voice_session_id: string | null; product: string | null; entitlement: string | null }>(sql`
    select l.kind, l.source, l.milli_credits::int as milli, l.voice_session_id, l.product, e.source as entitlement
    from credit_ledger l left join credit_entitlements e on e.id = l.entitlement_id
    where l.organization_id = ${orgId} order by l.created_at, l.id`);
}

async function balance(orgId: string): Promise<number> {
  const rows = await superSql<{ b: number }>(sql`
    select coalesce(sum(l.milli_credits), 0)::int as b from credit_ledger l
    left join credit_entitlements e on e.id = l.entitlement_id
    where l.organization_id = ${orgId}
      and (l.entitlement_id is null or (e.valid_from <= now() and (e.valid_until is null or e.valid_until > now())))`);
  return rows[0]!.b;
}

const ENV = {
  NODE_ENV: 'test' as 'test' | 'development' | 'production',
  CREDITS_ENFORCED: true,
  CREDITS_BIG_PACK_ENABLED: false,
  INVOICE_SELLER_NAME: 'Nexstopp',
  INVOICE_SELLER_GSTIN: '',
  INVOICE_SELLER_STATE: 'Telangana',
  INVOICE_SERIES: 'HRV',
  INVOICE_SAC: '998599',
  VOICE_MAX_CALL_SECONDS: 480,
  WEB_URL: 'http://localhost:3000',
  SUPPORT_EMAIL: 'support@example.test',
};

/** A service on its own clock (and, optionally, its own catalog). */
function clocked(
  start: string,
  { env, ...extra }: { catalog?: Catalog; resumeHeld?: (org: string) => Promise<void>; env?: Partial<typeof ENV> } = {},
) {
  const state = { now: new Date(start) };
  const mail: { to: string; subject: string; html?: string; text?: string }[] = [];
  // What `minutes.low` would carry: once per batch of minutes, the same moment as the email.
  const low: { organizationId: string; minutesLeft: number; threshold: number; batchId: string }[] = [];
  const svc = createCreditsService({
    database: db,
    env: { ...ENV, ...env },
    notifications: { name: 'capture', sendEmail: async (m) => void mail.push(m) },
    emitLow: async (organizationId, data, batchId) => void low.push({ organizationId, ...data, batchId }),
    now: () => state.now,
    ...extra,
  });
  return { svc, mail, low, set: (t: string) => void (state.now = new Date(t)) };
}

/** Buy a membership on `svc` and mark it paid. */
async function buy(svc: CreditsService, org: Org, planId: string, months: number) {
  const actor = { organizationId: org.orgId, userId: org.owner.userId };
  const order = await svc.checkout(actor, { kind: 'membership', planId, months, acceptTerms: true, buyerState: 'Telangana' });
  return svc.fulfil({ organizationId: org.orgId, orderId: order.orderId, paymentRef: `pay-${randomUUID()}`, byUserId: null });
}

describe('the rules', () => {
  it('rates by the second, frees 10 seconds or less and every outcome but a connected call', () => {
    expect(milli(60)).toBe(1000);
    expect(milli(61)).toBe(1017);
    expect(milli(90.2)).toBe(1517);
    expect(milli(10)).toBe(0);
    expect(milli(10.4)).toBe(183); // 11 seconds
    const call = { id: 'c', isTest: false, channel: 'phone', isSample: false, kind: null, status: 'ended', failureReason: null, seconds: 30 };
    expect(meterCall(call)).toMatchObject({ product: 'hiring', outcome: 'connected', qty: 30 });
    expect(meterCall({ ...call, kind: 'receptionist' })?.product).toBe('reception');
    expect(rate(hiring, meterCall({ ...call, failureReason: 'voicemail' })!)).toEqual({ milli: 0, free: 'voicemail' });
    expect(rate(hiring, meterCall({ ...call, status: 'failed', failureReason: 'no_answer' })!).free).toBe('no_answer');
    expect(meterCall({ ...call, isTest: true })).toBeNull();
    expect(meterCall({ ...call, isSample: true })).toBeNull();
    expect(meterCall({ ...call, channel: 'browser' })).toBeNull();
  });

  it('charges a premium voice or listener 1.5 minutes a minute, and frees it the same way', () => {
    const call = { id: 'c', isTest: false, channel: 'phone', isSample: false, kind: null, status: 'ended', failureReason: null, seconds: 60 };
    expect(rate(hiring, meterCall(call)!).milli).toBe(1000);
    expect(rate(hiring, meterCall({ ...call, premium: true })!).milli).toBe(1500);
    expect(rate(hiring, meterCall({ ...call, seconds: 61, kind: 'receptionist', premium: true })!).milli).toBe(1525);
    expect(rate(hiring, meterCall({ ...call, seconds: 9, premium: true })!).free).toBe('short');
    expect(isPremiumCall('own_loop_google_voice', 'deepgram')).toBe(false);
    expect(isPremiumCall('own_loop_google_voice', 'google')).toBe(true);
    expect(isPremiumCall('own_loop_elevenlabs_voice', 'deepgram')).toBe(true);
  });

  it('spends by priority, then the earliest to lapse, and puts an overdraft on the last one used', () => {
    const lots = [
      { entitlementId: 'cycle', priority: 2, validUntil: new Date('2027-02-01'), remaining: 10_000 },
      { entitlementId: 'trial', priority: 0, validUntil: new Date('2027-03-01'), remaining: 5_000 },
      { entitlementId: 'extra', priority: 3, validUntil: new Date('2027-02-01'), remaining: 1_000 },
    ];
    expect(allocate(20_000, lots)).toEqual([
      { entitlementId: 'trial', milli: 5_000 },
      { entitlementId: 'cycle', milli: 10_000 },
      { entitlementId: 'extra', milli: 5_000 },
    ]);
    expect(allocate(1_000, [])).toEqual([{ entitlementId: null, milli: 1_000 }]);
  });

  it('prices terms with their discount and refuses a catalog that sells a minute below the floor', () => {
    const scale = catalog.membership!.plans.find((p) => p.id === 'scale')!;
    const year = prepaidTerm.quote(catalog, scale, 12)!;
    expect(year.cyclePaise).toBe(1_627_500); // 7% off ₹17,500
    expect(year).toMatchObject({ taxablePaise: 19_530_000, gstPaise: 3_515_400, totalPaise: 23_045_400, cycles: 12 });
    expect(prepaidTerm.quote(catalog, scale, 6)!.cyclePaise).toBe(1_662_500); // 5% off
    expect(prepaidTerm.quote(catalog, scale, 3)!.cyclePaise).toBe(1_750_000);
    expect(prepaidTerm.quote(catalog, scale, 2)).toBeNull();
    const cheap = structuredClone(catalog);
    cheap.membership!.terms[3]!.discountBp = 1000; // Scale at 10% off is ₹3.15 a minute
    expect(() => CatalogSchema.parse(cheap)).toThrow(/below the floor/);
    expect(financialYear(new Date('2027-03-31T17:00:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-03-31T19:00:00Z'))).toBe('2027-28');
    expect(endOfDayIst(new Date('2027-01-10T06:00:00Z')).toISOString()).toBe('2027-01-10T18:30:00.000Z');
  });

  it('prices lines Chirp spoke after a Gemini failure at the Chirp rate', () => {
    const rates = { google_tts: 1, gemini_flash_tts: 10 };
    const base = { engine: 'own_loop_google_voice' as const, callSeconds: 60, ttsCharacters: 2000, ttsModel: 'gemini_flash' };
    expect(priceCall(base, rates).tts).toBe(20);
    expect(priceCall({ ...base, ttsFallbackCharacters: 1000 }, rates).tts).toBe(11);
    expect(priceCall({ ...base, ttsModel: 'chirp3_hd', ttsFallbackCharacters: 1000 }, rates).tts).toBe(2);
  });
});

describe('settling a call', () => {
  let org: Org;
  beforeAll(async () => {
    org = await setupOrg('credits-settle');
  });

  it('starts a workspace with 15 trial minutes outside production', async () => {
    expect(await balance(org.orgId)).toBe(15_000);
  });

  it('debits once however many times and from however many places it is settled', async () => {
    const vs = await seedCall(org, { seconds: 125 });
    await Promise.all([
      credits().settle(org.orgId, vs, { source: 'bot', seconds: 125 }),
      credits().settle(org.orgId, vs, { source: 'bot', seconds: 125 }),
      credits().settle(org.orgId, vs),
    ]);
    await credits().settle(org.orgId, vs, { source: 'bot', seconds: 125 });
    const rows = (await ledger(org.orgId)).filter((r) => r.voice_session_id === vs);
    expect(rows.map((r) => [r.kind, r.milli, r.product])).toEqual([['debit', -milli(125), 'hiring']]);

    // The carrier's figure comes later: one adjustment, the debit untouched; repeats add nothing.
    await credits().settle(org.orgId, vs, { source: 'carrier', seconds: 130 });
    await credits().settle(org.orgId, vs, { source: 'carrier', seconds: 130 });
    await credits().settle(org.orgId, vs, { source: 'bot', seconds: 125 });
    const after = (await ledger(org.orgId)).filter((r) => r.voice_session_id === vs);
    expect(after.map((r) => [r.kind, r.milli])).toEqual([
      ['debit', -milli(125)],
      ['adjustment', -(milli(130) - milli(125))],
    ]);
  });

  it('grants 15 more trial minutes on the first real call, once', async () => {
    const grants = (await ledger(org.orgId)).filter((r) => r.kind === 'grant');
    expect(grants.map((g) => g.entitlement)).toEqual(['trial', 'trial']);
    await credits().settle(org.orgId, await seedCall(org, { seconds: 40 }), { source: 'bot', seconds: 40 });
    expect((await ledger(org.orgId)).filter((r) => r.kind === 'grant')).toHaveLength(2);
  });

  it('charges nothing for 10 seconds or less, voicemail or an unanswered call', async () => {
    const short = await seedCall(org, { seconds: 10 });
    const vm = await seedCall(org, { seconds: 45, failure: 'voicemail' });
    const unanswered = await seedCall(org, { status: 'failed', failure: 'no_answer', seconds: 0 });
    for (const vs of [short, vm, unanswered]) await credits().settle(org.orgId, vs, { source: 'bot', seconds: vs === vm ? 45 : 10 });
    const rows = (await ledger(org.orgId)).filter((r) => [short, vm, unanswered].includes(r.voice_session_id ?? ''));
    expect(rows.map((r) => r.milli)).toEqual([0, 0, 0]);
  });

  it('charges a call its premium voice did not finish at the standard rate, unless the listener is a dearer one too', async () => {
    const env = api.built.app.get<Env>(ENV_TOKEN);
    const loop = createOwnLoopService(api.built.database, env, { recordCallCost: async () => {} }, null, undefined, null, null, null, credits());
    const charged = async (snapshot: object, failedSuppliers?: ['speaking'] | ['thinking']) => {
      const vs = await seedCall(org, { status: 'active' });
      await superSql(sql`update voice_sessions set external_conversation_id = ${vs}, provision_snapshot = ${JSON.stringify(snapshot)}::jsonb where id = ${vs}`);
      // The carrier's figure often lands first, at the premium rate; the bot's result then corrects it.
      await credits().settle(org.orgId, vs, { source: 'carrier', seconds: 60 });
      await loop.saveCallResult(vs, { transcript: [], durationSeconds: 60, endedReason: 'completed', usage: {}, ...(failedSuppliers ? { failedSuppliers } : {}) });
      await loop.drain();
      return (await ledger(org.orgId)).filter((r) => r.voice_session_id === vs).reduce((s, r) => s + r.milli, 0);
    };
    expect(await charged({ premium: true })).toBe(-1500);
    expect(await charged({ premium: true }, ['thinking'])).toBe(-1500);
    expect(await charged({ premium: true }, ['speaking'])).toBe(-1000);
    expect(await charged({ premium: true, sttProvider: 'google' }, ['speaking'])).toBe(-1500);
  });

  it('gives back a carrier-settled call the bot later finds was a voicemail', async () => {
    const vs = await seedCall(org, { status: 'active' });
    await credits().settle(org.orgId, vs, { source: 'carrier', seconds: 30 });
    await superSql(sql`update voice_sessions set status = 'ended', failure_reason = 'voicemail' where id = ${vs}`);
    await credits().settle(org.orgId, vs, { source: 'bot', seconds: 30 });
    const rows = (await ledger(org.orgId)).filter((r) => r.voice_session_id === vs);
    expect(rows.reduce((s, r) => s + r.milli, 0)).toBe(0);
  });

  it('leaves the sample job off the ledger, and does not settle a call still running', async () => {
    const sample = await superSql<{ id: string }>(sql`
      insert into jobs (organization_id, title, is_sample) values (${org.orgId}, 'Sample', true) returning id`);
    const ids = [
      await seedCall(org, { seconds: 300, jobId: sample[0]!.id }),
      await seedCall(org, { seconds: 300, jobId: sample[0]!.id, isTest: true }),
      await seedCall(org, { seconds: 300, status: 'active' }),
    ];
    for (const vs of ids) await credits().settle(org.orgId, vs, { source: 'bot', seconds: 300 });
    expect((await ledger(org.orgId)).filter((r) => ids.includes(r.voice_session_id ?? ''))).toEqual([]);
  });
});

describe('reserving minutes before a dial', () => {
  let org: Org;
  beforeAll(async () => {
    org = await setupOrg('credits-reserve');
  });

  /** What startOutboundPhoneCall does: reserve, then insert the session, in one transaction. */
  const dial = () =>
    withTenantContext(db.db, { organizationId: org.orgId, userId: org.owner.userId }, async (tx) => {
      await credits().reserve(tx, org.orgId, new Date());
      const s = await tx.execute<{ id: string }>(sql`
        insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
        values (${org.orgId}, ${org.agentId}, ${org.versionId}, 'phone') returning id`);
      const vs = await tx.execute<{ id: string }>(sql`
        insert into voice_sessions (organization_id, session_id, provider, engine, status)
        values (${org.orgId}, ${s[0]!.id}, 'own_loop', 'own_loop_google_voice', 'active') returning id`);
      return vs[0]!.id;
    });

  it('lets parallel dials through only while one call cap per running call still fits', async () => {
    // 15 trial minutes, 8-minute cap: the second call leaves 7 minutes, a third would need 16.
    const results = await Promise.allSettled(Array.from({ length: 8 }, dial));
    const ok = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<string>[];
    expect(ok).toHaveLength(2);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toMatchObject({ code: 'out_of_minutes', status: 402 });

    for (const r of ok) {
      await superSql(sql`update voice_sessions set status = 'ended', duration_seconds = 480 where id = ${r.value}`);
      await credits().settle(org.orgId, r.value, { source: 'bot', seconds: 480 });
    }
    // 15 + 15 trial minutes, less 16 used. Without the first-call grant the company owes one minute: at most one call.
    expect(await balance(org.orgId)).toBe(30_000 - 16_000);
    await superSql(sql`delete from credit_ledger where organization_id = ${org.orgId} and kind = 'grant'
      and entitlement_id in (select id from credit_entitlements where ref like 'trial:first-call:%')`);
    expect(await balance(org.orgId)).toBe(-1_000);
    expect(-(await balance(org.orgId))).toBeLessThanOrEqual(milli(480));
    await expect(dial()).rejects.toMatchObject({ code: 'out_of_minutes' });
  });

  it('emails the owner once when the minutes run out', async () => {
    await expect(credits().assertCanDial(org.orgId, new Date())).rejects.toMatchObject({ code: 'out_of_minutes' });
    await expect(credits().assertCanDial(org.orgId, new Date())).rejects.toMatchObject({ code: 'out_of_minutes' });
    const sent = api.outbox.filter((m) => m.to === org.owner.email && m.subject === 'Your HRVoice minutes have run out');
    expect(sent).toHaveLength(1);
  });
});

let adminCookieValue: string | undefined;
async function adminCookie(): Promise<string> {
  if (adminCookieValue) return adminCookieValue;
  const res = await api.request({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    payload: { email: ADMIN_EMAIL, password: 'correct-horse-battery-staple', name: 'Admin', acceptedTerms: true },
  });
  const raw = res.headers['set-cookie'];
  adminCookieValue = (Array.isArray(raw) ? raw : [String(raw)]).map((c) => c.split(';')[0]).join('; ');
  return adminCookieValue;
}

describe('orders, payments and invoices', () => {
  it('needs the terms accepted, is paid once, issues a GST invoice and releases held calls', async () => {
    const org = await setupOrg('credits-order', { empty: true });
    const calls = api.built.app.get(CALL_REQUESTS_SERVICE);
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    const req = await calls.request({ ...actor, apiKeyId: null, isTest: false }, { jobId: org.jobId, candidateId: org.candidateId, source: 'dashboard' });
    await calls.place({ ...actor, callRequestId: req.id });
    expect((await superSql<{ status: string; reason: string }>(sql`select status, reason from call_requests where id = ${req.id}`))[0]).toEqual({
      status: 'scheduled',
      reason: 'out_of_minutes',
    });

    const order = (payload: object) => api.request({ method: 'POST', url: '/billing/checkout', cookie: org.owner.cookie, payload });
    expect((await order({ kind: 'membership', planId: 'growth', months: 1, buyerState: 'Telangana' })).statusCode).toBe(422);
    expect((await order({ kind: 'membership', planId: 'scale_10k', months: 1, acceptTerms: true, buyerState: 'Telangana' })).statusCode).toBe(422);
    expect((await order({ kind: 'extra', minutes: 300, acceptTerms: true, buyerState: 'Telangana' })).statusCode).toBe(409); // needs a membership
    const res = await order({ kind: 'membership', planId: 'growth', months: 1, acceptTerms: true, buyerGstin: '36ABCDE1234F1Z5', buyerState: 'Telangana' });
    expect(res.statusCode, res.body).toBe(201);
    const { orderId, totalInr, redirectUrl } = JSON.parse(res.body);
    expect({ totalInr, redirectUrl }).toEqual({ totalInr: 8496, redirectUrl: null });
    expect(api.outbox.some((m) => m.to === 'support@nexstopp.com' && /waiting for payment/.test(m.subject))).toBe(true);

    const ref = `pay-${randomUUID()}`;
    const paid = (cookie: string, paymentRef = ref) =>
      api.request({ method: 'POST', url: `/admin/credits/orders/${orderId}/paid`, cookie, payload: { organizationId: org.orgId, paymentRef } });
    expect((await paid(org.owner.cookie)).statusCode).toBe(404);
    const admin = await adminCookie();
    const first = await paid(admin);
    expect(first.statusCode, first.body).toBe(201);
    const { invoice } = JSON.parse(first.body);
    expect(invoice).toMatchObject({ taxableInr: 7200, gstInr: 1296, totalInr: 8496, split: 'cgst_sgst', sac: '998599', minutes: 2000 });
    expect(invoice.number).toMatch(/^HRV\/\d{4}-\d{2}\/\d{4}$/);
    // A webhook retry with the same payment changes nothing; another payment for it is refused.
    expect(JSON.parse((await paid(admin)).body).invoice.number).toBe(invoice.number);
    expect((await paid(admin, `other-${randomUUID()}`)).statusCode).toBe(409);
    expect((await superSql(sql`select 1 from credit_invoices where organization_id = ${org.orgId}`)).length).toBe(1);

    expect((await superSql<{ status: string }>(sql`select status from call_requests where id = ${req.id}`))[0]!.status).toBe('queued');
    const billing = JSON.parse((await api.request({ method: 'GET', url: '/billing', cookie: org.owner.cookie })).body);
    expect(billing.minutesLeft).toBe(2000);
    expect(billing.membership).toMatchObject({ plan: 'Growth', termMonths: 1, cycle: 1, cycles: 1, cycleMinutesLeft: 2000, pauseDaysLeft: 0 });
    expect(billing.offer.plans.map((p: { id: string }) => p.id)).toEqual(['starter', 'growth', 'scale']);

    // Extra minutes now come with the membership: ₹4 a minute from ₹1,000.
    expect((await order({ kind: 'extra', minutes: 249, acceptTerms: true, buyerState: 'Telangana' })).statusCode).toBe(422);
    expect(JSON.parse((await order({ kind: 'extra', minutes: 250, acceptTerms: true, buyerState: 'Telangana' })).body).totalInr).toBe(1180);
  });

  it('settles a billing error in minutes', async () => {
    const org = await setupOrg('credits-goodwill', { empty: true });
    const res = await api.request({
      method: 'POST',
      url: '/admin/credits/goodwill',
      cookie: await adminCookie(),
      payload: { organizationId: org.orgId, minutes: 12, reason: 'A call dropped on our side' },
    });
    expect(res.statusCode, res.body).toBe(204);
    expect(await balance(org.orgId)).toBe(12_000);
  });
});

describe('memberships', () => {
  it('grant each cycle its minutes, which end with the cycle', async () => {
    const org = await setupOrg('credits-cycles', { empty: true });
    const { svc, set } = clocked('2027-01-01T06:00:00Z');
    await buy(svc, org, 'starter', 3);
    let s = await svc.summary(org.orgId);
    expect(s.membership).toMatchObject({ cycle: 1, cycles: 3, cycleEndsAt: '2027-01-30T18:30:00.000Z', endsAt: '2027-03-31T18:30:00.000Z', pauseDaysLeft: 10 });
    expect(s.minutesLeft).toBe(500);

    const vs = await seedCall(org, { seconds: 600 });
    await svc.settle(org.orgId, vs, { source: 'bot', seconds: 600 });
    s = await svc.summary(org.orgId);
    // 10 minutes from the cycle; the first real call also brings 15 trial minutes (30 days).
    expect(s.membership!.cycleMinutesLeft).toBe(490);
    expect(s.minutesLeft).toBe(505);

    set('2027-01-31T06:00:00Z'); // cycle 2: a fresh 500, the 490 left (and the trial minutes) are gone
    s = await svc.summary(org.orgId);
    expect(s.membership).toMatchObject({ cycle: 2, cycleMinutesLeft: 500 });
    expect(s.minutesLeft).toBe(500);

    set('2027-04-05T06:00:00Z'); // over
    s = await svc.summary(org.orgId);
    expect(s.membership).toBeNull();
    expect(s.minutesLeft).toBe(0);
  });

  it('pause from tonight: the cycle and the membership end later by whole days, minutes wait, nothing dials, held calls stay held', async () => {
    const org = await setupOrg('credits-pause', { empty: true });
    const held: string[] = [];
    const { svc, set } = clocked('2027-01-01T06:00:00Z', { resumeHeld: async (o) => void held.push(o) });
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    await buy(svc, org, 'starter', 3);
    held.length = 0;
    await svc.settle(org.orgId, await seedCall(org, { seconds: 120 }), { source: 'bot', seconds: 120 });

    set('2027-01-10T06:00:00Z');
    await expect(svc.pause(actor, '2027-01-25')).rejects.toMatchObject({ status: 422 }); // 15 days > 10
    await expect(svc.pause(actor, '2027-01-10')).rejects.toMatchObject({ status: 422 }); // starts tonight
    await svc.pause(actor, '2027-01-14'); // 11 to 14 January: 4 days
    let s = await svc.summary(org.orgId);
    expect(s.paused).toBe(false); // not until midnight
    expect(s.membership).toMatchObject({
      cycleEndsAt: '2027-02-03T18:30:00.000Z',
      endsAt: '2027-04-04T18:30:00.000Z',
      pauseDaysLeft: 6,
      pause: { startsAt: '2027-01-10T18:30:00.000Z', endsAt: '2027-01-14T18:30:00.000Z', active: false },
    });

    set('2027-01-12T06:00:00Z'); // paused: no dialling, no charge
    expect((await svc.summary(org.orgId)).paused).toBe(true);
    expect(await svc.isPaused(org.orgId)).toBe(true);
    await expect(svc.assertCanDial(org.orgId, new Date('2027-01-12T06:00:00Z'))).rejects.toMatchObject({ code: 'membership_paused' });
    await expect(
      withTenantContext(db.db, { organizationId: org.orgId, userId: org.owner.userId }, (tx) => svc.reserve(tx, org.orgId, new Date('2027-01-12T06:00:00Z'))),
    ).rejects.toMatchObject({ code: 'membership_paused' });

    set('2027-02-01T06:00:00Z'); // past the old cycle end: the minutes waited
    s = await svc.summary(org.orgId);
    expect(s.membership).toMatchObject({ cycle: 1, cycleMinutesLeft: 498 });

    // A second pause, ended early after two and a half days: two count.
    set('2027-02-10T06:00:00Z');
    await expect(svc.pause(actor, '2027-02-17')).rejects.toThrow(/6 pause days left/);
    await svc.pause(actor, '2027-02-16');
    set('2027-02-13T18:00:00Z');
    await svc.resume(actor);
    s = await svc.summary(org.orgId);
    expect(s.membership).toMatchObject({ pauseDaysLeft: 4, endsAt: '2027-04-06T18:30:00.000Z', pause: null });
    expect(held).toEqual([org.orgId]);
    await expect(svc.resume(actor)).rejects.toMatchObject({ status: 409 });
  });

  it('holds queued calls through a pause, logs pause and resume, and has no pause days on a one-month term', async () => {
    const org = await setupOrg('credits-pause-http', { empty: true });
    const { svc } = clocked(new Date().toISOString());
    await buy(svc, org, 'starter', 3);
    const post = (url: string, payload?: object) => api.request({ method: 'POST', url, cookie: org.owner.cookie, payload: payload ?? {} });
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect((await post('/billing/pause', { lastDay: tomorrow })).statusCode).toBe(204);
    // Make the pause start now, as if midnight had passed.
    await superSql(sql`update membership_pauses set starts_at = now() - interval '1 minute' where organization_id = ${org.orgId}`);
    const calls = api.built.app.get(CALL_REQUESTS_SERVICE);
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    const req = await calls.request({ ...actor, apiKeyId: null, isTest: false }, { jobId: org.jobId, candidateId: org.candidateId, source: 'dashboard' });
    await calls.place({ ...actor, callRequestId: req.id });
    expect((await superSql<{ status: string; reason: string }>(sql`select status, reason from call_requests where id = ${req.id}`))[0]).toEqual({
      status: 'scheduled',
      reason: 'membership_paused',
    });
    await calls.place({ ...actor, callRequestId: req.id });
    expect((await superSql<{ status: string }>(sql`select status from call_requests where id = ${req.id}`))[0]!.status).toBe('scheduled');
    expect((await post('/billing/resume')).statusCode).toBe(204);
    expect((await superSql<{ status: string }>(sql`select status from call_requests where id = ${req.id}`))[0]!.status).toBe('queued');
    const audit = await superSql<{ event_type: string }>(sql`
      select event_type from audit_events where organization_id = ${org.orgId} and event_type like 'billing.membership_%' order by created_at`);
    expect(audit.map((a) => a.event_type)).toEqual(['billing.membership_paused', 'billing.membership_resumed']);

    const monthly = await setupOrg('credits-pause-1m', { empty: true });
    await buy(clocked(new Date().toISOString()).svc, monthly, 'starter', 1);
    const r = await api.request({ method: 'POST', url: '/billing/pause', cookie: monthly.owner.cookie, payload: { lastDay: tomorrow } });
    expect(r.statusCode).toBe(422);
    expect(r.body).toMatch(/no pause days left/);
  });

  it('upgrades from the next cycle for the price difference over the cycles left', async () => {
    const org = await setupOrg('credits-upgrade', { empty: true });
    const { svc, set } = clocked('2027-01-01T06:00:00Z');
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    await buy(svc, org, 'starter', 6); // ₹1,900 a cycle after 5% off
    expect((await svc.summary(org.orgId)).membership!.upgrades.map((u) => u.planId)).toEqual(['growth', 'scale']);
    await expect(svc.checkout(actor, { kind: 'upgrade', planId: 'starter', acceptTerms: true, buyerState: 'Telangana' })).rejects.toMatchObject({ status: 422 });
    const order = await svc.checkout(actor, { kind: 'upgrade', planId: 'growth', acceptTerms: true, buyerState: 'Telangana' });
    // Growth at 5% off is ₹6,840 a cycle: ₹4,940 more for each of the 5 cycles left.
    expect(order.totalInr).toBe(Math.round(4_940 * 5 * 1.18));
    await svc.fulfil({ organizationId: org.orgId, orderId: order.orderId, paymentRef: `up-${randomUUID()}`, byUserId: null });
    let s = await svc.summary(org.orgId);
    expect(s.membership).toMatchObject({ plan: 'Starter', nextPlan: 'Growth', minutesPerCycle: 500, upgrades: [] });
    set('2027-02-01T06:00:00Z');
    s = await svc.summary(org.orgId);
    expect(s.membership).toMatchObject({ plan: 'Growth', cycle: 2, minutesPerCycle: 2000, cycleMinutesLeft: 2000, nextPlan: null });
  });

  it('cancels without shortening anything, can be undone, and stops the renewal reminders', async () => {
    const org = await setupOrg('credits-cancel', { empty: true });
    const { svc, mail, set } = clocked('2027-01-01T06:00:00Z');
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    await buy(svc, org, 'growth', 1); // ends at the end of 30 January
    set('2027-01-22T06:00:00Z'); // 8.5 days left
    await svc.sweep(new Date('2027-01-22T06:00:00Z'));
    set('2027-01-24T06:00:00Z'); // 6.5 days left: the 7-day reminder, once
    await svc.sweep(new Date('2027-01-24T06:00:00Z'));
    await svc.sweep(new Date('2027-01-24T07:00:00Z'));
    const reminders = () => mail.filter((m) => m.to === org.owner.email && /membership ends/.test(m.subject));
    expect(reminders()).toHaveLength(1);
    expect(reminders()[0]!.subject).toBe('Your HRVoice membership ends on 30 January 2027');

    await svc.cancel(actor);
    let s = await svc.summary(org.orgId);
    expect(s.membership).toMatchObject({ cancelled: true, endsAt: '2027-01-30T18:30:00.000Z', cycleMinutesLeft: 2000 });
    set('2027-01-30T06:00:00Z');
    await svc.sweep(new Date('2027-01-30T06:00:00Z'));
    expect(reminders()).toHaveLength(1);
    await svc.undoCancel(actor);
    await svc.sweep(new Date('2027-01-30T06:00:00Z'));
    expect(reminders()).toHaveLength(2); // the 1-day reminder
    s = await svc.summary(org.orgId);
    expect(s.membership?.cancelled).toBe(false);
    set('2027-01-31T06:00:00Z');
    await expect(svc.cancel(actor)).rejects.toMatchObject({ status: 409 });
  });

  it('starts a renewal bought during a membership the moment the old one ends', async () => {
    const org = await setupOrg('credits-renew', { empty: true });
    const { svc, set } = clocked('2027-01-01T06:00:00Z');
    await buy(svc, org, 'starter', 1);
    set('2027-01-28T06:00:00Z');
    await buy(svc, org, 'growth', 3);
    await expect(buy(svc, org, 'growth', 3)).rejects.toMatchObject({ status: 409 });
    expect((await svc.summary(org.orgId)).membership).toMatchObject({ plan: 'Starter', renewal: { plan: 'Growth', termMonths: 3 } });
    set('2027-02-02T06:00:00Z');
    expect((await svc.summary(org.orgId)).membership).toMatchObject({
      plan: 'Growth',
      startsAt: '2027-01-30T18:30:00.000Z',
      cycleEndsAt: '2027-03-01T18:30:00.000Z',
      cycleMinutesLeft: 2000,
      renewal: null,
    });
  });
});

describe('swapping the catalog', () => {
  it('packs or memberships: the ledger and settle work the same', async () => {
    const packs = CatalogSchema.parse({
      ...structuredClone(catalog),
      version: 'test.packs',
      membership: null,
      entitlements: { ...catalog.entitlements, extra: { priority: 3, validity: { days: 365 } } },
    });
    const run = async (c: Catalog, label: string) => {
      const org = await setupOrg(label, { empty: true });
      const { svc } = clocked(new Date().toISOString(), { catalog: c });
      const actor = { organizationId: org.orgId, userId: org.owner.userId };
      const order = c.membership
        ? await svc.checkout(actor, { kind: 'membership', planId: 'starter', months: 1, acceptTerms: true, buyerState: 'Telangana' })
        : await svc.checkout(actor, { kind: 'extra', minutes: 500, acceptTerms: true, buyerState: 'Telangana' });
      await svc.fulfil({ organizationId: org.orgId, orderId: order.orderId, paymentRef: `swap-${randomUUID()}`, byUserId: null });
      for (const seconds of [125, 9, 600]) await svc.settle(org.orgId, await seedCall(org, { seconds }), { source: 'bot', seconds });
      const rows = await ledger(org.orgId);
      return {
        minutesLeft: (await svc.summary(org.orgId)).minutesLeft,
        charges: rows.filter((r) => r.voice_session_id).map((r) => [r.kind, r.milli, r.product, r.source]),
        granted: rows.find((r) => r.kind === 'grant')!.entitlement,
      };
    };
    const a = await run(packs, 'credits-swap-packs');
    const b = await run(catalog, 'credits-swap-members');
    expect(a.charges).toEqual(b.charges);
    expect(a.minutesLeft).toBe(b.minutesLeft);
    expect([a.granted, b.granted]).toEqual(['extra', 'cycle']);
  });
});

describe('free browser test calls', () => {
  it('may run on into the company\'s minutes, and stop at the free time where there are none', async () => {
    const withMinutes = await setupOrg('credits-tests');
    await seedCall(withMinutes, { channel: 'browser', seconds: 300, isTest: true });
    const voice = api.built.app.get(VOICE_SESSION_SERVICE);
    const first = await voice.startVoiceSession({ organizationId: withMinutes.orgId, userId: withMinutes.owner.userId }, withMinutes.agentId);
    const cap = async (id: string) => Number(((await superSql(sql`select provision_snapshot->>'maxCallSeconds' as cap from voice_sessions where id = ${id}`))[0] as { cap: string }).cap);
    // 300 free seconds are left and the company has minutes: the longest call is the workspace's.
    expect(await cap(first.voiceSessionId)).toBe(480);

    const none = await setupOrg('credits-tests-empty', { empty: true });
    await seedCall(none, { channel: 'browser', seconds: 300, isTest: true });
    const second = await voice.startVoiceSession({ organizationId: none.orgId, userId: none.owner.userId }, none.agentId);
    // No minutes to go on with: it may not run past the 300 s of free time that are left.
    expect(await cap(second.voiceSessionId)).toBe(300);
    await superSql(sql`update voice_sessions set status = 'ended', duration_seconds = 300 where id = ${second.voiceSessionId}`);
    await expect(voice.startVoiceSession({ organizationId: none.orgId, userId: none.owner.userId }, none.agentId)).rejects.toThrow(
      /free practice minutes are used/,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Launch: sign-up minutes, unsettled calls, overdraft, selling gate, invoice, orders, corrections
// ---------------------------------------------------------------------------------------------

const PROD = { NODE_ENV: 'production' as const, INVOICE_SELLER_GSTIN: '36ABCDE1234F1Z5' };
const phoneNo = () => `+9199${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
const debits = (vs: string) =>
  superSql<{ n: number; milli: number }>(sql`
    select count(*)::int as n, coalesce(sum(milli_credits), 0)::int as milli from credit_ledger where voice_session_id = ${vs} and kind = 'debit'`);

describe('the free sign-up minutes', () => {
  it('wait in production for a proven phone number, then come once per company and once per number', async () => {
    const [a, b, c, d] = await Promise.all(['a', 'b', 'c', 'd'].map((x) => setupOrg(`signup-${x}`, { empty: true })));
    const { svc } = clocked(new Date().toISOString(), { env: PROD });
    const one = phoneNo();
    await svc.grantSignup(a!.orgId); // plain sign-up proves nothing
    expect(await balance(a!.orgId)).toBe(0);
    await svc.grantSignup(a!.orgId, one);
    await svc.grantSignup(a!.orgId, one); // re-verifying
    expect(await balance(a!.orgId)).toBe(15_000);
    await svc.grantSignup(a!.orgId, phoneNo()); // a second number for the same company
    expect(await balance(a!.orgId)).toBe(15_000);
    await svc.grantSignup(b!.orgId, one); // another company, the same number
    expect(await balance(b!.orgId)).toBe(0);
    await svc.grantSignup(b!.orgId, phoneNo());
    expect(await balance(b!.orgId)).toBe(15_000);
    // The company's own verified number is used when none is passed.
    await superSql(sql`update organizations set company_phone = ${phoneNo().slice(1)}, company_phone_verified_at = now() where id = ${c!.orgId}`);
    await svc.grantSignup(c!.orgId);
    expect(await balance(c!.orgId)).toBe(15_000);
    // Two proofs at the same moment: one grant.
    const race = phoneNo();
    await Promise.all([svc.grantSignup(d!.orgId, race), svc.grantSignup(d!.orgId, race)]);
    expect(await balance(d!.orgId)).toBe(15_000);
    expect((await ledger(d!.orgId)).filter((r) => r.kind === 'grant')).toHaveLength(1);
  });

  it('the first charged call adds the other 15, once', async () => {
    const org = await setupOrg('signup-first', { empty: true });
    const { svc } = clocked(new Date().toISOString(), { env: PROD });
    await svc.grantSignup(org.orgId, phoneNo());
    const vs = await seedCall(org, { seconds: 120 });
    await svc.settle(org.orgId, vs, { source: 'bot', seconds: 120 });
    await svc.settle(org.orgId, vs, { source: 'bot', seconds: 120 });
    expect(await balance(org.orgId)).toBe(30_000 - milli(120));
  });

  it('outside production plain sign-up still gets them', async () => {
    const org = await setupOrg('signup-dev', { empty: true });
    await clocked(new Date().toISOString()).svc.grantSignup(org.orgId);
    expect(await balance(org.orgId)).toBe(15_000);
  });
});

describe('calls nobody settled', () => {
  it('the sweep bills an ended call with no debit once, and records the run', async () => {
    const org = await setupOrg('sweep-unsettled');
    const vs = await seedCall(org, { seconds: 120 });
    const sample = await seedCall(org, { seconds: 120, isTest: true });
    const { svc } = clocked(new Date().toISOString());
    const first = await svc.sweep(new Date());
    expect(first.callsBilled).toBeGreaterThanOrEqual(1);
    expect(await debits(vs)).toEqual([{ n: 1, milli: -milli(120) }]);
    await svc.sweep(new Date());
    expect(await debits(vs)).toEqual([{ n: 1, milli: -milli(120) }]);
    // A practice call is billed too, but its first 600 seconds are free: a zero debit marks it settled.
    expect(await debits(sample)).toEqual([{ n: 1, milli: 0 }]);
    const status = await svc.sweepStatus();
    expect(status).toMatchObject({ ok: true, stale: false, error: null });
    expect(Date.now() - Date.parse(status!.lastRunAt)).toBeLessThan(60_000);
  });

  it('a sweep older than three hours is stale', async () => {
    const { svc } = clocked(new Date(Date.now() + 4 * 3_600_000).toISOString());
    expect((await svc.sweepStatus())?.stale).toBe(true);
  });
});

describe('an overdraft', () => {
  it('is taken from the next cycle, not forgiven when its cycle ends', async () => {
    const org = await setupOrg('overdraft', { empty: true });
    const { svc, set } = clocked('2027-01-01T06:00:00Z');
    await buy(svc, org, 'starter', 3);
    const first = await seedCall(org, { seconds: 60 }); // the first charged call brings 15 trial minutes
    await svc.settle(org.orgId, first, { source: 'bot', seconds: 60 });
    const big = await seedCall(org, { seconds: 517 * 60 }); // 15 trial + 499 cycle minutes left: 3 over
    await svc.settle(org.orgId, big, { source: 'bot', seconds: 517 * 60 });
    expect((await svc.summary(org.orgId)).minutesLeft).toBe(-3);
    set('2027-01-31T08:00:00Z'); // cycle 2, the trial minutes are gone
    const s = await svc.summary(org.orgId);
    expect(s.membership).toMatchObject({ cycle: 2 });
    expect(s.minutesLeft).toBe(497);
    set('2027-03-02T08:00:00Z'); // cycle 3: the debt was taken once, not again
    expect((await svc.summary(org.orgId)).minutesLeft).toBe(500);
  });

  it('is carried once when grants for one company run at the same time', async () => {
    const org = await setupOrg('overdraft-race', { empty: true });
    const old = randomUUID();
    await superSql(sql`insert into credit_entitlements (id, organization_id, source, priority, milli_granted, valid_from, valid_until, ref, catalog_version)
      values (${old}, ${org.orgId}, 'cycle', 10, 1000, '2027-01-01', '2027-02-01', ${'old-' + old}, 'test')`);
    await superSql(sql`insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, source) values (${org.orgId}, 'grant', ${old}, 1000, 'cycle'), (${org.orgId}, 'adjustment', ${old}, -4000, 'test')`);
    // The first grant holds its transaction open, so the second starts while its debt move is uncommitted.
    const mk = (ref: string, hold = false) =>
      withTenantContext(db.db, { organizationId: org.orgId, userId: org.owner.userId }, async (tx) => {
        const id = await grant(tx, { organizationId: org.orgId, source: 'goodwill', priority: 5, milli: 10_000, validFrom: new Date('2027-02-02T00:00:00Z'), validUntil: null, ref, catalogVersion: 'test' });
        if (hold) await tx.execute(sql`select pg_sleep(0.6)`);
        return id;
      });
    const first = mk('race-a-' + old, true);
    await new Promise((r) => setTimeout(r, 200));
    await Promise.all([first, mk('race-b-' + old)]);
    const left = await superSql<{ s: string }>(sql`select sum(milli_credits)::text as s from credit_ledger where entitlement_id = ${old}`);
    expect(Number(left[0]!.s)).toBe(0); // the debt moved off the old lot once, not twice (twice leaves it over-credited)
  });
});

describe('selling', () => {
  const order = { kind: 'membership', planId: 'starter', months: 1, acceptTerms: true, buyerState: 'Telangana' } as const;

  it('is closed in production until the seller GSTIN is set', async () => {
    const org = await setupOrg('selling', { empty: true });
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    const closed = clocked('2027-01-01T06:00:00Z', { env: { ...PROD, INVOICE_SELLER_GSTIN: '' } }).svc;
    await expect(closed.checkout(actor, order)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('not on sale') });
    expect((await closed.summary(org.orgId)).selling).toEqual({ open: false, contactEmail: 'support@example.test' });
    expect((await clocked('2027-01-01T06:00:00Z', { env: { ...PROD, INVOICE_SELLER_GSTIN: 'bad' } }).svc.summary(org.orgId)).selling.open).toBe(false);
    const open = clocked('2027-01-01T06:00:00Z', { env: PROD }).svc;
    expect((await open.summary(org.orgId)).selling.open).toBe(true);
    expect((await open.checkout(actor, order)).orderId).toBeTruthy();
    // Outside production it is open without a GSTIN (invoices say "GSTIN pending").
    expect((await clocked('2027-01-01T06:00:00Z').svc.summary(org.orgId)).selling.open).toBe(true);
  });

  it('refuses a payment when the GSTIN went missing before it arrived', async () => {
    const org = await setupOrg('selling-late', { empty: true });
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    const o = await clocked('2027-01-01T06:00:00Z', { env: PROD }).svc.checkout(actor, order);
    await expect(
      clocked('2027-01-01T06:00:00Z', { env: { ...PROD, INVOICE_SELLER_GSTIN: '' } }).svc.fulfil({ organizationId: org.orgId, orderId: o.orderId, paymentRef: `p-${randomUUID()}`, byUserId: null }),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('the invoice', () => {
  it('asks for the state on every kind of order and splits the GST by it', async () => {
    const org = await setupOrg('invoice-state', { empty: true });
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    const { svc, mail } = clocked('2027-01-01T06:00:00Z');
    const base = { kind: 'membership', planId: 'growth', months: 1, acceptTerms: true } as const;
    await expect(svc.checkout(actor, base)).rejects.toMatchObject({ status: 422, message: expect.stringContaining('Pick your state') });
    await expect(svc.checkout(actor, { ...base, buyerState: 'Atlantis' })).rejects.toMatchObject({ status: 422 });
    await expect(svc.checkout(actor, { ...base, buyerGstin: '29ABCDE1234F1Z5', buyerState: 'Telangana' })).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('registered in Karnataka'),
    });
    await expect(svc.checkout(actor, { ...base, buyerGstin: '99ABCDE1234F1Z5' })).rejects.toMatchObject({ status: 422 });
    await expect(svc.checkout(actor, { kind: 'upgrade', planId: 'growth', acceptTerms: true })).rejects.toMatchObject({ status: 422 });
    await expect(svc.checkout(actor, { kind: 'extra', minutes: 500, acceptTerms: true })).rejects.toMatchObject({ status: 422 });

    const pay = async (input: Parameters<CreditsService['checkout']>[1]) => {
      const o = await svc.checkout(actor, input);
      return svc.fulfil({ organizationId: org.orgId, orderId: o.orderId, paymentRef: `p-${randomUUID()}`, byUserId: null });
    };
    const same = await pay({ ...base, buyerState: 'telangana' });
    expect(same).toMatchObject({ split: 'cgst_sgst', cgstInr: 648, sgstInr: 648, igstInr: 0, gstInr: 1296, placeOfSupply: 'Telangana', sellerState: 'Telangana', gstRatePercent: 18 });
    // The state comes from the GSTIN when there is one.
    const other = await pay({ kind: 'extra', minutes: 300, acceptTerms: true, buyerGstin: '29ABCDE1234F1Z5' });
    expect(other).toMatchObject({ split: 'igst', igstInr: 216, cgstInr: 0, sgstInr: 0, placeOfSupply: 'Karnataka', buyerGstin: '29ABCDE1234F1Z5' });
    // The seller's state follows the GSTIN, not the separate state setting.
    const ka = clocked('2027-01-01T06:00:00Z', { env: { INVOICE_SELLER_GSTIN: '29ABCDE1234F1Z5' } }).svc;
    const o = await ka.checkout(actor, { ...base, buyerState: 'Karnataka' });
    expect(await ka.fulfil({ organizationId: org.orgId, orderId: o.orderId, paymentRef: `p-${randomUUID()}`, byUserId: null })).toMatchObject({ split: 'cgst_sgst', sellerState: 'Karnataka' });
    // The buyer is emailed a link to the printable invoice, once.
    const sent = mail.filter((m) => m.to === org.owner.email && m.subject === `Your HRVoice invoice ${same.number}`);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain(`/settings/billing/invoices/${same.id}`);
    const again = await svc.invoice(org.orgId, same.id);
    expect(again.number).toBe(same.number);
  });
});

describe('unpaid orders', () => {
  const growth = { kind: 'membership', planId: 'growth', months: 1, acceptTerms: true, buyerState: 'Telangana' } as const;
  const status = async (orderId: string) =>
    (await superSql<{ status: string; paid_paise: string | null }>(sql`select status, paid_paise::text from billing_orders where id = ${orderId}`))[0]!;

  it('can be cancelled, are replaced by the same order again, and lapse after two weeks', async () => {
    const org = await setupOrg('orders-stale', { empty: true });
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    const { svc } = clocked('2027-01-01T06:00:00Z');
    const first = await svc.checkout(actor, growth);
    const second = await svc.checkout(actor, growth);
    expect((await status(first.orderId)).status).toBe('void');
    expect((await svc.summary(org.orgId)).orders.map((o) => o.id)).toEqual([second.orderId]);
    await svc.cancelOrder(actor, second.orderId);
    await svc.cancelOrder(actor, second.orderId);
    expect((await status(second.orderId)).status).toBe('void');
    await expect(svc.cancelOrder(actor, randomUUID())).rejects.toMatchObject({ status: 404 });
    const third = await svc.checkout(actor, growth);
    const sweepAt = new Date(Date.now() + 15 * 86_400_000);
    expect((await clocked(sweepAt.toISOString()).svc.sweep(sweepAt)).ordersExpired).toBeGreaterThanOrEqual(1);
    expect((await status(third.orderId)).status).toBe('void');
    await expect(svc.fulfil({ organizationId: org.orgId, orderId: third.orderId, paymentRef: 'late-1', byUserId: null })).rejects.toMatchObject({ status: 409 });
  });

  it('are paid for the right amount only, and a payment that arrives twice counts once', async () => {
    const org = await setupOrg('orders-amount', { empty: true });
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    const { svc } = clocked('2027-01-01T06:00:00Z');
    const o = await svc.checkout(actor, growth);
    const pay = (paidPaise?: number, paymentRef = 'gw-pay-1') => svc.fulfil({ organizationId: org.orgId, orderId: o.orderId, paymentRef, paidPaise, byUserId: null });
    await expect(pay(849_500)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Nothing was changed') });
    await expect(pay(849_700)).rejects.toMatchObject({ status: 409 });
    expect(await status(o.orderId)).toEqual({ status: 'awaiting_payment', paid_paise: null });
    expect((await svc.summary(org.orgId)).minutesLeft).toBe(0);
    const invoice = await pay(849_600);
    expect(await status(o.orderId)).toEqual({ status: 'paid', paid_paise: '849600' });
    expect((await pay(849_600)).number).toBe(invoice.number);
    expect((await svc.summary(org.orgId)).minutesLeft).toBe(2000);
    expect((await superSql(sql`select 1 from credit_invoices where order_id = ${o.orderId}`)).length).toBe(1);
    await expect(svc.cancelOrder(actor, o.orderId)).rejects.toMatchObject({ status: 409 });
    // A manual mark-paid with no amount records the order's total.
    const o2 = await svc.checkout(actor, { kind: 'extra', minutes: 250, acceptTerms: true, buyerState: 'Telangana' });
    await svc.fulfil({ organizationId: org.orgId, orderId: o2.orderId, paymentRef: 'manual-1', byUserId: null });
    expect((await status(o2.orderId)).paid_paise).toBe('118000');
  });

  it('extra minutes paid after the membership ended wait for an admin, with a plain message', async () => {
    const org = await setupOrg('orders-late-extra', { empty: true });
    const actor = { organizationId: org.orgId, userId: org.owner.userId };
    const { svc, set } = clocked('2027-01-01T06:00:00Z');
    await buy(svc, org, 'starter', 1);
    const o = await svc.checkout(actor, { kind: 'extra', minutes: 250, acceptTerms: true, buyerState: 'Telangana' });
    set('2027-03-01T06:00:00Z');
    await expect(svc.fulfil({ organizationId: org.orgId, orderId: o.orderId, paymentRef: 'late-extra', byUserId: null })).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('no running membership'),
    });
    expect((await status(o.orderId)).status).toBe('awaiting_payment');
    await svc.cancelOrder({ organizationId: org.orgId, userId: org.owner.userId }, o.orderId, 'admin');
    expect((await status(o.orderId)).status).toBe('void');
  });
});

describe('corrections by an admin', () => {
  it('shows the last ledger rows, reverses a mistaken goodwill and settles a call again', async () => {
    const org = await setupOrg('correction', { empty: true });
    const admin = await adminCookie();
    const post = (url: string, payload: object) => api.request({ method: 'POST', url, cookie: admin, payload });
    expect((await post('/admin/credits/goodwill', { organizationId: org.orgId, minutes: 500, reason: 'Entered by mistake' })).statusCode).toBe(204);
    expect(await balance(org.orgId)).toBe(500_000);
    expect((await post('/admin/credits/correction', { organizationId: org.orgId, minutes: 0, reason: 'nothing' })).statusCode).toBe(422);
    const res = await post('/admin/credits/correction', { organizationId: org.orgId, minutes: -500, reason: 'The 500 was a mistake' });
    expect(res.statusCode, res.body).toBe(204);
    expect(await balance(org.orgId)).toBe(0);
    // Taking back more than there is leaves a debt, as a call would.
    await post('/admin/credits/correction', { organizationId: org.orgId, minutes: -2, reason: 'Two too many' });
    expect(await balance(org.orgId)).toBe(-2_000);
    await post('/admin/credits/correction', { organizationId: org.orgId, minutes: 2, reason: 'Put back' });
    expect(await balance(org.orgId)).toBe(0);

    const rows = JSON.parse((await api.request({ method: 'GET', url: `/admin/credits/orgs/${org.orgId}/ledger?limit=3`, cookie: admin })).body).rows;
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ kind: 'grant', minutes: 2 });
    expect(rows[1]).toMatchObject({ kind: 'adjustment', minutes: -2, source: 'correction', note: 'Two too many' });
    expect((await api.request({ method: 'GET', url: `/admin/credits/orgs/${org.orgId}/ledger`, cookie: org.owner.cookie })).statusCode).toBe(404);
    const events = await superSql<{ event_type: string }>(sql`select event_type from audit_events where organization_id = ${org.orgId} and event_type = 'billing.correction'`);
    expect(events).toHaveLength(2);

    const vs = await seedCall(org, { seconds: 90 });
    const settle = () => post('/admin/credits/settle', { organizationId: org.orgId, voiceSessionId: vs });
    expect(JSON.parse((await settle()).body)).toEqual({ changed: true });
    expect(JSON.parse((await settle()).body)).toEqual({ changed: false });
    expect((await debits(vs))[0]!.n).toBeGreaterThanOrEqual(1);
  });
});

describe('the running-low and ended emails', () => {
  it('measure low against the plan cycle: a later goodwill does not move the line', async () => {
    const org = await setupOrg('low-base', { empty: true });
    const { svc, mail, low } = clocked('2027-01-01T06:00:00Z');
    await buy(svc, org, 'growth', 1); // 2,000 minutes
    await svc.goodwill('00000000-0000-0000-0000-000000000000', { organizationId: org.orgId, minutes: 10, reason: 'Sorry about the dropped call' });
    const cycle = (await superSql<{ id: string }>(sql`select id from credit_entitlements where organization_id = ${org.orgId} and source = 'cycle'`))[0]!.id;
    const use = (minutes: number) =>
      superSql(sql`insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, source) values (${org.orgId}, 'debit', ${cycle}, ${-minutes * 1000}, 'bot')`);
    const nudge = async () => {
      // A free call settling is what makes the check run after a call.
      const vs = await seedCall(org, { seconds: 5 });
      await svc.settle(org.orgId, vs, { source: 'bot', seconds: 5 });
    };
    const lows = () => mail.filter((m) => m.to === org.owner.email && m.subject === 'Your HRVoice minutes are running low');
    await use(1_609); // 401 left
    await nudge();
    expect(lows()).toHaveLength(0);
    await use(1); // 400 left: 20% of the 2,000 the plan gave
    await nudge();
    expect(lows()).toHaveLength(1);
    expect(low).toHaveLength(1);
    expect(low[0]).toMatchObject({ organizationId: org.orgId, minutesLeft: 400, threshold: 400 });
    await use(100);
    await nudge();
    expect(lows()).toHaveLength(1); // once for this batch of minutes
    expect(low).toHaveLength(2); // asked again; the event's once-key (the batch) is what keeps it to one
    expect(low[1]!.batchId).toBe(low[0]!.batchId);
  });

  it('say once when a membership that did not renew has ended', async () => {
    const org = await setupOrg('ended-mail', { empty: true });
    const { svc, mail, set } = clocked('2027-01-01T06:00:00Z');
    await buy(svc, org, 'starter', 1);
    const ended = () => mail.filter((m) => m.to === org.owner.email && /membership has ended/.test(m.subject));
    set('2027-01-30T06:00:00Z');
    await svc.sweep(new Date('2027-01-30T06:00:00Z'));
    expect(ended()).toHaveLength(0);
    set('2027-02-02T06:00:00Z');
    await svc.sweep(new Date('2027-02-02T06:00:00Z'));
    await svc.sweep(new Date('2027-02-02T09:00:00Z'));
    expect(ended()).toHaveLength(1);
    expect(ended()[0]!.subject).toBe('Your HRVoice Starter membership has ended');
    // Not for one that ended long ago, and not when a renewal follows.
    const renewed = await setupOrg('ended-renewed', { empty: true });
    const r = clocked('2027-01-01T06:00:00Z');
    await buy(r.svc, renewed, 'starter', 1);
    await buy(r.svc, renewed, 'starter', 1);
    r.set('2027-02-02T06:00:00Z');
    await r.svc.sweep(new Date('2027-02-02T06:00:00Z'));
    expect(r.mail.filter((m) => m.to === renewed.owner.email && /has ended/.test(m.subject))).toHaveLength(0);
  });
});

describe('free test calls', () => {
  /** A test call's session: browser or phone, with the times the carrier and the bot reported. */
  async function seedTest(org: Org, o: { channel?: 'phone' | 'browser'; status?: string; isTest?: boolean; startedAgoS?: number; endedAgoS?: number | null; duration?: number | null; max?: number }) {
    const s = randomUUID();
    await superSql(sql`insert into agent_sessions (id, organization_id, agent_id, agent_version_id, channel)
      values (${s}, ${org.orgId}, ${org.agentId}, ${org.versionId}, ${o.channel ?? 'browser'})`);
    await superSql(sql`
      insert into voice_sessions (organization_id, session_id, provider, engine, status, duration_seconds, is_test, started_at, ended_at, provision_snapshot)
      values (${org.orgId}, ${s}, 'own_loop', 'own_loop_google_voice', ${o.status ?? 'ended'}, ${o.duration ?? null}, ${o.isTest ?? true},
              now() - make_interval(secs => ${o.startedAgoS ?? 0}),
              ${o.endedAgoS === null || o.endedAgoS === undefined ? null : sql`now() - make_interval(secs => ${o.endedAgoS})`},
              ${JSON.stringify(o.max ? { maxCallSeconds: o.max } : {})}::jsonb)`);
  }
  const left = (org: Org, c: CreditsService = credits()) =>
    withTenantContext(db.db, { organizationId: org.orgId, userId: org.owner.userId }, (tx) => c.assertTestMinutesLeft(tx, org.orgId));

  it('count abandoned calls at their longest, so starting and leaving five times buys nothing', async () => {
    const org = await setupOrg('testcap-abandon', { empty: true });
    expect(await left(org)).toBe(600);
    for (let i = 0; i < 5; i++) await seedTest(org, { status: 'active', max: 120, startedAgoS: 10 });
    await expect(left(org)).rejects.toThrow(/free practice minutes are used/);
  });

  it('count a practice call that never connected as nothing once a minute has passed', async () => {
    const org = await setupOrg('testcap-never', { empty: true });
    await seedTest(org, { status: 'pending', max: 120, startedAgoS: 10 }); // just asked for: held at its longest
    expect(await left(org)).toBe(480);
    await seedTest(org, { status: 'pending', max: 120, startedAgoS: 300 }); // the stream never came: uses nothing
    expect(await left(org)).toBe(480);
  });

  it('count a call ended by force at the time it ran, and phone test calls with browser ones', async () => {
    const org = await setupOrg('testcap-wall', { empty: true });
    await seedTest(org, { startedAgoS: 400, endedAgoS: 100 }); // 300 s on the clock, nothing reported
    await seedTest(org, { channel: 'phone', startedAgoS: 300, endedAgoS: 100, duration: 200 }); // a test call to a phone
    await seedTest(org, { channel: 'phone', isTest: false, status: 'ended', duration: 500 }); // a real call: not a test
    expect(await left(org)).toBe(100);
    await seedTest(org, { startedAgoS: 5000, endedAgoS: 10, max: 60 }); // left open for hours: its own 60 s maximum at most
    expect(await left(org)).toBe(40);
  });

  it('still apply when minutes are not enforced', async () => {
    const org = await setupOrg('testcap-open', { empty: true });
    await seedTest(org, { duration: 600 });
    const off = createCreditsService({ database: db, env: { ...ENV, CREDITS_ENFORCED: false } });
    await expect(left(org, off)).rejects.toThrow(/free practice minutes are used/);
  });
});

describe('calls about any subject', () => {
  it('are charged by the same rules as hiring and reception', async () => {
    const org = await setupOrg('general-rating');
    const vs = await seedCall(org, { seconds: 100 });
    await superSql(sql`update voice_sessions set provision_snapshot = '{"kind":"assistant"}'::jsonb where id = ${vs}`);
    await credits().settle(org.orgId, vs, { source: 'bot', seconds: 100 });
    expect(await debits(vs)).toEqual([{ n: 1, milli: -milli(100) }]);
    expect((await ledger(org.orgId)).find((r) => r.voice_session_id === vs)?.product).toBe('general');
    expect(meterCall({ id: 'x', isTest: false, channel: 'phone', isSample: false, kind: 'assistant', status: 'ended', failureReason: 'voicemail', seconds: 100 })).toMatchObject({ product: 'general', outcome: 'voicemail' });
    expect((await credits().summary(org.orgId)).calls.find((c) => c.voiceSessionId === vs)?.kind).toBe('other');
  });
});

describe('what a call costs us', () => {
  const rows = [
    { key: 'usd_inr', rateInr: 92.3, currency: 'INR', supplierRate: null },
    { key: 'exotel_minute', rateInr: 0.75, currency: 'INR', supplierRate: null },
    { key: 'plivo_minute', rateInr: 0.38, currency: 'INR', supplierRate: null },
    { key: 'ring_pulses', rateInr: 0, currency: 'INR', supplierRate: null },
    { key: 'deepgram_stt', rateInr: 0, currency: 'USD', supplierRate: 0.0058 },
    { key: 'gemini_input', rateInr: 0, currency: 'USD', supplierRate: 1.5 },
    { key: 'gemini_output', rateInr: 0, currency: 'USD', supplierRate: 9 },
    { key: 'gemini_cached', rateInr: 0, currency: 'USD', supplierRate: 0.15 },
    { key: 'gemini_flash_lite_input', rateInr: 0, currency: 'USD', supplierRate: 0.3 },
    { key: 'gemini_flash_lite_output', rateInr: 0, currency: 'USD', supplierRate: 2.5 },
    { key: 'gemini_flash_lite_cached', rateInr: 0, currency: 'USD', supplierRate: 0.03 },
    { key: 'gemini_flash_tts', rateInr: 0, currency: 'USD', supplierRate: 0.016667 },
  ];
  const rates: Rates = effectiveRates(rows);
  const base = { engine: 'own_loop_google_voice' as const, callSeconds: 180 };

  it('keeps supplier prices in dollars and converts them with the one rupee rate', () => {
    expect(rates['deepgram_stt']).toBeCloseTo(0.53534, 4);
    expect(rates['gemini_input']).toBeCloseTo(138.45, 4);
    expect(effectiveRates(rows.map((r) => (r.key === 'usd_inr' ? { ...r, rateInr: 100 } : r)))['gemini_input']).toBe(150);
    expect(() => effectiveRates(rows.filter((r) => r.key !== 'usd_inr'))).toThrow(/usd_inr/);
  });

  it('bills Plivo in 30-second pulses and Exotel by the started minute', () => {
    expect(priceCall({ ...base, callSeconds: 40, carrier: 'plivo' }, rates).telephony).toBe(0.38);
    expect(priceCall({ ...base, callSeconds: 30, carrier: 'plivo' }, rates).telephony).toBe(0.19);
    expect(priceCall({ ...base, callSeconds: 31, carrier: 'plivo' }, rates).telephony).toBe(0.38);
    expect(priceCall({ ...base, callSeconds: 40 }, rates).telephony).toBe(0.75);
    // The carrier's own figure for the call always wins.
    expect(priceCall({ ...base, carrier: 'plivo', telephonyBilledInr: 0.5 }, rates).telephony).toBe(0.5);
  });

  it('prices ringing at the number of pulses set (none until the carrier says it bills ringing)', () => {
    expect(priceCall({ ...base, callSeconds: 0, carrier: 'plivo' }, rates).telephony).toBe(0);
    expect(priceCall({ ...base, callSeconds: 0, carrier: 'plivo' }, { ...rates, ring_pulses: 1 }).telephony).toBe(0.19);
  });

  it('prices each model at its own rate and cached tokens at the cached rate', () => {
    const tokens = { llmInputTokens: 7070, llmOutputTokens: 96 };
    expect(priceCall({ ...base, ...tokens }, rates).llm).toBeCloseTo(1.0 * 1.0 * ((7070 * 1.5 + 96 * 9) / 1e6) * 92.3, 3);
    expect(priceCall({ ...base, ...tokens, llmModel: 'gemini-3.5-flash-lite' }, rates).llm).toBe(0.2179);
    // The 80% cached case in the cost study: 0.0038334 dollars.
    expect(priceCall({ ...base, ...tokens, llmCachedInputTokens: 5656 }, rates).llm).toBe(0.3538);
    // A model with no rates of its own is priced as the default (dearer) one.
    expect(priceCall({ ...base, ...tokens, llmModel: 'something-new' }, rates).llm).toBe(priceCall({ ...base, ...tokens }, rates).llm);
  });

  it('is what the cost ledger now records, with the carrier and model, and a pinned rate card', async () => {
    const org = await setupOrg('cost-ledger');
    const vs = await seedCall(org, { seconds: 40 });
    await superSql(sql`update voice_sessions set provision_snapshot = '{"phoneProvider":"plivo","llmModel":"gemini-3.5-flash-lite","ttsModel":"gemini_flash","kind":"assistant"}'::jsonb where id = ${vs}`);
    await api.built.app.get(COST_SERVICE).recordCallCost(org.orgId, vs, {
      usage: { sttSeconds: 120, llmInputTokens: 7070, llmOutputTokens: 96, llmCachedInputTokens: 0, ttsCharacters: 450 },
    });
    const [row] = await superSql<Record<string, string | null>>(sql`
      select use_case, carrier, llm_model, telephony_cost::text, llm_cost::text, stt_cost::text, tts_cost::text, rate_card::jsonb->>'usd_inr' as usd
      from call_cost_ledger where voice_session_id = ${vs}`);
    expect(row).toMatchObject({ use_case: 'general', carrier: 'plivo', llm_model: 'gemini-3.5-flash-lite', usd: '92.3' });
    expect(Number(row!['telephony_cost'])).toBe(0.38);
    expect(Number(row!['llm_cost'])).toBe(0.2179);
    expect(Number(row!['stt_cost'])).toBe(1.0707);
    expect(Number(row!['tts_cost'])).toBeCloseTo(0.6923, 3);
  });

  it('has the corrected prices in the price list, in the supplier’s own currency', async () => {
    const list = await superSql<{ key: string; currency: string; supplier_rate: string | null; rate_inr: string }>(sql`
      select key, currency, supplier_rate::text, rate_inr::text from cost_services`);
    const by = Object.fromEntries(list.map((r) => [r.key, r]));
    expect(by['usd_inr']).toMatchObject({ currency: 'INR', rate_inr: '92.300000' });
    expect(by['gemini_input']).toMatchObject({ currency: 'USD', supplier_rate: '1.500000' });
    expect(by['gemini_output']).toMatchObject({ currency: 'USD', supplier_rate: '9.000000' });
    expect(by['gemini_cached']).toMatchObject({ currency: 'USD', supplier_rate: '0.150000' });
    expect(by['plivo_minute']).toMatchObject({ currency: 'INR', rate_inr: '0.380000' });
    expect(by['sarvam_tts']).toMatchObject({ rate_inr: '3.000000' });
    expect(by['elevenlabs_tts']).toMatchObject({ currency: 'USD', supplier_rate: '0.040000' });
    // Prices already sold are not touched: the catalog is where customers' prices live.
    expect(currentCatalog().version).toBe('2026-12-15.memberships');
  });
});

describe('practice calls', () => {
  /** A browser practice call that has ended after `seconds`. */
  const practice = (org: Org, seconds: number, over: { phone?: boolean; premium?: boolean } = {}) =>
    seedCall(org, { channel: 'browser', isTest: true, seconds }).then(async (vs) => {
      if (over.phone || over.premium) {
        await superSql(sql`update voice_sessions set provision_snapshot = ${JSON.stringify({
          ...(over.phone ? { phoneProvider: 'plivo' } : {}),
          ...(over.premium ? { premium: true } : {}),
        })}::jsonb where id = ${vs}`);
      }
      return vs;
    });
  const charged = async (vs: string) => (await debits(vs))[0]!.milli * -1 || 0;
  const freeOf = async (vs: string) => (await superSql<{ f: number | null }>(sql`select free_seconds as f from voice_sessions where id = ${vs}`))[0]!.f;
  const settle = (org: Org, vs: string, seconds: number) => credits().settle(org.orgId, vs, { source: 'bot', seconds });
  const practiceLeft = (org: Org) =>
    withTenantContext(db.db, { organizationId: org.orgId, userId: org.owner.userId }, (tx) => credits().practiceLeft(tx, org.orgId));

  it('uses no minutes inside the first 10, and says so on the row', async () => {
    const org = await setupOrg('practice-free', { empty: true });
    const vs = await practice(org, 120);
    await settle(org, vs, 120);
    expect(await charged(vs)).toBe(0);
    expect(await freeOf(vs)).toBe(120);
    expect((await ledger(org.orgId)).find((r) => r.voice_session_id === vs)?.source).toBe('practice:free:free_practice');
    expect((await practiceLeft(org)).freeSeconds).toBe(480);
    const summary = await credits().summary(org.orgId);
    expect(summary.calls.find((c) => c.voiceSessionId === vs)).toMatchObject({ practice: true, free: 'free_practice', minutesUsed: 0 });
  });

  it('charges only what runs past the 600th free second', async () => {
    const org = await setupOrg('practice-boundary', { empty: true });
    const used = await practice(org, 590);
    await settle(org, used, 590);
    const vs = await practice(org, 60);
    await settle(org, vs, 60);
    expect(await freeOf(vs)).toBe(10);
    expect(await charged(vs)).toBe(milli(50)); // 833
    expect(milli(50)).toBe(833);
    const next = await practice(org, 61);
    await settle(org, next, 61);
    expect(await freeOf(next)).toBe(0);
    expect(await charged(next)).toBe(1017);
  });

  it('gives the free time out once even when two practice calls end together', async () => {
    const org = await setupOrg('practice-parallel', { empty: true });
    const a = await practice(org, 400);
    const b = await practice(org, 400);
    await Promise.all([settle(org, a, 400), settle(org, b, 400)]);
    const free = [(await freeOf(a))!, (await freeOf(b))!];
    expect(free.reduce((x, y) => x + y, 0)).toBe(600);
    expect(Math.max(...free)).toBe(400);
    expect((await charged(a)) + (await charged(b))).toBe(milli(200));
    // Settling again changes nothing.
    await settle(org, a, 400);
    expect((await charged(a)) + (await charged(b))).toBe(milli(200));
  });

  it('charges a practice call to a phone from its first second, and a short one nothing', async () => {
    const org = await setupOrg('practice-phone', { empty: true });
    const vs = await practice(org, 61, { phone: true });
    await settle(org, vs, 61);
    expect(await charged(vs)).toBe(1017);
    expect(await freeOf(vs)).toBeNull();
    const short = await practice(org, 8);
    await settle(org, short, 8);
    expect(await charged(short)).toBe(0);
    expect(await freeOf(short)).toBeNull(); // too short to use any of the free time
  });

  it('charges a premium voice one and a half times past the free time', async () => {
    const org = await setupOrg('practice-premium', { empty: true });
    await settle(org, await practice(org, 600), 600);
    const vs = await practice(org, 60, { premium: true });
    await settle(org, vs, 60);
    expect(await charged(vs)).toBe(1500);
  });

  it('starts while there is free time or minutes, and is refused with neither', async () => {
    const poor = await setupOrg('practice-refused', { empty: true });
    expect(await practiceLeft(poor)).toEqual({ freeSeconds: 600, paidSeconds: 0 });
    await settle(poor, await practice(poor, 600), 600);
    expect(await practiceLeft(poor)).toEqual({ freeSeconds: 0, paidSeconds: 0 });
    await expect(
      withTenantContext(db.db, { organizationId: poor.orgId, userId: poor.owner.userId }, (tx) => credits().assertTestMinutesLeft(tx, poor.orgId)),
    ).rejects.toThrow('Your free practice minutes are used. Add minutes to keep practising.');

    // With minutes the same workspace carries on, and the call may run as long as they last.
    const funded = await setupOrg('practice-funded');
    await settle(funded, await practice(funded, 600), 600);
    const left = await practiceLeft(funded);
    expect(left.freeSeconds).toBe(0);
    expect(left.paidSeconds).toBeGreaterThan(600);
  });

  it('holds minutes for a live practice call only past the free time, and a real call for the assistant\'s own length', async () => {
    const org = await setupOrg('practice-held', { empty: true });
    await superSql(sql`insert into credit_entitlements (organization_id, source, priority, milli_granted, valid_from, valid_until, ref, catalog_version)
                       values (${org.orgId}, 'extra', 3, 10000, now() - interval '1 day', now() + interval '1 day', ${'held-' + org.orgId}, 'test')`);
    await superSql(sql`insert into credit_ledger (organization_id, kind, entitlement_id, milli_credits, source)
                       select ${org.orgId}, 'grant', id, 10000, 'extra' from credit_entitlements where ref = ${'held-' + org.orgId}`);
    const summary = async () => (await credits().summary(org.orgId)).heldMinutes;
    expect(await summary()).toBe(0);
    // A live practice call of up to 480 s with all 600 free seconds left holds nothing.
    const live = await practice(org, 0);
    await superSql(sql`update voice_sessions set status = 'active', provision_snapshot = '{"maxCallSeconds":480}'::jsonb where id = ${live}`);
    expect(await summary()).toBe(0);
    // Once 300 of the free seconds are gone, the same call can run 180 s into paid time.
    await settle(org, await practice(org, 420), 420);
    expect(await summary()).toBe(5); // 300 s = 5 minutes
    // A real call holds its own length, not the workspace's.
    const real = await seedCall(org, { status: 'active' });
    await superSql(sql`update voice_sessions set provision_snapshot = '{"maxCallSeconds":180}'::jsonb where id = ${real}`);
    await superSql(sql`update voice_sessions set status = 'ended', duration_seconds = 1 where id = ${live}`);
    expect(await summary()).toBe(3);
  });
});
