/** The webhook events: their names, plain words, groups and an example of each (Settings, Developers and /developers). */

export const WEBHOOK_EVENTS = [
  'call.started',
  'call.completed',
  'call.failed',
  'call.analyzed',
  'contact.created',
  'contact.updated',
  'contact.opted_out',
  'contact.deleted',
  'campaign.finished',
  'action.completed',
  'action.failed',
  'minutes.low',
  'ticket.updated',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** What each event means, in plain words. */
export const EVENT_INFO: Record<WebhookEvent, string> = {
  'call.started': 'A call began.',
  'call.completed': 'A call finished: how it went and what was found out.',
  'call.failed': 'A call could not go ahead: no answer, voicemail, skipped or an error. Also sent when the person asked to be called later.',
  'call.analyzed': 'The results of a call are ready.',
  'contact.created': 'A person was added.',
  'contact.updated': 'A person’s details changed.',
  'contact.opted_out': 'A person asked not to be called.',
  'contact.deleted': 'A person was removed.',
  'campaign.finished': 'A campaign has called everyone it could.',
  'action.completed': 'An assistant looked something up or changed something in your own system during a call.',
  'action.failed': 'An assistant could not do that during a call.',
  'minutes.low': 'Your minutes are running low.',
  'ticket.updated': 'A support ticket you raised got a reply or changed status.',
};

const CALL = { callId: '8f9d…', agentId: '51fa…', contactId: '32db…', campaignId: null, direction: 'outbound', isTest: true };
const DATA: Record<WebhookEvent, object> = {
  'call.started': CALL,
  'call.completed': { ...CALL, outcome: 'confirmed', results: { order_confirmed: true }, metadata: {} },
  'call.failed': { ...CALL, outcome: 'no_answer', results: {}, metadata: {} },
  'call.analyzed': { ...CALL, outcome: 'confirmed', results: { order_confirmed: true, delivery_slot: 'evening' }, metadata: {} },
  'contact.created': { contactId: '32db…', externalId: 'crm-42', isTest: true, source: 'api' },
  'contact.updated': { contactId: '32db…', externalId: 'crm-42', isTest: true, source: 'api', changed: ['email', 'tags'] },
  'contact.opted_out': { contactId: '32db…', externalId: 'crm-42', isTest: true, source: 'api' },
  'contact.deleted': { contactId: '32db…', externalId: 'crm-42', isTest: true, source: 'manual' },
  'campaign.finished': { campaignId: '41e9…', counts: { waiting: 0, callingNow: 0, willRetry: 0, done: 4, didntConnect: 0, skipped: 0 } },
  'action.completed': { callId: '8f9d…', actionId: '7c1a…', action: 'Look up an order', status: 'done', httpStatus: 200, durationMs: 412 },
  'action.failed': { callId: '8f9d…', actionId: '7c1a…', action: 'Confirm an order', status: 'failed', httpStatus: 500, durationMs: 1203 },
  'minutes.low': { minutesLeft: 18, threshold: 20 },
  'ticket.updated': { ticketId: '5b2e…', status: 'answered' },
};

/** One whole event as we send it, as pretty JSON. Calls and people events from a practice key say livemode false. */
export const eventExample = (type: WebhookEvent): string =>
  JSON.stringify(
    {
      id: 'evt_3b0f6c2e-…',
      type,
      createdAt: '2026-12-23T10:42:07.000Z',
      ...(type.startsWith('call.') || type.startsWith('contact.') ? { livemode: false } : {}),
      data: DATA[type],
    },
    null,
    2,
  );

/** A short name for each event, for lists: "Call finished". */
export const EVENT_LABEL: Record<WebhookEvent, string> = {
  'call.started': 'Call started',
  'call.completed': 'Call finished',
  'call.failed': 'Call failed',
  'call.analyzed': 'Call results ready',
  'contact.created': 'Person added',
  'contact.updated': 'Person changed',
  'contact.opted_out': 'Person opted out',
  'contact.deleted': 'Person removed',
  'campaign.finished': 'Campaign finished',
  'action.completed': 'Action done',
  'action.failed': 'Action failed',
  'minutes.low': 'Minutes running low',
  'ticket.updated': 'Ticket updated',
};

/** "Call finished, Person added"; an event this screen does not know keeps its name. */
export const eventsWords = (events: readonly string[]) =>
  events.map((e) => (Object.hasOwn(EVENT_LABEL, e) ? EVENT_LABEL[e as WebhookEvent] : e)).join(', ');

/** The events in groups, for choosing. Call events carry what was said, so they need permission to read transcripts. */
export const EVENT_GROUPS: { label: string; events: readonly WebhookEvent[]; needsTranscripts?: boolean }[] = [
  { label: 'Calls', events: ['call.started', 'call.completed', 'call.failed', 'call.analyzed'], needsTranscripts: true },
  { label: 'People', events: ['contact.created', 'contact.updated', 'contact.opted_out', 'contact.deleted'] },
  { label: 'Campaigns', events: ['campaign.finished'] },
  { label: 'Assistant actions', events: ['action.completed', 'action.failed'] },
  { label: 'Account', events: ['minutes.low', 'ticket.updated'] },
];

/** What a new endpoint listens to when nothing else is chosen: the three that always existed. */
export const DEFAULT_EVENTS: WebhookEvent[] = ['call.completed', 'call.failed'];

