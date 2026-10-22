import { describe, expect, it } from 'vitest';
import { authErrorMessage, type AuthForm } from './auth-errors';
import { ApiClientError } from './errors';

const err = (status: number, code = '', message = '', errors?: { field: string; message: string }[]) =>
  new ApiClientError(status, { code, message, errors });

const FORMS: AuthForm[] = ['login', 'register', 'forgot', 'reset', 'invite'];
// Raw lines the servers really send. None may reach the screen.
const RAW = [
  'Invalid redirectURL.',
  'Invalid redirectURL',
  'Slug "acme-co" is already in use',
  'Invalid origin',
  'User already exists. Use another email.',
  'violates unique constraint organizations_slug_key',
  'Token expired',
  'Failed to create user',
];
const STATUSES = [400, 401, 403, 404, 409, 410, 422];

describe('authErrorMessage', () => {
  it('never shows server text, on any form or status', () => {
    for (const form of FORMS) {
      for (const status of STATUSES) {
        for (const raw of RAW) {
          const m = authErrorMessage(err(status, '', raw), form);
          const shown = `${m.title} ${m.detail}`;
          expect(shown, `${form} ${status} ${raw}`).not.toMatch(/redirect|slug|origin|unique|constraint|token|violates|\bURL\b/i);
          expect(m.title.length).toBeGreaterThan(0);
          expect(m.detail.endsWith('.')).toBe(true);
        }
      }
    }
  });

  it('maps the unknown-address codes to the same plain sentence', () => {
    for (const code of ['INVALID_ORIGIN', 'INVALID_REDIRECT_URL', 'INVALID_REDIRECTURL', 'INVALID_CALLBACK_URL']) {
      const m = authErrorMessage(err(403, code, 'Invalid redirectURL'), 'forgot');
      expect(m.title).toBe('Sign-in isn’t set up for this web address');
      expect(m.detail).toBe('Open the app from its usual address, then try again.');
    }
  });

  it('does not tell a visitor whether an email has an account when signing in', () => {
    const wrong = authErrorMessage(err(401, 'INVALID_EMAIL_OR_PASSWORD'), 'login');
    for (const code of ['USER_NOT_FOUND', 'CREDENTIAL_ACCOUNT_NOT_FOUND', 'INVALID_PASSWORD']) {
      expect(authErrorMessage(err(401, code), 'login')).toEqual(wrong);
    }
  });

  it('explains an existing account on sign-up and a taken company name', () => {
    expect(authErrorMessage(err(422, 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'), 'register').action).toBe('sign_in');
    const slug = authErrorMessage(err(409, '', 'Slug "acme" is already in use'), 'register');
    expect(slug.title).toBe('We couldn’t set up your company');
  });

  it('treats any dead reset link as expired', () => {
    for (const code of ['INVALID_TOKEN', 'TOKEN_EXPIRED']) {
      expect(authErrorMessage(err(400, code), 'reset').title).toBe('This link has expired');
    }
    expect(authErrorMessage(err(400), 'reset').title).toBe('This reset link has expired or was already used');
  });

  it('covers the invite outcomes', () => {
    expect(authErrorMessage(err(409), 'invite').title).toBe('You already have an account');
    expect(authErrorMessage(err(410), 'invite').title).toBe('This invite is no longer valid');
    expect(authErrorMessage(err(404), 'invite').title).toBe('This invite link isn’t valid');
  });

  it('keeps field errors for the form but replaces their text', () => {
    const m = authErrorMessage(
      err(422, '', 'Validation failed', [
        { field: 'password', message: 'String must contain at least 8 character(s)' },
        { field: 'name', message: 'Required' },
      ]),
      'invite',
    );
    expect(m.fieldErrors).toEqual([
      { field: 'password', message: 'Use at least 8 characters.' },
      { field: 'name', message: 'Check this field.' },
    ]);
  });

  it('keeps the shared wording for rate limits, server errors and lost connections', () => {
    expect(authErrorMessage(err(429), 'login').title).toBe('Too many attempts');
    expect(authErrorMessage(err(500), 'register').title).toBe('Something failed on our side');
    expect(authErrorMessage(err(0), 'forgot').action).toBe('retry');
    expect(authErrorMessage(new TypeError('Failed to fetch'), 'login').action).toBe('retry');
  });
});
