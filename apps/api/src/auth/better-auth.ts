/**
 * Better Auth configuration (ADR-002).
 *
 * The boundary is absolute and enforced here by what this file does NOT do:
 *
 *   Better Auth answers   →  who are you? are you logged in? which session?
 *   It never answers      →  which organization, role, or permission.
 *
 * Organization, membership, role and permission decisions live entirely in
 * `../authz/` (founder clarification on ADR-002). Better Auth's own
 * organization/role plugins are deliberately NOT imported.
 *
 * Sessions are opaque server-side tokens in httpOnly cookies — not JWT.
 * Deleting the row revokes the session immediately.
 */

import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { randomUUID } from 'node:crypto';
import type { PlatformDatabase } from '@platform/db';
import { schema } from '@platform/db';
import type { NotificationProvider } from '@platform/providers';

import type { Env } from '../config.js';
import { passwordResetEmail, verifyEmailEmail } from '../notifications/email-templates.js';
import { TERMS_REQUIRED_MESSAGE, TERMS_VERSION } from './terms.js';

export interface AuthDeps {
  readonly db: PlatformDatabase<Record<string, never>>;
  readonly env: Env;
  readonly notifications: NotificationProvider;
  /** Called after auth events so the platform can write audit rows. */
  readonly onAuthEvent: (event: {
    readonly type: 'auth.user_registered' | 'auth.session_created';
    readonly userId: string;
  }) => Promise<void>;
}

export function createAuth(deps: AuthDeps) {
  const { db, env, notifications, onAuthEvent } = deps;

  const trustedOrigins = new Set<string>([env.WEB_URL, ...env.AUTH_EXTRA_ORIGINS]);
  try {
    const web = new URL(env.WEB_URL);
    if (web.hostname === 'localhost') {
      trustedOrigins.add(`${web.protocol}//127.0.0.1${web.port ? `:${web.port}` : ''}`);
    } else if (web.hostname === '127.0.0.1') {
      trustedOrigins.add(`${web.protocol}//localhost${web.port ? `:${web.port}` : ''}`);
    }
  } catch {
    // WEB_URL already validated by env schema; keep primary only.
  }

  return betterAuth({
    baseURL: env.API_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [...trustedOrigins],

    database: drizzleAdapter(db, {
      provider: 'pg',
      usePlural: true,
      schema: {
        users: schema.users,
        sessions: schema.sessions,
        accounts: schema.accounts,
        verifications: schema.verifications,
      },
    }),

    advanced: {
      database: {
        // Uuid everywhere so every foreign key in the system has one type.
        generateId: () => randomUUID(),
      },
      useSecureCookies: env.COOKIE_SECURE,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
      },
    },

    session: {
      expiresIn: env.SESSION_EXPIRY_SECONDS,
      // Fresh reads on every request — authorization must never act on a
      // cached session after a role change has invalidated it.
      cookieCache: { enabled: false },
      additionalFields: {
        activeOrganizationId: { type: 'string', required: false, input: false },
      },
    },

    user: {
      additionalFields: {
        // Platform-level status. `input: false` — never client-settable.
        status: { type: 'string', required: false, input: false },
        // Set by the create hook below from `acceptedTerms`, never taken from the request.
        termsAcceptedAt: { type: 'date', required: false, input: false },
        termsVersion: { type: 'string', required: false, input: false },
      },
    },

    emailAndPassword: {
      enabled: true,
      // A password reset means the credential may have been compromised.
      // Every existing session dies with it (audit finding — the library
      // default keeps them alive).
      revokeSessionsOnPasswordReset: true,
      // Phase 1: login permitted before verification; the flag is exposed on
      // /auth/me so the dashboard can prompt. Flip when a real email provider
      // replaces the console transport.
      requireEmailVerification: false,
      sendResetPassword: async ({ user, url }) => {
        await notifications.sendEmail({ to: user.email, ...passwordResetEmail(url, env.WEB_URL) });
      },
    },

    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url }) => {
        await notifications.sendEmail({ to: user.email, ...verifyEmailEmail(url, env.WEB_URL) });
      },
    },

    databaseHooks: {
      user: {
        create: {
          // Every account is created by email sign-up (the sign-up page, or an invitation to someone new),
          // and both must say yes to the Terms and Privacy Policy.
          before: async (user, context) => {
            const accepted = (context?.body as { acceptedTerms?: unknown } | undefined)?.acceptedTerms === true;
            if (!accepted) throw new APIError('BAD_REQUEST', { message: TERMS_REQUIRED_MESSAGE });
            return { data: { ...user, termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION } };
          },
          after: async (user) => {
            await onAuthEvent({ type: 'auth.user_registered', userId: user.id });
          },
        },
      },
      session: {
        create: {
          after: async (session) => {
            await onAuthEvent({
              type: 'auth.session_created',
              userId: session.userId,
            });
          },
        },
      },
    },
  });
}

/** The concrete configured instance type, inferred rather than annotated —
 * annotating with the generic `Auth` erases the config-specific pieces. */
export type BetterAuthInstance = ReturnType<typeof createAuth>;
