import { describe, expect, it } from 'vitest';
import { expiresPhrase, noWorkspaceCopy } from './no-workspace-copy';

describe('noWorkspaceCopy', () => {
  it('names the workspace a removed person lost', () => {
    const c = noWorkspaceCopy({ organizationName: 'Acme Corp', reason: 'removed' });
    expect(c.title).toBe('You no longer have access to Acme Corp');
    expect(c.lead).toMatch(/removed you/);
  });
  it('says a suspended person can ask to be let back in', () => {
    const c = noWorkspaceCopy({ organizationName: 'Acme Corp', reason: 'suspended' });
    expect(c.title).toContain('Acme Corp');
    expect(c.lead).toMatch(/let you back in/);
  });
  it('is plain for someone who never had one', () => {
    expect(noWorkspaceCopy(null).title).toBe('You’re not in a workspace yet');
    expect(noWorkspaceCopy(undefined).title).toBe('You’re not in a workspace yet');
  });
});

describe('expiresPhrase', () => {
  const now = new Date('2026-10-23T10:00:00Z');
  it('counts hours then shows a date', () => {
    expect(expiresPhrase('2026-10-23T11:00:00Z', now)).toBe('expires in 1 hour');
    expect(expiresPhrase('2026-10-23T20:00:00Z', now)).toBe('expires in 10 hours');
    expect(expiresPhrase('2026-10-26T10:00:00Z', now)).toBe('expires 26 Oct');
    expect(expiresPhrase('2026-10-23T09:00:00Z', now)).toBe('expires today');
  });
});
