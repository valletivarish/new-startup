import { CallsView } from '@/components/calls/calls-view';

/** /calls and /calls/[id] share this layout so the list and its filters stay mounted under a call's sheet (as People does). */
export default function CallsLayout() {
  return <CallsView />;
}
