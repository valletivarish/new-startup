'use client';

import { useEffect, useState, type ReactNode } from 'react';

/** The filters most people never use, closed at first. `inUse` is how many of them are set: it opens the box and is said in its name. */
export function MoreFilters({ inUse, className, children }: { inUse: number; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(inUse > 0);
  // A link that sets one of them opens the box; it then stays open while they clear it.
  useEffect(() => {
    if (inUse > 0) setOpen(true);
  }, [inUse]);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="text-meta text-text-2">
      <summary className="w-fit cursor-pointer font-medium text-text">{inUse > 0 ? `More filters (${inUse} in use)` : 'More filters'}</summary>
      <div className={className ?? 'mt-3 grid grid-cols-2 gap-3 sm:flex sm:flex-wrap'}>{children}</div>
    </details>
  );
}
