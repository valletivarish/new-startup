/** Hand-assembled OpenAPI 3.1 document for /v1 and the public candidate-link routes. */

import { z } from 'zod';

import { quickstartScript, SAMPLES } from './api-samples.js';
import * as S from './v1-schemas.js';

const schemas = {
  Error: S.V1Error, Job: S.V1Job, JobCreate: S.V1JobCreate, JobPatch: S.V1JobPatch,
  Candidate: S.V1Candidate, CandidateCreated: S.V1CandidateCreated,
  CandidateBatchCreated: S.V1CandidateBatchCreated, CandidateCreate: S.V1CandidateCreate, CandidateBatch: S.V1CandidateBatch,
  Result: S.V1Result, Call: S.V1Call, Usage: S.V1Usage,
  WebhookEndpointCreate: S.V1WebhookEndpointCreate, WebhookEndpoint: S.V1WebhookEndpoint,
  WebhookEndpointCreated: S.V1WebhookEndpointCreated, WebhookDelivery: S.V1WebhookDelivery,
  WebhookEvent: S.V1WebhookEvent, AssistantCallEvent: S.V1AssistantCallEvent, OtherWebhookEvent: S.V1OtherWebhookEvent, ContactEvent: S.V1ContactEvent, CandidateLinkCreate: S.V1CandidateLinkCreate, CallCreate: S.V1CallCreate,
  CandidateLinkSubmit: S.V1CandidateLinkSubmit,
  Ticket: S.V1Ticket, TicketMessage: S.V1TicketMessage, TicketCreate: S.V1TicketCreate,
  TicketMessageCreate: S.V1TicketMessageCreate, TicketEvent: S.V1TicketEvent,
  // R4
  Agent: S.V1Agent, AgentCreate: S.V1AgentCreate, AgentPublish: S.V1AgentPublish, AgentVersion: S.V1AgentVersion,
  StartingPoint: S.V1StartingPoint, Contact: S.V1Contact, ContactCreate: S.V1ContactCreate, ContactBatch: S.V1ContactBatch,
  ContactPatch: S.V1ContactPatch, ContactCreated: S.V1ContactCreated, ContactBatchCreated: S.V1ContactBatchCreated,
  OptOut: S.V1OptOut, OptedOut: S.V1OptedOut, ContactList: S.V1List, ListCreate: S.V1ListCreate, ListMembers: S.V1ListMembers,
  ListMembersAdded: S.V1ListMembersAdded, Campaign: S.V1Campaign, CampaignCreate: S.V1CampaignCreate,
  CampaignRetry: S.V1CampaignRetry, CampaignResult: S.V1CampaignResult, CallToContact: S.V1CallToContact,
  WebhookEndpointUpdate: S.V1WebhookEndpointUpdate, WebhookAttempt: S.V1WebhookAttempt,
};
// Requests are described by what a client may send (defaults optional); responses by what it gets.
const INPUT = new Set(['WebhookEndpointCreate', 'JobCreate', 'JobPatch', 'CandidateCreate', 'CandidateBatch', 'CandidateLinkSubmit', 'TicketCreate', 'TicketMessageCreate',
  'WebhookEndpointUpdate', 'AgentCreate', 'AgentPublish', 'ContactCreate', 'ContactBatch', 'ContactPatch', 'OptOut', 'ListCreate', 'ListMembers', 'CampaignCreate', 'CampaignRetry', 'CallToContact']);

const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
const json = (schema: object) => ({ 'application/json': { schema } });
const err = (description: string) => ({ description, content: json(ref('Error')) });
const obj = (properties: Record<string, object>, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required });
const str = { type: 'string' };
const nullableStr = { type: ['string', 'null'] };
const uuidParam = (name: string) =>
  ({ name, in: 'path', required: true, schema: { type: 'string', format: 'uuid' } });
const idemKey = { $ref: '#/components/parameters/IdempotencyKey' };

const ERRORS: Record<string, string> = {
  '401': 'unauthorized: missing or invalid API key.',
  '403': 'forbidden: the key lacks the scope for this route.',
  '404': 'not_found (for a candidate link: unknown, used or expired).',
  '409': 'conflict, agent_required, idempotency_in_progress, delivery_in_progress or link_phone_conflict.',
  '422': 'validation_failed, or consent_required: a candidate was added without "consent": true, or their agreement to be called ran out (details.reason consent_expired; request the call again with "consent": true if they still agree).',
  '429': 'rate_limited, or call_limit_reached / test_call_limit_reached (details.resetsAt is an ISO time).',
  '500': 'internal.',
  '503': 'service_unavailable: the call could not be queued. Retry shortly.',
};
/** What the routes that came with R4 say about each status; the older routes keep the words above. */
const NEW_ERRORS: Record<string, string> = {
  '401': 'unauthorized: missing, wrong or revoked API key.',
  '403': 'forbidden: the key lacks the scope or permission for this route. A call from a workspace our team stopped is 403 with details.reason calls_blocked.',
  '404': 'not_found: no such object in your workspace. An id from another workspace, or from the other kind of key (practice or live), gets the same answer.',
  '409': 'conflict: details.reason says why (opted_out, country_not_allowed, platform_blocked_number, outside_calling_hours, promotional_not_allowed, out_of_minutes, no_line, agent_not_published, no_draft, external_id_in_use, stale_revision, count_changed), or idempotency_in_progress.',
  '422': 'validation_failed (errors[] names each field), or consent_required: the person has not agreed to calls for this purpose.',
  '429': 'rate_limited: this key made more than 600 requests in a minute (Retry-After and X-RateLimit-* headers say when to come back), or call_limit_reached (details.resetsAt is an ISO time).',
  '503': 'service_unavailable: the call could not be queued. Retry shortly.',
};
const errorResponses = (fresh: boolean, ...codes: string[]) =>
  Object.fromEntries(codes.map((c) => [c, err((fresh ? NEW_ERRORS[c] : undefined) ?? ERRORS[c]!)]));

interface Op {
  summary: string;
  tag: string;
  params?: object[];
  body?: object;
  /** The body may be left out. */
  bodyOptional?: boolean;
  ok: Record<string, object>;
  errors?: string[];
  write?: boolean;
  noAuth?: boolean;
  /** A route of R4: it says its errors in the newer words. */
  fresh?: boolean;
}

function op(o: Op) {
  return {
    summary: o.summary,
    tags: [o.tag],
    ...(o.noAuth ? { security: [] } : {}),
    parameters: [...(o.params ?? []), ...(o.write ? [idemKey] : [])],
    ...(o.body ? { requestBody: { required: !o.bodyOptional, content: json(o.body) } } : {}),
    responses: {
      ...o.ok,
      ...errorResponses(o.fresh === true, ...(o.noAuth ? [] : ['401', '403']), ...(o.errors ?? []), '500'),
    },
  };
}

const ok = (status: string, description: string, schema?: object) =>
  ({ [status]: { description, ...(schema ? { content: json(schema) } : {}) } });
const arrayOf = (n: string) => ({ type: 'array', items: ref(n) });
const page = { name: 'cursor', in: 'query', schema: str };
const limit = { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } };
const token = { name: 'token', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9A-Za-z]{32}$' } };

const webhookOp = (event: string) => ({
  post: {
    summary: `Sent when a call ends (${event}).`,
    description:
      'Header `HRVoice-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`. ' +
      'Respond 2xx to acknowledge; failures are retried and can be resent.',
    requestBody: { required: true, content: json(ref('WebhookEvent')) },
    responses: { '200': { description: 'Acknowledged.' } },
  },
});


/** The R4 routes (BRD 05 section 4.4), written the same way as the routes above. */
function r4Paths(id: object, contactId: object): Record<string, object> {
  const limit100 = { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } };
  const q = (name: string, schema: object, description?: string) => ({ name, in: 'query', schema, ...(description ? { description } : {}) });
  const list = (n: string) => ({ type: 'object', properties: { [n]: arrayOf(n === 'agents' ? 'Agent' : n === 'versions' ? 'AgentVersion' : n === 'contacts' ? 'Contact' : n === 'lists' ? 'ContactList' : n === 'campaigns' ? 'Campaign' : n === 'results' ? 'CampaignResult' : 'Call'), nextCursor: nullableStr }, required: [n, 'nextCursor'] });
  const base = { fresh: true } as const;
  const move = (summary: string, extra: Partial<Op> = {}): { post: object } => ({
    post: op({ ...base, summary, tag: 'Campaigns', params: [id], write: true, ok: ok('200', 'OK', ref('Campaign')), errors: ['404', '409', '422'], ...extra }),
  });
  return {
    '/v1/webhook-endpoints/{id}': { patch: op({ ...base, summary: 'Change the events of an endpoint, or turn a paused one back on. Its id and secret stay.', tag: 'Webhooks', params: [id], write: true,
      body: ref('WebhookEndpointUpdate'), ok: ok('200', 'OK', ref('WebhookEndpoint')), errors: ['404', '422'] }) },
    '/v1/webhook-deliveries/{id}/attempts': { get: op({ ...base, summary: 'Every try of one delivery: time, status code, the first part of the reply and the error.', tag: 'Webhooks', params: [id],
      ok: ok('200', 'OK', obj({ attempts: arrayOf('WebhookAttempt') })), errors: ['404'] }) },
    '/v1/starting-points': { get: op({ ...base, summary: 'The ready-made assistants you can start from.', tag: 'Assistants',
      ok: ok('200', 'OK', obj({ startingPoints: arrayOf('StartingPoint') })) }) },
    '/v1/agents': {
      get: op({ ...base, summary: 'List assistants.', tag: 'Assistants', params: [q('status', { enum: ['draft', 'published', 'paused', 'archived'] }), limit100, page],
        ok: ok('200', 'OK', list('agents')), errors: ['422'] }),
      post: op({ ...base, summary: 'Make an assistant from a starting point. It begins as a draft; wording, steps and voice are edited in the app.',
        tag: 'Assistants', write: true, body: ref('AgentCreate'), ok: ok('201', 'Created', ref('Agent')), errors: ['409', '422'] }),
    },
    '/v1/agents/{id}': { get: op({ ...base, summary: 'Get an assistant.', tag: 'Assistants', params: [id], ok: ok('200', 'OK', ref('Agent')), errors: ['404'] }) },
    '/v1/agents/{id}/publish': { post: op({ ...base, summary: 'Publish the newest draft, or `versionId`. An assistant that fails the checks (no opening line, no way to end) is 422 with the list.',
      tag: 'Assistants', params: [id], write: true, body: ref('AgentPublish'), bodyOptional: true, ok: ok('200', 'Published', ref('Agent')), errors: ['404', '409', '422'] }) },
    '/v1/agents/{id}/versions': { get: op({ ...base, summary: 'An assistant\'s versions, newest first.', tag: 'Assistants', params: [id, limit100, page],
      ok: ok('200', 'OK', list('versions')), errors: ['404', '422'] }) },
    '/v1/contacts': {
      get: op({ ...base, summary: 'List people.', tag: 'Contacts',
        params: [q('phone', str, 'Needs a key that may read contact details (403 otherwise).'), q('email', str, 'Needs a key that may read contact details (403 otherwise).'),
          q('externalId', str), q('listId', { type: 'string', format: 'uuid' }), q('tag', str), q('optedOut', { type: 'boolean' }), limit100, page],
        ok: ok('200', 'OK', list('contacts')), errors: ['422'] }),
      post: op({ ...base, summary: 'Add one person, or {"contacts": [...]} (1-100). A number already in the workspace updates that person and never makes a second: blank values do not erase, consent is only added to and a do-not-call entry is never cleared.',
        tag: 'Contacts', write: true, body: { oneOf: [ref('ContactCreate'), ref('ContactBatch')] },
        ok: { ...ok('201', 'Created (a new person, or a batch)', { oneOf: [ref('ContactCreated'), ref('ContactBatchCreated')] }), ...ok('200', 'The number was already here: that person is updated', ref('ContactCreated')) },
        errors: ['409', '422'] }),
    },
    '/v1/contacts/{id}': {
      get: op({ ...base, summary: 'Get a person.', tag: 'Contacts', params: [id], ok: ok('200', 'OK', ref('Contact')), errors: ['404'] }),
      patch: op({ ...base, summary: 'Change a person. Any field except the phone number.', tag: 'Contacts', params: [id], write: true, body: ref('ContactPatch'),
        ok: ok('200', 'OK', ref('Contact')), errors: ['404', '409', '422'] }),
      delete: op({ ...base, summary: 'Remove a person and everything about them.', tag: 'Contacts', params: [id], write: true,
        ok: { '204': { description: 'Removed' } }, errors: ['404'] }),
    },
    '/v1/contacts/{id}/opt-out': { post: op({ ...base, summary: 'The person asked not to be called: their number goes on the do-not-call list and queued calls to them are cancelled. Repeating it changes nothing. Only a person in the app can take it back.',
      tag: 'Contacts', params: [id], write: true, body: ref('OptOut'), bodyOptional: true, ok: ok('200', 'OK', ref('OptedOut')), errors: ['404', '422'] }) },
    '/v1/lists': {
      get: op({ ...base, summary: 'List your lists of people.', tag: 'Lists', params: [limit100, page], ok: ok('200', 'OK', list('lists')), errors: ['422'] }),
      post: op({ ...base, summary: 'Make a list. The name is unique in the workspace, ignoring capitals.', tag: 'Lists', write: true, body: ref('ListCreate'),
        ok: ok('201', 'Created', ref('ContactList')), errors: ['422'] }),
    },
    '/v1/lists/{id}/members': { post: op({ ...base, summary: 'Put up to 500 people on a list.', tag: 'Lists', params: [id], write: true, body: ref('ListMembers'),
      ok: ok('200', 'OK', ref('ListMembersAdded')), errors: ['404', '422'] }) },
    '/v1/lists/{id}/members/{contactId}': { delete: op({ ...base, summary: 'Take a person off a list.', tag: 'Lists', params: [id, contactId], write: true,
      ok: { '204': { description: 'Removed' } }, errors: ['404'] }) },
    '/v1/campaigns': {
      get: op({ ...base, summary: 'List campaigns.', tag: 'Campaigns', params: [q('status', { enum: ['draft', 'scheduled', 'running', 'paused', 'finished', 'cancelled'] }), limit100, page],
        ok: ok('200', 'OK', list('campaigns')), errors: ['422'] }),
      post: op({ ...base, summary: 'Make a campaign from lists. It is a draft until you start it. Editing, preview, duplicate and delete are in the app.',
        tag: 'Campaigns', write: true, body: ref('CampaignCreate'), ok: ok('201', 'Created', ref('Campaign')), errors: ['409', '422'] }),
    },
    '/v1/campaigns/{id}': { get: op({ ...base, summary: 'Get a campaign.', tag: 'Campaigns', params: [id], ok: ok('200', 'OK', ref('Campaign')), errors: ['404'] }) },
    '/v1/campaigns/{id}/start': move('Start now, or schedule the start when the campaign has a `startAt`. Every person passes the same call checks as a single call.'),
    '/v1/campaigns/{id}/pause': move('Pause. Pausing a paused campaign changes nothing and is not an error.'),
    '/v1/campaigns/{id}/resume': move('Continue a paused campaign; the checks run again.'),
    '/v1/campaigns/{id}/cancel': move('Cancel. This is final.'),
    '/v1/campaigns/{id}/retry': move('Try people again: each chosen person gets one more try. Opted-out people and invalid numbers are never tried again.',
      { body: ref('CampaignRetry') }),
    '/v1/campaigns/{id}/results': { get: op({ ...base, summary: 'How each person in a campaign ended up.', tag: 'Campaigns', params: [id, q('outcome', str), limit100, page],
      ok: ok('200', 'OK', list('results')), errors: ['404', '422'] }) },
    '/v1/calls': {
      get: op({ ...base, summary: 'List calls, newest first: calls to people and screening calls together.', tag: 'Calls',
        params: [q('from', { type: 'string', format: 'date-time' }), q('to', { type: 'string', format: 'date-time' }),
          q('status', { enum: ['queued', 'scheduled', 'placing', 'placed', 'completed', 'skipped', 'failed', 'cancelled'] }), q('agentId', { type: 'string', format: 'uuid' }),
          q('contactId', { type: 'string', format: 'uuid' }), q('campaignId', { type: 'string', format: 'uuid' }), q('direction', { enum: ['outbound', 'inbound'] }), limit100, page],
        ok: ok('200', 'OK', list('calls')), errors: ['422'] }),
      post: op({ ...base, summary: 'An assistant calls one person: send `contactId`, or `to` with `countryCode` and `consent`. The call is checked by the same gate as every call (consent, opt-out, country, hours, minutes, limits).',
        tag: 'Calls', write: true, body: ref('CallToContact'), ok: ok('202', 'Accepted: `queued`, or `scheduled` when it has to wait', ref('Call')), errors: ['404', '409', '422', '429', '503'] }),
    },
  };
}

/** Every sample of api-samples.ts becomes an `example` on its route, with the ids filled in as the page shows them. */
function attachExamples(paths: Record<string, Record<string, unknown>>): void {
  for (const sample of SAMPLES) {
    const item = paths[sample.route]?.[sample.method.toLowerCase()] as
      | { requestBody?: { content: Record<string, { examples?: Record<string, object> }> }; responses: Record<string, { content?: Record<string, { examples?: Record<string, object> }> }> }
      | undefined;
    if (!item) continue;
    const json = item.requestBody?.content['application/json'];
    if (json && sample.body !== undefined) (json.examples ??= {})[sample.id] = { summary: sample.id, value: sample.body };
    const answer = item.responses[String(sample.status)]?.content?.['application/json'];
    if (answer && sample.response !== null) (answer.examples ??= {})[sample.id] = { summary: sample.id, value: sample.response };
  }
}

function finishPaths(id: object, contactId: object, existing: Record<string, object>): Record<string, object> {
  const paths = { ...existing } as Record<string, Record<string, unknown>>;
  // A route that already has methods (DELETE /v1/webhook-endpoints/{id}) keeps them and gains the new one.
  for (const [route, ops] of Object.entries(r4Paths(id, contactId))) paths[route] = { ...paths[route], ...ops };
  attachExamples(paths);
  return paths;
}

export function buildOpenApi(): object {
  const components = Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => {
      const { $schema: _drop, ...js } = z.toJSONSchema(schema, {
        target: 'draft-2020-12',
        io: INPUT.has(name) ? 'input' : 'output',
      }) as Record<string, unknown>;
      return [name, js];
    }),
  );

  const jobId = uuidParam('jobId');
  const id = uuidParam('id');
  const contactId = uuidParam('contactId');

  return {
    openapi: '3.1.0',
    info: {
      title: 'HRVoice API',
      version: '1.0.0',
      // The developer page shows this script (with its own API address for {API}); test/api-samples.test.ts runs it.
      'x-quickstart': quickstartScript('{API}'),
      description:
        'Screen candidates by phone. Results never include scores or hire/reject advice. ' +
        'Calls through the API are placed in the calling hours your company sets in Settings (India time); outside them they are `scheduled`. ' +
        'Calls use prepaid minutes, charged by the second from when a person answers (unanswered, busy, voicemail and calls of 10 seconds or less are free). With no minutes left a call stays `scheduled` with reason `out_of_minutes` and goes out once minutes are added; while the membership is paused it stays `scheduled` with reason `membership_paused` and goes out when it resumes. ' +
        'HRVoice calls again when a call is not answered, is busy or reaches voicemail (up to the number of extra tries the company sets in Settings, 2 unless changed), and calls back at the time a person asks for ("call me at 6", up to 3 times). Each of these is its own call with its own id and its own `call.completed` or `call.failed` event; until it is made it is `scheduled`, and the company can cancel it from the dashboard (its status is then `cancelled`). A call where the person asked to be called later ends as `call.failed` with failureReason `callback_requested`; the time they were on the line is still charged. ' +
        'Errors share one envelope (see the Error schema). ' +
        'Each key may make 600 requests a minute, counted across all our servers: the 601st gets 429 `rate_limited`, and every answer carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`, with `Retry-After` on the 429. ' +
        'A practice key (`nx_test_`) sees and makes only practice things (assistants, people, lists, campaigns and calls): they use a practice phone line, so no one is really called, and their webhooks say `livemode: false`. The first 10 minutes of practice are free for a company; after that practice calls use its minutes. A live key cannot read them. ' +
        'Version rule: /v1 changes only by adding (new routes, new optional fields, new values in a list). Removing or renaming a route or field, or changing what one means, is a new version: /v2 is announced 90 days ahead and /v1 keeps running beside it.',
    },
    servers: [{ url: '/' }],
    security: [{ bearerAuth: [] }],
    tags: ['Account', 'Jobs', 'Candidates', 'Calls', 'Usage', 'Webhooks', 'Candidate links', 'Support', 'Assistants', 'Contacts', 'Lists', 'Campaigns'].map((name) => ({ name })),
    paths: finishPaths(id, contactId, {
      '/v1/ping': { get: op({ summary: 'Check the key and name its company.', tag: 'Account',
        ok: ok('200', 'OK', obj({ organizationId: { type: 'string', format: 'uuid' },
          apiKey: { oneOf: [obj({ id: str, mode: { enum: ['live', 'test'] } }), { type: 'null' }] } })) }) },
      '/v1/openapi.json': { get: op({ summary: 'This document.', tag: 'Account', noAuth: true,
        ok: ok('200', 'OpenAPI 3.1 document', { type: 'object' }) }) },
      '/v1/jobs': {
        get: op({ summary: 'List jobs.', tag: 'Jobs', ok: ok('200', 'OK', obj({ jobs: arrayOf('Job') })) }),
        post: op({ summary: 'Create a job.', tag: 'Jobs', write: true, body: ref('JobCreate'),
          ok: ok('201', 'Created', ref('Job')), errors: ['409', '422'] }),
      },
      '/v1/jobs/{id}': {
        get: op({ summary: 'Get a job.', tag: 'Jobs', params: [id], ok: ok('200', 'OK', ref('Job')), errors: ['404'] }),
        patch: op({ summary: 'Update a job.', tag: 'Jobs', params: [id], write: true, body: ref('JobPatch'),
          ok: ok('200', 'OK', ref('Job')), errors: ['404', '409', '422'] }),
      },
      '/v1/jobs/{jobId}/candidates': {
        get: op({ summary: 'List a job\'s candidates, optionally only those matching externalId or phone.', tag: 'Candidates',
          params: [jobId, limit, page,
            { name: 'externalId', in: 'query', schema: str, description: 'Your own id for the candidate.' },
            { name: 'phone', in: 'query', schema: str,
              description: 'Matched on the last 10 digits. Needs a key whose creator may read contact details (403 otherwise).' }],
          ok: ok('200', 'OK', obj({ candidates: arrayOf('Candidate'), nextCursor: nullableStr })), errors: ['404'] }),
        post: op({
          summary: 'Add one candidate, or {"candidates": [...]} (1-100). Same externalId updates in place.',
          tag: 'Candidates', params: [jobId], write: true,
          body: { oneOf: [ref('CandidateCreate'), ref('CandidateBatch')] },
          ok: {
            ...ok('201', 'Created (single candidate, or a batch)', {
              oneOf: [ref('CandidateCreated'), ref('CandidateBatchCreated')] }),
            ...ok('200', 'Existing candidate updated by externalId', ref('CandidateCreated')),
          },
          errors: ['404', '409', '422'] }),
      },
      '/v1/jobs/{jobId}/candidates/{id}': {
        get: op({ summary: 'Get a candidate.', tag: 'Candidates', params: [jobId, id],
          ok: ok('200', 'OK', ref('Candidate')), errors: ['404'] }),
      },
      '/v1/jobs/{jobId}/candidates/{id}/results': {
        get: op({ summary: 'Latest screen result.', tag: 'Candidates', params: [jobId, id],
          ok: ok('200', 'OK', ref('Result')), errors: ['404'] }),
      },
      '/v1/jobs/{jobId}/candidates/{id}/calls': {
        post: op({ summary: 'Queue a screening call.', tag: 'Calls', params: [jobId, id], write: true, body: ref('CallCreate'), bodyOptional: true,
          ok: ok('202', 'Accepted; poll GET /v1/calls/{id} or use webhooks', ref('Call')),
          errors: ['404', '409', '422', '429', '503'] }),
      },
      '/v1/calls/{id}': {
        get: op({ summary: 'Get a call and its result.', tag: 'Calls', params: [id],
          ok: ok('200', 'OK', ref('Call')), errors: ['404'] }),
      },
      '/v1/calls/{id}/recording': {
        get: op({ summary: 'Recording audio.', tag: 'Calls', params: [id],
          ok: { '200': { description: 'Audio', content: { 'audio/*': { schema: { type: 'string', format: 'binary' } } } } },
          errors: ['404'] }),
      },
      '/v1/usage': {
        get: op({ summary: 'Calls placed, minutes used by the second, and minutes left.', tag: 'Usage',
          params: [{ name: 'month', in: 'query', schema: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } }],
          ok: ok('200', 'OK', ref('Usage')), errors: ['422'] }),
      },
      '/v1/webhook-endpoints': {
        get: op({ summary: 'List webhook endpoints.', tag: 'Webhooks',
          ok: ok('200', 'OK', obj({ endpoints: arrayOf('WebhookEndpoint') })) }),
        post: op({ summary: 'Create an endpoint. The secret is returned only here.', tag: 'Webhooks', write: true,
          body: ref('WebhookEndpointCreate'),
          ok: { '201': { description: 'Created. Location is the endpoint\'s URL (DELETE it to unsubscribe).',
            headers: { Location: { schema: str } }, content: json(ref('WebhookEndpointCreated')) } },
          errors: ['409', '422'] }),
      },
      '/v1/webhook-endpoints/{id}': {
        delete: op({ summary: 'Delete an endpoint.', tag: 'Webhooks', params: [id], write: true,
          ok: ok('200', 'Deleted', obj({ deleted: { type: 'boolean' } })), errors: ['404', '409'] }),
      },
      '/v1/events': {
        get: op({ summary: 'The latest call events, rebuilt in the shape webhooks deliver (sample data for no-code tools).',
          tag: 'Webhooks',
          params: [{ name: 'type', in: 'query', schema: { enum: ['call.completed', 'call.failed'] } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 10, default: 3 } }],
          ok: ok('200', 'OK', obj({ events: arrayOf('WebhookEvent') })), errors: ['422'] }),
      },
      '/v1/webhook-deliveries': {
        get: op({ summary: 'Delivery log.', tag: 'Webhooks',
          params: [{ name: 'status', in: 'query', schema: { enum: ['pending', 'delivered', 'failed'] } }],
          ok: ok('200', 'OK', obj({ deliveries: arrayOf('WebhookDelivery') })), errors: ['422'] }),
      },
      '/v1/webhook-deliveries/{id}/resend': {
        post: op({ summary: 'Re-queue the same delivery for another round of attempts.', tag: 'Webhooks', params: [id], write: true,
          ok: ok('201', 'Queued', ref('WebhookDelivery')), errors: ['404', '409'] }),
      },
      '/v1/tickets': {
        get: op({ summary: 'List the company\'s support tickets, newest first.', tag: 'Support', params: [limit, page],
          ok: ok('200', 'OK', obj({ tickets: arrayOf('Ticket'), nextCursor: nullableStr })), errors: ['422'] }),
        post: op({ summary: 'Raise a ticket. The company\'s recent integration errors are attached for support automatically.',
          tag: 'Support', write: true, body: ref('TicketCreate'), ok: ok('201', 'Created', ref('Ticket')), errors: ['404', '422'] }),
      },
      '/v1/tickets/{id}': {
        get: op({ summary: 'A ticket and its messages.', tag: 'Support', params: [id], ok: ok('200', 'OK', ref('Ticket')), errors: ['404'] }),
      },
      '/v1/tickets/{id}/messages': {
        post: op({ summary: 'Reply on a ticket.', tag: 'Support', params: [id], write: true, body: ref('TicketMessageCreate'),
          ok: ok('201', 'Created', ref('TicketMessage')), errors: ['404', '422'] }),
      },
      '/v1/jobs/{jobId}/candidate-links': {
        post: op({ summary: 'Mint a link the candidate opens to consent and give their number.',
          tag: 'Candidate links', params: [jobId], body: ref('CandidateLinkCreate'),
          ok: ok('201', 'Created', obj({ url: str, expiresAt: str })), errors: ['404', '409', '422'] }),
      },
      '/public/candidate-links/{token}': {
        get: op({ summary: 'Describe a link (no auth, rate limited).', tag: 'Candidate links', noAuth: true,
          params: [token], ok: ok('200', 'OK', obj({ companyName: str, jobTitle: str, fullName: nullableStr, expiresAt: str })),
          errors: ['404', '429'] }),
        post: op({ summary: 'Candidate submits number and consent; a call is queued (no auth, rate limited).',
          tag: 'Candidate links', noAuth: true, params: [token], body: ref('CandidateLinkSubmit'),
          ok: ok('201', 'Accepted', obj({ scheduledFor: nullableStr })),
          errors: ['404', '409', '422', '429', '503'] }),
      },
    }),
    webhooks: {
      'call.completed': webhookOp('call.completed'),
      'call.failed': webhookOp('call.failed'),
      'ticket.updated': {
        post: {
          ...webhookOp('ticket.updated').post,
          summary: 'Sent when HRVoice support replies to a ticket or changes its status.',
          requestBody: { required: true, content: json(ref('TicketEvent')) },
        },
      },
    },
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'nx_live_... or nx_test_...' } },
      parameters: {
        IdempotencyKey: {
          name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', maxLength: 255 },
          description: 'Same key, method and path within 24 h replays the stored status and body.',
        },
      },
      schemas: components,
    },
  };
}
