import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/components/ui/cn';

/** One setup step as a white card that opens and closes. The assistant's SetupCard, with the number of steps this campaign has (four or five). */
export function SetupCard({
  id,
  step,
  steps,
  title,
  description,
  badge,
  children,
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
  id: string;
  step: number;
  steps: number;
  title: string;
  description: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 rounded-card border border-border bg-canvas p-5 sm:p-6">
      <h2 id={`${id}-title`} className="m-0 text-title font-semibold text-text">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={onToggle}
          className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 text-left"
        >
          <span className="flex items-center gap-2">
            <ChevronRight aria-hidden strokeWidth={1.5} className={cn('size-4 text-text-3 transition-transform duration-fast', open && 'rotate-90')} />
            {title}
            <span className="text-meta font-normal tabular-nums text-text-3">{`Step ${step} of ${steps}`}</span>
          </span>
          <span className="text-body font-normal">{badge}</span>
        </button>
      </h2>
      {/* Hidden, not removed, so unsaved edits survive closing the step. */}
      <div id={`${id}-body`} hidden={!open}>
        <p className="mb-0 mt-1 max-w-[65ch] text-text-2">{description}</p>
        <div className="mt-5">{children}</div>
      </div>
    </section>
  );
}
