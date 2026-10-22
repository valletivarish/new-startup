'use client';

import { useEffect, useState, type ReactNode } from 'react';

/**
 * Mounts its children once the browser is idle (or after 1.5 s at most). For parts of the page
 * nobody needs in the first second, so their code stays out of the way of the first paint.
 */
export function Idle({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => setReady(true), { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => setReady(true), 800);
    return () => window.clearTimeout(id);
  }, []);
  return ready ? <>{children}</> : null;
}
