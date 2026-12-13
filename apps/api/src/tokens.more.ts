/** Split from tokens.ts to avoid a circular import with controllers. */
export const SESSION_SERVICE = Symbol('SESSION_SERVICE');

export const AGENTS_SERVICE = Symbol('AGENTS_SERVICE');
export const SESSIONS_SERVICE = Symbol('SESSIONS_SERVICE');

export const KNOWLEDGE_SERVICE = Symbol('KNOWLEDGE_SERVICE');
export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
/** Own-loop call recordings (apps/api/src/providers/own-loop/recordings.ts). */
export const RECORDING_STORE = Symbol('RECORDING_STORE');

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
