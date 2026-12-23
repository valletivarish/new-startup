/**
 * Agent configuration — the versioned contract.
 *
 * This phase establishes the SHAPE only. No LLM, RAG, tool, or voice
 * behaviour is implemented; every section below is a slot that a later phase
 * fills in. That ordering is deliberate: the configuration contract is what
 * agent versions are immutable *about*, so it has to exist before anything
 * can be published against it.
 *
 * PROVIDER INDEPENDENCE (ADR-001, `00_PROJECT_CONTEXT` core principle):
 * nothing here names a model, vendor, voice id, or endpoint. Customers
 * configure *capabilities* — intelligence tier, voice tier, language — and
 * the adapter layer resolves those to a provider at run time. A configuration
 * that mentioned `gpt-4` or `elevenlabs` would leak infrastructure into the
 * business model and make the provider un-swappable, which is the one thing
 * the architecture exists to prevent.
 */

import { z } from 'zod';
import { VOICE_PERSONAS, VOICE_STYLES } from '../hiring/voice.js';
import { AGENT_TYPES } from './packs/types.js';

/** Business capability tiers — never provider or model names. */
export const IntelligenceTier = z.enum(['standard', 'advanced', 'premium']);
export const VoiceTier = z.enum(['standard', 'premium']);

const Identity = z.object({
  /** How the agent introduces itself. */
  displayName: z.string().trim().min(1).max(80),
  /** "How it should sound". 500 on save (SAVE_LIMITS); older, longer text still loads. */
  persona: z.string().trim().max(2000).default(''),
  /** BCP-47 tags. Indian-language support is a Phase 5 provider concern. */
  languages: z.array(z.string().trim().min(2).max(35)).min(1).default(['en-IN']),
  primaryLanguage: z.string().trim().min(2).max(35).default('en-IN'),
  /** A catalog voice (hiring/voice.ts); null = the workspace's default voice. */
  voice: z.enum(VOICE_PERSONAS).nullable().default(null),
});

const Conversation = z.object({
  /** After the fixed company line. 300 on save (SAVE_LIMITS); older, longer text still loads. */
  greeting: z.string().trim().max(1000).default(''),
  /** "Extra instructions". 4,000 on save (SAVE_LIMITS); older, longer text still loads. */
  instructions: z.string().trim().max(20_000).default(''),
  maxTurns: z.number().int().min(1).max(500).default(50),
  /** Silence before the agent treats a turn as finished. */
  turnTimeoutSeconds: z.number().int().min(1).max(300).default(30),
  /** Whole-session ceiling — a hard stop, not a suggestion. */
  maxSessionSeconds: z.number().int().min(30).max(7200).default(1800),
  /** How the call sounds: the voice's delivery and the script's tone. */
  style: z.enum(VOICE_STYLES).default('warm'),
  /** The last thing said before hanging up; empty = a plain thank-you in the call's language. */
  closing: z.string().trim().max(500).default(''),
  pace: z.enum(['slower', 'normal', 'faster']).default('normal'),
  formality: z.enum(['friendly', 'formal']).default('friendly'),
  /** Seconds, 60 to 1800; null = the workspace's longest call. */
  maxCallSeconds: z.number().int().min(60).max(1800).nullable().default(null),
});

const Capabilities = z.object({
  intelligenceTier: IntelligenceTier.default('standard'),
  voiceTier: VoiceTier.default('standard'),
});

/** Knowledge is referenced by id; retrieval itself arrives in Phase 3. */
const KnowledgeReference = z.object({
  knowledgeSourceId: z.string().uuid(),
  label: z.string().trim().max(120).default(''),
});

/**
 * A deterministic rule. Phase 2 evaluates a deliberately small predicate set
 * so the runtime is testable without a model; richer conditions arrive with
 * the intelligence layer.
 */
const Rule = z.object({
  id: z.string().trim().min(1).max(64),
  when: z.enum(['always', 'on_session_start', 'on_message_contains']),
  /** Match text for `on_message_contains`. */
  value: z.string().trim().max(500).default(''),
  then: z.enum(['reply', 'escalate', 'end_session']),
  /** Reply text for the `reply` action. */
  reply: z.string().trim().max(2000).default(''),
});

const Guardrails = z.object({
  /** Subjects the agent must refuse. Enforced in the runtime, not the prompt. */
  forbiddenTopics: z.array(z.string().trim().max(120)).max(50).default([]),
  /**
   * When knowledge retrieval returns nothing, say so rather than invent
   * organization facts (`02_BRD` §7). Default on, deliberately.
   */
  refuseWhenNoKnowledge: z.boolean().default(true),
  maxToolCallsPerTurn: z.number().int().min(0).max(20).default(3),
});

/** Tools are referenced by name; the registry and execution arrive later. */
const ToolReference = z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
});

const Escalation = z.object({
  enabled: z.boolean().default(false),
  trigger: z.enum(['never', 'on_request', 'on_failure', 'on_forbidden_topic'])
    .default('on_request'),
  /** Business-level target, resolved by the notification layer. */
  notifyEmails: z.array(z.string().email()).max(20).default([]),
  /** E.164 or local digits — resolved by telephony adapter later; never store vendor ids here */
  transferPhones: z.array(z.string().trim().min(5).max(20)).max(10).default([]),
});

const FollowUp = z.object({
  enabled: z.boolean().default(false),
  maxAttempts: z.number().int().min(0).max(10).default(0),
  delayMinutes: z.number().int().min(1).max(20_160).default(60),
});

/** Structured evaluation criteria. Scoring itself is a later phase. */
const Evaluation = z.object({
  enabled: z.boolean().default(false),
  criteria: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(64),
        // Matches mustAskQuestions max (300) so wizard questions survive parse.
        label: z.string().trim().min(1).max(300),
        required: z.boolean().default(false),
      }),
    )
    .max(50)
    .default([]),
});

/** What to save from a call. `key` is also the {{variable}} name when a contact has a field of that name. */
const Field = z.object({
  key: z.string().regex(/^[a-z0-9_]{1,40}$/, 'Use lower-case letters, digits and underscores.'),
  label: z.string().trim().min(1).max(300),
  type: z.enum(['text', 'number', 'yes_no', 'date', 'choice', 'rating']).default('text'),
  /** For `choice`: the answers allowed. */
  options: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  /** Ask the person for it on the call. Off = only saved if they say it unprompted. */
  ask: z.boolean().default(true),
  /** The call may not end before it was asked. */
  required: z.boolean().default(false),
}).refine((f) => f.type !== 'choice' || f.options.length >= 2, { message: 'A choice needs at least two options.', path: ['options'] });

/** One result a call can end with ("Interested", "Wants a callback"); exactly one is saved. */
const Outcome = z.object({
  code: z.string().regex(/^[a-z0-9_]{1,40}$/, 'Use lower-case letters, digits and underscores.'),
  label: z.string().trim().min(1).max(100),
  /** When to pick it, in plain words. */
  when: z.string().trim().max(300).default(''),
  /** Marks the call's result for the team: "Callback wanted" or "Follow up". Set by the result, not by the person calling. */
  flag: z.enum(['callback_wanted', 'follow_up']).nullable().default(null),
});

/**
 * The calendar an assistant books into (BRD 05 J3): the workspace's connected calendar, its hours and the person's own
 * time zone. Null = the assistant has no calendar. Publishing needs the calendar connected (publish-check.ts).
 */
export const CalendarSettings = z.object({
  enabled: z.literal(true),
  /** How long one booking is. */
  meetingMinutes: z.number().int().min(15).max(240),
  /** The least time ahead a booking may start. */
  noticeHours: z.number().int().min(0).max(168),
  /** The title the booking carries in the calendar. */
  title: z.string().trim().min(1).max(80),
});

const unique = (items: readonly { key?: string; code?: string }[]) =>
  new Set(items.map((i) => i.key ?? i.code)).size === items.length;

/**
 * The full versioned configuration.
 *
 * `.strict()` throughout: an unknown key is rejected rather than silently
 * dropped, so a typo in a published version fails loudly instead of
 * disabling a guardrail nobody notices.
 */
export const AgentConfiguration = z
  .object({
    agentType: z.enum(AGENT_TYPES).default('custom'),
    identity: Identity,
    /** The goal. Empty only on a blank assistant; publishing needs it (publish-check.ts). */
    purpose: z.string().trim().max(2000).default(''),
    conversation: Conversation.prefault({}),
    capabilities: Capabilities.prefault({}),
    knowledge: z.array(KnowledgeReference).max(100).default([]),
    rules: z.array(Rule).max(100).default([]),
    guardrails: Guardrails.prefault({}),
    tools: z.array(ToolReference).max(50).default([]),
    calendar: CalendarSettings.nullable().default(null),
    /** Web actions (BRD 05 J1): up to 10 ids of the workspace's actions. */
    actions: z.array(z.string().uuid()).max(10).default([]),
    /** Copies of those actions' settings, written by publishing (actions/pin.ts) and never by a save; a call is compiled from them. */
    actionSettings: z.array(z.record(z.string(), z.unknown())).max(10).default([]),
    escalation: Escalation.prefault({}),
    followUp: FollowUp.prefault({}),
    evaluation: Evaluation.prefault({}),
    /** ADR-012. A promotional agent is refused by the call gate until the founder's decision D-1. Null: not chosen yet (publishing is blocked; practice works). */
    callPurpose: z.enum(['service', 'promotional']).nullable().default('service'),
    /** A key of starting-points.ts, kept for the list and the log; null for hiring and older assistants. */
    startingPoint: z.string().regex(/^[a-z0-9_]{1,40}$/).nullable().default(null),
    direction: z.enum(['outgoing', 'incoming']).default('outgoing'),
    /** "Will this call help decide someone's job, credit, health or home?" Null: not answered (publishing is blocked). */
    affectsAPerson: z.boolean().nullable().default(null),
    fields: z.array(Field).max(30).refine(unique, 'Each field needs its own key.').default([]),
    outcomes: z.array(Outcome).max(12).refine(unique, 'Each outcome needs its own code.').default([]),
    /** The result that counts as success (04 L11): one `code` of `outcomes`, or null. Reports show how many answered calls ended so. */
    goalOutcome: z.string().regex(/^[a-z0-9_]{1,40}$/).nullable().default(null),
    /** When the agent cannot answer: pass a message on, offer a call back, or pass the call to a person (needs `handover`). */
    fallback: z.enum(['take_message', 'offer_callback', 'pass_to_person']).default('take_message'),
    /** Who "pass_to_person" rings, and how: straight across, or the assistant says who is calling first. Only read with that choice. */
    handover: z
      .object({ number: z.string().trim().min(1).max(40), mode: z.enum(['straight', 'introduced']).default('straight') })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();

export type AgentConfiguration = z.infer<typeof AgentConfiguration>;
export type AgentRule = z.infer<typeof Rule>;

/** A minimal valid configuration, used as the starting point for a new agent. */
export function defaultConfiguration(
  name: string,
  purpose: string,
): AgentConfiguration {
  return AgentConfiguration.parse({
    identity: { displayName: name },
    purpose,
  });
}


/** The limits a person's save must meet (BRD 01 section 4). The schema above stays wider so every stored version still loads. */
const SAVE_LIMITS = [
  { path: ['purpose'], max: 500, what: 'The goal' },
  { path: ['identity', 'persona'], max: 500, what: 'How it should sound' },
  { path: ['conversation', 'greeting'], max: 300, what: 'The greeting' },
  { path: ['conversation', 'closing'], max: 300, what: 'The closing' },
  { path: ['conversation', 'instructions'], max: 4000, what: 'Extra instructions' },
] as const;

/** Over-limit text is named, never cut. Returns the problems in the field/message shape of ApiError.validation. */
export function saveLimitProblems(config: AgentConfiguration): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  for (const l of SAVE_LIMITS) {
    const value = l.path.reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], config);
    if (typeof value === 'string' && value.length > l.max) {
      out.push({ field: `configuration.${l.path.join('.')}`, message: `${l.what} can be up to ${l.max.toLocaleString('en-US')} characters.` });
    }
  }
  if (config.fields.length > 15) out.push({ field: 'configuration.fields', message: 'Ask up to 15 questions.' });
  config.fields.forEach((f, i) => {
    if (f.label.length > 300) out.push({ field: `configuration.fields.${i}.label`, message: 'A question can be up to 300 characters.' });
  });
  if (config.outcomes.length > 8) out.push({ field: 'configuration.outcomes', message: 'Use up to 8 results.' });
  config.outcomes.forEach((o, i) => {
    if (o.label.length > 40) out.push({ field: `configuration.outcomes.${i}.label`, message: 'A result name can be up to 40 characters.' });
    if (o.when.length > 200) out.push({ field: `configuration.outcomes.${i}.when`, message: 'The rule for a result can be up to 200 characters.' });
  });
  return out;
}
