import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * Instead of an empty page: the real layout filled with example data, greyed and out of reach
 * (inert, hidden from screen readers), under a card that says it is an example and how to get
 * your own. Example numbers are never presented as real.
 */
export function ExamplePreview({
  title,
  description,
  action,
  children,
  className,
}: {
  title: string;
  description: ReactNode;
  action?: ReactNode;
  /** The page's own components rendered with example data. */
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn('relative', className)}>
      <div
        inert
        aria-hidden
        className="pointer-events-none max-h-[30rem] select-none overflow-hidden opacity-55 saturate-50 [mask-image:linear-gradient(to_bottom,black_55%,transparent)]"
      >
        {children}
      </div>
      <div className="absolute inset-x-0 top-10 flex justify-center px-4">
        <div className="w-full max-w-md rounded-card border border-border bg-canvas p-5 shadow-float sm:p-6">
          <p className="m-0 inline-flex items-center rounded-xs border border-border bg-subtle px-2 py-0.5 text-caption font-medium text-text-2">
            Example
          </p>
          <h2 className="m-0 mt-3 text-title font-medium text-text">{title}</h2>
          <div className="mt-1 text-label text-text-2">{description}</div>
          {action ? <div className="mt-4 flex flex-wrap gap-2">{action}</div> : null}
        </div>
      </div>
    </section>
  );
}
