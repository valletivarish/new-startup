import { describe, expect, it } from 'vitest';
import { clientErrorBody } from './client-errors';

describe('client error report', () => {
  it('fits the API schema: no null digest, stack capped at 2000', () => {
    const e = Object.assign(new Error('x'), { stack: 'a'.repeat(3000) });
    const body = clientErrorBody(e, '/jobs');
    expect(body.stack).toHaveLength(2000);
    expect('digest' in body).toBe(false);
    expect(clientErrorBody(Object.assign(new Error('x'), { digest: 'd1' }), '/').digest).toBe('d1');
  });

  it('never sends an empty message, which the API would reject', () => {
    expect(clientErrorBody(new Error(''), '/').message).toBe('Error');
  });
});
