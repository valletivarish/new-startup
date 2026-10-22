/**
 * The website's contact and legal details. Each row renders only once it is set, so the page
 * never shows an invented company, address, email or number.
 *
 * TODO(founder): fill these in before launch.
 * - company: the registered company name, for the copyright line.
 * - email: the address pilots and candidates can write to.
 * - whatsapp: the number as people dial it, e.g. '+91 98xxx xxxxx'.
 * - legalName, address, grievanceOfficer: used by /privacy and /terms. Until all of these (and
 *   email) are set and no [[FOUNDER: ...]] note is left in legal/*.ts, those pages show
 *   "This page is being finalised" and the footer hides the links (see legal/ready.ts).
 */
export const CONTACT: {
  company: string | null;
  email: string | null;
  whatsapp: string | null;
  /** The legal pages' routes. The footer shows them only when POLICY_READY. */
  privacy: string | null;
  terms: string | null;
  /** The legal entity that contracts with customers, as registered. */
  legalName: string | null;
  /** The registered office, as one line. */
  address: string | null;
  /** The person who answers privacy complaints (DPDP Act). */
  grievanceOfficer: { name: string; email: string } | null;
} = {
  company: null,
  email: null,
  whatsapp: null,
  privacy: '/privacy',
  terms: '/terms',
  legalName: null,
  address: null,
  grievanceOfficer: null,
};
