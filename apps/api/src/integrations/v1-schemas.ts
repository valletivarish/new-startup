/** Zod shapes for the public /v1 API (requests and responses); reused by OpenAPI. */

import { z } from 'zod';

import { SCREENING_LANGUAGES } from '../hiring/jobs.service.js';
import { WEBHOOK_EVENTS } from './events.js';

const Language = z.enum(SCREENING_LANGUAGES);
const noNul = (v: string) => !v.includes('\0');

export const V1JobCreate = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).optional(),
  mustAskQuestions: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  language: Language.optional(),
});

export const V1JobPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(20_000).optional(),
  mustAskQuestions: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  language: Language.optional(),
  status: z.enum(['draft', 'open', 'closed']).optional(),
});

export const V1CandidateCreate = z.object({
  fullName: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(1).max(30).optional(),
  countryCode: z.string().trim().min(1).max(8).default('+91'),
  email: z.string().trim().email().max(320).optional(),
  resumeText: z.string().max(100_000).optional(),
  externalId: z.string().trim().min(1).max(200).optional(),
  consent: z.literal(true),
});

export const V1CandidateBatch = z.object({
  candidates: z.array(V1CandidateCreate).min(1).max(100),
});

export const V1Job = z.object({
  id: z.string().uuid(),
  title: z.string(),
  description: z.string(),
  status: z.string(),
  language: Language,
  questions: z.array(z.object({ id: z.string(), text: z.string() })),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const V1Candidate = z.object({
  id: z.string().uuid(),
  jobId: z.string().uuid(),
  externalId: z.string().nullable(),
  fullName: z.string(),
  phone: z.string().nullable(),
  countryCode: z.string().nullable(),
  email: z.string().nullable(),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type V1Job = z.infer<typeof V1Job>;
export type V1Candidate = z.infer<typeof V1Candidate>;

// ---- Shapes below exist for the OpenAPI document; controllers keep their own runtime parsing. ----

export const V1Error = z.object({
  code: z.enum([
    'unauthorized', 'forbidden', 'not_found', 'conflict', 'link_phone_conflict', 'gone',
    'validation_failed', 'consent_required', 'agent_required', 'idempotency_in_progress',
    'delivery_in_progress', 'rate_limited', 'call_limit_reached', 'test_call_limit_reached',
    'service_unavailable', 'closed_in_ats', 'internal',
  ]),
  message: z.string(),
  request_id: z.string(),
  errors: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const V1Result = z.object({
  status: z.string(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  durationSeconds: z.number().nullable(),
  answers: z.array(z.object({ questionId: z.string(), question: z.string(), answer: z.unknown() })),
  summary: z.string().nullable(),
  transcript: z.array(z.object({ role: z.string().optional(), message: z.string().optional() })).optional(),
  recordingUrl: z.string().optional(),
  failureReason: z.string().optional().describe('`call_failed`, or `callback_requested` when the person asked to be called later.'),
});

export const V1Call = z.object({
  id: z.string().uuid(),
  status: z
    .string()
    .describe('`queued`, `scheduled`, `placing`, `placed`, `skipped`, `failed` or `cancelled` (a call HRVoice planned to make again, cancelled by the company).'),
  reason: z.string().nullable(),
  notBefore: z.string().nullable(),
  candidateId: z.string().uuid().nullable().describe('Null for a call that has no job.'),
  jobId: z.string().uuid().nullable().describe('Null for a call that has no job.'),
  result: V1Result.nullable(),
  // A call to a contact adds these; a recruitment call is exactly as before and has none of them.
  agentId: z.string().uuid().optional(),
  contactId: z.string().uuid().nullable().optional(),
  campaignId: z.string().uuid().nullable().optional(),
  direction: z.enum(['outbound', 'inbound']).optional(),
  outcome: z.string().nullable().optional().describe('One of the assistant\'s outcomes, or null until the call ends.'),
  results: z.record(z.string(), z.unknown()).optional().describe('The answers saved from the call, by field key; null for an answer not given.'),
  metadata: z.record(z.string(), z.string()).optional().describe('What you sent as metadata, unchanged.'),
});

export const V1Usage = z.object({
  month: z.string(),
  callsPlaced: z.number().int(),
  callsCharged: z.number().int(),
  minutesUsed: z.number(),
  minutesLeft: z.number(),
});

/** The first three reach every endpoint; the others only endpoints that choose them (events.ts). */
export const V1WebhookEventType = z.enum(WEBHOOK_EVENTS);

/** Shared by the controller (runtime) and OpenAPI (input side); events are de-duplicated. */
export const V1WebhookEndpointCreate = z.object({
  url: z.string().trim().min(1).max(2000).refine(noNul, 'Remove the null character.'),
  events: z.array(V1WebhookEventType).min(1).transform((e) => [...new Set(e)]),
});

export const V1CandidateCreated = V1Candidate.extend({ created: z.boolean() });
export const V1CandidateBatchCreated = z.object({ candidates: z.array(V1CandidateCreated) });

export const V1WebhookEndpoint = z.object({
  id: z.string().uuid(),
  url: z.string(),
  events: z.array(V1WebhookEventType),
  createdAt: z.string(),
  pausedAt: z.string().nullable().optional().describe('Set after five failed deliveries in a row; nothing is sent until it is resumed.'),
  practice: z.boolean().optional().describe('True when the endpoint was made with a practice key.'),
});

export const V1WebhookEndpointUpdate = z.object({
  events: z.array(V1WebhookEventType).min(1).optional(),
  resume: z.literal(true).optional().describe('Turn a paused endpoint back on.'),
});

export const V1WebhookAttempt = z.object({
  attempt: z.number().int(),
  at: z.string(),
  statusCode: z.number().int().nullable(),
  reply: z.string().nullable().describe('The first part of the reply.'),
  error: z.string().nullable(),
});

export const V1WebhookEndpointCreated = z.object({
  id: z.string().uuid(),
  secret: z.string().describe('whsec_ + 32 base62 characters. Returned only here.'),
});

export const V1WebhookDelivery = z.object({
  id: z.string().uuid(),
  endpointId: z.string().uuid(),
  event: V1WebhookEventType,
  status: z.enum(['pending', 'delivered', 'failed']),
  attempts: z.number().int(),
  lastStatusCode: z.number().int().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  deliveredAt: z.string().nullable(),
});

export const V1WebhookEvent = z.object({
  id: z.string(),
  type: z.enum(['call.completed', 'call.failed']),
  createdAt: z.string(),
  livemode: z.boolean().optional().describe('On the events of an assistant\'s calls: false when a practice key made the call.'),
  data: z.object({
    callId: z.string(),
    jobId: z.string().uuid(),
    candidateId: z.string().uuid(),
    externalId: z.string().nullable(),
    isTest: z.boolean(),
    result: V1Result,
  }),
}).describe(
  'A recruitment screen\'s call.completed or call.failed event. The events of an assistant\'s calls are AssistantCallEvent; campaign.finished, minutes.low, action.completed, action.failed and ticket.updated are OtherWebhookEvent; the events of people are ContactEvent. ' +
    '`livemode` is sent only on an assistant\'s call events and on contact events, never on this one or on the others.',
);

/** call.started, call.completed, call.failed and call.analyzed of an assistant's call (not a recruitment screen). */
export const V1AssistantCallEvent = z.object({
  id: z.string(),
  type: z.enum(['call.started', 'call.completed', 'call.failed', 'call.analyzed']),
  createdAt: z.string(),
  livemode: z.boolean().describe('false when a practice key made the call.'),
  data: z.object({
    callId: z.string().describe('The call id /v1/calls returns for a call to a person.'),
    agentId: z.string().uuid().describe('The assistant that spoke.'),
    contactId: z.string().uuid().nullable().describe('The person, when the call was to or from a saved contact.'),
    campaignId: z.string().uuid().nullable().describe('The campaign that placed the call, if any.'),
    direction: z.enum(['inbound', 'outbound']),
    outcome: z.string().nullable().optional().describe('How the call ended. Not on call.started.'),
    results: z.record(z.string(), z.unknown()).nullable().optional().describe('The answers the assistant collected, by field key. Not on call.started.'),
    metadata: z.unknown().optional().describe('The metadata sent when the call was asked for. Not on call.started.'),
    isTest: z.boolean().describe('true for a practice call.'),
  }),
});

/** The events that are not about one call. */
export const V1OtherWebhookEvent = z.object({
  id: z.string(),
  type: z.enum(['campaign.finished', 'minutes.low', 'action.completed', 'action.failed', 'ticket.updated']),
  createdAt: z.string(),
  data: z.object({
    campaignId: z.string().optional().describe('campaign.finished.'),
    counts: z.record(z.string(), z.unknown()).optional().describe('campaign.finished: how many people ended each way.'),
    minutesLeft: z.number().optional().describe('minutes.low.'),
    threshold: z.number().optional().describe('minutes.low: the level that was passed.'),
    callId: z.string().optional().describe('action.completed and action.failed.'),
    actionId: z.string().optional().describe('action.completed and action.failed.'),
    action: z.string().optional().describe('action.completed and action.failed: the action\'s name.'),
    status: z.string().optional().describe('action.completed and action.failed.'),
    httpStatus: z.number().optional().describe('action.completed and action.failed: when the action called an address.'),
    durationMs: z.number().optional().describe('action.completed and action.failed.'),
    ticketId: z.string().optional().describe('ticket.updated.'),
  }).catchall(z.unknown()),
});

/** contact.created, contact.updated, contact.opted_out and contact.deleted: one person at a time, never a value. */
export const V1ContactEvent = z.object({
  id: z.string(),
  type: z.enum(['contact.created', 'contact.updated', 'contact.opted_out', 'contact.deleted']),
  createdAt: z.string(),
  livemode: z.boolean().describe('false when the person is a practice contact.'),
  data: z.object({
    contactId: z.string().uuid().describe('Read the person with GET /v1/contacts/{id}. A deleted person can no longer be read.'),
    externalId: z.string().nullable(),
    isTest: z.boolean().describe('true for a practice contact.'),
    source: z.string().describe('Where the person came from: manual, csv, api or incoming_call.'),
    changed: z.array(z.string()).optional().describe('contact.updated: the names of what changed (fullName, phone, email, language, timeZone, tags, externalId, fields.<key>), never their values.'),
  }),
}).describe(
  'A person added, changed, opted out or erased, one at a time, in the app, through /v1 or on a call. The event carries no name, number, email or field value: read the person with GET /v1/contacts/{id}. ' +
    'A file import and a bulk change in the app send no contact events, one per person or otherwise. Reading a person sends none, and an update that changes nothing sends none.',
);

export const V1CandidateLinkCreate = z.object({
  candidateId: z.string().uuid().optional(),
  fullName: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().email().max(320).optional(),
});

/** Body of POST .../calls, all optional: say the person agreed again when an earlier agreement ran out. */
export const V1CallCreate = z.object({
  consent: z.literal(true).optional().describe('The person agreed to this call. Needed when the call is refused with consent_required because their earlier agreement ran out.'),
});

export const V1CandidateLinkSubmit = z.object({
  fullName: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(1).max(30),
  countryCode: z.string().trim().min(1).max(8).default('+91'),
  when: z.union([z.literal('now'), z.string().datetime({ offset: true })]),
  consent: z.literal(true),
});

// ---- Support tickets (scope `support`) ----

const TicketStatus = z.enum(['open', 'waiting_on_us', 'waiting_on_customer', 'solved']);

export const V1TicketCreate = z.object({
  subject: z.string().trim().max(200).optional().describe('Defaults to the first line of body.'),
  body: z.string().trim().min(1).max(5000),
  jobId: z.string().uuid().optional(),
  candidateId: z.string().uuid().optional(),
  callId: z.string().uuid().optional(),
  /** MCP servers send "mcp"; everything else is "api". */
  channel: z.enum(['api', 'mcp']).default('api'),
});

export const V1TicketMessageCreate = z.object({ body: z.string().trim().min(1).max(5000) });

export const V1TicketMessage = z.object({
  id: z.string().uuid(),
  authorKind: z.enum(['customer', 'staff', 'system']),
  body: z.string(),
  createdAt: z.string(),
});

export const V1Ticket = z.object({
  id: z.string().uuid(),
  ref: z.string().describe('Short reference; quote it as [#ref] in an email subject to reply by email.'),
  subject: z.string(),
  status: TicketStatus,
  channel: z.enum(['dashboard', 'chat', 'email', 'api', 'mcp']),
  jobId: z.string().uuid().nullable(),
  candidateId: z.string().uuid().nullable(),
  callId: z.string().uuid().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastMessageAt: z.string(),
  messages: z.array(V1TicketMessage).optional(),
});

export const V1TicketEvent = z.object({
  id: z.string(),
  type: z.literal('ticket.updated'),
  createdAt: z.string(),
  data: z.object({
    ticketId: z.string().uuid(),
    ref: z.string(),
    subject: z.string(),
    status: TicketStatus,
    message: V1TicketMessage.optional(),
  }),
});

// ---- Assistants, people, campaigns and calls to contacts (R4, BRD 05 section 4.4) ----

const Uuid = z.string().uuid();
const Purpose = z.enum(['service', 'promotional']);

export const V1AgentCreate = z.object({
  name: z.string().trim().min(1).max(80),
  startingPoint: z.string().trim().min(1).max(40).optional().describe('A key from GET /v1/starting-points. Default: blank.'),
  language: Language.optional(),
  purpose: Purpose.default('service').describe('`promotional` is refused (409, details.reason promotional_not_allowed) until sales calls are allowed.'),
});

export const V1AgentPublish = z.object({
  versionId: Uuid.optional().describe('Default: the newest draft.'),
});

export const V1Agent = z.object({
  id: Uuid,
  name: z.string(),
  status: z.enum(['draft', 'published', 'paused', 'archived']),
  startingPoint: z.string().nullable(),
  language: Language,
  purpose: Purpose,
  direction: z.enum(['outbound', 'inbound', 'both']),
  publishedVersionId: Uuid.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const V1AgentVersion = z.object({ id: Uuid, number: z.number().int(), publishedAt: z.string().nullable() });

export const V1StartingPoint = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  direction: z.enum(['outbound', 'inbound', 'both']),
});

export const V1ConsentGiven = z.object({
  purpose: Purpose,
  given: z.literal(true),
  wording: z.string().trim().max(500).optional(),
});

const ContactFields = z
  .record(z.string().min(1).max(40), z.union([z.string().max(500), z.number(), z.boolean()]))
  .refine((f) => Object.keys(f).length <= 30, 'Up to 30 fields.');

export const V1ContactCreate = z.object({
  phone: z.string().trim().min(1).max(30),
  countryCode: z.string().trim().min(1).max(8).default('+91'),
  fullName: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(320).optional(),
  language: Language.optional(),
  timeZone: z.string().trim().min(1).max(64).optional().describe('An IANA name. Default Asia/Kolkata for a new contact.'),
  fields: ContactFields.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  externalId: z.string().trim().min(1).max(200).optional(),
  consent: V1ConsentGiven.optional(),
});

export const V1ContactBatch = z.object({ contacts: z.array(V1ContactCreate).min(1).max(100) });

export const V1ContactPatch = z.object({
  fullName: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().email().max(320).nullable().optional(),
  language: Language.nullable().optional(),
  timeZone: z.string().trim().min(1).max(64).nullable().optional(),
  fields: z.record(z.string().min(1).max(40), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  externalId: z.string().trim().min(1).max(200).nullable().optional(),
  consent: V1ConsentGiven.optional(),
}).strict();

export const V1Contact = z.object({
  id: Uuid,
  externalId: z.string().nullable(),
  fullName: z.string(),
  phone: z.string().nullable().describe('Null without a key that may read contact details (candidates.read_pii).'),
  email: z.string().nullable().describe('Null without a key that may read contact details (candidates.read_pii).'),
  countryCode: z.string().nullable(),
  language: z.string().nullable(),
  timeZone: z.string().nullable(),
  fields: z.record(z.string(), z.unknown()),
  tags: z.array(z.string()),
  optedOut: z.boolean(),
  consents: z.array(z.object({ purpose: Purpose, status: z.enum(['given', 'withdrawn']), source: z.string(), at: z.string() })),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const V1ContactCreated = V1Contact.extend({ created: z.boolean() });
export const V1ContactBatchCreated = z.object({ contacts: z.array(V1ContactCreated) });

export const V1OptOut = z.object({ note: z.string().trim().max(200).optional() });
export const V1OptedOut = z.object({ contactId: Uuid, optedOut: z.literal(true), at: z.string() });

export const V1ListCreate = z.object({ name: z.string().trim().min(1).max(80).refine(noNul, 'Remove the null character.') });
export const V1List = z.object({ id: Uuid, name: z.string(), memberCount: z.number().int(), createdAt: z.string() });
export const V1ListMembers = z.object({ contactIds: z.array(Uuid).min(1).max(500) });
export const V1ListMembersAdded = z.object({ added: z.number().int(), alreadyIn: z.number().int() });

const detailName = z.string().regex(/^[A-Za-z0-9_]{1,40}$/);

export const V1CampaignCreate = z.object({
  name: z.string().trim().min(1).max(100),
  agentId: Uuid.describe('A published assistant.'),
  listIds: z.array(Uuid).min(1).max(10),
  leaveOutListIds: z.array(Uuid).max(10).optional(),
  startAt: z.iso.datetime({ offset: true }).optional().describe('Not in the past, up to 60 days ahead.'),
  endDate: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional().describe('After the start. A date ends at the end of that day in India.'),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional().describe('0 is Sunday. Default every day.'),
  hours: z.object({ start: z.number().int().min(0).max(23), end: z.number().int().min(1).max(24) })
    .refine((h) => h.end > h.start, { message: 'The end hour must be after the start hour.' }).optional()
    .describe('Whole hours, inside the workspace hours. Default the workspace hours.'),
  maxCallsPerDay: z.number().int().min(1).optional(),
  maxConcurrent: z.number().int().min(1).optional().describe('Default 2.'),
  extraTries: z.number().int().min(0).max(3).optional().describe('Default: the workspace setting.'),
  minutesBudget: z.number().int().min(1).max(100_000).optional(),
  details: z.record(detailName, z.string().max(500)).optional().describe('Up to 20 name and value pairs the assistant is told on every call.'),
});

export const V1Campaign = z.object({
  id: Uuid,
  name: z.string(),
  agentId: Uuid.nullable(),
  agentVersionId: Uuid.nullable().describe('Fixed when the campaign starts.'),
  status: z.enum(['draft', 'scheduled', 'running', 'paused', 'finished', 'cancelled']),
  listIds: z.array(Uuid),
  leaveOutListIds: z.array(Uuid),
  counts: z.object({
    waiting: z.number().int(), callingNow: z.number().int(), willRetry: z.number().int(),
    done: z.number().int(), didntConnect: z.number().int(), skipped: z.number().int(),
  }).describe('Always add up to the number of people.'),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const V1CampaignRetry = z.object({
  reasons: z.array(z.enum(['no_answer', 'busy', 'voicemail', 'not_reachable', 'dropped', 'other'])).min(1),
});

export const V1CampaignResult = z.object({
  contactId: Uuid.nullable(),
  status: z.string(),
  outcome: z.string().nullable(),
  callId: Uuid.nullable(),
  attempts: z.number().int(),
  lastAttemptAt: z.string().nullable(),
});

/** Body of POST /v1/calls: an assistant calls one person. */
export const V1CallToContact = z.object({
  agentId: Uuid,
  contactId: Uuid.optional(),
  to: z.string().trim().min(1).max(30).optional().describe('A phone number, instead of contactId. Needs countryCode and consent.'),
  countryCode: z.string().trim().min(1).max(8).optional(),
  fullName: z.string().trim().min(1).max(200).optional().describe('Used with `to` when the number is new.'),
  consent: V1ConsentGiven.optional(),
  variables: z.record(detailName, z.string().max(500)).optional().describe('Up to 20 pairs spoken or used by the assistant on this call.'),
  metadata: z.record(z.string().min(1).max(40), z.string().max(200)).optional().describe('Up to 10 pairs, returned unchanged.'),
  notBefore: z.iso.datetime({ offset: true }).optional().describe('Up to 30 days ahead.'),
});


export type V1Agent = z.infer<typeof V1Agent>;
