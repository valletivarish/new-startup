/**
 * The application module — one modular monolith, wired with explicit tokens.
 *
 * Provider adapters and services are bound through the DI container
 * (`07_CODING_RULES` §22); business services never import a concrete
 * provider, only the interface and the token.
 */

import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { Database } from '@platform/db';
import type { JobQueue } from './jobs/queue.js';
import type { NotificationProvider, ObjectStorage } from '@platform/providers';
import type { Logger } from 'pino';

import type { Env } from './config.js';
import type { BetterAuthInstance } from './auth/better-auth.js';
import { createAuthContextService } from './authz/auth-context.js';
import { createKeyUse } from './integrations/api-keys.use.js';
import { AuthzGuard } from './authz/authz.guard.js';
import { createAuditService, type AuditService } from './audit/audit.service.js';
import { createSessionService } from './auth/session.service.js';
import { createOrganizationsService } from './organizations/organizations.service.js';
import { createMembersService } from './organizations/members.service.js';
import { createInvitationsService } from './organizations/invitations.service.js';
import { createAgentsService } from './agents/agents.service.js';
import { createSessionsService } from './agents/sessions.service.js';
import { createKnowledgeService } from './knowledge/knowledge.service.js';
import { createObjectStorage } from './knowledge/create-object-storage.js';
import { createKnowledgeJobs } from './knowledge/jobs.js';
import { createSafeFetch } from './net/safe-fetch.js';
import { createToolRegistry } from './tools/registry.js';
import { createToolExecutor } from './tools/executor.js';
import { createToolsService } from './tools/tools.service.js';
import { createDeterministicIntelligenceProvider } from './intelligence/deterministic-provider.js';
import { createIntelligenceOrchestrator } from './intelligence/orchestrator.js';
import {
  AUDIT_SERVICE,
  AUTH_CONTEXT_SERVICE,
  BETTER_AUTH,
  DATABASE,
  ENV,
  INVITATIONS_SERVICE,
  LOGGER,
  MEMBERS_SERVICE,
  NOTIFICATIONS,
  ORGANIZATIONS_SERVICE,
} from './tokens.js';
import {
  AGENTS_SERVICE,
  INTELLIGENCE_ORCHESTRATOR,
  INTELLIGENCE_PROVIDER,
  KNOWLEDGE_SERVICE,
  OBJECT_STORAGE,
  RECORDING_STORE,
  RETENTION_SWEEP,
  SESSIONS_SERVICE,
  SESSION_SERVICE,
  TOOLS_SERVICE,
  TOOL_EXECUTOR,
  TOOL_REGISTRY,
  VOICE_SESSION_ADAPTER,
  VOICE_SESSION_SERVICE,
  COST_SERVICE,
  DEMO_SERVICE,
  OWN_LOOP_SERVICE,
  TELEPHONY,
  INCOMING_GUARD,
  PHONE_VERIFICATION_SERVICE,
  STUCK_CALLS_SWEEP,
  CONTACT_IMPORTS,
  PLIVO_PROVIDER,
  VOICEBOT_LINE,
  JOBS_SERVICE,
  READINESS_SERVICE,
  CANDIDATES_SERVICE,
  API_KEYS_SERVICE,
  KEY_USE_SERVICE,
  CALL_REQUESTS_SERVICE,
  CANDIDATE_LINKS_SERVICE,
  CAREERS_EMBED_SERVICE,
  WEBHOOKS_SERVICE,
  USAGE_SERVICE,
  SUPPORT_SERVICE,
  ZOHO_SERVICE,
  RECEPTIONIST_SERVICE,
  CONNECTIONS_SERVICE,
  CONTACT_EVENTS,
} from './tokens.more.js';
import {
  AuthController,
  CatalogueController,
  HealthController,
  InvitationsController,
  MembersController,
  OrganizationController,
  OrganizationCreateController,
} from './controllers.js';
import {
  AgentsController,
  AgentSessionsController,
} from './agents/agents.controller.js';
import { KnowledgeController } from './knowledge/knowledge.controller.js';
import {
  AgentToolsController,
  ToolExecutionsController,
  ToolsController,
} from './tools/tools.controller.js';
import {
  VoiceDeploymentsController,
  VoiceSessionsController,
  VoiceCallsController,
  TelephonyStatusController,
  VoiceWebhookController,
} from './providers/elevenlabs/voice.controller.js';
import { JobsController } from './hiring/jobs.controller.js';
import { ReadinessController } from './hiring/readiness/readiness.controller.js';
import { READINESS_STEPS } from './hiring/readiness/readiness.js';
import { createReadinessService } from './hiring/readiness/readiness.service.js';
import { createReadinessSteps } from './hiring/readiness/steps/index.js';
import { AdminCostsController } from './costs/costs.controller.js';
import { SuppressionsController } from './contacts/suppressions.controller.js';
import { PlatformCallControlsController } from './contacts/platform-controls.controller.js';
import { createCostService } from './costs/costs.service.js';
// Aliased at the composition root: the phone line is bound here by DI and
// named for what it is, not for the carrier behind it.
import { createPhoneProviders, voicebotLine, liveCallProvider, Telephony } from './telephony/index.js';
import { createNumbers, NumberBook, restWeakNumbers } from './telephony/numbers.js';
import { ApiError } from './errors.js';
import { PlatformNumbersController } from './telephony/numbers.controller.js';
import { CallsListController } from './calls/calls-list.controller.js';
import { ReportsController } from './reports/reports.controller.js';
import { PracticeController } from './calls/practice.controller.js';
import { CallLimitsController } from './credits/limits.controller.js';
import { llmConfig } from './llm/registry.js';
import { PlivoWebhookController } from './telephony/plivo-webhook.controller.js';
import { ExotelWebhookController } from './telephony/exotel-webhook.controller.js';
import { createPlatformAlerts } from './observability/platform-alerts.js';
import { createOwnLoopService } from './providers/own-loop/own-loop.service.js';
import { AgentCallsController } from './calls/calls.controller.js';
import { createAgentCallsService } from './calls/agent-calls.service.js';
import { createCallGate } from './integrations/call-gate.js';
import { createSuppressions } from './contacts/suppressions.service.js';
import { createContactEvents } from './contacts/contact-events.js';
import { InternalVoiceController } from './providers/own-loop/internal-voice.controller.js';
import { PublicDemoController } from './demo/demo.controller.js';
import { createDemoService } from './demo/demo.service.js';
import { BrowserCallController } from './providers/own-loop/browser-call.controller.js';
import { CandidatesController } from './hiring/candidates.controller.js';
import { PrivacyController } from './privacy/privacy.controller.js';
import { eraseWorkspaceFiles, sweepRetention } from './privacy/erase.js';
import { HiringSummaryController } from './hiring/summary.controller.js';
import { PeopleController } from './hiring/people.controller.js';
import { createVoiceSessionAdapter, createStubVoiceSessionAdapter } from './providers/elevenlabs/adapter.js';
import { createVoiceSessionService } from './providers/elevenlabs/voice-session.service.js';
import { createRecordingStorage, createRecordingStore } from './providers/own-loop/recordings.js';
import { createJobsService } from './hiring/jobs.service.js';
import { createWorkspaceEngine } from './hiring/workspace-engine.js';
import { createSampleJob } from './hiring/sample-job.js';
import { recordCallFit } from './hiring/call-fit.js';
import { createCandidatesService } from './hiring/candidates.service.js';
import { createApiKeysService } from './integrations/api-keys.service.js';
import { ApiKeysController } from './integrations/api-keys.controller.js';
import { OpenApiController } from './integrations/openapi.controller.js';
import { V1PingController } from './integrations/v1-ping.controller.js';
import { V1JobsController } from './integrations/v1-jobs.controller.js';
import { V1CallsController } from './integrations/v1-calls.controller.js';
import { V1AgentsController } from './integrations/v1-agents.controller.js';
import { V1ContactsController } from './integrations/v1-contacts.controller.js';
import { V1CampaignsController } from './integrations/v1-campaigns.controller.js';
import {
  PublicCandidateLinksController,
  V1CandidateLinksController,
} from './integrations/candidate-links.controller.js';
import { createCandidateLinksService } from './integrations/candidate-links.service.js';
import { CareersPageController, PublicEmbedController } from './integrations/careers-embed.controller.js';
import { createCareersEmbedService } from './integrations/careers-embed.service.js';
import { V1UsageController } from './integrations/v1-usage.controller.js';
import { createUsageService } from './integrations/usage.service.js';
import { V1WebhooksController } from './integrations/v1-webhooks.controller.js';
import { emitCallEvent, emitCallStarted, emitEvent } from './integrations/events.js';
import { createWebhooksService } from './integrations/webhooks.service.js';
import { createCallRequestsService, defaultCallClock, resumeHeldCalls } from './integrations/call-requests.service.js';
import { createFollowUps } from './integrations/follow-ups.js';
import {
  CALL_QUEUE,
  CALL_RESULT_QUEUE,
  SUPPORT_QUEUE,
  ZOHO_NOTE_QUEUE,
  ZOHO_SYNC_QUEUE,
  ZOHO_TICK_QUEUE,
  type CallJob,
  type CallResultJob,
  type SupportJob,
  type ZohoNoteJob,
  type ZohoSyncJob,
} from './jobs/queue.js';
import { createZohoClient } from './connectors/zoho/client.js';
import { ZohoController } from './connectors/zoho/zoho.controller.js';
import { ReceptionistController } from './receptionist/receptionist.controller.js';
import { ConnectionsController, EmailTemplatesController } from './connections/connections.controller.js';
import { createConnectionsService } from './connections/connections.service.js';
import { installCalendarTools } from './receptionist/calendar-tools.js';
import { createReceptionistService } from './receptionist/receptionist.service.js';
import { PhoneVerificationController } from './organizations/phone-verification.controller.js';
import { createPhoneVerificationService } from './organizations/phone-verification.service.js';
import { createIncomingGuard } from './telephony/incoming-limits.js';
import { sweepStuckCalls } from './telephony/stuck-calls.js';
import { createCreditsService } from './credits/credits.service.js';
import { CreditsController } from './credits/credits.controller.js';
import { ContactsController } from './contacts/contacts.controller.js';
import { ContactConfigController } from './contacts/contact-config.controller.js';
import { ContactImportsController } from './contacts/contact-imports.controller.js';
import { CampaignsController } from './campaigns/campaigns.controller.js';
import { createCampaignRunner, type CampaignRunner } from './campaigns/runner.js';
import { PracticeSwitchesController } from './campaigns/practice-controls.controller.js';
import { assertNoSwitchesInProduction, createPracticeSwitches } from './campaigns/practice-switches.js';
import { createContactImports, IMPORT_QUEUE, type ImportJob } from './contacts/contact-imports.service.js';
import { AGENT_CALLS_SERVICE, CALLING_NUMBERS, CREDITS_SERVICE, EXPORTS, HANDOVER, NUMBER_RULES, ACTIONS_SERVICE, SECRETS_SERVICE } from './tokens.more.js';
import { createHandover } from './telephony/handover.js';
import { createNumberRules } from './telephony/number-rules.js';
import { NumberRulesController } from './telephony/number-rules.controller.js';
import { ExportsController } from './exports/exports.controller.js';
import { ActionsController } from './actions/actions.controller.js';
import { createActionsService } from './actions/actions.service.js';
import { SecretsController } from './secrets/secrets.controller.js';
import { createSecretsService } from './secrets/secrets.service.js';
import { createExports, EXPORT_QUEUE, type ExportJob } from './exports/exports.service.js';
import { createToolsProviders } from './receptionist/adapters/index.js';
import { createTokenSealer } from './connectors/zoho/seal.js';
import { createZohoService, type ZohoService } from './connectors/zoho/zoho.service.js';
import { createSupportService } from './support/support.service.js';
import {
  AdminSupportController,
  InboundEmailController,
  PublicSupportController,
  SupportController,
  V1TicketsController,
} from './support/support.controller.js';
import { StatusController } from './support/status.controller.js';

export interface AppDeps {
  readonly env: Env;
  readonly database: Database;
  readonly auth: BetterAuthInstance;
  readonly notifications: NotificationProvider;
  readonly logger: Logger;
  /** Null when jobs are disabled (tests); ingestion then runs inline. */
  readonly jobs: JobQueue | null;
  /**
   * Optional voice session adapter override. When provided, this replaces the
   * adapter that would otherwise be selected based on ELEVENLABS_ENABLED.
   * Used by tests to inject the stub adapter without a real API key.
   */
  readonly voiceAdapter?: ReturnType<typeof createVoiceSessionAdapter>;
}

@Module({})
export class AppModule {
  static forRoot(deps: AppDeps): DynamicModule {
    // Numbers our team adds in the database come first; with none, the environment's numbers (telephony/numbers.ts).
    const numberBook = new NumberBook();
    const phoneProviders = createPhoneProviders(deps.env, fetch, numberBook);
    const fitDeps = {
      database: deps.database,
      llm: llmConfig(deps.env),
      jobs: createJobsService(deps.database),
      audit: createAuditService(deps.database, deps.logger),
    };
    const llm = fitDeps.llm;
    // Set by the ZOHO_SERVICE factory; a call can only end after the app is up.
    let zoho: ZohoService | null = null;
    // Set by the CAMPAIGN_RUNNER factory: a campaign call that ends settles its person and fills the slot at once.
    let campaignRunner: CampaignRunner | null = null;
    const followUps = createFollowUps({
      database: deps.database,
      queue: deps.jobs,
      now: defaultCallClock(),
      logger: deps.logger,
    });
    // Emails the platform admins when a call engine or a supplier fails: one per kind per hour.
    const alerts = createPlatformAlerts({
      notifications: deps.notifications,
      adminEmails: deps.env.PLATFORM_ADMIN_EMAILS.split(',').map((e) => e.trim()).filter(Boolean),
      logger: deps.logger,
    });
    const contactEvents = createContactEvents(deps.database, deps.jobs, deps.logger);
    // Every call-end path (own loop, carrier status, provider webhook/reconcile) lands here once answers are saved.
    const onCallEnded = async (organizationId: string, voiceSessionId: string) => {
      await emitCallEvent(deps.database, deps.jobs, organizationId, voiceSessionId, deps.logger, deps.env.API_URL);
      await zoho?.queueNote(organizationId, voiceSessionId);
      await recordCallFit(fitDeps, organizationId, voiceSessionId);
      await followUps.afterCallEnded(organizationId, voiceSessionId);
      await campaignRunner?.afterCallEnded(organizationId, voiceSessionId);
    };
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        OrganizationCreateController,
        OrganizationController,
        PhoneVerificationController,
        MembersController,
        InvitationsController,
        CatalogueController,
        AgentsController,
        AgentSessionsController,
        KnowledgeController,
        ToolsController,
        AgentToolsController,
        ToolExecutionsController,
        VoiceDeploymentsController,
        VoiceSessionsController,
        VoiceCallsController,
        TelephonyStatusController,
        VoiceWebhookController,
        JobsController,
        ReadinessController,
        CandidatesController,
        PrivacyController,
        HiringSummaryController,
        PeopleController,
        AdminCostsController,
        SuppressionsController,
        PlatformCallControlsController,
        InternalVoiceController,
        PublicDemoController,
        BrowserCallController,
        AgentCallsController,
        CallsListController,
        ReportsController,
        PracticeController,
        CallLimitsController,
        PlatformNumbersController,
        NumberRulesController,
        ExotelWebhookController,
        PlivoWebhookController,
        ApiKeysController,
        V1PingController,
        OpenApiController,
        V1JobsController,
        V1CallsController,
        V1AgentsController,
        V1ContactsController,
        V1CampaignsController,
        V1UsageController,
        V1CandidateLinksController,
        PublicCandidateLinksController,
        CareersPageController,
        PublicEmbedController,
        V1WebhooksController,
        SupportController,
        V1TicketsController,
        AdminSupportController,
        PublicSupportController,
        InboundEmailController,
        StatusController,
        ZohoController,
        ReceptionistController,
        ConnectionsController,
        EmailTemplatesController,
        CreditsController,
        ContactsController,
        ContactConfigController,
        ContactImportsController,
        CampaignsController,
        PracticeSwitchesController,
        ExportsController,
        ActionsController,
        SecretsController,
      ],
      providers: [
        { provide: ENV, useValue: deps.env },
        { provide: DATABASE, useValue: deps.database },
        { provide: BETTER_AUTH, useValue: deps.auth },
        { provide: NOTIFICATIONS, useValue: deps.notifications },
        { provide: LOGGER, useValue: deps.logger },
        {
          provide: AUDIT_SERVICE,
          useFactory: () => createAuditService(deps.database, deps.logger),
        },
        {
          provide: KEY_USE_SERVICE,
          useFactory: () => createKeyUse(deps.database),
        },
        {
          provide: AUTH_CONTEXT_SERVICE,
          inject: [KEY_USE_SERVICE],
          useFactory: (keyUse: ReturnType<typeof createKeyUse>) => createAuthContextService(deps.auth, deps.database, keyUse),
        },
        {
          provide: SESSION_SERVICE,
          useFactory: () => createSessionService(deps.database),
        },
        {
          provide: ORGANIZATIONS_SERVICE,
          inject: [AUDIT_SERVICE, AGENTS_SERVICE, CREDITS_SERVICE, RECORDING_STORE, OBJECT_STORAGE],
          useFactory: (
            audit: ReturnType<typeof createAuditService>,
            agents: ReturnType<typeof createAgentsService>,
            credits: ReturnType<typeof createCreditsService>,
            recordings: ReturnType<typeof createRecordingStore>,
            storage: ReturnType<typeof createObjectStorage>,
          ) =>
            createOrganizationsService(deps.database, audit, async (workspace) => {
              if (deps.env.SAMPLE_JOB_ON_SIGNUP) {
                await createSampleJob(deps.database, createWorkspaceEngine(deps.database, agents), workspace);
              }
              // TODO(phone OTP): the 15 sign-up minutes belong behind a verified phone; until that
              // step exists they are granted here, outside production only.
              if (deps.env.NODE_ENV !== 'production') await credits.grantSignup(workspace.organizationId);
            }, (organizationId) => eraseWorkspaceFiles({ database: deps.database, recordings, storage }, organizationId)),
        },
        {
          provide: MEMBERS_SERVICE,
          inject: [AUDIT_SERVICE, SESSION_SERVICE],
          useFactory: (
            audit: ReturnType<typeof createAuditService>,
            sessions: ReturnType<typeof createSessionService>,
          ) => createMembersService(deps.database, audit, sessions),
        },
        {
          provide: INVITATIONS_SERVICE,
          inject: [AUDIT_SERVICE],
          useFactory: (audit: ReturnType<typeof createAuditService>) =>
            createInvitationsService(
              deps.database,
              audit,
              deps.notifications,
              deps.env.WEB_URL,
              deps.auth,
            ),
        },
        {
          provide: AGENTS_SERVICE,
          inject: [AUDIT_SERVICE, HANDOVER],
          useFactory: (audit: ReturnType<typeof createAuditService>, handover: ReturnType<typeof createHandover>) =>
            createAgentsService(deps.database, audit, deps.env.ORG_AGENT_LIMIT, () => handover.available()),
        },
        {
          provide: SESSIONS_SERVICE,
          inject: [AUDIT_SERVICE],
          useFactory: (audit: ReturnType<typeof createAuditService>) =>
            createSessionsService(deps.database, audit),
        },
        {
          // No production intelligence provider is selected (ADR-006
          // condition). The deterministic one implements the SAME interface,
          // so the orchestration layer is real and fully tested without
          // embedding a vendor choice. Swapping in a real provider is one
          // binding, here.
          provide: INTELLIGENCE_PROVIDER,
          useFactory: () => createDeterministicIntelligenceProvider(),
        },
        {
          provide: TOOL_REGISTRY,
          useFactory: () => createToolRegistry(deps.database),
        },
        {
          provide: TOOL_EXECUTOR,
          inject: [TOOL_REGISTRY, AUDIT_SERVICE],
          useFactory: (
            registry: ReturnType<typeof createToolRegistry>,
            audit: ReturnType<typeof createAuditService>,
          ) => createToolExecutor(deps.database, registry, audit),
        },
        {
          provide: TOOLS_SERVICE,
          inject: [TOOL_REGISTRY, AUDIT_SERVICE],
          useFactory: (
            registry: ReturnType<typeof createToolRegistry>,
            audit: ReturnType<typeof createAuditService>,
          ) => createToolsService(deps.database, registry, audit),
        },
        {
          provide: INTELLIGENCE_ORCHESTRATOR,
          inject: [INTELLIGENCE_PROVIDER, TOOL_EXECUTOR],
          useFactory: (
            provider: ReturnType<typeof createDeterministicIntelligenceProvider>,
            executor: ReturnType<typeof createToolExecutor>,
          ) => createIntelligenceOrchestrator(provider, executor),
        },
        {
          provide: OBJECT_STORAGE,
          useFactory: () => createObjectStorage(deps.env),
        },
        {
          provide: KNOWLEDGE_SERVICE,
          inject: [AUDIT_SERVICE, OBJECT_STORAGE],
          useFactory: (
            audit: ReturnType<typeof createAuditService>,
            storage: ObjectStorage,
          ) => {
            // The same handler the worker runs (index a document, read a website). With a worker present
            // this is never invoked; without one, documents still index and websites are still read.
            const { process: processInline } = createKnowledgeJobs({
              database: deps.database,
              storage,
              logger: deps.logger,
              audit,
              queue: null,
              safeFetch: createSafeFetch({ allowPrivate: deps.env.ACTIONS_ALLOW_PRIVATE }),
            });
            return createKnowledgeService(
              deps.database,
              audit,
              deps.jobs,
              storage,
              processInline,
              deps.env.ACTIONS_ALLOW_PRIVATE,
            );
          },
        },
        { provide: APP_GUARD, useClass: AuthzGuard },
        // MVP-01 ElevenLabs browser-voice
        {
          provide: VOICE_SESSION_ADAPTER,
          useFactory: () =>
            deps.voiceAdapter ??
            (deps.env.ELEVENLABS_ENABLED
              ? createVoiceSessionAdapter(deps.env)
              : createStubVoiceSessionAdapter()),
        },
        {
          provide: COST_SERVICE,
          useFactory: () => createCostService(deps.database, deps.env),
        },
        {
          // Membership cycles, renewal reminders and the end of pauses: checked hourly in the API process (not in tests).
          provide: CREDITS_SERVICE,
          inject: [AUDIT_SERVICE],
          useFactory: (audit: ReturnType<typeof createAuditService>) => {
            const service = createCreditsService({
              database: deps.database,
              env: deps.env,
              notifications: deps.notifications,
              audit,
              resumeHeld: async (organizationId) => {
                await resumeHeldCalls(deps.database, deps.jobs, organizationId);
              },
              // Once per batch of minutes added, the same moment the owner is emailed.
              emitLow: (organizationId, data, batchId) =>
                emitEvent(deps.database, deps.jobs, organizationId, 'minutes.low', data, { onceKey: `minutes.low:${batchId}`, logger: deps.logger }),
              logger: deps.logger,
            });
            if (!deps.jobs) return service;
            const sweep = () =>
              service.sweep(new Date()).catch((err: unknown) => {
                deps.logger.error({ err: (err as Error).message }, 'credits.sweep_failed');
              });
            void sweep();
            const timer = setInterval(() => void sweep(), 3600_000);
            timer.unref();
            return Object.assign(service, { onModuleDestroy: () => clearInterval(timer) });
          },
        },
        {
          provide: RECORDING_STORE,
          useFactory: () =>
            createRecordingStore(deps.database, deps.env, createRecordingStorage(deps.env), {
              warn: (message) => deps.logger.warn(message),
            }),
        },
        {
          // Audio and transcripts older than a workspace's own limit are erased: at start-up, then daily (not in tests).
          // A workspace that set no limit keeps everything.
          provide: RETENTION_SWEEP,
          inject: [RECORDING_STORE],
          useFactory: (recordings: ReturnType<typeof createRecordingStore>) => {
            if (!deps.jobs) return null;
            const sweep = () =>
              sweepRetention({ database: deps.database, recordings }, new Date(), {
                warn: (message) => deps.logger.warn(message),
              }).catch((err: unknown) => {
                deps.logger.error({ err: (err as Error).message }, 'retention.sweep_failed');
              });
            void sweep();
            const timer = setInterval(() => void sweep(), 24 * 3600_000);
            timer.unref();
            return { onModuleDestroy: () => clearInterval(timer) };
          },
        },
        {
          provide: TELEPHONY,
          useFactory: () => new Telephony(phoneProviders),
        },
        {
          provide: CALLING_NUMBERS,
          inject: [AUDIT_SERVICE],
          useFactory: (audit: ReturnType<typeof createAuditService>) => {
            numberBook.start(deps.database);
            return createNumbers({ database: deps.database, audit, book: numberBook });
          },
        },
        {
          // Passing a live call to a person (04 F6). Off until it has worked on one real Indian number; no carrier adapter exists yet, so `line` is null.
          provide: HANDOVER,
          useFactory: () =>
            createHandover({
              database: deps.database,
              gate: createCallGate({
                database: deps.database,
                countryCodes: deps.env.CALL_COUNTRY_CODES,
                serviceConsentDays: deps.env.CONSENT_SERVICE_DAYS,
                hoursEnforced: deps.env.CALLING_HOURS_ENFORCED,
              }),
              enabled: deps.env.HANDOVER_ENABLED,
              line: null,
            }),
        },
        {
          provide: NUMBER_RULES,
          inject: [AUDIT_SERVICE, HANDOVER],
          useFactory: (audit: ReturnType<typeof createAuditService>, handover: ReturnType<typeof createHandover>) =>
            createNumberRules({ database: deps.database, audit, handoverAvailable: () => handover.available() }),
        },
        {
          provide: VOICEBOT_LINE,
          useFactory: () => voicebotLine(phoneProviders, deps.env),
        },
        {
          provide: PLIVO_PROVIDER,
          useFactory: () => liveCallProvider(phoneProviders, deps.env),
        },
        {
          provide: RECEPTIONIST_SERVICE,
          inject: [CREDITS_SERVICE],
          useFactory: (credits: ReturnType<typeof createCreditsService>) => {
            const service = createReceptionistService({
              credits,
              database: deps.database,
              providers: createToolsProviders(deps.env),
              sealer: createTokenSealer(deps.env.BETTER_AUTH_SECRET),
              redirectUri: `${deps.env.WEB_URL.replace(/\/+$/, '')}/backend/receptionist/callback`,
              notifications: deps.notifications,
              logger: deps.logger,
              // A company number answers only after the phone check; numbers set earlier keep working outside production.
              allowUnprovenCompanyPhone: deps.env.NODE_ENV !== 'production',
            });
            // Any assistant with a calendar reaches the same connected calendar through the call's tool runner (calendar-tools.ts).
            installCalendarTools({ database: deps.database, receptionist: service, logger: deps.logger });
            return service;
          },
        },
        {
          // Each connection shows Connected or Needs attention, checked once a day for every workspace (not in tests).
          provide: CONNECTIONS_SERVICE,
          inject: [RECEPTIONIST_SERVICE, AUDIT_SERVICE],
          useFactory: (receptionist: ReturnType<typeof createReceptionistService>, audit: ReturnType<typeof createAuditService>) => {
            const service = createConnectionsService({
              database: deps.database,
              receptionist,
              notifications: deps.notifications,
              audit,
              webUrl: deps.env.WEB_URL,
              logger: deps.logger,
            });
            if (!deps.jobs) return service;
            const sweep = () =>
              service.sweep().catch((err: unknown) => {
                deps.logger.error({ err: (err as Error).message }, 'connections.sweep_failed');
              });
            void sweep();
            const timer = setInterval(() => void sweep(), 24 * 3600_000);
            timer.unref();
            return Object.assign(service, { onModuleDestroy: () => clearInterval(timer) });
          },
        },
        { provide: DEMO_SERVICE, useFactory: () => createDemoService({ database: deps.database, env: deps.env }) },
        {
          provide: OWN_LOOP_SERVICE,
          inject: [COST_SERVICE, VOICE_SESSION_SERVICE, RECORDING_STORE, TELEPHONY, RECEPTIONIST_SERVICE, CREDITS_SERVICE, AGENT_CALLS_SERVICE, HANDOVER],
          useFactory: async (
            costs: ReturnType<typeof createCostService>,
            voice: ReturnType<typeof createVoiceSessionService>,
            recordings: ReturnType<typeof createRecordingStore>,
            telephony: Telephony,
            receptionist: ReturnType<typeof createReceptionistService>,
            credits: ReturnType<typeof createCreditsService>,
            agentCalls: ReturnType<typeof createAgentCallsService>,
            handover: ReturnType<typeof createHandover>,
          ) => {
            const service = createOwnLoopService(
              deps.database,
              deps.env,
              costs,
              telephony.isConfigured() ? telephony : null,
              onCallEnded,
              { voice },
              recordings,
              receptionist,
              credits,
              {
                queue: deps.jobs,
                suppressions: createSuppressions(deps.database, contactEvents),
                alerts,
                callBacks: agentCalls,
                handover,
                onStarted: (organizationId, voiceSessionId) => emitCallStarted(deps.database, deps.jobs, organizationId, voiceSessionId, deps.logger),
              },
            );
            // What an ended call leaves behind is worked out from the queue, so a restart cannot lose it.
            // Five calls side by side: reading one long call can take a minute, and the others must not queue behind it.
            await deps.jobs?.boss.work<CallResultJob>(CALL_RESULT_QUEUE, { localConcurrency: 5, pollingIntervalSeconds: 1 }, async (batch) => {
              for (const job of batch) await service.processCallResult(job.data);
            });
            return service;
          },
        },
        {
          provide: AGENT_CALLS_SERVICE,
          inject: [AUDIT_SERVICE, TELEPHONY, CREDITS_SERVICE, NUMBER_RULES, HANDOVER],
          useFactory: (
            audit: ReturnType<typeof createAuditService>,
            telephony: Telephony,
            credits: ReturnType<typeof createCreditsService>,
            rules: ReturnType<typeof createNumberRules>,
            handover: ReturnType<typeof createHandover>,
          ) =>
            createAgentCallsService({
              database: deps.database,
              env: deps.env,
              gate: createCallGate({
                database: deps.database,
                countryCodes: deps.env.CALL_COUNTRY_CODES,
                serviceConsentDays: deps.env.CONSENT_SERVICE_DAYS,
                hoursEnforced: deps.env.CALLING_HOURS_ENFORCED,
              }),
              telephony,
              credits,
              audit,
              queue: deps.jobs,
              rules,
              handover,
              onStarted: (organizationId, voiceSessionId) => emitCallStarted(deps.database, deps.jobs, organizationId, voiceSessionId, deps.logger),
              // A campaign in a workspace with no calling line, or under switch T9, rings the practice line: the voice service plays the call.
              practiceLine: async (callId, language) => {
                let status = 0;
                try {
                  const res = await fetch(`${deps.env.VOICE_SERVICE_URL.replace(/\/$/, '')}/internal/test-call`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', 'x-voice-token': deps.env.VOICE_INTERNAL_TOKEN },
                    body: JSON.stringify({ callId, language }),
                    signal: AbortSignal.timeout(5_000),
                  });
                  status = res.status;
                } catch {
                  /* the voice service is down: the call fails below */
                }
                if (status !== 202) {
                  throw status === 429
                    ? new ApiError('test_call_limit_reached', 'The practice line is busy. Retry in a minute.')
                    : new ApiError('service_unavailable', 'The practice line is not reachable. Retry shortly.');
                }
              },
            }),
        },
        {
          // The campaign runner: every 15 seconds, and at once when a campaign changes or one of its calls ends (campaigns/runner.ts).
          provide: Symbol.for('CAMPAIGN_RUNNER'),
          inject: [TELEPHONY, CREDITS_SERVICE, CALLING_NUMBERS],
          useFactory: async (telephony: Telephony, credits: ReturnType<typeof createCreditsService>) => {
            const production = deps.env.NODE_ENV === 'production';
            // Practice switches never run in production: the system does not start if one is set.
            await assertNoSwitchesInProduction(deps.database, production);
            const runner = createCampaignRunner({
              database: deps.database,
              queue: deps.jobs,
              now: defaultCallClock(),
              switches: createPracticeSwitches({ database: deps.database, production }),
              lineConnected: () => telephony.isConfigured(),
              credits,
              notifications: deps.notifications,
              onFinished: (organizationId, campaignId, counts) =>
                emitEvent(deps.database, deps.jobs, organizationId, 'campaign.finished', { campaignId, counts }, { onceKey: `campaign.finished:${campaignId}`, logger: deps.logger }),
              webUrl: deps.env.WEB_URL,
              logger: deps.logger,
            });
            campaignRunner = runner;
            // Without the job queue (tests) nothing ticks by itself; tests drive tick() and nudge().
            if (!deps.jobs) return runner;
            runner.start();
            // F16: each pool number's answer rate over the last week, once a day (safe to repeat).
            const adminEmails = deps.env.PLATFORM_ADMIN_EMAILS.split(',').map((e) => e.trim()).filter(Boolean);
            const judge = () =>
              restWeakNumbers({ database: deps.database, book: numberBook, notifications: deps.notifications, adminEmails, logger: deps.logger }, new Date()).catch(
                (err: unknown) => deps.logger.error({ err: (err as Error).message }, 'numbers.judge_failed'),
              );
            const daily = setInterval(() => void judge(), 6 * 3_600_000);
            daily.unref();
            return Object.assign(runner, { onModuleDestroy: () => { runner.stop(); clearInterval(daily); } });
          },
        },
        {
          provide: VOICE_SESSION_SERVICE,
          inject: [AUDIT_SERVICE, VOICE_SESSION_ADAPTER, COST_SERVICE, RECORDING_STORE, TELEPHONY, CREDITS_SERVICE],
          useFactory: (
            audit: ReturnType<typeof createAuditService>,
            adapter: ReturnType<typeof createVoiceSessionAdapter>,
            costs: ReturnType<typeof createCostService>,
            recordings: ReturnType<typeof createRecordingStore>,
            telephony: Telephony,
            credits: ReturnType<typeof createCreditsService>,
          ) =>
            createVoiceSessionService(
              deps.database,
              deps.env,
              audit,
              adapter,
              costs,
              telephony,
              onCallEnded,
              recordings,
              credits,
              undefined,
              // "End" hangs up the call at the carrier too.
              telephony,
            ),
        },
        {
          provide: INCOMING_GUARD,
          useFactory: () => createIncomingGuard(deps.database),
        },
        {
          provide: PHONE_VERIFICATION_SERVICE,
          inject: [AUDIT_SERVICE, TELEPHONY, CREDITS_SERVICE],
          useFactory: (
            audit: ReturnType<typeof createAuditService>,
            telephony: Telephony,
            credits: ReturnType<typeof createCreditsService>,
          ) =>
            createPhoneVerificationService({
              database: deps.database,
              env: deps.env,
              gate: createCallGate({
                database: deps.database,
                countryCodes: deps.env.CALL_COUNTRY_CODES,
                serviceConsentDays: deps.env.CONSENT_SERVICE_DAYS,
                hoursEnforced: deps.env.CALLING_HOURS_ENFORCED,
              }),
              telephony,
              credits,
              audit,
              logger: deps.logger,
            }),
        },
        {
          // Calls whose carrier callback never came, and practice calls whose result was lost: every 5 minutes in the API process (not in tests).
          provide: STUCK_CALLS_SWEEP,
          inject: [OWN_LOOP_SERVICE, TELEPHONY],
          useFactory: (ownLoop: ReturnType<typeof createOwnLoopService>, telephony: Telephony) => {
            if (!deps.jobs) return null;
            const sweep = () =>
              sweepStuckCalls({ database: deps.database, carrier: telephony.isConfigured() ? telephony : null, ownLoop, onCallEnded, logger: deps.logger, alerts }).catch(
                (err: unknown) => {
                  deps.logger.error({ err: (err as Error).message }, 'calls.stuck_sweep_failed');
                },
              );
            void sweep();
            const timer = setInterval(() => void sweep(), 5 * 60_000);
            timer.unref();
            return { onModuleDestroy: () => clearInterval(timer) };
          },
        },
        {
          // Spreadsheet imports of people: over 500 rows go to the queue, and any left half done carry on after a restart.
          provide: CONTACT_IMPORTS,
          useFactory: async () => {
            const imports = createContactImports({ database: deps.database, boss: deps.jobs?.boss ?? null });
            if (deps.jobs) {
              await deps.jobs.boss.createQueue(IMPORT_QUEUE, { retentionSeconds: 2 * 86_400, deleteAfterSeconds: 3600 });
              await deps.jobs.boss.work<ImportJob, unknown, { includeMetadata: true }>(IMPORT_QUEUE, { includeMetadata: true }, async (batch) => {
                for (const job of batch) await imports.work(job.data, job.retryCount, job.retryLimit);
              });
              void imports.resumeRunning().catch((err: unknown) => deps.logger.error({ err: (err as Error).message }, 'contacts.import_resume_failed'));
            }
            return imports;
          },
        },
        {
          // Files people download: over 500 rows go to the queue. A sweep removes files after 24 hours (or at once when a person
          // is erased) and asks again for any request whose job was lost (null queue in tests: every file is made on the spot).
          provide: EXPORTS,
          inject: [AUDIT_SERVICE],
          useFactory: async (audit: AuditService) => {
            const exports = createExports({
              database: deps.database,
              storage: createRecordingStorage(deps.env),
              audit,
              apiUrl: deps.env.API_URL,
              boss: deps.jobs?.boss ?? null,
            });
            if (deps.jobs) {
              await deps.jobs.boss.createQueue(EXPORT_QUEUE, { retentionSeconds: 2 * 86_400, deleteAfterSeconds: 3600 });
              await deps.jobs.boss.work<ExportJob, unknown, { includeMetadata: true }>(EXPORT_QUEUE, { includeMetadata: true }, async (batch) => {
                for (const job of batch) await exports.work(job.data, job.retryCount, job.retryLimit);
              });
              const sweep = () =>
                exports.sweep(new Date(), { warn: (message) => deps.logger.warn(message) }).catch((err: unknown) => {
                  deps.logger.error({ err: (err as Error).message }, 'exports.sweep_failed');
                });
              void sweep();
              const timer = setInterval(() => void sweep(), 5 * 60_000);
              timer.unref();
              return Object.assign(exports, { onModuleDestroy: () => clearInterval(timer) });
            }
            return exports;
          },
        },
        {
          provide: ACTIONS_SERVICE,
          inject: [AUDIT_SERVICE],
          useFactory: (audit: AuditService) =>
            createActionsService({ database: deps.database, audit, allowPrivate: deps.env.ACTIONS_ALLOW_PRIVATE }),
        },
        {
          provide: SECRETS_SERVICE,
          inject: [AUDIT_SERVICE],
          useFactory: (audit: AuditService) => createSecretsService(deps.database, audit),
        },
        { provide: CONTACT_EVENTS, useValue: contactEvents },
        {
          provide: WEBHOOKS_SERVICE,
          useFactory: () =>
            createWebhooksService({
              database: deps.database,
              queue: deps.jobs,
              production: deps.env.NODE_ENV === 'production',
            }),
        },
        {
          // The API process runs the 5-minute unanswered-chat check (null queue in tests).
          provide: SUPPORT_SERVICE,
          inject: [COST_SERVICE],
          useFactory: async (costs: ReturnType<typeof createCostService>) => {
            const service = createSupportService({
              database: deps.database,
              notifications: deps.notifications,
              queue: deps.jobs,
              webUrl: deps.env.WEB_URL,
              supportEmail: deps.env.SUPPORT_EMAIL,
              adminEmails: deps.env.PLATFORM_ADMIN_EMAILS.split(',').map((e) => e.trim()).filter(Boolean),
              isPlatformAdmin: (email) => costs.isPlatformAdmin(email),
              logger: deps.logger,
            });
            await deps.jobs?.boss.work<SupportJob>(SUPPORT_QUEUE, async (batch) => {
              for (const job of batch) await service.checkUnanswered(job.data);
            });
            return service;
          },
        },
        {
          // Zoho Recruit runs in the API process, next to the call worker it hands calls to.
          provide: ZOHO_SERVICE,
          inject: [JOBS_SERVICE, CANDIDATES_SERVICE, CALL_REQUESTS_SERVICE, AUDIT_SERVICE],
          useFactory: async (
            jobs: ReturnType<typeof createJobsService>,
            candidates: ReturnType<typeof createCandidatesService>,
            calls: ReturnType<typeof createCallRequestsService>,
            audit: ReturnType<typeof createAuditService>,
          ) => {
            const env = deps.env;
            const testBase = env.NODE_ENV !== 'production' && env.ZOHO_TEST_BASE_URL ? env.ZOHO_TEST_BASE_URL : undefined;
            const configured = Boolean(env.ZOHO_CLIENT_ID && env.ZOHO_CLIENT_SECRET);
            zoho = createZohoService({
              database: deps.database,
              client: configured
                ? createZohoClient({
                    clientId: env.ZOHO_CLIENT_ID,
                    clientSecret: env.ZOHO_CLIENT_SECRET,
                    authorizeBase: testBase ?? env.ZOHO_ACCOUNTS_URL,
                  })
                : null,
              sealer: createTokenSealer(env.BETTER_AUTH_SECRET),
              redirectUri: `${env.WEB_URL.replace(/\/+$/, '')}/backend/integrations/zoho/callback`,
              webUrl: env.WEB_URL,
              ...(testBase ? { testBase } : {}),
              candidates,
              jobs,
              calls,
              queue: deps.jobs,
              audit,
              logger: deps.logger,
            });
            const service = zoho;
            if (deps.jobs && configured) {
              await deps.jobs.boss.work<ZohoSyncJob>(ZOHO_SYNC_QUEUE, async (batch) => {
                for (const job of batch) await service.syncOrganization(job.data.organizationId);
              });
              // A throw makes pg-boss retry with backoff.
              await deps.jobs.boss.work<ZohoNoteJob>(ZOHO_NOTE_QUEUE, async (batch) => {
                for (const job of batch) await service.sendNote(job.data.organizationId, job.data.noteId);
              });
              await deps.jobs.boss.work(ZOHO_TICK_QUEUE, async () => service.tick());
              // New applicants arrive within about 15 minutes.
              await deps.jobs.boss.schedule(ZOHO_TICK_QUEUE, '*/15 * * * *');
            }
            return service;
          },
        },
        {
          provide: USAGE_SERVICE,
          useFactory: () => createUsageService(deps.database),
        },
        {
          provide: JOBS_SERVICE,
          inject: [AUDIT_SERVICE, RECORDING_STORE, AGENTS_SERVICE],
          useFactory: (
            audit: ReturnType<typeof createAuditService>,
            recordings: ReturnType<typeof createRecordingStore>,
            agents: ReturnType<typeof createAgentsService>,
          ) => createJobsService(deps.database, { audit, llm }, recordings, createWorkspaceEngine(deps.database, agents)),
        },
        {
          provide: CANDIDATES_SERVICE,
          inject: [RECORDING_STORE],
          useFactory: (recordings: ReturnType<typeof createRecordingStore>) =>
            createCandidatesService(deps.database, recordings),
        },
        {
          // Every readiness step, collected in one list: a new check adds a file and a line there.
          provide: READINESS_STEPS,
          inject: [VOICE_SESSION_SERVICE],
          useFactory: (voice: ReturnType<typeof createVoiceSessionService>) =>
            createReadinessSteps({ database: deps.database, voice }),
        },
        {
          provide: READINESS_SERVICE,
          inject: [JOBS_SERVICE, READINESS_STEPS],
          useFactory: (
            jobs: ReturnType<typeof createJobsService>,
            steps: ReturnType<typeof createReadinessSteps>,
          ) => createReadinessService({ jobs, steps }),
        },
        {
          provide: API_KEYS_SERVICE,
          inject: [AUDIT_SERVICE],
          useFactory: (audit: ReturnType<typeof createAuditService>) =>
            createApiKeysService(deps.database, audit),
        },
        {
          provide: CANDIDATE_LINKS_SERVICE,
          inject: [CANDIDATES_SERVICE, CALL_REQUESTS_SERVICE],
          useFactory: (
            candidates: ReturnType<typeof createCandidatesService>,
            calls: ReturnType<typeof createCallRequestsService>,
          ) => createCandidateLinksService({ database: deps.database, candidates, calls }),
        },
        {
          provide: CAREERS_EMBED_SERVICE,
          inject: [AUDIT_SERVICE, CANDIDATES_SERVICE, CALL_REQUESTS_SERVICE],
          useFactory: (
            audit: ReturnType<typeof createAuditService>,
            candidates: ReturnType<typeof createCandidatesService>,
            calls: ReturnType<typeof createCallRequestsService>,
          ) =>
            createCareersEmbedService({
              database: deps.database,
              audit,
              candidates,
              calls,
              now: defaultCallClock(),
            }),
        },
        {
          // The API process runs the call worker: placing a call needs the
          // voice service, which lives here. Null queue (tests) → no worker.
          provide: CALL_REQUESTS_SERVICE,
          inject: [VOICE_SESSION_SERVICE, JOBS_SERVICE, OWN_LOOP_SERVICE, READINESS_SERVICE, AGENT_CALLS_SERVICE],
          useFactory: async (
            voice: ReturnType<typeof createVoiceSessionService>,
            jobs: ReturnType<typeof createJobsService>,
            ownLoop: ReturnType<typeof createOwnLoopService>,
            readiness: ReturnType<typeof createReadinessService>,
            agentCalls: ReturnType<typeof createAgentCallsService>,
          ) => {
            const service = createCallRequestsService({
              database: deps.database,
              voice,
              agentCalls,
              jobs,
              readiness,
              placeTest: ownLoop.placeTestCall,
              switches: createPracticeSwitches({ database: deps.database, production: deps.env.NODE_ENV === 'production' }),
              queue: deps.jobs,
              onCampaignRequestFailed: async (organizationId, campaignId) => void (await campaignRunner?.nudge(organizationId, campaignId)),
              logger: deps.logger,
              apiUrl: deps.env.API_URL,
              countryCodes: deps.env.CALL_COUNTRY_CODES,
              serviceConsentDays: deps.env.CONSENT_SERVICE_DAYS,
            });
            if (!deps.jobs) return service;
            // Five a second, one after another. The defaults (one every two seconds) would hold the whole platform to 30 calls a minute.
            // A carrier that takes fewer calls a second queues the rest itself (Plivo India: 2 a second by default).
            // ponytail: one worker per API process; raise the batch, or localConcurrency, when many companies call lists at once.
            await deps.jobs.boss.work<CallJob>(CALL_QUEUE, { batchSize: 5, pollingIntervalSeconds: 1 }, async (batch) => {
              for (const job of batch) await service.place(job.data);
            });
            // Rows left in `placing` by a crash or deploy, and follow-ups that need a queue job: sweep at startup, then every 5 min.
            const sweep = () =>
              Promise.all([service.sweepStuckPlacing(new Date()), service.sweepFollowUps(new Date())]).catch(
                (err: unknown) => {
                  deps.logger.error({ err: (err as Error).message }, 'calls.sweep_failed');
                },
              );
            void sweep();
            const timer = setInterval(() => void sweep(), 5 * 60_000);
            timer.unref();
            return Object.assign(service, { onModuleDestroy: () => clearInterval(timer) });
          },
        },
      ],
    };
  }
}
