/**
 * What never reaches the API log: credentials, and the words of a call or a person (phone numbers, transcripts,
 * email addresses). A log line names the call or the company by id; the person is looked up from the database.
 * Used by the API and the worker, so both agree.
 */

const KEYS = ['password', 'token', 'secret', 'phone', 'mobile', 'e164', 'to', 'replyTo', 'email', 'transcript', 'summary'];

export const LOG_REDACT = {
  // Top level and one level down (`{ job: { to } }`), the same shapes the code logs.
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    ...KEYS.flatMap((k) => [k, `*.${k}`]),
  ],
  censor: '[redacted]',
};

/** A URL without its query string: `?q=` can hold a name or a phone number the person searched for. */
export function pathOnly(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? '';
}
