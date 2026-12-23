import { ContactsView } from '@/components/contacts/contacts-view';

/** /contacts and /contacts/[id] share this layout so the list and its filters stay mounted under a person's sheet (as People does). */
export default function ContactsLayout() {
  return <ContactsView />;
}
