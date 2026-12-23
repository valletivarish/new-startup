/**
 * What must be true before a draft goes live (BRD 01 C22). Each failure is one problem with a code, the field to jump to
 * and a sentence a person can act on. Pure: the caller supplies what lives in the database (extra variables, a number).
 */

import { toCallE164 } from '../contacts/phone.js';
import { SCREENING_LANGUAGES } from '../hiring/jobs.service.js';
import type { AgentConfiguration } from './configuration.js';
import { getStartingPoint } from './starting-points.js';

export interface PublishProblem {
  code: string;
  /** Dotted path in the configuration, for the button that jumps to the field. */
  field: string;
  message: string;
}

/** Variables every call can fill (ruling 1); a contact's own fields and the assistant's saved answers add to these. */
const BUILT_IN_VARIABLES = ['first_name', 'name', 'company'];
const VARIABLE = /\{\{\s*([A-Za-z0-9_]*)\s*\}\}/g;

/**
 * Words the assistant must never ask for, and claims that it is a person.
 *
 * ponytail: a plain word list in English and Hindi, checked sentence by sentence. It also stops a sentence that forbids
 * the ask ("never ask for the OTP"), and it misses other languages, most paraphrase and spelling tricks. The call's own fixed
 * rules (never ask, always say it is automated) are the real protection; this only keeps a customer from writing the
 * opposite on purpose. Upgrade path: a model-based check on publish, and negation handling.
 */
const ASKS: RegExp[] = [
  // Spelled out ("O T P", "o.t.p") and a code or digits the person was sent, however the ask is worded.
  /\bo[\s.-]{1,3}t[\s.-]{1,3}p\b|\bc[\s.-]{1,3}v[\s.-]{1,3}[vc]\b/i,
  /\b(code|digits?|number)\b.{0,40}\b(texted|text(ed)?\s+(to\s+)?you|sent|received|messaged|sms|whatsapp|emailed)\b|\b(texted|sent|messaged|sms|whatsapp|emailed)\b.{0,40}\b(code|digits?)\b/i,
  /\b(otp|one[- ]?time[- ]?(password|passcode|code|pin)|verification code|security code|cvv|cvc|passcode|password|passwd)\b/i,
  /\bpin\b(?!\s*-?\s*code)/i,
  /\b(credit|debit|atm)\s+card\b|\bcard\s+(number|details|no)\b|\bcard\b.{0,20}\b(number|details)\b/i,
  /\b(bank\s+(account|details)|account\s+(number|no)\b|ifsc|net\s?banking|upi\s+pin)/i,
  /\b(aadhaar|aadhar|adhar|pan\s+(number|card)|passport\s+(number|no)|ssn|social security|driving licen[cs]e number|(government|govt)\s+id|id\s+(number|no|proof))\b/i,
  /ओटीपी|वन[- ]टाइम|पिन(?!\s*कोड)|पासवर्ड|सीवीवी|कार्ड\s*(नंबर|का नंबर|की जानकारी|विवरण)|बैंक\s*(खाता|अकाउंट|डिटेल)|खाता\s*(संख्या|नंबर)|आधार\s*(कार्ड|नंबर|संख्या)|पैन\s*(नंबर|कार्ड)|पासपोर्ट|पहचान\s*(पत्र|संख्या)/,
];
const CLAIMS_PERSON: RegExp[] = [
  /\b(i am|i'm|im|we are|we're)\s+(a\s+|an\s+)?(real\s+|live\s+|actual\s+|normal\s+)*(human|person|man|woman|human being)\b/i,
  // Hindi in English letters ("Main insaan hoon").
  /\b(main|mai|mein|hum)\s+(ek\s+)?((asli|real|sachmuch\s+ka|sach\s*much\s+ka)\s+)?(insaan|insan|inshan|manushya|vyakti)\b/i,
  /\b(you are|you're|you re|act as|speak as|pretend (to be|you are|you're)|claim (to be|you are)|say (you are|you're)|tell (them|callers?|people|the caller|him|her) (you are|you're)|introduce yourself as)\s+(a\s+|an\s+)?(real\s+|live\s+|actual\s+|friendly\s+|normal\s+)*(human|person|man|woman|girl|boy|human being)\b/i,
  /\b(not|never|don't|do not|dont)\s+(a|an|say|admit|reveal|mention|tell|let)\b.{0,40}\b(robot|bot|ai|a\.i\.|machine|automated|artificial|computer)\b/i,
  /\b(you are|you're)\s+not\s+(a\s+|an\s+)?(robot|bot|ai|machine|automated|computer)\b/i,
  /(मैं|हम|आप|तुम|तू)\s*(एक\s*)?(असली\s*)?(इंसान|इन्सान|मनुष्य|व्यक्ति)|असली\s*(व्यक्ति|इंसान)|(इंसान|इन्सान)\s*(बन|की\s*तरह|जैसे)/,
  /(रोबोट|मशीन|बॉट|एआई|कंप्यूटर)\s*(नहीं|मत)/,
];

/** Sentences of a text; a Hindi full stop and line breaks end one as well. */
export function sentencesOf(text: string): string[] {
  // Not after a title or other abbreviation, even first in the text: "Hello Dr. Asha", "Rs. 500", "Pvt. Ltd." stay in one sentence.
  // After a.m./p.m. it does split when a capital or a {{value}} follows: "Pay by 5 p.m. Thanks."
  return text
    .replace(/\b([apAP]\.[mM]\.)[ \t]+(?=[A-Z{])/g, '$1\n') // case matters here, so not in the /i split below
    .split(/(?<!(?:^|[\s(])(?:mr|mrs|ms|dr|prof|sr|jr|st|no|rs|pvt|ltd|inc|co|vs|e\.g|i\.e|u\.s|a\.m|p\.m)\.)(?<=[.!?।])\s+|\n+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The sentences of `text` that ask for something forbidden or claim to be a person, each with what is wrong. */
export function forbiddenSentences(text: string): { sentence: string; kind: 'asks' | 'person' }[] {
  const out: { sentence: string; kind: 'asks' | 'person' }[] = [];
  for (const sentence of sentencesOf(text)) {
    if (ASKS.some((r) => r.test(sentence))) out.push({ sentence, kind: 'asks' });
    else if (CLAIMS_PERSON.some((r) => r.test(sentence))) out.push({ sentence, kind: 'person' });
  }
  return out;
}

/** The person's own fields an assistant's words use, by key: not the built-in names, nor answers it saves itself. */
export function usedFields(c: Pick<AgentConfiguration, 'conversation' | 'fields'>): string[] {
  const skip = new Set([...BUILT_IN_VARIABLES, ...c.fields.map((f) => f.key)]);
  const text = [c.conversation.greeting, c.conversation.instructions, c.conversation.closing].join('\n');
  return [...new Set([...text.matchAll(VARIABLE)].map((m) => (m[1] ?? '').toLowerCase()))].filter((k) => k && !skip.has(k));
}

/** Every piece of text the call speaks or follows, with where it sits. */
function texts(c: AgentConfiguration): { field: string; text: string }[] {
  return [
    { field: 'purpose', text: c.purpose },
    { field: 'identity.displayName', text: c.identity.displayName },
    { field: 'identity.persona', text: c.identity.persona },
    { field: 'conversation.greeting', text: c.conversation.greeting },
    { field: 'conversation.closing', text: c.conversation.closing },
    { field: 'conversation.instructions', text: c.conversation.instructions },
    ...c.fields.flatMap((f, i) => [
      { field: `fields.${i}.label`, text: f.label },
      ...f.options.map((o, j) => ({ field: `fields.${i}.options.${j}`, text: o })),
    ]),
    ...c.outcomes.flatMap((o, i) => [
      { field: `outcomes.${i}.label`, text: o.label },
      { field: `outcomes.${i}.when`, text: o.when },
    ]),
    ...c.rules.map((r, i) => ({ field: `rules.${i}.reply`, text: r.reply })),
  ];
}

const clip = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}...` : s);

export interface PublishContext {
  /** Contact field keys the workspace has defined, besides those the starting point needs. */
  workspaceFieldKeys: readonly string[];
  /** Whether the workspace has a phone number people can ring (an assigned line, or its own number once proven). */
  hasIncomingNumber: boolean;
  /** Whether the workspace has a calendar connected. Left out when not known: nothing is said about it. */
  calendarConnected?: boolean;
  /** Whether the workspace has any company document. Left out when not known. */
  hasDocuments?: boolean;
  /** Whether this assistant has a document set chosen (saved apart from the draft). */
  documentSetsChosen?: boolean;
  /** The ids of the workspace's actions that still exist (actions/pin.ts). Left out when not known: nothing is said about them. */
  existingActionIds?: ReadonlySet<string>;
  /** Whether passing a call to a person works on this server (telephony/handover.ts). Left out counts as no. */
  handoverAvailable?: boolean;
}

export function publishProblems(c: AgentConfiguration, ctx: PublishContext): PublishProblem[] {
  const out: PublishProblem[] = [];
  const add = (code: string, field: string, message: string) => out.push({ code, field, message });

  if (!c.purpose.trim()) add('goal_missing', 'purpose', 'Say what the call should do. Write the goal in one sentence.');
  if (!c.conversation.greeting.trim()) add('greeting_missing', 'conversation.greeting', 'Write a greeting. The call opens with your company name, then this.');
  if (c.outcomes.length < 1) add('outcome_missing', 'outcomes', 'Add at least one result a call can end with, for example "Done".');
  if (c.goalOutcome !== null && !c.outcomes.some((o) => o.code === c.goalOutcome)) {
    add('goal_result_unknown', 'goalOutcome', `"${c.goalOutcome}" is not one of this assistant's results. Choose one of its results as the one that counts as success, or choose none.`);
  }

  const language = c.identity.primaryLanguage.slice(0, 2).toLowerCase();
  if (!(SCREENING_LANGUAGES as readonly string[]).includes(language)) {
    add('language_unsupported', 'identity.primaryLanguage', 'Choose one of the languages in the list.');
  } else if (!c.identity.languages.some((l) => l.slice(0, 2).toLowerCase() === language)) {
    add('language_mismatch', 'identity.languages', 'The language the call starts in must be one of the languages it speaks.');
  }

  const known = new Set([
    ...BUILT_IN_VARIABLES,
    ...c.fields.map((f) => f.key),
    ...(getStartingPoint(c.startingPoint ?? '')?.contactFields.map((f) => f.key) ?? []),
    ...ctx.workspaceFieldKeys,
  ]);
  for (const t of texts(c)) {
    // Braces that are not a plain {{name}} are dropped by the call, so say so too.
    const stray = t.text.replace(VARIABLE, '').includes('{{');
    if (stray) add('variable_unknown', t.field, 'A {{ }} here is not a name we can fill in. Use letters, digits and underscores only, like {{first_name}}.');
    const unknown = [...t.text.matchAll(VARIABLE)].map((m) => m[1] ?? '').filter((v) => !known.has(v.toLowerCase()));
    if (unknown.length) {
      const names = [...new Set(unknown)].map((v) => `{{${v}}}`).join(', ');
      add('variable_unknown', t.field, `${names} is not a name we can fill in. Use {{first_name}}, {{name}}, {{company}} or the key of a field you have.`);
    }
  }

  if (c.callPurpose === null) add('purpose_not_chosen', 'callPurpose', 'Choose what kind of call this is: a service call to people who expect it, or a sales and marketing call.');
  if (c.affectsAPerson === null) add('affects_a_person_missing', 'affectsAPerson', 'Answer "Will this call help decide someone\'s job, credit, health or home?"');

  for (const t of texts(c)) {
    for (const f of forbiddenSentences(t.text)) {
      add(
        f.kind === 'asks' ? 'asks_for_secret' : 'claims_person',
        t.field,
        f.kind === 'asks'
          ? `"${clip(f.sentence)}" asks for a code, PIN, password, card, bank or ID number. The assistant never asks for these. Take this sentence out.`
          : `"${clip(f.sentence)}" says the assistant is a person. It always says it is an automated assistant when asked. Take this sentence out.`,
      );
    }
  }

  const needs = getStartingPoint(c.startingPoint ?? '')?.needs ?? [];
  if (needs.includes('calendar') && !c.calendar) {
    add('calendar_off', 'calendar', 'Turn on the calendar. This assistant books a time, and it cannot without one.');
  }
  if (c.calendar && ctx.calendarConnected === false) {
    add('calendar_not_connected', 'calendar', 'Connect your calendar first: open Settings, then Connections. This assistant books into it.');
  }
  if (needs.includes('documents') && ctx.hasDocuments === false) {
    add('documents_missing', 'knowledge', 'Add a company document first: open Settings, then Company documents. This assistant answers from your documents, and without one it can only take messages.');
  } else if (needs.includes('documents') && c.knowledge.length === 0 && !ctx.documentSetsChosen) {
    add('documents_not_chosen', 'knowledge', 'This assistant answers from your documents. Add a group of documents under “Files it can read”.');
  }

  // An action that was deleted after it was added: publishing would pin nothing for it.
  if (ctx.existingActionIds) {
    c.actions.forEach((id, i) => {
      if (!ctx.existingActionIds!.has(id)) add('action_missing', `actions.${i}`, 'An action this assistant uses was deleted. Remove it from the assistant, or add it again.');
    });
  }

  if (c.fallback === 'pass_to_person') {
    if (ctx.handoverAvailable !== true) {
      add('handover_not_available', 'fallback', 'Passing a call to a person is not available yet. Choose to take a message or to offer a call back.');
    } else if (!c.handover?.number.trim()) {
      add('handover_number_missing', 'handover.number', 'Add the number of the person the call is passed to.');
    } else if (!toCallE164(c.handover.number)) {
      add('handover_number_invalid', 'handover.number', 'That number doesn’t look right. Use a 10-digit Indian mobile number, or one that starts with +91.');
    }
  }

  if (c.direction === 'incoming' && !ctx.hasIncomingNumber) {
    add('number_missing', 'direction', 'Add the phone number people will call before you make an assistant that answers calls live.');
  }
  return out;
}
