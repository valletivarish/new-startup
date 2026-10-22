import { CONTACT } from '../contact';
import { PLACEHOLDER, type Block, type LegalDoc } from './types';
import { PRIVACY } from './privacy';
import { TERMS } from './terms';

const text = (b: Block) => (typeof b === 'string' ? b : b.list.join('\n'));
const flat = (d: LegalDoc) =>
  [d.intro.join('\n'), ...d.sections.map((s) => [s.title, ...s.blocks.map(text)].join('\n'))].join('\n');

/** True when this document has no [[FOUNDER: ...]] note left. */
export const hasPlaceholder = (d: LegalDoc) => PLACEHOLDER.test(flat(d));

/**
 * The legal pages go live only when every company detail is set and no founder note is left in
 * either text. Until then /privacy and /terms say they are being finalised and the footer hides
 * their links.
 */
export const POLICY_READY =
  CONTACT.legalName !== null &&
  CONTACT.address !== null &&
  CONTACT.email !== null &&
  CONTACT.grievanceOfficer !== null &&
  !hasPlaceholder(PRIVACY) &&
  !hasPlaceholder(TERMS);
