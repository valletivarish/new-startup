import { HRVoiceError } from '@hrvoice/sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it, vi } from 'vitest';

import { call, register, scrub, tools } from '../src/tools.ts';

const JOB = '11111111-1111-4111-8111-111111111111';
const CAND = '22222222-2222-4222-8222-222222222222';

function mockSdk() {
  return {
    createJob: vi.fn(async (j: object) => ({ id: JOB, ...j })),
    listJobs: vi.fn(async () => [{ id: JOB, title: 'Java' }]),
    addCandidates: vi.fn(async (_job: string, cs: object[]) => cs.map((c) => ({ ...c, id: CAND, created: true }))),
    startCall: vi.fn(async () => ({ id: 'call-1', status: 'queued' })),
    getCall: vi.fn(async () => ({ id: 'call-1', status: 'placed', result: null })),
    getResults: vi.fn(async () => ({
      status: 'ended', answers: [{ questionId: 'q1', question: 'Notice?', answer: '30 days' }],
      summary: 'Asha has a 30 day notice period.', transcript: [{ role: 'agent', message: 'Hi' }],
      fitPercent: 82, score: 4,
    })),
    listCandidates: vi.fn(async () => ({ candidates: [], nextCursor: null })),
    getUsage: vi.fn(async () => ({ month: '2026-10', callsPlaced: 0, callsCharged: 0, minutesUsed: 0, minutesLeft: 0 })),
  };
}
type Sdk = ReturnType<typeof mockSdk>;
const text = (r: { content: { text: string }[] }) => JSON.parse(r.content[0]!.text);

describe('MCP tools', () => {
  it('exposes exactly the planned tools', () => {
    expect(Object.keys(tools(mockSdk() as never)).sort()).toEqual(
      [
        // Recruitment, as before.
        'add_candidates', 'create_job', 'get_call', 'get_results', 'get_usage', 'list_candidates', 'list_jobs', 'start_call',
        // Assistants, people, lists, campaigns and calls to people (R4).
        'add_contacts', 'add_to_contact_list', 'call_contact', 'cancel_campaign', 'create_assistant', 'create_campaign',
        'create_contact_list', 'get_campaign_results', 'list_assistants', 'list_calls', 'list_contacts', 'opt_out_contact',
        'pause_campaign', 'publish_assistant', 'resume_campaign', 'start_campaign',
      ].sort(),
    );
  });

  it('add_candidates passes consent on every candidate', async () => {
    const sdk = mockSdk();
    const t = tools(sdk as never);
    const r = await call(t.add_candidates, { jobId: JOB, consent: true, candidates: [{ fullName: 'Asha', phone: '9000000101' }] });
    expect(sdk.addCandidates).toHaveBeenCalledWith(JOB, [{ fullName: 'Asha', phone: '9000000101', consent: true }]);
    expect(text(r)[0].created).toBe(true);
  });

  it('get_results never includes a score and drops the transcript unless asked', async () => {
    const sdk: Sdk = mockSdk();
    const t = tools(sdk as never);
    const out = text(await call(t.get_results, { jobId: JOB, candidateId: CAND }));
    expect(out.summary).toContain('30 day');
    expect(out).not.toHaveProperty('fitPercent');
    expect(out).not.toHaveProperty('score');
    expect(out).not.toHaveProperty('transcript');
    const full = text(await call(t.get_results, { jobId: JOB, candidateId: CAND, includeTranscript: true }));
    expect(full.transcript).toHaveLength(1);
    expect(JSON.stringify(full)).not.toMatch(/fitPercent|score/i);
  });

  it('scrub removes score-like keys at any depth', () => {
    expect(scrub({ a: [{ fit_percent: 1, recommendation: 'hire', ok: { overallScore: 2, keep: 1 } }] })).toEqual({
      a: [{ ok: { keep: 1 } }],
    });
  });

  it('API errors come back as readable tool errors', async () => {
    const sdk = mockSdk();
    sdk.startCall.mockRejectedValueOnce(
      new HRVoiceError(429, { code: 'call_limit_reached', message: 'Daily call limit reached', request_id: 'r',
        details: { resetsAt: '2026-10-22T00:00:00.000Z' } }, 'x'),
    );
    const r = await call(tools(sdk as never).start_call, { jobId: JOB, candidateId: CAND });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toBe(
      'HRVoice 429 call_limit_reached: Daily call limit reached Resets at 2026-10-22T00:00:00.000Z.',
    );
  });

  it('registers on an MCP server and validates input over the protocol', async () => {
    const sdk = mockSdk();
    const server = new McpServer({ name: 'hrvoice', version: 'test' });
    register(server, sdk as never);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1' });
    await Promise.all([server.connect(a), client.connect(b)]);

    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name)).toContain('create_job');
    const create = listed.tools.find((t) => t.name === 'create_job')!;
    expect(create.inputSchema.required).toEqual(['title']);

    const r = await client.callTool({ name: 'create_job', arguments: { title: 'Java Developer', mustAskQuestions: ['Notice?'] } });
    expect(JSON.parse((r.content as { text: string }[])[0]!.text).id).toBe(JOB);

    // consent must be literally true
    const refused = await client.callTool({
      name: 'add_candidates', arguments: { jobId: JOB, consent: false, candidates: [{ fullName: 'X' }] },
    });
    expect(refused.isError).toBe(true);
    expect(sdk.addCandidates).not.toHaveBeenCalled();
    await client.close();
  });
});

describe('MCP tools for assistants, people and campaigns (R4)', () => {
  const R4 = {
    agents: { list: vi.fn(async () => ({ agents: [], nextCursor: null })), create: vi.fn(async (a: object) => ({ id: 'a1', ...a })), publish: vi.fn(async () => ({ id: 'a1', status: 'published' })) },
    contacts: {
      createMany: vi.fn(async (cs: object[]) => cs.map((c, i) => ({ ...c, id: `c${i}`, created: true }))),
      list: vi.fn(async () => ({ contacts: [], nextCursor: null })),
      optOut: vi.fn(async () => ({ contactId: 'c1', optedOut: true, at: 't' })),
    },
    lists: { create: vi.fn(async () => ({ id: 'l1' })), addMembers: vi.fn(async () => ({ added: 1, alreadyIn: 0 })) },
    campaigns: {
      create: vi.fn(async () => ({ id: 'k1' })), start: vi.fn(async () => ({ id: 'k1', status: 'running' })),
      pause: vi.fn(), resume: vi.fn(), cancel: vi.fn(),
      get: vi.fn(async () => ({ id: 'k1', counts: { waiting: 1 } })), results: vi.fn(async () => ({ results: [], nextCursor: null })),
    },
    calls: { create: vi.fn(async () => ({ id: 'x1', status: 'queued' })), list: vi.fn(async () => ({ calls: [], nextCursor: null })) },
  };
  const AGENT = '33333333-3333-4333-8333-333333333333';
  const CONTACT = '44444444-4444-4444-8444-444444444444';

  it('add_contacts records the consent the user confirmed on every person', async () => {
    const t = tools({ ...mockSdk(), ...R4 } as never);
    const out = text(await call(t.add_contacts, { consent: true, purpose: 'service', contacts: [{ fullName: 'Asha Rao', phone: '+91 98100 00701' }] }));
    expect(R4.contacts.createMany).toHaveBeenCalledWith([{ fullName: 'Asha Rao', phone: '+91 98100 00701', consent: { purpose: 'service', given: true } }]);
    expect(out[0].created).toBe(true);
  });

  it('call_contact queues one call and leaves out what was not given', async () => {
    const t = tools({ ...mockSdk(), ...R4 } as never);
    const out = text(await call(t.call_contact, { agentId: AGENT, contactId: CONTACT }));
    expect(R4.calls.create).toHaveBeenCalledWith({ agentId: AGENT, contactId: CONTACT });
    expect(out.status).toBe('queued');
  });

  it('get_campaign_results returns the campaign with its people', async () => {
    const t = tools({ ...mockSdk(), ...R4 } as never);
    const out = text(await call(t.get_campaign_results, { campaignId: '55555555-5555-4555-8555-555555555555' }));
    expect(out.campaign.counts.waiting).toBe(1);
    expect(out.results).toEqual([]);
  });

  it('refuses add_contacts without consent over the protocol', async () => {
    R4.contacts.createMany.mockClear();
    const server = new McpServer({ name: 'hrvoice', version: 'test' });
    register(server, { ...mockSdk(), ...R4 } as never);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1' });
    await Promise.all([server.connect(a), client.connect(b)]);
    const refused = await client.callTool({ name: 'add_contacts', arguments: { consent: false, contacts: [{ fullName: 'X', phone: '9810000701' }] } });
    expect(refused.isError).toBe(true);
    expect(R4.contacts.createMany).not.toHaveBeenCalled();
    await client.close();
  });
});
