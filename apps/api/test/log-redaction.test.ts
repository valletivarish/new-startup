/** Phone numbers, transcripts and email addresses never reach the API log; logged URLs have no query string (voice-service-pii-and-logs). */

import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { pino, type Logger } from 'pino';

import { LOG_REDACT, pathOnly } from '../src/observability/log-redact.js';

function logged(fn: (log: Logger) => void): string {
  let out = '';
  const log = pino({ redact: LOG_REDACT }, new Writable({ write: (c, _e, cb) => ((out += String(c)), cb()) }));
  fn(log);
  return out;
}

describe('the API log', () => {
  it('redacts a phone number, a transcript and an email address, at the top and one level down', () => {
    const out = logged((log) => {
      log.info({ phone: '+919812345678', to: 'asha@example.com', transcript: [{ message: 'my salary is high' }] }, 'a');
      log.info({ call: { phone: '+919876543210', email: 'ravi@example.com', summary: 'Wants 30 days.' }, authorization: 'x' }, 'b');
    });
    for (const secret of ['9812345678', 'asha@example.com', 'my salary', '9876543210', 'ravi@example.com', 'Wants 30 days']) {
      expect(out).not.toContain(secret);
    }
    expect(out.match(/\[redacted\]/g)?.length).toBeGreaterThanOrEqual(6);
  });

  it('keeps the ids that say which call it was', () => {
    expect(logged((log) => log.info({ voiceSessionId: 'abc-123', organizationId: 'org-1' }, 'ok'))).toContain('abc-123');
  });

  it('drops the query string of a logged URL', () => {
    expect(pathOnly('/people?q=9812345678&limit=5')).toBe('/people');
    expect(pathOnly('/health')).toBe('/health');
    expect(pathOnly(undefined)).toBe('');
  });
});
