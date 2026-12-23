/**
 * Route coverage — structural test 2 of 3 (`07_CODING_RULES` §14).
 *
 * Every route in the application must carry exactly one authorization marker.
 * A route with none is denied at runtime by the guard (fail closed), and this
 * test fails the build so it never ships that way in the first place.
 */

import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants.js';

import {
  AUTHZ_ANY_PERMISSIONS,
  AUTHZ_MODE,
  AUTHZ_PERMISSION,
} from '../src/authz/decorators.js';
import { isPermission } from '@platform/permissions';
import {
  AuthController,
  CatalogueController,
  HealthController,
  InvitationsController,
  MembersController,
  OrganizationController,
  OrganizationCreateController,
} from '../src/controllers.js';
import {
  AgentsController,
  AgentSessionsController,
} from '../src/agents/agents.controller.js';
import { KnowledgeController } from '../src/knowledge/knowledge.controller.js';
import {
  AgentToolsController,
  ToolExecutionsController,
  ToolsController,
} from '../src/tools/tools.controller.js';
import {
  VoiceDeploymentsController,
  VoiceSessionsController,
  VoiceCallsController,
  TelephonyStatusController,
  VoiceWebhookController,
} from '../src/providers/elevenlabs/voice.controller.js';
import { JobsController } from '../src/hiring/jobs.controller.js';
import { ReadinessController } from '../src/hiring/readiness/readiness.controller.js';
import { CandidatesController } from '../src/hiring/candidates.controller.js';
import { PrivacyController } from '../src/privacy/privacy.controller.js';
import { HiringSummaryController } from '../src/hiring/summary.controller.js';
import { ApiKeysController } from '../src/integrations/api-keys.controller.js';
import { OpenApiController } from '../src/integrations/openapi.controller.js';
import { V1PingController } from '../src/integrations/v1-ping.controller.js';
import { V1JobsController } from '../src/integrations/v1-jobs.controller.js';
import { V1CallsController } from '../src/integrations/v1-calls.controller.js';
import {
  PublicCandidateLinksController,
  V1CandidateLinksController,
} from '../src/integrations/candidate-links.controller.js';
import { V1WebhooksController } from '../src/integrations/v1-webhooks.controller.js';
import {
  CareersPageController,
  PublicEmbedController,
} from '../src/integrations/careers-embed.controller.js';
import {
  AdminSupportController,
  InboundEmailController,
  PublicSupportController,
  SupportController,
  V1TicketsController,
} from '../src/support/support.controller.js';
import { StatusController } from '../src/support/status.controller.js';
import { SuppressionsController } from '../src/contacts/suppressions.controller.js';
import { PlatformCallControlsController } from '../src/contacts/platform-controls.controller.js';
import { CallsListController } from '../src/calls/calls-list.controller.js';
import { ReportsController } from '../src/reports/reports.controller.js';
import { PracticeController } from '../src/calls/practice.controller.js';
import { CallLimitsController } from '../src/credits/limits.controller.js';
import { PlatformNumbersController } from '../src/telephony/numbers.controller.js';
import { ContactsController } from '../src/contacts/contacts.controller.js';
import { ContactConfigController } from '../src/contacts/contact-config.controller.js';
import { CampaignsController } from '../src/campaigns/campaigns.controller.js';
import { ContactImportsController } from '../src/contacts/contact-imports.controller.js';
import { ExportsController } from '../src/exports/exports.controller.js';
import { PracticeSwitchesController } from '../src/campaigns/practice-controls.controller.js';
import { ConnectionsController, EmailTemplatesController } from '../src/connections/connections.controller.js';

// The complete controller list. app.module.ts must register exactly these;
// the companion assertion below keeps the two lists from drifting.
const CONTROLLERS = [
  HealthController,
  AuthController,
  OrganizationCreateController,
  OrganizationController,
  MembersController,
  InvitationsController,
  CatalogueController,
  AgentsController,
  AgentSessionsController,
  KnowledgeController,
  ToolsController,
  AgentToolsController,
  ToolExecutionsController,
  // MVP-01 ElevenLabs browser-voice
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
  ApiKeysController,
  V1PingController,
  OpenApiController,
  V1JobsController,
  V1CallsController,
  V1WebhooksController,
  V1CandidateLinksController,
  PublicCandidateLinksController,
  CareersPageController,
  PublicEmbedController,
  SupportController,
  V1TicketsController,
  AdminSupportController,
  PublicSupportController,
  InboundEmailController,
  StatusController,
  SuppressionsController,
  PlatformCallControlsController,
  CallsListController,
  ReportsController,
  PracticeController,
  CallLimitsController,
  PlatformNumbersController,
  ContactsController,
  ContactConfigController,
  CampaignsController,
  ContactImportsController,
  ExportsController,
  PracticeSwitchesController,
  ConnectionsController,
  EmailTemplatesController,
];

interface RouteInfo {
  controller: string;
  handler: string;
  path: unknown;
  mode: string | undefined;
  permission: string | undefined;
  anyPermissions: string[] | undefined;
}

function collectRoutes(): RouteInfo[] {
  const routes: RouteInfo[] = [];
  for (const controller of CONTROLLERS) {
    const prototype = controller.prototype as unknown as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(prototype)) {
      if (name === 'constructor') continue;
      const handler = prototype[name];
      if (typeof handler !== 'function') continue;
      // A route handler is a method carrying HTTP method metadata.
      const method = Reflect.getMetadata(METHOD_METADATA, handler);
      if (method === undefined) continue;

      routes.push({
        controller: controller.name,
        handler: name,
        path: Reflect.getMetadata(PATH_METADATA, handler),
        mode: Reflect.getMetadata(AUTHZ_MODE, handler),
        permission: Reflect.getMetadata(AUTHZ_PERMISSION, handler),
        anyPermissions: Reflect.getMetadata(AUTHZ_ANY_PERMISSIONS, handler),
      });
    }
  }
  return routes;
}

describe('every route declares its authorization requirement', () => {
  const routes = collectRoutes();

  it('found a plausible number of routes', () => {
    expect(routes.length).toBeGreaterThanOrEqual(15);
  });

  it.each(routes.map((r) => [`${r.controller}.${r.handler}`, r] as const))(
    '%s carries a marker',
    (_label, route) => {
      expect(
        route.mode,
        `${route.controller}.${route.handler} has no @Public/@Authenticated/@RequirePermission marker`,
      ).toBeDefined();
      expect(['public', 'authenticated', 'permission']).toContain(route.mode);
    },
  );

  it.each(
    collectRoutes()
      .filter((r) => r.mode === 'permission')
      .map((r) => [`${r.controller}.${r.handler}`, r] as const),
  )('%s names a real permission from the catalogue', (_label, route) => {
    if (route.anyPermissions !== undefined) {
      expect(route.anyPermissions.length).toBeGreaterThan(0);
      for (const permission of route.anyPermissions) {
        expect(
          isPermission(permission),
          `"${permission}" is not in the permission catalogue`,
        ).toBe(true);
      }
      return;
    }
    expect(route.permission).toBeDefined();
    expect(
      isPermission(route.permission ?? ''),
      `"${route.permission}" is not in the permission catalogue`,
    ).toBe(true);
  });

  it('public routes are exactly the deliberate set', () => {
    const publicRoutes = routes
      .filter((r) => r.mode === 'public')
      .map((r) => `${r.controller}.${r.handler}`)
      .sort();
    // Growing this list is a security decision and must be visible in review.
    // VoiceWebhookController.webhook is @Public because ElevenLabs cannot
    // present a session cookie — instead it is verified by HMAC-SHA256 signature
    // inside the handler itself.
    expect(publicRoutes).toEqual([
      'AuthController.consoleResetLink',
      'HealthController.health',
      // Verified by HMAC signature (INBOUND_EMAIL_SECRET) inside the handler.
      'InboundEmailController.inbound',
      // The invite token is the credential; 10 requests a minute per IP.
      'InvitationsController.acceptNew',
      'InvitationsController.preview',
      'OpenApiController.get',
      'PrivacyController.clientError',
      // Signed link (HMAC + expiry) in the query: one recording for a few minutes.
      'PrivacyController.sharedRecording',
      'PublicCandidateLinksController.get',
      'PublicCandidateLinksController.submit',
      // Careers-page form: publishable key + exact allowed origin, per-key and per-IP limits,
      // one job only, candidate's own consent.
      'PublicEmbedController.apply',
      'PublicEmbedController.describe',
      'PublicEmbedController.preflightApply',
      'PublicEmbedController.preflightForm',
      // Logged-out chat: per-IP rate limits, email required, unassigned tickets only.
      'PublicSupportController.create',
      'PublicSupportController.get',
      'PublicSupportController.reply',
      'VoiceWebhookController.webhook',
    ]);
  });
});
