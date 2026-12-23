/**
 * The single authorization gate (ADR-004).
 *
 * Order of decisions:
 *   1. @Public               → allow without a session.
 *   2. No marker at all      → DENY. Fail closed. The route-coverage test
 *                              also fails the build, but the guard does not
 *                              rely on that.
 *   3. No valid session      → 401.
 *   3b. Company API key      → allowed only on /v1/* permission routes;
 *                              anything else (including @Authenticated) → 403.
 *   4. @Authenticated        → allow.
 *   5. @RequirePermission / @RequireAnyPermission → require an active
 *                              organization whose live membership holds the
 *                              (or any of the) named permission(s); 403 +
 *                              audit on denial; audit on sensitive-permission use.
 */

import {
  Injectable,
  Inject,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  isPermission,
  isSensitivePermission,
  type Permission,
} from '@platform/permissions';

import { ApiError } from '../errors.js';
import { markKeyValidated } from '../rate-limit-key.js';
import {
  AUTHZ_ANY_PERMISSIONS,
  AUTHZ_MODE,
  AUTHZ_PERMISSION,
  type AuthzMode,
} from './decorators.js';
import { firstMatchingPermission } from './permission-check.js';
import type { AuthContext, AuthContextService } from './auth-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { AUDIT_SERVICE, AUTH_CONTEXT_SERVICE } from '../tokens.js';
import { pathOnly } from '../observability/log-redact.js';

export interface RequestWithAuth extends FastifyRequest {
  authContext?: AuthContext;
}

/** Audit metadata naming the API key, when one made the request. */
function apiKeyMeta(ctx: AuthContext): Record<string, string> {
  return ctx.apiKey ? { apiKeyId: ctx.apiKey.id, apiKeyMode: ctx.apiKey.mode } : {};
}

/**
 * Routes that belong to one product. A member whose product list leaves it out is refused here, whatever
 * their role says (the product picker used to be a screen-only filter). Owners and administrators hold every product.
 * ponytail: a path table; sales and customer routes add a line each when they exist.
 */
const PRODUCT_ROUTES: readonly (readonly [prefix: string, product: string])[] = [['/receptionist', 'receptionvoice']];

function productFor(request: FastifyRequest): string | undefined {
  const path = (request.url ?? '').split('?')[0] ?? '';
  return PRODUCT_ROUTES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1];
}

function headersFromRequest(req: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    const text = typeof value === 'string' ? value : Array.isArray(value) ? value.join(', ') : null;
    // A value Headers refuses (a NUL byte) is left out: the one route that reads it answers 422 itself.
    if (text !== null) try { headers.set(key, text); } catch { /* left out */ }
  }
  return headers;
}

@Injectable()
export class AuthzGuard implements CanActivate {
  constructor(
    // Explicit tokens throughout: tsx/vitest transform decorators but do not
    // emit decorator metadata, so type-based injection would fail at runtime.
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AUTH_CONTEXT_SERVICE)
    private readonly authContext: AuthContextService,
    @Inject(AUDIT_SERVICE)
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const mode = this.reflector.getAllAndOverride<AuthzMode | undefined>(
      AUTHZ_MODE,
      [context.getHandler(), context.getClass()],
    );

    if (mode === 'public') return true;

    const request = context.switchToHttp().getRequest<RequestWithAuth>();

    // Fail closed BEFORE touching the session: an undeclared route is a
    // programming error, and it must not become an open endpoint.
    if (mode === undefined) {
      throw ApiError.forbidden('Route declares no authorization requirement');
    }

    const reply = () => context.switchToHttp().getResponse<FastifyReply>();
    let ctx;
    try {
      ctx = await this.authContext.resolve(headersFromRequest(request));
    } catch (error) {
      // A key over its 600 a minute (N9): tell the client when to come back.
      const retryAfter = error instanceof ApiError && error.code === 'rate_limited' ? error.details?.['retryAfter'] : undefined;
      if (typeof retryAfter === 'number') {
        void reply().header('Retry-After', retryAfter).header('X-RateLimit-Limit', error instanceof ApiError ? Number(error.details?.['limit']) : 0)
          .header('X-RateLimit-Remaining', 0).header('X-RateLimit-Reset', retryAfter);
      }
      throw error;
    }
    if (!ctx) throw ApiError.unauthorized();
    request.authContext = ctx;
    const rate = ctx.apiKey?.rate;
    if (rate) {
      void reply().header('X-RateLimit-Limit', rate.limit).header('X-RateLimit-Remaining', rate.remaining).header('X-RateLimit-Reset', rate.resetSeconds);
    }

    // Keys reach the public client API only, and only through a permission
    // check — never account, org-switching, invitation or admin routes.
    if (ctx.apiKey) {
      markKeyValidated(request.headers.authorization);
      const path = (request.url ?? '').split('?')[0] ?? '';
      if (!path.startsWith('/v1/') || mode !== 'permission') {
        throw ApiError.forbidden();
      }
    }

    if (mode === 'authenticated') return true;

    // mode === 'permission'
    const anyRequired = this.reflector.getAllAndOverride<
      readonly string[] | undefined
    >(AUTHZ_ANY_PERMISSIONS, [context.getHandler(), context.getClass()]);
    const required = this.reflector.getAllAndOverride<string | undefined>(
      AUTHZ_PERMISSION,
      [context.getHandler(), context.getClass()],
    );

    if (!ctx.organization) {
      throw ApiError.forbidden('Create or open your company first.');
    }

    const product = productFor(request);
    if (product && !ctx.organization.products.includes(product)) {
      await this.audit.record({
        organizationId: ctx.organization.organizationId,
        actorUserId: ctx.userId,
        eventType: 'authz.denied',
        metadata: { product, role: ctx.organization.roleKey, method: request.method, url: pathOnly(request.url) },
      });
      throw ApiError.forbidden('Your access does not include this product.');
    }

    let granted: Permission | undefined;
    let deniedLabel: string;

    if (anyRequired !== undefined) {
      if (anyRequired.length === 0 || anyRequired.some((p) => !isPermission(p))) {
        throw ApiError.forbidden('Route declares no valid permission');
      }
      granted = firstMatchingPermission(
        ctx.organization.permissions,
        anyRequired as readonly Permission[],
      );
      deniedLabel = anyRequired.join('|');
    } else if (required !== undefined && isPermission(required)) {
      granted = ctx.organization.permissions.has(required) ? required : undefined;
      deniedLabel = required;
    } else {
      throw ApiError.forbidden('Route declares no valid permission');
    }

    if (granted === undefined) {
      await this.audit.record({
        organizationId: ctx.organization.organizationId,
        actorUserId: ctx.userId,
        eventType: 'authz.denied',
        metadata: {
          permission: deniedLabel,
          role: ctx.organization.roleKey,
          method: request.method,
          url: pathOnly(request.url),
          ...apiKeyMeta(ctx),
        },
      });
      throw ApiError.forbidden();
    }

    // Every sensitive-permission use is audited (matrix invariant 7).
    if (isSensitivePermission(granted)) {
      await this.audit.record({
        organizationId: ctx.organization.organizationId,
        actorUserId: ctx.userId,
        eventType: 'authz.sensitive_access',
        metadata: {
          permission: granted,
          method: request.method,
          url: pathOnly(request.url),
          ...apiKeyMeta(ctx),
        },
      });
    }

    return true;
  }
}
