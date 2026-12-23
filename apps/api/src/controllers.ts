/**
 * HTTP surface for Phase 1 (`04_DATABASE_API_SPEC` §5, as amended).
 *
 * Better Auth owns /api/auth/* (register, login, logout, verification,
 * password reset) — mounted in main.ts. Everything here is the platform's
 * own surface, and every route carries exactly one authorization marker.
 */

import { phoneDigits } from './organizations/company-phone.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Put,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { z } from 'zod';
import type { FastifyReply } from 'fastify';
import { RouteConfig } from '@nestjs/platform-fastify';
import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';

import { Authenticated, Public, RequirePermission } from './authz/decorators.js';
import { PRODUCT_IDS, requireOrganization, type AuthContext } from './authz/auth-context.js';
import type { RequestWithAuth } from './authz/authz.guard.js';
import { ApiError } from './errors.js';
import { parse } from './validate.js';
import { PaginationQuery, decodeCursor, toPage } from './pagination.js';
import {
  AUDIT_SERVICE,
  BETTER_AUTH,
  DATABASE,
  ENV,
  INVITATIONS_SERVICE,
  MEMBERS_SERVICE,
  ORGANIZATIONS_SERVICE,
} from './tokens.js';
import type { Env } from './config.js';
import type { OrganizationsService } from './organizations/organizations.service.js';
import type { MembersService } from './organizations/members.service.js';
import type { InvitationsService } from './organizations/invitations.service.js';
import type { AuditService } from './audit/audit.service.js';
import { createKeyRateLimiter } from './integrations/api-keys.service.js';
import type { BetterAuthInstance } from './auth/better-auth.js';
import type { SessionService } from './auth/session.service.js';
import { TERMS_REQUIRED_MESSAGE } from './auth/terms.js';
import { COST_SERVICE, SESSION_SERVICE } from './tokens.more.js';
import type { CostService } from './costs/costs.service.js';
import { readSweepStatus } from './credits/sweep-status.js';
import { VOICE_PERSONAS } from './hiring/jobs.service.js';
import { csvCell } from './privacy/export.js';

/** Recruiter-facing audit event labels for CSV (and UI-adjacent exports). */
function auditEventLabel(eventType: string): string {
  const labels: Record<string, string> = {
    'authz.sensitive_access': 'Opened a restricted page',
    'authz.denied': 'Access denied',
    'hiring.candidate_status_changed': 'Stage move',
    'hiring.job_created': 'Created a job',
    'hiring.job_updated': 'Updated a job',
    'hiring.candidate_imported': 'Imported candidates',
    'hiring.call_started': 'Started a phone screen',
    'hiring.call_ended': 'Ended a phone screen',
    'audit.exported': 'Exported audit log',
    'invitation.created': 'Invited a teammate',
    'invitation.accepted': 'Teammate joined',
    'invitation.revoked': 'Invite revoked',
    'invitation.resent': 'Invite sent again',
    'membership.password_reset_sent': 'Sent a password reset',
    'org.member_invited': 'Invited a teammate',
    'org.member_joined': 'Teammate joined',
    'org.settings_updated': 'Updated company settings',
  };
  if (eventType in labels) return labels[eventType]!;
  return eventType
    .replace(/^[a-z]+\./, '')
    .replace(/[._]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function pipelineStageLabel(raw: string): string {
  const labels: Record<string, string> = {
    new: 'Waiting to screen',
    screening: 'On hold',
    reviewed: 'Shortlisted',
    declined: 'Not selected',
  };
  return labels[raw] ?? raw;
}

function ctxOf(req: RequestWithAuth): AuthContext {
  const ctx = req.authContext;
  if (!ctx) throw ApiError.unauthorized();
  return ctx;
}

function actorOf(req: RequestWithAuth) {
  const ctx = requireOrganization(ctxOf(req));
  return {
    organizationId: ctx.organization.organizationId,
    userId: ctx.userId,
    roleKey: ctx.organization.roleKey,
  };
}

const UuidParam = z.string().uuid();
/** Product ids a member may be given; at least one. */
const Products = z.array(z.enum(PRODUCT_IDS as [string, ...string[]])).min(1).max(PRODUCT_IDS.length).transform((p) => [...new Set(p)]);
const TokenParam = z.string().min(20).max(200);
/** Three confirmation emails per person per ten minutes. ponytail: in-process, like the API-key limiter. */
const verificationLimiter = createKeyRateLimiter({ limit: 3, windowMs: 600_000 });
const INVITE_LIMIT = { rateLimit: { max: 10, timeWindow: '1 minute' } };

// ---------------------------------------------------------------------------

@Controller()
export class HealthController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DATABASE) private readonly database: Database,
  ) {}

  @Public()
  @Get('health')
  async health(@Res({ passthrough: true }) reply: FastifyReply) {
    const outboundConfigured = Boolean(
      this.env.ELEVENLABS_ENABLED && this.env.ELEVENLABS_PHONE_NUMBER_ID,
    );

    let jobsBacklog: number | null = null;
    if (this.env.JOBS_ENABLED) {
      try {
        const rows = await withoutTenantContext(this.database.db, async (tx) =>
          tx.execute<{ n: string }>(sql`
            select count(*)::text as n
            from pgboss.job
            where state = 'created'
              and created_on < now() - interval '2 minutes'
          `),
        );
        jobsBacklog = Number(rows[0]?.n ?? 0);
      } catch {
        jobsBacklog = null;
      }
    }

    // The billing sweep runs inside the API process: 'stale' means it stopped (older than 3 hours), 'never' that it has not run yet.
    const sweep = this.env.JOBS_ENABLED ? await readSweepStatus(this.database).catch(() => null) : null;
    const billingSweep = !this.env.JOBS_ENABLED ? 'off' : !sweep ? 'never' : sweep.stale ? 'stale' : sweep.ok ? 'ok' : 'failing';

    // A stopped sweep leaves calls unbilled: answer 503 so the uptime check pages. The body keeps its shape.
    const unhealthy = billingSweep === 'stale';
    if (unhealthy) void reply.status(503);

    return {
      status: unhealthy ? 'unhealthy' : 'ok',
      readiness: {
        billingSweep,
        email: this.env.NOTIFICATION_TRANSPORT,
        storage: this.env.STORAGE_BACKEND,
        voiceEnabled: this.env.ELEVENLABS_ENABLED,
        outboundConfigured,
        openOutbound: this.env.TELEPHONY_OPEN_OUTBOUND,
        jobsEnabled: this.env.JOBS_ENABLED,
        jobsBacklog,
      },
    };
  }
}

// ---------------------------------------------------------------------------

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(ORGANIZATIONS_SERVICE) private readonly orgs: OrganizationsService,
    @Inject(SESSION_SERVICE) private readonly sessions: SessionService,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
    @Inject(COST_SERVICE) private readonly costs: CostService,
    @Inject(BETTER_AUTH) private readonly auth: BetterAuthInstance,
  ) {}

  /**
   * SECURITY: a password-reset link must never travel in an HTTP response —
   * returning it here let anyone who knew an email take over the account.
   * Kept as a route so older web builds fall back gracefully, but it answers
   * the same 404 for every input and every mail transport. With the console
   * transport the link is still logged server-side for local development.
   */
  @Public()
  @Post('password-reset/console-link')
  consoleResetLink() {
    throw ApiError.notFound('Reset link');
  }

  @Authenticated()
  @Get('me')
  async me(@Req() req: RequestWithAuth) {
    const ctx = ctxOf(req);
    return {
      user: {
        id: ctx.userId,
        name: ctx.userName,
        email: ctx.userEmail,
        emailVerified: ctx.emailVerified,
      },
      isPlatformAdmin: this.costs.isPlatformAdmin(ctx.userEmail),
      activeOrganization: ctx.organization
        ? {
            id: ctx.organization.organizationId,
            role: ctx.organization.roleKey,
            permissions: [...ctx.organization.permissions].sort(),
            products: ctx.organization.products,
          }
        : null,
      // Only asked when there is no workspace: where access was lost, if it was.
      lostAccess: ctx.organization ? null : await this.orgs.lostAccess(ctx.userId),
    };
  }

  /**
   * Sends the signed-in person a fresh confirmation link for their own email. Only ever their own
   * address, never one from the request. Three every ten minutes, per person.
   */
  @Authenticated()
  @Post('resend-verification')
  async resendVerification(@Req() req: RequestWithAuth) {
    const ctx = ctxOf(req);
    if (ctx.emailVerified) return { sent: false, alreadyVerified: true };
    // Per person, not per IP: the route-level limiter keys by IP, which would also count everyone behind one office address.
    verificationLimiter.check(ctx.userId);
    await this.auth.api.sendVerificationEmail({ body: { email: ctx.userEmail } });
    return { sent: true, alreadyVerified: false };
  }

  @Authenticated()
  @Get('organizations')
  async organizations(@Req() req: RequestWithAuth) {
    const ctx = ctxOf(req);
    return { organizations: await this.orgs.listForUser(ctx.userId) };
  }

  @Authenticated()
  @Post('switch-organization')
  async switchOrganization(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const ctx = ctxOf(req);
    const input = parse(
      z.object({ organizationId: z.string().uuid() }),
      body,
    );

    // The ONLY path by which a session's organization changes: validated
    // against a live membership, then written server-side to the session row.
    await this.orgs.validateMembership(ctx.userId, input.organizationId);
    await this.sessions.setActiveOrganization(
      ctx.sessionToken,
      input.organizationId,
    );
    await this.audit.record({
      organizationId: input.organizationId,
      actorUserId: ctx.userId,
      eventType: 'session.organization_switched',
    });
    return { activeOrganizationId: input.organizationId };
  }
}

// ---------------------------------------------------------------------------

@Controller('organizations')
export class OrganizationCreateController {
  constructor(
    @Inject(ORGANIZATIONS_SERVICE) private readonly orgs: OrganizationsService,
    @Inject(SESSION_SERVICE) private readonly sessions: SessionService,
  ) {}

  @Authenticated()
  @Post()
  async create(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const ctx = ctxOf(req);
    const input = parse(
      z.object({
        name: z.string().trim().min(2).max(100),
        slug: z
          .string()
          .trim()
          .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/)
          .optional(),
      }),
      body,
    );
    const created = await this.orgs.create({
      userId: ctx.userId,
      name: input.name,
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
    });
    // Creating an organization activates it for this session.
    await this.sessions.setActiveOrganization(ctx.sessionToken, created.id);
    return created;
  }

  /**
   * Idempotent bootstrap used by signup: always leaves the session on a
   * company. Safe to retry if the client already created one.
   */
  @Authenticated()
  @Post('ensure')
  async ensure(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const ctx = ctxOf(req);
    const input = parse(
      z.object({
        name: z.string().trim().min(2).max(100),
      }),
      body,
    );
    const result = await this.orgs.ensureForUser({
      userId: ctx.userId,
      name: input.name,
    });
    await this.sessions.setActiveOrganization(ctx.sessionToken, result.id);
    return result;
  }
}

// ---------------------------------------------------------------------------

@Controller('organization')
export class OrganizationController {
  constructor(
    @Inject(ORGANIZATIONS_SERVICE) private readonly orgs: OrganizationsService,
  ) {}

  @RequirePermission('organization.read')
  @Get()
  async get(@Req() req: RequestWithAuth) {
    const actor = actorOf(req);
    return this.orgs.get(actor.organizationId);
  }

  @RequirePermission('organization.update')
  @Patch()
  async update(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const actor = actorOf(req);
    const input = parse(
      z.object({ name: z.string().trim().min(2).max(100).optional() }),
      body,
    );
    await this.orgs.update({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      ...(input.name !== undefined ? { name: input.name } : {}),
    });
    return { updated: true };
  }

  @RequirePermission('organization.read')
  @Get('settings')
  async getSettings(@Req() req: RequestWithAuth) {
    return this.orgs.getSettings(actorOf(req).organizationId);
  }

  /** Owner / Administrator: workspace switches such as auto-advance. */
  @RequirePermission('organization.update')
  @Put('settings')
  async putSettings(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const actor = actorOf(req);
    const input = parse(
      z
        .object({
          autoAdvanceMeetsAll: z.boolean().optional(),
          defaultVoice: z.enum(VOICE_PERSONAS).optional(),
          // Whole hours, India time; 0 to 24 is any hour of the day.
          callingHours: z
            .object({ startHour: z.number().int().min(0).max(23), endHour: z.number().int().min(1).max(24) })
            .strict()
            .refine((h) => h.startHour < h.endHour, 'Calling must start before it ends.')
            .optional(),
          // How many more times HRVoice rings a person who did not pick up; 0 turns it off.
          callAgainTimes: z.number().int().min(0).max(3).optional(),
          // Days to keep call audio and transcripts; null keeps them until someone deletes them.
          recordingsKeptDays: z.number().int().min(1).max(3650).nullable().optional(),
          // The number the company already gives out; empty or null clears it.
          companyNumber: z
            .string()
            .trim()
            .max(32)
            .nullable()
            .optional()
            .transform((v, ctx) => {
              if (v === undefined) return undefined;
              if (v === null || v === '') return null;
              const digits = phoneDigits(v);
              if (!digits) {
                ctx.addIssue({ code: 'custom', message: 'Enter the number with its area code, like 080 4123 4567 or 98765 43210.' });
                return z.NEVER;
              }
              return digits;
            }),
        })
        .strict(),
      body,
    );
    return this.orgs.updateSettings({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      ...(input.autoAdvanceMeetsAll !== undefined ? { autoAdvanceMeetsAll: input.autoAdvanceMeetsAll } : {}),
      ...(input.defaultVoice ? { defaultVoice: input.defaultVoice } : {}),
      ...(input.callingHours ? { callingHours: input.callingHours } : {}),
      ...(input.callAgainTimes !== undefined ? { callAgainTimes: input.callAgainTimes } : {}),
      ...(input.companyNumber !== undefined ? { companyNumber: input.companyNumber } : {}),
      ...(input.recordingsKeptDays !== undefined ? { recordingsKeptDays: input.recordingsKeptDays } : {}),
    });
  }

  @RequirePermission('organization.delete')
  @Delete()
  async remove(@Req() req: RequestWithAuth) {
    const actor = actorOf(req);
    await this.orgs.remove(actor.organizationId, actor.userId);
    return { deleted: true };
  }
}

// ---------------------------------------------------------------------------

@Controller('organization/members')
export class MembersController {
  constructor(
    @Inject(MEMBERS_SERVICE) private readonly members: MembersService,
    @Inject(BETTER_AUTH) private readonly auth: BetterAuthInstance,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Emails the member Better Auth's reset link; the link never travels in the response. */
  @RequirePermission('users.update')
  @Post(':id/password-reset')
  async passwordReset(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const membershipId = parse(UuidParam, id);
    await this.members.sendPasswordReset(actorOf(req), membershipId, async (email) => {
      await this.auth.api.requestPasswordReset({
        body: { email, redirectTo: `${this.env.WEB_URL}/reset-password` },
      });
    });
    return { sent: true };
  }

  @RequirePermission('users.read')
  @Get()
  async list(@Req() req: RequestWithAuth) {
    return { members: await this.members.list(actorOf(req)) };
  }

  @RequirePermission('roles.assign')
  @Patch(':id/role')
  async changeRole(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const membershipId = parse(UuidParam, id);
    const input = parse(z.object({ roleKey: z.string() }), body);
    await this.members.changeRole(actorOf(req), membershipId, input.roleKey);
    return { updated: true };
  }

  @RequirePermission('roles.assign')
  @Patch(':id/products')
  async setProducts(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const membershipId = parse(UuidParam, id);
    const input = parse(z.object({ products: Products }), body);
    await this.members.setProducts(actorOf(req), membershipId, input.products);
    return { updated: true };
  }

  @RequirePermission('users.deactivate')
  @Patch(':id/status')
  async changeStatus(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const membershipId = parse(UuidParam, id);
    const input = parse(
      z.object({ status: z.enum(['active', 'suspended']) }),
      body,
    );
    await this.members.changeStatus(actorOf(req), membershipId, input.status);
    return { updated: true };
  }

  @RequirePermission('users.deactivate')
  @Delete(':id')
  async remove(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const membershipId = parse(UuidParam, id);
    await this.members.remove(actorOf(req), membershipId);
    return { removed: true };
  }
}

// ---------------------------------------------------------------------------

@Controller()
export class InvitationsController {
  constructor(
    @Inject(INVITATIONS_SERVICE) private readonly invitations: InvitationsService,
    @Inject(SESSION_SERVICE) private readonly sessions: SessionService,
  ) {}

  /**
   * For a signed-in person with no workspace: invitations waiting for their own email.
   * Needs a verified email, because the email is the only proof they own the invitation.
   */
  @Authenticated()
  @Get('auth/my-invitations')
  async mine(@Req() req: RequestWithAuth) {
    const ctx = ctxOf(req);
    if (!ctx.emailVerified) return { invitations: [] };
    return { invitations: await this.invitations.listForEmail(ctx.userEmail) };
  }

  @Authenticated()
  @Post('auth/my-invitations/:id/accept')
  async acceptMine(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const ctx = ctxOf(req);
    if (!ctx.emailVerified) throw ApiError.notFound('Invitation');
    const result = await this.invitations.acceptForEmail({
      invitationId: parse(UuidParam, id),
      userId: ctx.userId,
      userEmail: ctx.userEmail,
    });
    await this.sessions.setActiveOrganization(ctx.sessionToken, result.organizationId);
    return result;
  }

  @RequirePermission('users.read')
  @Get('organization/invitations')
  async list(@Req() req: RequestWithAuth) {
    return { invitations: await this.invitations.list(actorOf(req)) };
  }

  @RequirePermission('users.invite')
  @Post('organization/invitations')
  async create(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const input = parse(
      z.object({ email: z.string().email(), roleKey: z.string(), products: Products.optional() }),
      body,
    );
    return this.invitations.create(actorOf(req), input);
  }

  @RequirePermission('users.invite')
  @Delete('organization/invitations/:id')
  async revoke(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const invitationId = parse(UuidParam, id);
    await this.invitations.revoke(actorOf(req), invitationId);
    return { revoked: true };
  }

  @RequirePermission('users.invite')
  @Post('organization/invitations/:id/resend')
  async resend(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.invitations.resend(actorOf(req), parse(UuidParam, id));
  }

  /** Public, 10/min per IP: the token is the credential and the answer is only what the page shows. */
  @Public()
  @RouteConfig(INVITE_LIMIT)
  @Get('invitations/:token')
  async preview(@Param('token') token: string) {
    return this.invitations.preview(parse(TokenParam, token));
  }

  /** Public: creates the account for the invited email, joins, and signs the person in. */
  @Public()
  @RouteConfig(INVITE_LIMIT)
  @Post('invitations/accept-new')
  async acceptNew(@Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const input = parse(
      z.object({
        token: TokenParam,
        name: z.string().trim().min(1).max(100),
        password: z.string().min(8).max(128),
        email: z.string().email().optional(),
        // The same yes to the Terms and Privacy Policy as on the sign-up page.
        acceptedTerms: z.literal(true, { error: TERMS_REQUIRED_MESSAGE }),
      }),
      body,
    );
    const result = await this.invitations.acceptNew(input);
    await this.sessions.setActiveOrganization(result.sessionToken, result.organizationId);
    if (result.cookies.length > 0) void reply.header('set-cookie', [...result.cookies]);
    return { organizationId: result.organizationId, userId: result.userId };
  }

  /**
   * Authenticated but organization-less: the token selects the tenant. The
   * caller registers or logs in first; the invitation email must match.
   */
  @Authenticated()
  @Post('invitations/accept')
  async accept(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const ctx = ctxOf(req);
    const input = parse(
      z.object({ token: z.string().min(20).max(200) }),
      body,
    );
    const result = await this.invitations.accept({
      token: input.token,
      userId: ctx.userId,
      userEmail: ctx.userEmail,
    });
    // Accept always switches the session onto the invited company so a
    // personal workspace created at signup does not leave them stranded.
    await this.sessions.setActiveOrganization(
      ctx.sessionToken,
      result.organizationId,
    );
    return result;
  }
}

// ---------------------------------------------------------------------------

@Controller()
export class CatalogueController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(AUDIT_SERVICE) private readonly auditService: AuditService,
  ) {}

  @RequirePermission('roles.read')
  @Get('roles')
  async roles(@Req() req: RequestWithAuth) {
    const actor = actorOf(req);
    const rows = await withTenantContext(
      this.database.db,
      { organizationId: actor.organizationId, userId: actor.userId },
      async (tx) =>
        tx.execute<{ id: string; key: string; name: string; description: string; permissions: string[] }>(
          // Each level lists what it can do, so the screen can show included and not-included items.
          sql`select r.id, r.key, r.name, r.description,
                     coalesce(array_agg(p.key order by p.key) filter (where p.key is not null), '{}') as permissions
              from roles r
              left join role_permissions rp on rp.role_id = r.id
              left join permissions p on p.id = rp.permission_id
              where r.organization_id is null or r.organization_id = ${actor.organizationId}
              group by r.id
              order by r.key`,
        ),
    );
    return { roles: rows };
  }

  @RequirePermission('roles.read')
  @Get('permissions')
  async permissions() {
    const rows = await withoutTenantContext(this.database.db, async (tx) =>
      tx.execute<{
        key: string;
        resource: string;
        action: string;
        description: string;
        is_sensitive: boolean;
      }>(
        sql`select key, resource, action, description, is_sensitive
            from permissions order by resource, action`,
      ),
    );
    return { permissions: rows };
  }

  @RequirePermission('audit.read')
  @Get('audit')
  async audit(@Req() req: RequestWithAuth, @Query() query: unknown) {
    const actor = actorOf(req);
    const AuditListQuery = PaginationQuery.extend({
      eventType: z.string().trim().min(1).max(120).optional(),
      from: z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}(T.*)?$/, 'Use ISO date or datetime')
        .optional(),
      to: z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}(T.*)?$/, 'Use ISO date or datetime')
        .optional(),
    });
    const { limit, cursor, eventType, from, to } = parse(
      AuditListQuery,
      query ?? {},
    );
    const fromDate = from && !from.includes('T') ? from : undefined;
    const toDate = to && !to.includes('T') ? to : undefined;
    const fromTs = from && from.includes('T') ? from : undefined;
    const toTs = to && to.includes('T') ? to : undefined;
    if (fromDate && toDate && fromDate > toDate) {
      throw ApiError.validation([
        { field: 'to', message: 'Must be on or after from.' },
      ]);
    }
    if (fromTs && toTs && fromTs > toTs) {
      throw ApiError.validation([
        { field: 'to', message: 'Must be on or after from.' },
      ]);
    }
    const after = cursor ? decodeCursor(cursor) : null;

    const rows = await withTenantContext(
      this.database.db,
      { organizationId: actor.organizationId, userId: actor.userId },
      async (tx) =>
        tx.execute<{
          id: string;
          actor_user_id: string | null;
          actor_name: string | null;
          event_type: string;
          resource_type: string | null;
          resource_id: string | null;
          metadata: unknown;
          created_at: string;
          subject_name: string | null;
          job_title: string | null;
        }>(sql`
          select e.id, e.actor_user_id, e.event_type, e.resource_type, e.resource_id,
                 e.metadata, e.created_at::text,
                 coalesce(nullif(u.name, ''), u.email) as actor_name,
                 c.full_name as subject_name,
                 coalesce(j.title, j2.title) as job_title
          from audit_events e
          left join users u on u.id = e.actor_user_id
          -- Page-visit rows keep the address they were opened from, so the record is read from it.
          left join lateral (
            select
              coalesce(
                case when e.resource_type = 'candidate' then e.resource_id end,
                e.metadata->>'candidateId',
                substring(e.metadata->>'url' from '/candidates/([0-9a-fA-F-]{36})')
              ) as candidate_ref,
              coalesce(
                e.metadata->>'jobId',
                substring(e.metadata->>'url' from '/jobs/([0-9a-fA-F-]{36})'),
                substring(e.metadata->>'url' from '[?&]jobId=([0-9a-fA-F-]{36})')
              ) as job_ref
          ) ref on true
          left join candidates c
            on ref.candidate_ref ~ '^[0-9a-fA-F-]{36}$'
           and c.id = ref.candidate_ref::uuid
           and c.organization_id = ${actor.organizationId}
          left join jobs j
            on ref.job_ref ~ '^[0-9a-fA-F-]{36}$'
           and j.id = ref.job_ref::uuid
           and j.organization_id = ${actor.organizationId}
          left join jobs j2
            on j2.id = c.job_id
           and j2.organization_id = ${actor.organizationId}
          where e.organization_id = ${actor.organizationId}
            ${
              eventType
                ? sql`and e.event_type = ${eventType}`
                : sql``
            }
            ${
              fromDate
                ? sql`and e.created_at::date >= ${fromDate}::date`
                : fromTs
                  ? sql`and e.created_at >= ${fromTs}::timestamptz`
                  : sql``
            }
            ${
              toDate
                ? sql`and e.created_at::date <= ${toDate}::date`
                : toTs
                  ? sql`and e.created_at <= ${toTs}::timestamptz`
                  : sql``
            }
            ${
              after
                ? sql`and (e.created_at, e.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)`
                : sql``
            }
          order by e.created_at desc, e.id desc
          limit ${limit + 1}
        `),
    );

    const page = toPage(rows, limit);
    return {
      events: page.items.map((r) => ({
        id: r.id,
        actorUserId: r.actor_user_id,
        actorName: r.actor_name,
        eventType: r.event_type,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        subjectName: r.subject_name,
        jobTitle: r.job_title,
        metadata: r.metadata,
        createdAt: r.created_at,
      })),
      nextCursor: page.nextCursor,
    };
  }

  @RequirePermission('audit.read')
  @Post('audit/export.csv')
  async exportAuditCsv(
    @Req() req: RequestWithAuth,
    @Res({ passthrough: false }) reply: FastifyReply,
    @Body() body: unknown,
  ) {
    const actor = actorOf(req);
    const ExportBody = z.object({
      eventType: z.string().trim().min(1).max(120).optional(),
      from: z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}(T.*)?$/)
        .optional(),
      to: z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}(T.*)?$/)
        .optional(),
      kind: z.enum(['all', 'stage']).optional(),
    });
    const q = parse(ExportBody, body ?? {});
    const eventType =
      q.kind === 'stage'
        ? 'hiring.candidate_status_changed'
        : q.eventType;
    // Date-only filters compare calendar dates (picker local day), not UTC midnights.
    const fromDate =
      q.from && !q.from.includes('T') ? q.from : undefined;
    const toDate = q.to && !q.to.includes('T') ? q.to : undefined;
    const fromTs =
      q.from && q.from.includes('T') ? q.from : undefined;
    const toTs = q.to && q.to.includes('T') ? q.to : undefined;
    if (fromDate && toDate && fromDate > toDate) {
      throw ApiError.validation([
        { field: 'to', message: 'Must be on or after from.' },
      ]);
    }
    if (fromTs && toTs && fromTs > toTs) {
      throw ApiError.validation([
        { field: 'to', message: 'Must be on or after from.' },
      ]);
    }

    const filename =
      q.kind === 'stage'
        ? `stage-moves-${new Date().toISOString().slice(0, 10)}.csv`
        : `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    reply.hijack();
    const stageExport = q.kind === 'stage';
    reply.raw.write(
      stageExport
        ? 'created_at,actor,candidate,job,from_stage,to_stage,reason,candidate_id,job_id\n'
        : 'created_at,event,actor,resource_type,resource_id,metadata\n',
    );

    // Names and reasons are typed by people: a cell that starts with = + - or @ must not run as a formula.
    const csvEscape = (value: string) => csvCell(value);

    const parseMeta = (
      metadata: unknown,
    ): Record<string, unknown> => {
      if (metadata == null) return {};
      if (typeof metadata === 'string') {
        try {
          const parsed = JSON.parse(metadata) as unknown;
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
        } catch {
          return {};
        }
      }
      return typeof metadata === 'object' && !Array.isArray(metadata)
        ? (metadata as Record<string, unknown>)
        : {};
    };

    let cursor: { createdAt: string; id: string } | null = null;
    let count = 0;
    const pageSize = 200;
    const maxPages = 500;
    let truncated = false;

    type AuditExportRow = {
      id: string;
      actor_user_id: string | null;
      actor_name: string | null;
      event_type: string;
      resource_type: string | null;
      resource_id: string | null;
      metadata: unknown;
      created_at: string;
      subject_name: string | null;
      job_title: string | null;
    };

    for (let page = 0; page < maxPages; page += 1) {
      const after: { createdAt: string; id: string } | null = cursor;
      const rows: AuditExportRow[] = await withTenantContext(
        this.database.db,
        { organizationId: actor.organizationId, userId: actor.userId },
        async (tx): Promise<AuditExportRow[]> =>
          tx.execute<AuditExportRow>(sql`
            select e.id, e.actor_user_id, e.event_type, e.resource_type, e.resource_id,
                   e.metadata, e.created_at::text,
                   coalesce(nullif(u.name, ''), u.email) as actor_name,
                   case
                     when e.resource_type = 'candidate' then c.full_name
                     else null
                   end as subject_name,
                   coalesce(j.title, j2.title) as job_title
            from audit_events e
            left join users u on u.id = e.actor_user_id
            left join candidates c
              on e.resource_type = 'candidate'
             and e.resource_id ~ '^[0-9a-fA-F-]{36}$'
             and c.id = e.resource_id::uuid
             and c.organization_id = ${actor.organizationId}
            left join jobs j
              on (e.metadata->>'jobId') ~ '^[0-9a-fA-F-]{36}$'
             and j.id = (e.metadata->>'jobId')::uuid
             and j.organization_id = ${actor.organizationId}
            left join jobs j2
              on j2.id = c.job_id
             and j2.organization_id = ${actor.organizationId}
            where e.organization_id = ${actor.organizationId}
              ${
                eventType
                  ? sql`and e.event_type = ${eventType}`
                  : sql``
              }
              ${
                fromDate
                  ? sql`and e.created_at::date >= ${fromDate}::date`
                  : fromTs
                    ? sql`and e.created_at >= ${fromTs}::timestamptz`
                    : sql``
              }
              ${
                toDate
                  ? sql`and e.created_at::date <= ${toDate}::date`
                  : toTs
                    ? sql`and e.created_at <= ${toTs}::timestamptz`
                    : sql``
              }
              ${
                after
                  ? sql`and (e.created_at, e.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)`
                  : sql``
              }
            order by e.created_at desc, e.id desc
            limit ${pageSize + 1}
          `),
      );

      const hasMore = rows.length > pageSize;
      const pageRows: AuditExportRow[] = hasMore
        ? rows.slice(0, pageSize)
        : [...rows];
      for (const r of pageRows) {
        if (stageExport) {
          const meta = parseMeta(r.metadata);
          const from =
            typeof meta.from === 'string'
              ? meta.from
              : typeof meta.previous === 'string'
                ? meta.previous
                : '';
          const to =
            typeof meta.to === 'string'
              ? meta.to
              : typeof meta.status === 'string'
                ? meta.status
                : '';
          const reason =
            typeof meta.reason === 'string' ? meta.reason : '';
          const jobId =
            typeof meta.jobId === 'string' ? meta.jobId : '';
          reply.raw.write(
            [
              csvEscape(r.created_at),
              csvEscape(r.actor_name ?? r.actor_user_id ?? ''),
              csvEscape(r.subject_name ?? ''),
              csvEscape(r.job_title ?? ''),
              csvEscape(pipelineStageLabel(from)),
              csvEscape(pipelineStageLabel(to)),
              csvEscape(reason),
              csvEscape(r.resource_id ?? ''),
              csvEscape(jobId),
            ].join(',') + '\n',
          );
        } else {
          const meta =
            typeof r.metadata === 'string'
              ? r.metadata
              : JSON.stringify(r.metadata ?? {});
          reply.raw.write(
            [
              csvEscape(r.created_at),
              csvEscape(auditEventLabel(r.event_type)),
              csvEscape(r.actor_name ?? r.actor_user_id ?? ''),
              csvEscape(r.resource_type ?? ''),
              csvEscape(r.resource_id ?? ''),
              csvEscape(meta),
            ].join(',') + '\n',
          );
        }
        count += 1;
      }
      if (!hasMore || pageRows.length === 0) break;
      const last: AuditExportRow = pageRows[pageRows.length - 1]!;
      cursor = { createdAt: last.created_at, id: last.id };
      if (page === maxPages - 1 && hasMore) {
        truncated = true;
      }
    }

    reply.raw.write(
      `# export_meta count=${count} truncated=${truncated ? 'true' : 'false'}\n`,
    );

    await this.auditService.record({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      eventType: 'audit.exported',
      resourceType: 'audit',
      metadata: {
        kind: q.kind ?? (eventType ? 'filtered' : 'all'),
        count,
        streamed: true,
        truncated,
      },
    });
    reply.raw.end();
  }

  @RequirePermission('audit.read')
  @Post('audit/exports')
  async recordAuditExport(@Req() req: RequestWithAuth, @Body() body: unknown) {
    // Deprecated: prefer POST audit/export.csv which streams and records export itself.
    // Kept for back-compat but does not write audit.exported (avoids forged export events).
    parse(
      z
        .object({
          kind: z.enum(['all', 'stage']),
          count: z.number().int().min(0).max(100_000),
        })
        .strict(),
      body,
    );
    void req;
    return { recorded: false, deprecated: true };
  }
}
