import { PeopleView } from '@/components/people/people-view';

/**
 * /people and /people/[id] share this layout, so the list (its search and filters) stays mounted
 * while a person's sheet opens and closes over it. The pages themselves render nothing.
 */
export default function PeopleLayout() {
  return <PeopleView />;
}
