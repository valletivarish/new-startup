'use client';

import { ConnectionsPart } from './connections-part';

/** Settings, Connections: the systems linked. Actions and passwords for your own systems are under For your programmer. */
export function ConnectionsView({ can }: { can: (permission: string) => boolean }) {
  return <ConnectionsPart can={can} />;
}
