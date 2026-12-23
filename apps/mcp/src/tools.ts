/** The HRVoice MCP tools: thin wrappers over @hrvoice/sdk. No business logic lives here. */

import { HRVoiceError, LANGUAGES, type HRVoice } from '@hrvoice/sdk';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

type Sdk = Pick<
  HRVoice,
  | 'createJob' | 'listJobs' | 'addCandidates' | 'startCall' | 'getCall' | 'getResults' | 'listCandidates' | 'getUsage'
  | 'agents' | 'contacts' | 'lists' | 'campaigns' | 'calls'
>;

interface Tool<S extends z.ZodRawShape> {
  title: string;
  description: string;
  inputSchema: S;
  readOnly: boolean;
  run: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>;
}
const tool = <S extends z.ZodRawShape>(t: Tool<S>) => t;

const id = (what: string) => z.string().uuid().describe(what);
const page = {
  limit: z.number().int().min(1).max(100).optional().describe('Default 20.'),
  cursor: z.string().optional().describe('nextCursor from the last page.'),
};
const only = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const Person = z.object({
  fullName: z.string().min(1).max(200),
  phone: z.string().min(1).max(30).describe('With or without the country code, e.g. +91 98100 00701.'),
  countryCode: z.string().max(8).optional().describe('Default +91.'),
  email: z.string().email().optional(),
  externalId: z.string().min(1).max(200).optional().describe("The person's id in the user's own system."),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe("The workspace's own contact fields, by key."),
});

const Candidate = z.object({
  fullName: z.string().min(1).max(200),
  phone: z.string().min(1).max(30).optional().describe('National number, e.g. 9876543210. Omit if unknown.'),
  countryCode: z.string().max(8).optional().describe('Default +91.'),
  email: z.string().email().optional(),
  externalId: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("The candidate's id in the user's own system. Adding the same externalId again updates that candidate."),
  resumeText: z.string().max(100_000).optional(),
});

export function tools(hv: Sdk) {
  return {
    create_job: tool({
      title: 'Create job',
      description:
        'Create a hiring job in HRVoice. The phone screen asks the must-ask questions on every call for this job ' +
        '(e.g. notice period, expected salary, joining date). Returns the job with its id.',
      inputSchema: {
        title: z.string().min(1).max(200).describe('Job title, e.g. "Java Developer".'),
        description: z.string().max(20_000).optional().describe('Job description the screener can draw on.'),
        mustAskQuestions: z.array(z.string().min(1).max(500)).max(20).optional(),
        language: z.enum(LANGUAGES).optional().describe('Screening language code. Default en.'),
      },
      readOnly: false,
      run: (a) => hv.createJob(a),
    }),

    list_jobs: tool({
      title: 'List jobs',
      description: "List this company's HRVoice jobs (id, title, status, language, questions).",
      inputSchema: {},
      readOnly: true,
      run: () => hv.listJobs(),
    }),

    add_candidates: tool({
      title: 'Add candidates',
      description:
        'Add 1-100 candidates to a job. Only call this after the user has confirmed every candidate agreed to be ' +
        'called (set consent: true); HRVoice refuses candidates without consent. A candidate with an externalId ' +
        'already on the job is updated, not duplicated. Returns each candidate with its id and whether it was created.',
      inputSchema: {
        jobId: id('The job id from create_job or list_jobs.'),
        candidates: z.array(Candidate).min(1).max(100),
        consent: z.literal(true).describe('The user confirms each candidate consented to a screening call.'),
      },
      readOnly: false,
      run: (a) => hv.addCandidates(a.jobId, a.candidates.map((c) => ({ ...c, consent: true as const }))),
    }),

    start_call: tool({
      title: 'Start screening call',
      description:
        'Queue a phone screening call to one candidate (who needs a phone number). The call runs in the background ' +
        'and takes a few minutes; poll get_call or get_results. Outside the calling hours ' +
        "the company set, live calls wait for the next window. With a practice key the call goes to a practice line and no one's phone rings.",
      inputSchema: { jobId: id('The job id.'), candidateId: id('The candidate id from add_candidates.') },
      readOnly: false,
      run: (a) => hv.startCall(a.jobId, a.candidateId),
    }),

    get_call: tool({
      title: 'Get call',
      description:
        'A call from start_call: status queued, scheduled (waiting for calling hours), placing, placed (dialled), ' +
        'skipped (reason given, e.g. dnd) or failed, plus result once the conversation has ended ' +
        '(result.status "ended" means the screen finished).',
      inputSchema: { callId: id('The call id returned by start_call.') },
      readOnly: true,
      run: (a) => hv.getCall(a.callId),
    }),

    get_results: tool({
      title: 'Get screening results',
      description:
        "The candidate's latest screen: status, the answer to each question and a neutral summary. These are facts " +
        'for a person to judge; HRVoice gives no score or hire/reject advice, and you should not invent one.',
      inputSchema: {
        jobId: id('The job id.'),
        candidateId: id('The candidate id.'),
        includeTranscript: z.boolean().optional().describe('Also return the full transcript. Default false.'),
      },
      readOnly: true,
      run: async (a) => {
        const r = await hv.getResults(a.jobId, a.candidateId);
        if (a.includeTranscript) return r;
        const { transcript: _t, ...rest } = r;
        return rest;
      },
    }),

    list_candidates: tool({
      title: 'List candidates',
      description: "One page of a job's candidates (id, name, phone, status, externalId). Pass nextCursor back as cursor for more.",
      inputSchema: {
        jobId: id('The job id.'),
        limit: z.number().int().min(1).max(200).optional().describe('Default 50.'),
        cursor: z.string().optional(),
      },
      readOnly: true,
      run: (a) => hv.listCandidates(a.jobId, { ...(a.limit ? { limit: a.limit } : {}), ...(a.cursor ? { cursor: a.cursor } : {}) }),
    }),

    get_usage: tool({
      title: 'Get usage',
      description: 'Calls placed and completed (billable) screens for a month. Test-key calls are not counted.',
      inputSchema: {
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().describe('YYYY-MM. Default this month (India time).'),
      },
      readOnly: true,
      run: (a) => hv.getUsage(a.month ? { month: a.month } : {}),
    }),

    // ---- Assistants, people, lists, campaigns and calls to people ----

    list_assistants: tool({
      title: 'List assistants',
      description: "One page of this company's assistants (id, name, status, starting point, language). Pass status to filter.",
      inputSchema: { status: z.enum(['draft', 'published', 'paused', 'archived']).optional(), ...page },
      readOnly: true,
      run: (a) => hv.agents.list(only(a)),
    }),

    create_assistant: tool({
      title: 'Create assistant',
      description:
        'Make a draft assistant from a starting point (for example order_confirmation, appointment_reminder, reception). ' +
        'Its words, steps and voice are edited in the HRVoice app; then publish_assistant makes it live.',
      inputSchema: {
        name: z.string().min(1).max(80),
        startingPoint: z.string().min(1).max(40).optional().describe('A starting point key. Default blank.'),
        language: z.enum(LANGUAGES).optional(),
      },
      readOnly: false,
      run: (a) => hv.agents.create(only(a)),
    }),

    publish_assistant: tool({
      title: 'Publish assistant',
      description: 'Publish the newest draft (or versionId). An assistant that is not ready comes back with what to fix.',
      inputSchema: { agentId: id('The assistant id.'), versionId: id('Optional: a version to publish.').optional() },
      readOnly: false,
      run: (a) => hv.agents.publish(a.agentId, a.versionId ? { versionId: a.versionId } : {}),
    }),

    add_contacts: tool({
      title: 'Add contacts',
      description:
        'Add 1-100 people. Only call this after the user has confirmed each person agreed to be called (consent: true). ' +
        'A number already in the workspace updates that person instead of adding a second. Returns each with its id and whether it was created.',
      inputSchema: {
        contacts: z.array(Person).min(1).max(100),
        consent: z.literal(true).describe('The user confirms each person agreed to calls from this company.'),
        purpose: z.enum(['service']).default('service').describe('Calls about something the person asked for. Sales calls are not available.'),
      },
      readOnly: false,
      run: (a) => hv.contacts.createMany(a.contacts.map((c) => ({ ...only(c), consent: { purpose: a.purpose, given: true as const } }))),
    }),

    list_contacts: tool({
      title: 'List contacts',
      description: 'One page of people (id, name, tags, opted out). Phone and email show only if the key may read contact details.',
      inputSchema: { externalId: z.string().optional(), listId: id('Only people on this list.').optional(), tag: z.string().optional(), optedOut: z.boolean().optional(), ...page },
      readOnly: true,
      run: (a) => hv.contacts.list(only(a)),
    }),

    opt_out_contact: tool({
      title: 'Opt a contact out',
      description: 'The person asked not to be called: their number goes on the do-not-call list and queued calls to them are cancelled. This cannot be undone through the API.',
      inputSchema: { contactId: id('The contact id.'), note: z.string().max(200).optional() },
      readOnly: false,
      run: (a) => hv.contacts.optOut(a.contactId, a.note ? { note: a.note } : {}),
    }),

    create_contact_list: tool({
      title: 'Create contact list',
      description: 'Make a named list of people, for a campaign. The name is unique in the workspace.',
      inputSchema: { name: z.string().min(1).max(80) },
      readOnly: false,
      run: (a) => hv.lists.create({ name: a.name }),
    }),

    add_to_contact_list: tool({
      title: 'Add people to a list',
      description: 'Put up to 500 people on a list.',
      inputSchema: { listId: id('The list id.'), contactIds: z.array(id('A contact id.')).min(1).max(500) },
      readOnly: false,
      run: (a) => hv.lists.addMembers(a.listId, a.contactIds),
    }),

    call_contact: tool({
      title: 'Call a contact',
      description:
        'An assistant calls one person. The call is queued and runs in the background: poll get_call. Every call passes the same checks ' +
        '(consent, opt-out, calling hours, minutes). With a practice key it goes to a practice line and no phone rings.',
      inputSchema: {
        agentId: id('A published assistant.'),
        contactId: id('The person to call.'),
        variables: z.record(z.string(), z.string()).optional().describe('Up to 20 values the assistant can use on this call.'),
        metadata: z.record(z.string(), z.string()).optional().describe('Up to 10 pairs, returned unchanged.'),
      },
      readOnly: false,
      run: (a) => hv.calls.create(only(a)),
    }),

    list_calls: tool({
      title: 'List calls',
      description: 'One page of calls, newest first. Filter by time (from, to), status, assistant, contact or campaign.',
      inputSchema: {
        from: z.string().optional().describe('ISO 8601 time.'),
        to: z.string().optional().describe('ISO 8601 time.'),
        status: z.enum(['queued', 'scheduled', 'placing', 'placed', 'completed', 'skipped', 'failed', 'cancelled']).optional(),
        agentId: id('Only this assistant.').optional(),
        contactId: id('Only this person.').optional(),
        campaignId: id('Only this campaign.').optional(),
        ...page,
      },
      readOnly: true,
      run: (a) => hv.calls.list(only(a)),
    }),

    create_campaign: tool({
      title: 'Create campaign',
      description: 'Make a draft campaign: a published assistant calls everyone on the lists. Nothing is called until start_campaign.',
      inputSchema: {
        name: z.string().min(1).max(100),
        agentId: id('A published assistant.'),
        listIds: z.array(id('A list id.')).min(1).max(10),
        leaveOutListIds: z.array(id('A list to leave out.')).max(10).optional(),
        maxConcurrent: z.number().int().min(1).optional().describe('Calls at once. Default 2.'),
        details: z.record(z.string(), z.string()).optional().describe('Up to 20 values the assistant is told on every call.'),
      },
      readOnly: false,
      run: (a) => hv.campaigns.create(only(a)),
    }),

    start_campaign: tool({
      title: 'Start campaign',
      description: 'Start calling the people on the campaign\'s lists. Every person passes the call checks first.',
      inputSchema: { campaignId: id('The campaign id.') },
      readOnly: false,
      run: (a) => hv.campaigns.start(a.campaignId),
    }),

    pause_campaign: tool({
      title: 'Pause campaign',
      description: 'Stop dialling new people. Calls already on the line finish.',
      inputSchema: { campaignId: id('The campaign id.') },
      readOnly: false,
      run: (a) => hv.campaigns.pause(a.campaignId),
    }),

    resume_campaign: tool({
      title: 'Resume campaign',
      description: 'Continue a paused campaign; the checks run again.',
      inputSchema: { campaignId: id('The campaign id.') },
      readOnly: false,
      run: (a) => hv.campaigns.resume(a.campaignId),
    }),

    cancel_campaign: tool({
      title: 'Cancel campaign',
      description: 'Cancel for good. Only do this when the user has said so.',
      inputSchema: { campaignId: id('The campaign id.') },
      readOnly: false,
      run: (a) => hv.campaigns.cancel(a.campaignId),
    }),

    get_campaign_results: tool({
      title: 'Get campaign results',
      description: 'The campaign (its counts of waiting, calling, done, not connected and skipped) and one page of how each person ended up.',
      inputSchema: { campaignId: id('The campaign id.'), outcome: z.string().optional(), ...page },
      readOnly: true,
      run: async (a) => {
        const { campaignId, ...query } = a;
        const [campaign, results] = await Promise.all([hv.campaigns.get(campaignId), hv.campaigns.results(campaignId, only(query))]);
        return { campaign, ...results };
      },
    }),
  };
}

const SCORE_KEY = /fit_?percent|score|recommend/i;

/** Belt and braces: /v1 never sends scores, and nothing score-like reaches the model if it ever did. */
export function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).filter(([k]) => !SCORE_KEY.test(k)).map(([k, x]) => [k, scrub(x)]));
  }
  return v;
}

/** Runs a tool and shapes the MCP result; API errors become tool errors the model can read. */
export async function call<S extends z.ZodRawShape>(t: Tool<S>, args: z.infer<z.ZodObject<S>>) {
  try {
    const out = scrub(await t.run(args));
    return { content: [{ type: 'text' as const, text: JSON.stringify(out, null, 2) }] };
  } catch (e) {
    const text =
      e instanceof HRVoiceError
        ? `HRVoice ${e.status} ${e.code}: ${e.message}` +
          (e.fields.length ? ` (${e.fields.map((f) => `${f.field}: ${f.message}`).join('; ')})` : '') +
          (e.resetsAt ? ` Resets at ${e.resetsAt.toISOString()}.` : '')
        : `HRVoice request failed: ${(e as Error).message}`;
    return { isError: true, content: [{ type: 'text' as const, text }] };
  }
}

export function register(server: McpServer, hv: Sdk): void {
  for (const [name, t] of Object.entries(tools(hv))) {
    const def = t as Tool<z.ZodRawShape>;
    server.registerTool(
      name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.inputSchema,
        annotations: { readOnlyHint: def.readOnly, destructiveHint: false, openWorldHint: !def.readOnly },
      },
      (args: z.infer<z.ZodObject<z.ZodRawShape>>) => call(def, args),
    );
  }
}
