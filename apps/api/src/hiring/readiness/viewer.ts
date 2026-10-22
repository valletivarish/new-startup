import { requireOrganization } from '../../authz/auth-context.js';
import type { RequestWithAuth } from '../../authz/authz.guard.js';
import { ApiError } from '../../errors.js';
import type { ViewerContext } from './readiness.js';

/** The viewer context every readiness provider filters by (company, user, permissions). */
export function viewerOf(req: RequestWithAuth): ViewerContext {
  const ctx = requireOrganization(
    req.authContext ?? (() => { throw ApiError.unauthorized(); })(),
  );
  return {
    organizationId: ctx.organization.organizationId,
    userId: ctx.userId,
    permissions: ctx.organization.permissions,
  };
}
