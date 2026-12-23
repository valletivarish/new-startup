/**
 * The documented samples of the /v1 routes that came with R4 (assistants, people, lists, campaigns, calls), and the
 * quickstart. They are data: the API description carries each as an `example`, the developer page shows them, and
 * test/api-samples.test.ts sends every one with a practice key and fails when an answer no longer has the documented
 * shape (BRD 05 N3, N4). City Foods is the example company; numbers are made up.
 *
 * `route` is the path as the API description writes it; `path` is what is sent, with {name} filled from earlier answers.
 * `save` keeps a value of the answer (a dotted path) under a name for the steps after it.
 */

export interface ApiSample {
  /** A short name, unique. */
  id: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  route: string;
  path: string;
  body?: unknown;
  status: number;
  /** An answer in the documented shape; null for 204. */
  response: unknown;
  save?: Record<string, string>;
}

const ID = {
  agent: '5d0a6a7e-4c4b-4f5e-9d3a-2b6f4a1c9e01',
  version: '7a1f0c52-8b1e-4d6c-a3f2-6e9b2c4d8a02',
  contact: '3c9e7b14-2f6a-4a8d-b5c1-9d4e6f7a0b03',
  contact2: '8e2b5d90-1a7c-4c3f-8e6b-3f1a9c5d7b04',
  list: '1f4c8a36-6b2d-4e9a-a7c3-5d8b1e0f2c05',
  campaign: '9b6d3e58-0c4a-4f1b-b2d7-7a5c9e3f1d06',
  call: '4a8f2c71-3e5b-4d0c-9a6e-1b7d4f8c2e07',
};
const AT = '2026-12-23T10:00:00.000Z';

const agent = (status: 'draft' | 'published') => ({
  id: ID.agent,
  name: 'City Foods order check',
  status,
  startingPoint: 'order_confirmation',
  language: 'en',
  purpose: 'service',
  direction: 'outbound',
  publishedVersionId: status === 'published' ? ID.version : null,
  createdAt: AT,
  updatedAt: AT,
});

const contact = (id: string, name: string, phone: string) => ({
  id,
  externalId: null,
  fullName: name,
  phone,
  email: null,
  countryCode: '+91',
  language: null,
  timeZone: 'Asia/Kolkata',
  fields: { order_number: 'A1042', items: 'two pizzas', amount: 640, address: '12 MG Road' },
  tags: [],
  optedOut: false,
  consents: [{ purpose: 'service', status: 'given', source: 'api', at: AT }],
  createdAt: AT,
  updatedAt: AT,
});

const callRecord = (status: string) => ({
  id: ID.call,
  status,
  reason: null,
  notBefore: null,
  candidateId: null,
  jobId: null,
  result: null,
  agentId: ID.agent,
  contactId: ID.contact,
  campaignId: null,
  direction: 'outbound',
  outcome: null,
  results: {},
  metadata: { crmRow: '42' },
});

const counts = (waiting: number, done = 0) => ({ waiting, callingNow: 0, willRetry: 0, done, didntConnect: 0, skipped: 0 });
const campaign = (status: string, c = counts(0)) => ({
  id: ID.campaign,
  name: 'Evening order checks',
  agentId: ID.agent,
  agentVersionId: status === 'draft' ? null : ID.version,
  status,
  listIds: [ID.list],
  leaveOutListIds: [],
  counts: c,
  createdAt: AT,
  startedAt: status === 'draft' ? null : AT,
  finishedAt: status === 'cancelled' ? AT : null,
});

const ORDER = { order_number: 'A1042', items: 'two pizzas', amount: 640, address: '12 MG Road' };

export const SAMPLES: readonly ApiSample[] = [
  {
    id: 'starting-points', method: 'GET', route: '/v1/starting-points', path: '/v1/starting-points', status: 200,
    response: { startingPoints: [{ key: 'order_confirmation', name: 'Confirm orders', description: 'Calls a person about an order they placed.', direction: 'outbound' }] },
  },
  {
    id: 'agent-create', method: 'POST', route: '/v1/agents', path: '/v1/agents', status: 201,
    body: { name: 'City Foods order check', startingPoint: 'order_confirmation', language: 'en' },
    response: agent('draft'), save: { agentId: 'id' },
  },
  { id: 'agent-list', method: 'GET', route: '/v1/agents', path: '/v1/agents', status: 200, response: { agents: [agent('draft')], nextCursor: null } },
  { id: 'agent-get', method: 'GET', route: '/v1/agents/{id}', path: '/v1/agents/{agentId}', status: 200, response: agent('draft') },
  {
    id: 'agent-publish', method: 'POST', route: '/v1/agents/{id}/publish', path: '/v1/agents/{agentId}/publish', body: {}, status: 200,
    response: agent('published'),
  },
  {
    id: 'agent-versions', method: 'GET', route: '/v1/agents/{id}/versions', path: '/v1/agents/{agentId}/versions', status: 200,
    response: { versions: [{ id: ID.version, number: 1, publishedAt: AT }], nextCursor: null },
  },
  {
    id: 'contact-create', method: 'POST', route: '/v1/contacts', path: '/v1/contacts', status: 201,
    body: { phone: '+91 98100 00701', countryCode: '+91', fullName: 'Asha Rao', fields: ORDER, consent: { purpose: 'service', given: true } },
    response: { ...contact(ID.contact, 'Asha Rao', '+919810000701'), created: true }, save: { contactId: 'id' },
  },
  {
    id: 'contact-batch', method: 'POST', route: '/v1/contacts', path: '/v1/contacts', status: 201,
    body: { contacts: [{ phone: '+91 98100 00702', fullName: 'Ravi Nair', fields: ORDER, consent: { purpose: 'service', given: true } }] },
    response: { contacts: [{ ...contact(ID.contact2, 'Ravi Nair', '+919810000702'), created: true }] }, save: { contactId2: 'contacts.0.id' },
  },
  { id: 'contact-list', method: 'GET', route: '/v1/contacts', path: '/v1/contacts', status: 200, response: { contacts: [contact(ID.contact, 'Asha Rao', '+919810000701')], nextCursor: null } },
  { id: 'contact-get', method: 'GET', route: '/v1/contacts/{id}', path: '/v1/contacts/{contactId}', status: 200, response: contact(ID.contact, 'Asha Rao', '+919810000701') },
  {
    id: 'contact-patch', method: 'PATCH', route: '/v1/contacts/{id}', path: '/v1/contacts/{contactId}', body: { tags: ['vip'] }, status: 200,
    response: { ...contact(ID.contact, 'Asha Rao', '+919810000701'), tags: ['vip'] },
  },
  {
    id: 'list-create', method: 'POST', route: '/v1/lists', path: '/v1/lists', body: { name: 'City Foods evening orders' }, status: 201,
    response: { id: ID.list, name: 'City Foods evening orders', memberCount: 0, createdAt: AT }, save: { listId: 'id' },
  },
  {
    id: 'list-members', method: 'POST', route: '/v1/lists/{id}/members', path: '/v1/lists/{listId}/members', body: { contactIds: ['{contactId}', '{contactId2}'] }, status: 200,
    response: { added: 2, alreadyIn: 0 },
  },
  {
    id: 'list-all', method: 'GET', route: '/v1/lists', path: '/v1/lists', status: 200,
    response: { lists: [{ id: ID.list, name: 'City Foods evening orders', memberCount: 2, createdAt: AT }], nextCursor: null },
  },
  {
    id: 'call-create', method: 'POST', route: '/v1/calls', path: '/v1/calls', status: 202,
    body: { agentId: '{agentId}', contactId: '{contactId}', variables: { order_number: 'A1042' }, metadata: { crmRow: '42' } },
    response: callRecord('queued'), save: { callId: 'id' },
  },
  { id: 'call-get', method: 'GET', route: '/v1/calls/{id}', path: '/v1/calls/{callId}', status: 200, response: callRecord('queued') },
  {
    id: 'call-list', method: 'GET', route: '/v1/calls', path: '/v1/calls?from={from}&to={to}', status: 200,
    response: { calls: [callRecord('queued')], nextCursor: null },
  },
  {
    id: 'campaign-create', method: 'POST', route: '/v1/campaigns', path: '/v1/campaigns', status: 201,
    body: { name: 'Evening order checks', agentId: '{agentId}', listIds: ['{listId}'], maxConcurrent: 2, hours: { start: 9, end: 20 }, details: { offer: 'Free delivery today' } },
    response: campaign('draft'), save: { campaignId: 'id' },
  },
  { id: 'campaign-list', method: 'GET', route: '/v1/campaigns', path: '/v1/campaigns', status: 200, response: { campaigns: [campaign('draft')], nextCursor: null } },
  { id: 'campaign-get', method: 'GET', route: '/v1/campaigns/{id}', path: '/v1/campaigns/{campaignId}', status: 200, response: campaign('draft') },
  {
    id: 'campaign-start', method: 'POST', route: '/v1/campaigns/{id}/start', path: '/v1/campaigns/{campaignId}/start', status: 200,
    response: campaign('running', counts(2)),
  },
  { id: 'campaign-pause', method: 'POST', route: '/v1/campaigns/{id}/pause', path: '/v1/campaigns/{campaignId}/pause', status: 200, response: campaign('paused', counts(2)) },
  { id: 'campaign-resume', method: 'POST', route: '/v1/campaigns/{id}/resume', path: '/v1/campaigns/{campaignId}/resume', status: 200, response: campaign('running', counts(2)) },
  {
    id: 'campaign-results', method: 'GET', route: '/v1/campaigns/{id}/results', path: '/v1/campaigns/{campaignId}/results', status: 200,
    response: { results: [{ contactId: ID.contact, status: 'waiting', outcome: null, callId: null, attempts: 0, lastAttemptAt: null }], nextCursor: null },
  },
  { id: 'campaign-cancel', method: 'POST', route: '/v1/campaigns/{id}/cancel', path: '/v1/campaigns/{campaignId}/cancel', status: 200, response: campaign('cancelled', counts(0)) },
  {
    // Only a finished campaign can be tried again: on this cancelled one the answer shows the error shape.
    id: 'campaign-retry', method: 'POST', route: '/v1/campaigns/{id}/retry', path: '/v1/campaigns/{campaignId}/retry', body: { reasons: ['no_answer', 'busy'] }, status: 409,
    response: { code: 'conflict', message: 'A cancelled campaign can’t be started.', request_id: '2f1b0c9e-7d43-4e8a-9b5c-0a6d3e1f8b08' },
  },
  {
    id: 'contact-opt-out', method: 'POST', route: '/v1/contacts/{id}/opt-out', path: '/v1/contacts/{contactId}/opt-out', body: { note: 'Asked by email' }, status: 200,
    response: { contactId: ID.contact, optedOut: true, at: AT },
  },
  { id: 'list-remove', method: 'DELETE', route: '/v1/lists/{id}/members/{contactId}', path: '/v1/lists/{listId}/members/{contactId2}', status: 204, response: null },
  { id: 'contact-delete', method: 'DELETE', route: '/v1/contacts/{id}', path: '/v1/contacts/{contactId2}', status: 204, response: null },
];

/** The same sample for a route and method; a route with two (one contact, a batch) shows the first. */
export function sampleFor(method: string, route: string): ApiSample | undefined {
  return SAMPLES.find((s) => s.method === method.toUpperCase() && s.route === route);
}

/**
 * The quickstart: a practice call on the fake line from a clean machine with only a shell and curl. `api` is the
 * address of the API; the test runs this very text against a server on this machine.
 */
export function quickstartScript(api: string): string {
  return `# 1. Your practice key: Settings, Developers, Create key, Practice. Practice calls use a practice phone line: no one's phone rings, and your first 10 minutes are free.
export HRVOICE_API_KEY=nx_test_...
API=\${HRVOICE_API:-${api}}
AUTH="Authorization: Bearer $HRVOICE_API_KEY"
TYPE="Content-Type: application/json"
first_id() { grep -o '"id":"[^"]*"' | head -n 1 | cut -d'"' -f4; }

# 2. An assistant made from a starting point, then published.
AGENT=$(curl -sS "$API/v1/agents" -H "$AUTH" -H "$TYPE" \\
  -d "{\\"name\\":\\"City Foods order check $(date +%s)\\",\\"startingPoint\\":\\"order_confirmation\\"}" | first_id)
curl -sS -X POST "$API/v1/agents/$AGENT/publish" -H "$AUTH" -H "$TYPE" -d '{}' > /dev/null

# 3. The person to call, with a record that they agreed to be called.
CONTACT=$(curl -sS "$API/v1/contacts" -H "$AUTH" -H "$TYPE" \\
  -d '{"phone":"+91 98100 00701","fullName":"Asha Rao","consent":{"purpose":"service","given":true}}' | first_id)

# 4. The call. It is queued and goes out on the fake line.
CALL=$(curl -sS "$API/v1/calls" -H "$AUTH" -H "$TYPE" \\
  -d "{\\"agentId\\":\\"$AGENT\\",\\"contactId\\":\\"$CONTACT\\"}" | first_id)
echo "Call $CALL"

# 5. Read it back. "status" moves from queued to placed to completed.
curl -sS "$API/v1/calls/$CALL" -H "$AUTH"`;
}
