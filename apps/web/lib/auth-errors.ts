/**
 * Plain words for everything the sign-in, sign-up, reset and invite forms can be told went wrong.
 * These forms never show server text: a raw line such as "Invalid redirectURL" or
 * `Slug "acme" is already in use` means nothing to the person, so each failure is mapped by its
 * code, then by its status, to our own sentence. Network, rate-limit and server failures keep the
 * shared wording from toUserMessage.
 */

import { ApiClientError, NotAvailableError, toUserMessage, type ErrorAction, type UserMessage } from './errors';

export type AuthForm = 'login' | 'register' | 'forgot' | 'reset' | 'invite';

type Words = readonly [title: string, detail: string, action: ErrorAction];

const UNTRUSTED_ADDRESS: Words = [
  'Sign-in isn’t set up for this web address',
  'Open the app from its usual address, then try again.',
  null,
];
const WRONG_LOGIN: Words = ['Email or password is wrong', 'Check both, or reset your password.', 'fix_input'];
const ACCOUNT_EXISTS: Words = [
  'An account already exists for this email',
  'Sign in instead, or use a different email.',
  'sign_in',
];
const LINK_EXPIRED: Words = ['This link has expired', 'Request a new one.', null];
const BAD_EMAIL: Words = ['That email address doesn’t look right', 'Check it, then try again.', 'fix_input'];

// Better Auth codes, whatever the form.
const BY_CODE: Record<string, Words> = {
  INVALID_EMAIL_OR_PASSWORD: WRONG_LOGIN,
  INVALID_PASSWORD: WRONG_LOGIN,
  USER_NOT_FOUND: WRONG_LOGIN,
  CREDENTIAL_ACCOUNT_NOT_FOUND: WRONG_LOGIN,
  USER_EMAIL_NOT_FOUND: WRONG_LOGIN,
  INVALID_USER: WRONG_LOGIN,
  EMAIL_NOT_VERIFIED: [
    'Confirm your email first',
    'Open the link in the email we sent you, then sign in.',
    null,
  ],
  USER_ALREADY_EXISTS: ACCOUNT_EXISTS,
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: ACCOUNT_EXISTS,
  INVALID_EMAIL: BAD_EMAIL,
  PASSWORD_TOO_SHORT: ['That password is too short', 'Use at least 8 characters.', 'fix_input'],
  PASSWORD_TOO_LONG: ['That password is too long', 'Use 128 characters or fewer.', 'fix_input'],
  INVALID_TOKEN: LINK_EXPIRED,
  TOKEN_EXPIRED: LINK_EXPIRED,
  SESSION_EXPIRED: ['Your session ended', 'Sign in to continue.', 'sign_in'],
  FAILED_TO_CREATE_USER: ['We couldn’t create your account', 'Try again in a minute.', 'retry'],
  FAILED_TO_CREATE_SESSION: ['We couldn’t sign you in', 'Try again in a minute.', 'retry'],
  FAILED_TO_CREATE_VERIFICATION: ['We couldn’t send that email', 'Try again in a minute.', 'retry'],
  // The server refuses a request from, or a link back to, a web address it doesn't trust.
  INVALID_ORIGIN: UNTRUSTED_ADDRESS,
  MISSING_OR_NULL_ORIGIN: UNTRUSTED_ADDRESS,
  CROSS_SITE_NAVIGATION_LOGIN_BLOCKED: UNTRUSTED_ADDRESS,
  INVALID_CALLBACK_URL: UNTRUSTED_ADDRESS,
  INVALID_REDIRECT_URL: UNTRUSTED_ADDRESS,
  INVALID_REDIRECTURL: UNTRUSTED_ADDRESS,
  INVALID_ERROR_CALLBACK_URL: UNTRUSTED_ADDRESS,
  INVALID_NEW_USER_CALLBACK_URL: UNTRUSTED_ADDRESS,
  CALLBACK_URL_REQUIRED: UNTRUSTED_ADDRESS,
};

// Used when there is no code we know: what each form was doing, by HTTP status.
const BY_FORM: Record<AuthForm, { 400: Words; 401: Words; 403: Words; 404: Words; 409: Words; 410: Words; other: Words }> = {
  login: {
    400: ['Check your email and password', 'Enter both, then try again.', 'fix_input'],
    401: WRONG_LOGIN,
    403: WRONG_LOGIN,
    404: WRONG_LOGIN,
    409: ['That didn’t go through', 'Reload the page, then try again.', 'retry'],
    410: LINK_EXPIRED,
    other: ['We couldn’t sign you in', 'Try again in a minute.', 'retry'],
  },
  register: {
    400: ['Check your details', 'Fill in every field, and use at least 8 characters for the password.', 'fix_input'],
    401: ['We couldn’t finish setting up your account', 'Sign in with the email and password you just chose.', 'sign_in'],
    403: ['We couldn’t finish setting up your account', 'Sign in with the email and password you just chose.', 'sign_in'],
    404: ['We couldn’t create your account', 'Try again in a minute.', 'retry'],
    409: [
      'We couldn’t set up your company',
      'Try again, or add a word to the company name to tell it apart.',
      'retry',
    ],
    410: ['We couldn’t create your account', 'Try again in a minute.', 'retry'],
    other: ['We couldn’t create your account', 'Try again in a minute.', 'retry'],
  },
  forgot: {
    400: BAD_EMAIL,
    401: ['We couldn’t send the reset link', 'Check the email address, then try again.', 'retry'],
    403: ['We couldn’t send the reset link', 'Try again in a minute.', 'retry'],
    404: ['We couldn’t send the reset link', 'Try again in a minute.', 'retry'],
    409: ['We couldn’t send the reset link', 'Try again in a minute.', 'retry'],
    410: LINK_EXPIRED,
    other: ['We couldn’t send the reset link', 'Try again in a minute.', 'retry'],
  },
  reset: {
    400: ['This reset link has expired or was already used', 'Request a new one.', null],
    401: ['This reset link has expired or was already used', 'Request a new one.', null],
    403: ['This reset link has expired or was already used', 'Request a new one.', null],
    404: ['This reset link has expired or was already used', 'Request a new one.', null],
    409: ['This reset link has expired or was already used', 'Request a new one.', null],
    410: ['This reset link has expired or was already used', 'Request a new one.', null],
    other: ['We couldn’t change your password', 'Try again in a minute.', 'retry'],
  },
  invite: {
    400: ['Check your name and password', 'Use at least 8 characters for the password.', 'fix_input'],
    401: ['Sign in to join', 'Use the email this invite was sent to.', 'sign_in'],
    403: ['This invite is for a different email', 'Sign in with the email it was sent to.', 'sign_in'],
    404: ['This invite link isn’t valid', 'Ask the person who invited you to send a new one.', null],
    409: ['You already have an account', 'Sign in with the email this invite was sent to.', 'sign_in'],
    410: ['This invite is no longer valid', 'Ask the person who invited you to send a new one.', null],
    other: ['We couldn’t add you to the company', 'Try again in a minute.', 'retry'],
  },
};

const say = ([title, detail, action]: Words, extra?: Pick<UserMessage, 'fieldErrors'>): UserMessage => ({
  title,
  detail,
  action,
  ...extra,
});

/** The words for a failure on one of the auth forms. Never contains server text. */
export function authErrorMessage(error: unknown, form: AuthForm): UserMessage {
  if (!(error instanceof ApiClientError) || error.status === 0 || error instanceof NotAvailableError) {
    return toUserMessage(error);
  }
  const coded = Object.hasOwn(BY_CODE, error.code) ? BY_CODE[error.code] : undefined;
  if (coded) return say(coded);

  const { status } = error;
  if (status === 429 || status >= 500) return toUserMessage(error);

  const table = BY_FORM[form];
  if (status === 422 || status === 400) {
    // Invite and sign-up name which field was wrong; the sentence is ours, not the server's.
    const fieldErrors = error.fieldErrors.map((f) => ({
      field: f.field,
      message: f.field === 'password' ? 'Use at least 8 characters.' : 'Check this field.',
    }));
    return say(table[400], fieldErrors.length ? { fieldErrors } : undefined);
  }
  if (status === 401 || status === 403 || status === 404 || status === 409 || status === 410) return say(table[status]);
  return say(table.other);
}
