import { describe, expect, it } from 'vitest';
import { candidateConsentLabel } from './consent';

describe('candidate link consent', () => {
  it('says who calls, that the call is recorded and that the hiring team reviews it', () => {
    const text = candidateConsentLabel('Acme Foods');
    expect(text).toContain('Acme Foods');
    expect(text).toMatch(/recorded/);
    expect(text).toMatch(/reviewed by the hiring team/);
  });
});
