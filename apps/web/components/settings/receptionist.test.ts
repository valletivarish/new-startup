import { describe, expect, it } from 'vitest';
import { connectMessage } from './receptionist';

describe('calendar sign-in result', () => {
  it('says how each result went, and ignores anything else', () => {
    expect(connectMessage('connected')).toMatchObject({ ok: true });
    for (const code of ['denied', 'expired', 'failed']) expect(connectMessage(code)).toMatchObject({ ok: false });
    expect(connectMessage('<script>')).toBeNull();
  });
});
