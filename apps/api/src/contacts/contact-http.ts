/** What the three People controllers share: who is asking, and the audit trail for reading numbers. */

import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import type { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../errors.js';
import { pathOnly } from '../observability/log-redact.js';
import type { Actor } from './contacts.service.js';

export function whoIs(req: RequestWithAuth) {
  const ctx = req.authContext;
  if (!ctx) throw ApiError.unauthorized();
  const org = requireOrganization(ctx).organization;
  const has = (p: Parameters<typeof org.permissions.has>[0]) => org.permissions.has(p);
  const actor: Actor = { organizationId: org.organizationId, userId: ctx.userId };
  return { actor, has, fullNumbers: has('candidates.read_pii') };
}

/** Showing full numbers is a sensitive read: it goes in the activity log, as on the People page. */
export async function noteNumbersShown(audit: AuditService, req: RequestWithAuth, actor: Actor): Promise<void> {
  await audit.record({
    organizationId: actor.organizationId,
    actorUserId: actor.userId,
    eventType: 'authz.sensitive_access',
    metadata: { permission: 'candidates.read_pii', method: req.method, url: pathOnly(req.url) },
  });
}
