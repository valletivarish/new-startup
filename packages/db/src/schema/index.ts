export { users, sessions, accounts, verifications } from './auth.js';
export { organizations } from './organizations.js';
export { roles, permissions, rolePermissions } from './authz.js';
export {
  organizationMemberships,
  organizationInvitations,
  workspaceDepartures,
} from './membership.js';
export { auditEvents } from './audit.js';
export {
  agents,
  agentVersions,
  agentSessions,
  agentEvents,
} from './agents.js';
export { tools, agentTools, toolExecutions } from './tools.js';
export {
  EMBEDDING_DIMENSIONS,
  knowledgeSources,
  knowledgeDocuments,
  knowledgeChunks,
  agentKnowledgeSources,
  jobKnowledgeSources,
  knowledgeProcessingRuns,
} from './knowledge.js';

/**
 * Tables deliberately exempt from row-level security.
 *
 * Source: `12_ARCHITECTURE_DECISIONS_FINAL.md` A6, which enumerates the
 * exempt set exhaustively. `accounts` and `verifications` are Better Auth
 * internals belonging to the same identity layer as `users` and `sessions`,
 * and carry no organization scope.
 *
 * The `rls_is_enabled_and_forced_on_every_tenant_table` schema-drift test
 * reads this list. Adding a table here is therefore a visible, reviewable act
 * — which is the point.
 */
export const RLS_EXEMPT_TABLES = [
  'users',
  'sessions',
  'accounts',
  'verifications',
  'organizations',
  'permissions',
  'role_permissions',
] as const;

/**
 * Tables that carry RLS but cannot use the plain
 * `organization_id = current_org_id()` policy, because they must be readable
 * before a tenant context exists. Each is justified in `membership.ts`.
 */
export const RLS_BOOTSTRAP_TABLES = [
  'organization_memberships',
  'organization_invitations',
  'workspace_departures',
  'roles',
] as const;

/**
 * Phase 2 agent tables. Plain tenant policies — no bootstrap exception is
 * needed, because every access happens inside an established organization
 * context.
 */
export const AGENT_TABLES = [
  'agents',
  'agent_versions',
  'agent_sessions',
  'agent_events',
] as const;

/** Phase 3 knowledge tables. Plain tenant policies, same posture as above. */
/** Phase 4 tool tables. Same tenant posture as everything else. */
export const TOOL_TABLES = ['tools', 'agent_tools', 'tool_executions'] as const;

export const KNOWLEDGE_TABLES = [
  'knowledge_sources',
  'knowledge_documents',
  'knowledge_chunks',
  'agent_knowledge_sources',
  'job_knowledge_sources',
  'knowledge_processing_runs',
] as const;

/** MVP-01 ElevenLabs voice tables. Plain tenant RLS, same posture as above. */
export const VOICE_TABLES = [
  'voice_provider_deployments',
  'voice_sessions',
] as const;

/** P1 hiring desk tables. Plain tenant RLS, same posture as above. */
export const HIRING_TABLES = ['jobs', 'candidates', 'job_candidates'] as const;

export { voiceProviderDeployments, voiceSessions } from './voice.js';
export { jobs, candidates, jobCandidates } from './hiring.js';
export type { JobScreeningQuestion } from './hiring.js';

/** Client integration tables (migration 0032). Plain tenant RLS. */
export const INTEGRATION_TABLES = [
  'api_keys',
  'idempotency_keys',
  'call_requests',
  'org_call_limits',
  'webhook_endpoints',
  'webhook_deliveries',
  'candidate_links',
] as const;

export {
  apiKeys,
  idempotencyKeys,
  callRequests,
  orgCallLimits,
  webhookEndpoints,
  webhookDeliveries,
  candidateLinks,
} from './clientIntegrations.js';

/** Support tickets (migration 0036). Nullable org: see support.ts. */
export const SUPPORT_TABLES = ['support_tickets', 'support_messages'] as const;
export { supportTickets, supportMessages } from './support.js';

/** Zoho Recruit connector (migration 0037). Plain tenant RLS. */
export const ZOHO_TABLES = [
  'zoho_connections',
  'zoho_oauth_states',
  'zoho_job_links',
  'zoho_applicants',
  'zoho_notes',
] as const;
export { zohoConnections, zohoOauthStates, zohoJobLinks, zohoApplicants, zohoNotes } from './zoho.js';
