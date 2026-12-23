/**
 * Starting points (BRD 01 section M): a filled-in configuration plus the words the chooser shows. They are data. Adding
 * one is adding an entry to STARTING_POINTS; the list route, creating, the publish check and the tests pick it up.
 *
 * The call names the company before the greeting, so greetings here never do (the default greeting says "automated
 * assistant"; the customer may edit those words). A sentence whose {{field}} is empty is not spoken, so each field sits
 * in a sentence of its own and the rest still reads whole. Example company in tests: City Foods.
 */

import { DEFAULT_VOICE, voiceName } from '../hiring/voice.js';
import { AgentConfiguration } from './configuration.js';

/** What a person's saved list needs to hold for a starting point to work (a field on each contact). */
export interface ContactFieldNeed {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date';
  /** What practice says for it, so the opening reads whole before any real person is behind it. */
  sample: string;
}

export interface StartingPoint {
  key: string;
  /** Raised when the starting point's data changes in a way that matters for assistants made from it. */
  version: number;
  name: string;
  /** One or two plain sentences for the chooser card. */
  summary: string;
  direction: 'outgoing' | 'incoming';
  /** The answer to "Will this call help decide someone's job, credit, health or home?" shown selected when creating. */
  affectsAPerson: boolean;
  /** The fields a contact must carry for the {{variables}} in the words to be filled. */
  contactFields: readonly ContactFieldNeed[];
  /** Settings kept elsewhere that this starting point reads instead of copying. */
  sharedSettings: 'receptionist' | null;
  /** What must exist before an assistant made from it can be published; the publish check says in plain words what is missing. */
  needs?: readonly ('calendar' | 'documents')[];
  /** The configuration input; everything not named takes the contract's default. startingPoint, direction and affectsAPerson are added from this entry. */
  configuration: Record<string, unknown>;
}

export const STARTING_POINTS: readonly StartingPoint[] = [
  {
    key: 'reception',
    version: 1,
    name: 'Answer my phone',
    summary: 'Answers calls to your business, gives your opening hours, books an appointment or takes a message, and emails you each call.',
    direction: 'incoming',
    affectsAPerson: false,
    contactFields: [],
    // Hours, notes, the calendar and the email for messages live in Settings, under Receptionist.
    sharedSettings: 'receptionist',
    configuration: {
      identity: { persona: 'Calm and helpful, like a good person on the front desk. Keeps answers short.' },
      purpose: 'Answer the business phone, give opening hours and basic information, book an appointment or take a message.',
      callPurpose: 'service',
      conversation: {
        greeting: "I'm an automated assistant. How can I help you today?",
        closing: 'Thank you for calling. Goodbye.',
      },
      fields: [
        { key: 'caller_name', label: 'May I have your name?', type: 'text' },
        { key: 'reason', label: 'What can we help you with?', type: 'text' },
        { key: 'callback_number', label: 'What is the best number to call you back on?', type: 'text' },
        { key: 'appointment_time', label: 'What day and time would suit you?', type: 'text', ask: false },
        { key: 'message', label: 'What message should we pass on?', type: 'text', ask: false },
      ],
      outcomes: [
        { code: 'booked', label: 'Booked', when: 'An appointment was booked.' },
        { code: 'message_taken', label: 'Message taken', when: 'The person left a message for the team.' },
        { code: 'answered', label: 'Answered', when: 'The question was answered and nothing else was needed.' },
        { code: 'needs_a_person', label: 'Needs you', when: 'Someone from the team should get back to them.', flag: 'callback_wanted' },
      ],
    },
  },
  {
    key: 'appointment_reminder',
    version: 1,
    name: 'Remind people of appointments',
    summary: 'Calls a person before their appointment and asks them to confirm. If they cannot come, it saves a time that would suit them.',
    direction: 'outgoing',
    affectsAPerson: false,
    // Text, not a date: a date holds no time of day, and the words saved here are the words spoken.
    contactFields: [{ key: 'appointment_time', label: 'Appointment day and time', type: 'text', sample: 'Friday at 4 pm' }],
    sharedSettings: null,
    configuration: {
      purpose: 'Remind the person of their appointment and ask them to confirm.',
      callPurpose: 'service',
      conversation: {
        greeting: "I'm an automated assistant, calling to remind you about your appointment. It's set for {{appointment_time}}.",
        closing: 'Thank you. Goodbye.',
      },
      fields: [
        { key: 'confirmed', label: 'Will you be able to make it?', type: 'yes_no', required: true },
        { key: 'new_time', label: 'When would suit you instead?', type: 'text', ask: false },
      ],
      outcomes: [
        { code: 'confirmed', label: 'Confirmed', when: 'They will come to the appointment.' },
        { code: 'reschedule', label: 'Wants to reschedule', when: 'They cannot come and asked for another time. Save the time they prefer.', flag: 'callback_wanted' },
        { code: 'cancelled', label: 'Cancelled', when: 'They do not want the appointment any more.' },
      ],
    },
  },
  {
    key: 'order_confirmation',
    version: 1,
    name: 'Confirm orders',
    summary: 'Calls a person about an order they placed, reads the order back, and saves whether it is right, needs a change or should be cancelled.',
    direction: 'outgoing',
    affectsAPerson: false,
    contactFields: [
      { key: 'order_number', label: 'Order number', type: 'text', sample: 'A1042' },
      { key: 'items', label: 'Items', type: 'text', sample: 'two pizzas and a salad' },
      { key: 'amount', label: 'Amount', type: 'number', sample: '640' },
      { key: 'address', label: 'Delivery address', type: 'text', sample: '12 MG Road' },
    ],
    sharedSettings: null,
    configuration: {
      purpose: 'Confirm an order with the person who placed it before it ships.',
      callPurpose: 'service',
      conversation: {
        greeting: "I'm an automated assistant, calling about your order. The order number is {{order_number}}.",
        instructions:
          'Read the order back: the items {{items}}, the amount {{amount}} rupees and the delivery address {{address}}. Leave out anything that is missing and do not mention it. Ask if everything is right. If not, ask what should change.',
        closing: 'Thank you. Goodbye.',
      },
      fields: [
        { key: 'order_confirmed', label: 'Is your order right?', type: 'yes_no', required: true },
        { key: 'change_wanted', label: 'What would you like to change?', type: 'text', ask: false },
        { key: 'new_address', label: 'What is the new delivery address?', type: 'text', ask: false },
      ],
      outcomes: [
        { code: 'confirmed', label: 'Confirmed', when: 'The order is right as it is.' },
        { code: 'change', label: 'Change', when: 'They want something changed. Save what to change.' },
        { code: 'cancel', label: 'Cancel', when: 'They want to cancel the order.' },
        { code: 'could_not_confirm', label: 'Could not confirm', when: 'The call ended before they answered.' },
      ],
    },
  },
  {
    key: 'survey',
    version: 1,
    name: 'Ask a few survey questions',
    summary: 'Asks a short set of questions about a recent visit or order and saves each answer in a table you can export. You can try it in your browser.',
    direction: 'outgoing',
    affectsAPerson: false,
    contactFields: [],
    sharedSettings: null,
    configuration: {
      purpose: 'Ask a short set of questions about a recent visit and save each answer.',
      // Sales and marketing until a lawyer says otherwise (ruling 31): heard in the browser, rings nobody.
      callPurpose: 'promotional',
      conversation: {
        greeting: "I'm an automated assistant. We would love to ask you a few quick questions about your recent visit. It takes about two minutes.",
        closing: 'Thank you for your time. Goodbye.',
      },
      fields: [
        { key: 'rating', label: 'How would you rate your visit, from 1 to 5?', type: 'rating' },
        { key: 'would_return', label: 'Would you visit us again?', type: 'yes_no' },
        { key: 'heard_from', label: 'How did you first hear about us?', type: 'choice', options: ['A friend', 'Online', 'Passing by', 'Something else'] },
        { key: 'group_size', label: 'How many people were in your group?', type: 'number' },
        { key: 'comment', label: 'Is there anything else you would like to tell us?', type: 'text' },
      ],
      outcomes: [
        { code: 'completed', label: 'Completed', when: 'They answered every question.' },
        { code: 'partly_completed', label: 'Partly completed', when: 'They answered some questions and stopped.' },
        { code: 'declined', label: 'Declined', when: 'They did not want to answer.' },
      ],
    },
  },
  {
    key: 'feedback',
    version: 1,
    name: 'Collect feedback',
    summary: 'Asks for a rating from 1 to 5 and one comment. A low rating is marked for someone to follow up. You can try it in your browser.',
    direction: 'outgoing',
    affectsAPerson: false,
    contactFields: [],
    sharedSettings: null,
    configuration: {
      purpose: 'Ask how their recent experience was, as a rating from 1 to 5 and one comment.',
      callPurpose: 'promotional',
      conversation: {
        greeting: "I'm an automated assistant. Could I ask you one quick question about your recent experience with us?",
        closing: 'Thank you for telling us. Goodbye.',
      },
      fields: [
        { key: 'rating', label: 'How would you rate your experience, from 1 to 5?', type: 'rating', required: true },
        { key: 'comment', label: 'What is the main reason for that rating?', type: 'text' },
        { key: 'mood', label: 'How did the person sound: positive, neutral or unhappy?', type: 'choice', options: ['Positive', 'Neutral', 'Unhappy'], ask: false },
      ],
      outcomes: [
        { code: 'completed', label: 'Completed', when: 'They gave a rating of 3 or more.' },
        { code: 'follow_up', label: 'Follow up', when: 'They gave a rating of 2 or less.', flag: 'follow_up' },
        { code: 'declined', label: 'Declined', when: 'They did not want to give feedback.' },
      ],
    },
  },
  {
    key: 'customer_qualification',
    version: 1,
    name: 'Follow up new enquiries',
    summary: 'Calls people who asked to be contacted. Asks what they need, their budget and when they want to start, and saves whether they are a fit. You can try it in your browser.',
    direction: 'outgoing',
    affectsAPerson: false,
    contactFields: [],
    sharedSettings: null,
    configuration: {
      purpose: 'Ask people who sent an enquiry what they need, their budget and when they want to start, and save whether they are a fit.',
      // Sales and marketing until a lawyer says otherwise (ruling 31): heard in the browser, rings nobody.
      callPurpose: 'promotional',
      conversation: {
        greeting: "I'm an automated assistant. You asked us to get in touch, and I have a few quick questions so the right person can help you.",
        closing: 'Thank you for your time. Goodbye.',
      },
      fields: [
        { key: 'need', label: 'What are you looking for?', type: 'text', required: true },
        { key: 'budget', label: 'What budget do you have in mind, in rupees?', type: 'number' },
        { key: 'timing', label: 'When would you like to get started?', type: 'text' },
      ],
      outcomes: [
        { code: 'qualified', label: 'Qualified', when: 'They know what they need, have a budget, and want to go ahead soon.' },
        { code: 'not_a_fit', label: 'Not a fit', when: 'What they need is not something we offer, or they are not interested.' },
        { code: 'call_back', label: 'Call back', when: 'They want to talk later, or a person from the team should follow up.', flag: 'callback_wanted' },
      ],
      goalOutcome: 'qualified',
    },
  },
  {
    key: 'sales_leads',
    version: 1,
    name: 'Phone people who might buy',
    summary: 'Calls a list of people about something you sell and saves how interested each one is. You can try it in your browser.',
    direction: 'outgoing',
    affectsAPerson: false,
    contactFields: [],
    sharedSettings: null,
    configuration: {
      purpose: 'Tell people about what we sell and save whether they are interested.',
      callPurpose: 'promotional',
      conversation: {
        greeting: "I'm an automated assistant, calling to tell you about what we offer. Do you have a minute?",
        closing: 'Thank you for your time. Goodbye.',
      },
      fields: [
        { key: 'interested_in', label: 'What are you most interested in?', type: 'text' },
        { key: 'best_time', label: 'When is a good time to call you back?', type: 'text', ask: false },
      ],
      outcomes: [
        { code: 'interested', label: 'Interested', when: 'They want to know more or want someone to follow up.' },
        { code: 'not_interested', label: 'Not interested', when: 'They said no, or do not want to hear more.' },
        { code: 'call_back', label: 'Call back', when: 'They asked to be called at another time. Save the time they gave.', flag: 'callback_wanted' },
      ],
      goalOutcome: 'interested',
    },
  },
  {
    key: 'support',
    version: 1,
    name: 'Answer questions from my documents',
    summary: 'Answers calls with what your company documents say. When they do not cover the question, it takes a message and the call is marked Needs you.',
    direction: 'incoming',
    affectsAPerson: false,
    contactFields: [],
    sharedSettings: null,
    needs: ['documents'],
    configuration: {
      identity: { persona: 'Clear and patient. Answers only from the documents and says so when it does not know.' },
      purpose: 'Answer questions about the company from its documents. When the documents do not cover a question, take a message for the team.',
      callPurpose: 'service',
      conversation: {
        greeting: "I'm an automated assistant. What would you like to know?",
        closing: 'Thank you for calling. Goodbye.',
      },
      fallback: 'take_message',
      fields: [
        { key: 'caller_name', label: 'May I have your name?', type: 'text' },
        { key: 'question', label: 'What would you like to know?', type: 'text', ask: false },
        { key: 'message', label: 'What message should we pass on?', type: 'text', ask: false },
      ],
      outcomes: [
        { code: 'answered', label: 'Answered', when: 'The documents answered the question and nothing else was needed.' },
        { code: 'message_taken', label: 'Message taken', when: 'The documents did not cover it. A message was noted for the team.', flag: 'callback_wanted' },
        { code: 'needs_a_person', label: 'Needs you', when: 'The person wanted to speak to someone, or needs more than a message.', flag: 'callback_wanted' },
      ],
    },
  },
  {
    key: 'appointment_booking',
    version: 1,
    name: 'Book appointments',
    summary: 'Calls a person, finds a time that suits them in your calendar and books it. It never books over a busy time.',
    direction: 'outgoing',
    affectsAPerson: false,
    contactFields: [],
    sharedSettings: null,
    needs: ['calendar'],
    configuration: {
      purpose: 'Agree a time with the person and book it in the calendar.',
      callPurpose: 'service',
      conversation: {
        greeting: "I'm an automated assistant, calling to find a time that suits you.",
        instructions:
          'Ask which day suits them, check the calendar, and offer two or three free times. Book the one they choose after reading the day and time back and hearing a yes. If none suits them, ask for another day.',
        closing: 'Thank you. Goodbye.',
      },
      calendar: { enabled: true, meetingMinutes: 30, noticeHours: 2, title: 'Appointment' },
      fields: [{ key: 'booked_time', label: 'Which day and time was booked?', type: 'text', ask: false }],
      outcomes: [
        { code: 'booked', label: 'Booked', when: 'A time was agreed and booked.' },
        { code: 'not_now', label: 'Not now', when: 'They do not want an appointment right now.' },
        { code: 'call_back', label: 'Call back', when: 'They asked to be called at another time. Save the time they gave.', flag: 'callback_wanted' },
      ],
    },
  },
  {
    key: 'blank',
    version: 1,
    name: 'Start blank',
    summary: 'Nothing filled in. You write what the call should do.',
    direction: 'outgoing',
    // Yes until the person says otherwise: it is the safe answer for a call nobody has described yet.
    affectsAPerson: true,
    contactFields: [],
    sharedSettings: null,
    configuration: {
      purpose: '',
      // Chosen by the person before publishing.
      callPurpose: null,
      outcomes: [
        { code: 'done', label: 'Done', when: '' },
        { code: 'needs_a_look', label: 'Needs a look', when: '' },
      ],
    },
  },
];

export const STARTING_POINT_KEYS = STARTING_POINTS.map((s) => s.key);

export const isStartingPoint = (key: string) => STARTING_POINTS.some((s) => s.key === key);

export function getStartingPoint(key: string): StartingPoint | undefined {
  return STARTING_POINTS.find((s) => s.key === key);
}

/** The full configuration of a starting point for a named assistant. Throws only if an entry above is wrong (a test covers every entry). */
export function startingPointConfiguration(sp: StartingPoint, name: string, affectsAPerson: boolean | null = sp.affectsAPerson): AgentConfiguration {
  const base = sp.configuration as { identity?: Record<string, unknown> };
  return AgentConfiguration.parse({
    ...sp.configuration,
    agentType: 'custom',
    identity: { ...base.identity, displayName: name },
    startingPoint: sp.key,
    direction: sp.direction,
    affectsAPerson,
  });
}

/** Whether a call from this starting point may ring people today, and why not. Promotional calls wait for decision D-1. */
export function callability(config: AgentConfiguration): { callable: boolean; notCallableReason: string | null } {
  return config.callPurpose === 'promotional'
    ? { callable: false, notCallableReason: 'You can try it in your browser. Calling people with it is not available yet.' }
    : { callable: true, notCallableReason: null };
}

/** What GET /agents/starting-points returns. */
export function listStartingPoints() {
  return STARTING_POINTS.map((sp) => {
    const configuration = startingPointConfiguration(sp, sp.name);
    return {
      key: sp.key,
      version: sp.version,
      name: sp.name,
      summary: sp.summary,
      direction: sp.direction,
      ...callability(configuration),
      affectsAPerson: sp.affectsAPerson,
      contactFields: sp.contactFields,
      sharedSettings: sp.sharedSettings,
      needs: sp.needs ?? [],
      configuration,
    };
  });
}

/** New assistants start with this voice unless the workspace chose another; it is a premium voice, so it uses 1.5 minutes a minute. */
export const defaultVoiceNote = () => ({ key: DEFAULT_VOICE, name: voiceName(DEFAULT_VOICE), minutesPerMinute: 1.5 });
