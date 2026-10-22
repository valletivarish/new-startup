import { CONTACT } from '../contact';
import { founder } from './types';

/** Company details for the legal text; a founder note stands in for any that is unset. */
export const COMPANY = {
  name: CONTACT.legalName ?? founder('registered company name'),
  address: CONTACT.address ?? founder('registered address'),
  email: CONTACT.email ?? founder('contact email'),
  officer: CONTACT.grievanceOfficer
    ? `${CONTACT.grievanceOfficer.name}, ${CONTACT.grievanceOfficer.email}`
    : founder('grievance officer name and email'),
};
