/**
 * GET /jobs/:id/readiness and its enforcement when real calls start, through the real app:
 * real guards, real RLS. The dashboard route and the /v1 route both refuse a real call while
 * the calling number is not connected, with the existing 409 text; an Active job whose number is
 * connected keeps calling; a member without candidates.read learns nothing about people.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  acceptInvitation,
  createOrganization,
  inviteAndCaptureToken,
  registerUser,
  startApi,
  type ApiHarness,
  type TestActor,
} from './setup/api-harness.js';
import { createStubVoiceSessionAdapter } from '../src/providers/elevenlabs/adapter.js';
import { NO_CALLING_NUMBER } from '../src/hiring/readiness/steps/calling-number.js';
import { VOICE_SESSION_SERVICE } from '../src/tokens.more.js';

const VOICE_ENV: Record<string, string> = {
  ELEVENLABS_ENABLED: 'true',
  ELEVENLABS_API_KEY: 'test-key',
  ELEVENLABS_WEBHOOK_SECRET: 'test-webhook-secret-32-chars-xxxxx',
};

interface Org {
  api: ApiHarness;
  owner: TestActor;
  agentId: string;
  jobId: string;
  key: string;
}

interface Readiness {
  steps: { id: string; title: string; done: boolean; blocks: string | null; detail?: string; action?: { label: string; href: string } }[];
  nextAction: { label: string; href: string } | null;
  canTestCall: boolean;
  canCallForReal: boolean;
}

const get = async (o: Org, who: TestActor = o.owner, jobId = o.jobId) => {
  const res = await o.api.request({ method: 'GET', url: `/jobs/${jobId}/readiness`, cookie: who.cookie });
  return { res, body: res.statusCode === 200 ? (JSON.parse(res.body) as Readiness) : null };
};

async function setupOrg(api: ApiHarness, label: string, opts: { publish?: boolean } = {}): Promise<Org> {
  const owner = await registerUser(api, label);
  await createOrganization(api, owner, `${label} Co`);
  const agent = await api.request({
    method: 'POST',
    url: '/agents',
    cookie: owner.cookie,
    payload: { name: 'Screener', purpose: 'Screen', description: 'calls', agentType: 'hiring' },
  });
  const a = JSON.parse(agent.body) as { id: string; versionId: string };
  if (opts.publish !== false) {
    const pub = await api.request({
      method: 'POST',
      url: `/agents/${a.id}/versions/${a.versionId}/publish`,
      cookie: owner.cookie,
      payload: {},
    });
    expect([200, 201]).toContain(pub.statusCode);
  }
  const job = await api.request({
    method: 'POST',
    url: '/jobs',
    cookie: owner.cookie,
    payload: { title: 'Picker', agentId: a.id },
  });
  expect(job.statusCode, job.body).toBe(201);
  const minted = await api.request({
    method: 'POST',
    url: '/organization/api-keys',
    cookie: owner.cookie,
    payload: { name: 'ATS', mode: 'live', scopes: ['jobs', 'candidates', 'calls', 'results'] },
  });
  return {
    api,
    owner,
    agentId: a.id,
    jobId: (JSON.parse(job.body) as { id: string }).id,
    key: (JSON.parse(minted.body) as { key: string }).key,
  };
}

let phone = 100;
async function addPerson(o: Org, fullName = 'Asha Verma'): Promise<string> {
  const res = await o.api.request({
    method: 'POST',
    url: '/candidates',
    cookie: o.owner.cookie,
    payload: { jobId: o.jobId, fullName, countryCode: '+91', phone: `98765${String(++phone).padStart(5, '0')}` },
  });
  expect(res.statusCode, res.body).toBe(201);
  return (JSON.parse(res.body) as { id: string }).id;
}

const outbound = (o: Org, candidateId: string, who: TestActor = o.owner) =>
  o.api.request({
    method: 'POST',
    url: `/jobs/${o.jobId}/candidates/${candidateId}/outbound-call`,
    cookie: who.cookie,
    payload: {},
  });

const v1Call = (o: Org, candidateId: string) =>
  o.api.request({
    method: 'POST',
    url: `/v1/jobs/${o.jobId}/candidates/${candidateId}/calls`,
    headers: { authorization: `Bearer ${o.key}` },
  });

async function join(o: Org, roleKey: string): Promise<TestActor> {
  const member = await registerUser(o.api, `ready-${roleKey}`);
  const token = await inviteAndCaptureToken(o.api, o.owner, member.email, roleKey);
  expect([200, 201]).toContain((await acceptInvitation(o.api, member, token)).statusCode);
  return member;
}

let connected: ApiHarness;
let disconnected: ApiHarness;
let ownLoop: ApiHarness;
let on: Org;
let off: Org;

beforeAll(async () => {
  connected = await startApi(VOICE_ENV, createStubVoiceSessionAdapter());
  disconnected = await startApi(VOICE_ENV, { ...createStubVoiceSessionAdapter(), isOutboundConfigured: () => false });
  ownLoop = await startApi({ ...VOICE_ENV, VOICE_OWN_LOOP_ENABLED: 'true' }, createStubVoiceSessionAdapter());
  on = await setupOrg(connected, 'ready-on');
  off = await setupOrg(disconnected, 'ready-off');
}, 180_000);

afterAll(async () => {
  await Promise.all([connected?.close(), disconnected?.close(), ownLoop?.close()]);
});

describe('GET /jobs/:id/readiness', () => {
  it('returns ordered steps, nextAction and the two gates', async () => {
    const { res, body } = await get(on);
    expect(res.statusCode, res.body).toBe(200);
    expect(body?.steps.map((s) => s.id)).toEqual(['description', 'call-setup', 'people', 'calling-number']);
    expect(body?.steps.map((s) => s.blocks)).toEqual(['test', 'test', null, 'phone']);
    for (const s of body?.steps ?? []) {
      expect(Object.keys(s).sort()).toEqual(expect.arrayContaining(['blocks', 'done', 'id', 'title']));
    }
    // A new job has no description and nobody on it; the agent is published; the number is connected.
    expect(body?.steps.map((s) => s.done)).toEqual([false, true, false, true]);
    expect(body?.steps[0]?.action).toEqual({ label: 'Add the job description', href: '/jobs/{job}/setup' });
    expect(body?.nextAction).toEqual({ label: 'Add the job description', href: '/jobs/{job}/setup' });
    expect(body).toMatchObject({ canTestCall: false, canCallForReal: false });
  });

  it('a saved description opens test calls, and Add people is next; a person finishes the list', async () => {
    const saved = await on.api.request({
      method: 'POST',
      url: `/jobs/${on.jobId}/jd/text`,
      cookie: on.owner.cookie,
      payload: { text: 'Pick and pack orders on the night shift in our Pune warehouse.' },
    });
    expect(saved.statusCode, saved.body).toBe(201);
    const before = (await get(on)).body;
    expect(before).toMatchObject({ canTestCall: true, canCallForReal: true });
    expect(before?.nextAction).toEqual({ label: 'Add people', href: '/jobs/{job}/people' });

    await addPerson(on);
    const after = (await get(on)).body;
    expect(after?.steps.find((s) => s.id === 'people')).toMatchObject({ done: true, detail: '1 person added.' });
    expect(after?.nextAction).toBeNull();
  });

  it('an unpublished call setup blocks test calls', async () => {
    const draft = await setupOrg(connected, 'ready-draft', { publish: false });
    const { body } = await get(draft);
    expect(body?.steps.find((s) => s.id === 'call-setup')).toMatchObject({ done: false, blocks: 'test' });
    expect(body?.canTestCall).toBe(false);
  });

  it('without a connected number: test calls stay open, real calls are blocked, and the status is untouched', async () => {
    await off.api.request({
      method: 'POST',
      url: `/jobs/${off.jobId}/jd/text`,
      cookie: off.owner.cookie,
      payload: { text: 'Pick and pack orders on the night shift in our Pune warehouse.' },
    });
    await off.api.request({ method: 'PATCH', url: `/jobs/${off.jobId}`, cookie: off.owner.cookie, payload: { status: 'open' } });
    const { body } = await get(off);
    expect(body?.steps.find((s) => s.id === 'calling-number')).toMatchObject({ done: false, blocks: 'phone' });
    expect(body).toMatchObject({ canTestCall: true, canCallForReal: false });
    const job = await off.api.request({ method: 'GET', url: `/jobs/${off.jobId}`, cookie: off.owner.cookie });
    expect(JSON.parse(job.body).status).toBe('open');
  });

  it("404s for another company's job and 401s with no session", async () => {
    const foreign = await get(off, off.owner, on.jobId);
    expect(foreign.res.statusCode).toBe(404);
    const anon = await on.api.request({ method: 'GET', url: `/jobs/${on.jobId}/readiness` });
    expect(anon.statusCode).toBe(401);
  });
});

describe('GET /jobs carries the next step of each job', () => {
  type Listed = { id: string; title: string; status: string; setupNext: { label: string; href: string } | null };
  const list = async (o: Org, who: TestActor = o.owner) => {
    const res = await o.api.request({ method: 'GET', url: '/jobs', cookie: who.cookie });
    expect(res.statusCode, res.body).toBe(200);
    return (JSON.parse(res.body) as { jobs: Listed[] }).jobs;
  };
  const newJob = async (o: Org, title: string, extra: object = {}) => {
    const res = await o.api.request({ method: 'POST', url: '/jobs', cookie: o.owner.cookie, payload: { title, ...extra } });
    expect(res.statusCode, res.body).toBe(201);
    return (JSON.parse(res.body) as { id: string }).id;
  };
  const describeJob = (o: Org, id: string) =>
    o.api.request({
      method: 'POST',
      url: `/jobs/${id}/jd/text`,
      cookie: o.owner.cookie,
      payload: { text: 'Pick and pack orders on the night shift in our Pune warehouse.' },
    });

  it('names the first unfinished step that stops a test call, as the job page does', async () => {
    const o = await setupOrg(connected, 'ready-list');
    const draftAgent = await o.api.request({
      method: 'POST',
      url: '/agents',
      cookie: o.owner.cookie,
      payload: { name: 'Unpublished', purpose: 'Screen', description: 'calls', agentType: 'hiring' },
    });
    const described = await newJob(o, 'Described', { agentId: o.agentId });
    expect((await describeJob(o, described)).statusCode).toBe(201);
    const unpublished = await newJob(o, 'Unpublished setup', { agentId: (JSON.parse(draftAgent.body) as { id: string }).id });
    expect((await describeJob(o, unpublished)).statusCode).toBe(201);
    const closed = await newJob(o, 'Closed one');
    await o.api.request({ method: 'PATCH', url: `/jobs/${closed}`, cookie: o.owner.cookie, payload: { status: 'closed' } });

    const jobs = Object.fromEntries((await list(o)).map((j) => [j.title, j]));
    expect(jobs['Picker']?.setupNext).toEqual({ label: 'Add the job description', href: '/jobs/{job}/setup' });
    expect(jobs['Described']?.setupNext).toBeNull();
    expect(jobs['Unpublished setup']?.setupNext).toEqual({ label: 'Finish setting up the call', href: '/jobs/{job}/setup' });
    expect(jobs['Closed one']?.setupNext).toBeNull();
    // The same answer as each job's own readiness.
    for (const j of Object.values(jobs).filter((x) => x.status !== 'closed')) {
      const own = (await get(o, o.owner, j.id)).body;
      const gap = own?.steps.find((s) => !s.done && s.blocks === 'test' && s.action)?.action ?? null;
      expect(j.setupNext, j.title).toEqual(gap);
    }
  });

  it('is the same for a viewer who cannot read people, and leaks no names', async () => {
    const o = await setupOrg(connected, 'ready-list-viewer');
    const viewer = await join(o, 'viewer');
    await addPerson(o, 'Secret Name');
    const text = JSON.stringify(await list(o, viewer));
    expect(text).not.toContain('Secret Name');
    expect((await list(o, viewer))[0]?.setupNext).toEqual({ label: 'Add the job description', href: '/jobs/{job}/setup' });
  });
});

describe('the viewer context', () => {
  it('a member without candidates.read sees no people step and no names', async () => {
    const manager = await join(on, 'knowledge_manager');
    const { res, body } = await get(on, manager);
    expect(res.statusCode, res.body).toBe(200);
    expect(body?.steps.map((s) => s.id)).toEqual(['description', 'call-setup']);
    expect(res.body).not.toContain('Asha');
    expect(res.body).not.toContain('98765');
  });

  it('a viewer who cannot place or test calls does not see the calling number, but the gate still counts it', async () => {
    const viewer = await join(off, 'viewer');
    const { body } = await get(off, viewer);
    expect(body?.steps.map((s) => s.id)).not.toContain('calling-number');
    expect(body?.canCallForReal).toBe(false);
  });

  it('a recruiter sees every step', async () => {
    const recruiter = await join(on, 'recruiter');
    const { body } = await get(on, recruiter);
    expect(body?.steps.map((s) => s.id)).toEqual(['description', 'call-setup', 'people', 'calling-number']);
  });
});

describe('starting real calls', () => {
  it('dashboard: 409 with the existing message while the number is not connected', async () => {
    const person = await addPerson(off);
    const res = await outbound(off, person);
    expect(res.statusCode, res.body).toBe(409);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'conflict', message: NO_CALLING_NUMBER });
  });

  it('/v1: 409 at once, not a queued call that fails later', async () => {
    const person = await addPerson(off);
    const res = await v1Call(off, person);
    expect(res.statusCode, res.body).toBe(409);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'conflict', message: NO_CALLING_NUMBER });
  });

  it('an Active job with a connected number keeps calling: dashboard and /v1', async () => {
    await on.api.request({ method: 'PATCH', url: `/jobs/${on.jobId}`, cookie: on.owner.cookie, payload: { status: 'open' } });
    const a = await addPerson(on);
    const dash = await outbound(on, a);
    expect(dash.statusCode, dash.body).toBe(201);
    const b = await addPerson(on);
    const api = await v1Call(on, b);
    expect(api.statusCode, api.body).toBe(202);
  });

  it('an Active job with NO description and a connected number still calls (no regression for live customers)', async () => {
    const legacy = await setupOrg(connected, 'ready-legacy');
    await legacy.api.request({ method: 'PATCH', url: `/jobs/${legacy.jobId}`, cookie: legacy.owner.cookie, payload: { status: 'open' } });
    expect((await get(legacy)).body?.steps[0]).toMatchObject({ id: 'description', done: false });
    const res = await outbound(legacy, await addPerson(legacy));
    expect(res.statusCode, res.body).toBe(201);
  });
});

describe('one line check for the engine a job runs on', () => {
  it('the own loop dials through the phone line, not the voice provider number', () => {
    const voice = ownLoop.built.app.get(VOICE_SESSION_SERVICE);
    // The provider adapter says connected; no phone line is configured here.
    expect(voice.isLineConnected('elevenlabs_agent')).toBe(true);
    expect(voice.isLineConnected('own_loop_google_voice')).toBe(false);
    // With the own loop off, every job dials through the baseline.
    expect(connected.built.app.get(VOICE_SESSION_SERVICE).isLineConnected('own_loop_google_voice')).toBe(true);
    expect(disconnected.built.app.get(VOICE_SESSION_SERVICE).isLineConnected('own_loop_google_voice')).toBe(false);
  });
});
