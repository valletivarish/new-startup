import { describe, expect, it } from 'vitest';
import { CONTACT } from '../contact';
import { POLICY_READY, hasPlaceholder } from './ready';
import { PRIVACY } from './privacy';
import { TERMS } from './terms';
import { founder } from './types';

describe('legal pages gate', () => {
  it('sees a founder note anywhere in a document', () => {
    const doc = { title: 't', description: 'd', intro: [], sections: [{ id: 'a', title: 'A', blocks: [{ list: [`x ${founder('y')}`] }] }] };
    expect(hasPlaceholder(doc)).toBe(true);
    expect(hasPlaceholder({ ...doc, sections: [] })).toBe(false);
  });

  it('routes are set, and the footer gate is the only thing hiding them', () => {
    expect(CONTACT.privacy).toBe('/privacy');
    expect(CONTACT.terms).toBe('/terms');
  });

  it('never publishes while a company detail is unset', () => {
    const unset = [CONTACT.legalName, CONTACT.address, CONTACT.email, CONTACT.grievanceOfficer].some((v) => v === null);
    if (unset) expect(POLICY_READY).toBe(false);
  });

  // The launch gate. Set REQUIRE_POLICY_READY=1 in the production pipeline: it fails while any
  // company detail is null or any [[FOUNDER: ...]] note is left in the Privacy Policy or Terms.
  it.runIf(process.env.REQUIRE_POLICY_READY === '1')('is ready to publish', () => {
    expect(CONTACT.legalName, 'CONTACT.legalName').not.toBeNull();
    expect(CONTACT.address, 'CONTACT.address').not.toBeNull();
    expect(CONTACT.email, 'CONTACT.email').not.toBeNull();
    expect(CONTACT.grievanceOfficer, 'CONTACT.grievanceOfficer').not.toBeNull();
    expect(hasPlaceholder(PRIVACY), 'a [[FOUNDER: ...]] note is left in the Privacy Policy').toBe(false);
    expect(hasPlaceholder(TERMS), 'a [[FOUNDER: ...]] note is left in the Terms').toBe(false);
    expect(POLICY_READY).toBe(true);
  });
});
