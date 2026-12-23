'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Holds its children at their measured height, so the card glides to a new size (auth.css). */
export function Grow({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    if (!inner.current) return;
    const watch = new ResizeObserver(([entry]) => setHeight(entry?.contentRect.height));
    watch.observe(inner.current);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="auth-grow" style={{ height }}>
      <div ref={inner}>{children}</div>
    </div>
  );
}
