/** Split from tokens.ts to avoid a circular import with controllers. */
export const SESSION_SERVICE = Symbol('SESSION_SERVICE');

export const AGENTS_SERVICE = Symbol('AGENTS_SERVICE');
export const SESSIONS_SERVICE = Symbol('SESSIONS_SERVICE');

export const KNOWLEDGE_SERVICE = Symbol('KNOWLEDGE_SERVICE');
export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
/** Own-loop call recordings (apps/api/src/providers/own-loop/recordings.ts). */
export const RECORDING_STORE = Symbol('RECORDING_STORE');
/** The daily erase of audio and transcripts past a workspace's own limit (privacy/erase.ts). */
export const RETENTION_SWEEP = Symbol('RETENTION_SWEEP');

export const TOOL_REGISTRY = Symbol('TOOL_REGISTRY');
export const TOOL_EXECUTOR = Symbol('TOOL_EXECUTOR');
export const TOOLS_SERVICE = Symbol('TOOLS_SERVICE');
export const INTELLIGENCE_PROVIDER = Symbol('INTELLIGENCE_PROVIDER');
export const INTELLIGENCE_ORCHESTRATOR = Symbol('INTELLIGENCE_ORCHESTRATOR');

/** MVP-01 ElevenLabs browser-voice */
export const VOICE_SESSION_ADAPTER = Symbol('VOICE_SESSION_ADAPTER');
export const VOICE_SESSION_SERVICE = Symbol('VOICE_SESSION_SERVICE');

export const JOBS_SERVICE = Symbol('JOBS_SERVICE');
export const CANDIDATES_SERVICE = Symbol('CANDIDATES_SERVICE');

/** Can this job call? One answer from the readiness steps (hiring/readiness). */
export const READINESS_SERVICE = Symbol('READINESS_SERVICE');

/** Call cost ledger + platform-admin cost dashboard. */
export const COST_SERVICE = Symbol('COST_SERVICE');

/** Own voice loop (apps/voice ↔ Nest). */
export const OWN_LOOP_SERVICE = Symbol('OWN_LOOP_SERVICE');

/** Company API keys (client integrations). */
export const API_KEYS_SERVICE = Symbol('API_KEYS_SERVICE');

/** What each API key did, and the 600 a minute shared by every server (api-keys.use.ts). */
export const KEY_USE_SERVICE = Symbol('KEY_USE_SERVICE');

/** Queued /v1 call requests. */
export const CALL_REQUESTS_SERVICE = Symbol('CALL_REQUESTS_SERVICE');

/** /v1 webhook endpoints and delivery log. */
export const WEBHOOKS_SERVICE = Symbol('WEBHOOKS_SERVICE');

/** Monthly usage, per-company limits and price. */
export const USAGE_SERVICE = Symbol('USAGE_SERVICE');
export const CANDIDATE_LINKS_SERVICE = Symbol('CANDIDATE_LINKS_SERVICE');

/** Support tickets, chat and the founder's inbox. */
export const SUPPORT_SERVICE = Symbol('SUPPORT_SERVICE');

/** Zoho Recruit connector. */
export const ZOHO_SERVICE = Symbol('ZOHO_SERVICE');

/** Careers-page embed: publishable keys and the public form routes. */
export const CAREERS_EMBED_SERVICE = Symbol('CAREERS_EMBED_SERVICE');

/** The own loop's phone line (telephony/Telephony) and the Plivo adapter its webhooks verify against. */
export const TELEPHONY = Symbol('TELEPHONY');
export const PLIVO_PROVIDER = Symbol('PLIVO_PROVIDER');
/** The line whose Voicebot applet asks /webhooks/exotel/incoming where to stream. */
export const VOICEBOT_LINE = Symbol('VOICEBOT_LINE');
/** The receptionist: business calls answered by HRVoice (receptionist/receptionist.service.ts). */
export const RECEPTIONIST_SERVICE = Symbol('RECEPTIONIST_SERVICE');
/** Calls for any agent: dial a contact, test in the browser (calls/agent-calls.service.ts). */
export const AGENT_CALLS_SERVICE = Symbol('AGENT_CALLS_SERVICE');
/** Prepaid minutes (credits/credits.service.ts). */
export const CREDITS_SERVICE = Symbol('CREDITS_SERVICE');

/** Limits on incoming calls per caller and per company (telephony/incoming-limits.ts). */
export const INCOMING_GUARD = Symbol('INCOMING_GUARD');
/** Proving a company controls its phone number by a call that reads out a code. */
export const PHONE_VERIFICATION_SERVICE = Symbol('PHONE_VERIFICATION_SERVICE');
/** The 5-minute sweep for calls whose carrier callback never came (telephony/stuck-calls.ts). */
export const STUCK_CALLS_SWEEP = Symbol('STUCK_CALLS_SWEEP');

/** Spreadsheet imports of people (contacts/contact-imports.service.ts). */
export const CONTACT_IMPORTS = Symbol('CONTACT_IMPORTS');

/** The calling numbers our team manages (telephony/numbers.ts). */
export const CALLING_NUMBERS = Symbol('CALLING_NUMBERS');

/** Files people download: contacts, calls and campaign results (exports/exports.service.ts). */
export const EXPORTS = Symbol('EXPORTS');

/** What each of a workspace's calling numbers does with a call, by time and caller (telephony/number-rules.ts). */
export const NUMBER_RULES = Symbol('NUMBER_RULES');
/** Passing a live call to a person (telephony/handover.ts). Off until proven on a real number. */
export const HANDOVER = Symbol('HANDOVER');

/** What the workspace has linked to its own systems, the daily check of each, and email templates (connections/connections.service.ts). */
export const CONNECTIONS_SERVICE = Symbol('CONNECTIONS_SERVICE');

/** Web actions and the secrets they use (actions/actions.service.ts, secrets/secrets.service.ts). */
export const ACTIONS_SERVICE = Symbol('ACTIONS_SERVICE');
export const SECRETS_SERVICE = Symbol('SECRETS_SERVICE');

/** Says a person was added, changed, erased or opted out (webhook events); built with the job queue. */
export const CONTACT_EVENTS = Symbol('CONTACT_EVENTS');

/** The live demo on the website: a visitor with no account talks to an assistant in the browser (demo/demo.service.ts). */
export const DEMO_SERVICE = Symbol('DEMO_SERVICE');
