'use client';

/**
 * The pieces of a calls report, shared by Reports (every call) and a campaign's Results so the two read the same:
 * the headline figures, how each call ended, how long answered calls ran, and calls per day. Cost figures are drawn only when
 * the server sent them: null means this person may not see cost, and nothing is better than a 0 that reads as free.
 */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { DayChart, ShareBars } from '@/components/analytics/charts';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/empty-state';
import type { CallNumbers } from './reports-api';
import { chartDays, countText, lengthText, minutesFigure, percentText, resultsTotal, rupeesFigure } from './report-words';

export const CARD = 'rounded-card border border-border bg-canvas p-5 sm:p-6';

export function CardTitle({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-5">
      <h2 id={id} className="m-0 text-title font-semibold text-text">
        {title}
      </h2>
      {children ? <p className="mb-0 mt-1 text-meta text-text-3">{children}</p> : null}
    </div>
  );
}

export function Figure({ label, value, note, href }: { label: string; value: ReactNode; note?: ReactNode; href?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-text-3">{label}</dt>
      <dd className="m-0 mt-1 text-subpage tabular-nums text-text">
        {href ? (
          <Link href={href} className="underline decoration-border-input underline-offset-4 hover:decoration-current">
            {value}
          </Link>
        ) : (
          value
        )}
      </dd>
      {note ? <dd className="m-0 mt-0.5 text-caption text-text-3">{note}</dd> : null}
    </div>
  );
}

/** A grid of figures that wraps: three across on a phone, more beside. */
export function Figures({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn('m-0 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-4', className)}>{children}</dl>;
}

/** Minutes and rupees, when this person may see them. */
export function CostFigures({ minutes, rupees, label = 'Minutes charged', note }: { minutes: number | null; rupees: number | null; label?: string; note?: string }) {
  const m = minutesFigure(minutes);
  const r = rupeesFigure(rupees);
  return (
    <>
      {m === null ? null : <Figure label={label} value={m} note={note} />}
      {r === null ? null : <Figure label="Rupees" value={r} />}
    </>
  );
}

/** How each call ended: every call once, so the bars add up to the total. */
export function ResultsCard({ numbers }: { numbers: CallNumbers }) {
  const total = numbers.calls;
  return (
    <section aria-labelledby="results-h" className={CARD}>
      <CardTitle id="results-h" title="How calls ended">
        Every call is counted once, as how it ended. The bars add up to {countText(resultsTotal(numbers.results), 'call', 'calls')}.
      </CardTitle>
      <ShareBars
        label="How calls ended"
        total={total}
        rows={numbers.results.map((r) => ({ key: r.code, label: <span className="text-text">{r.label}</span>, count: r.count }))}
      />
    </section>
  );
}

/** How long answered calls ran. */
export function LengthCard({ numbers }: { numbers: CallNumbers }) {
  const shown = numbers.answeredCalls > 0;
  return (
    <section aria-labelledby="length-h" className={CARD}>
      <CardTitle id="length-h" title="How long calls ran">
        Answered calls only, in both directions.
      </CardTitle>
      {shown ? (
        <>
          <Figures className="mb-6 sm:grid-cols-4 lg:grid-cols-4">
            <Figure label="Average" value={lengthText(numbers.averageSeconds)} />
            <Figure label="Middle" value={lengthText(numbers.medianSeconds)} note="Half were shorter" />
            <Figure label="Shortest" value={lengthText(numbers.shortestSeconds)} />
            <Figure label="Longest" value={lengthText(numbers.longestSeconds)} />
          </Figures>
          <ShareBars
            label="Answered calls by length"
            total={numbers.answeredCalls}
            rows={numbers.lengthSpread.map((s) => ({ key: s.label, label: <span className="text-text-2">{s.label}</span>, count: s.count }))}
          />
        </>
      ) : (
        <p className="m-0 text-text-2">No call was answered, so there is no length to show.</p>
      )}
    </section>
  );
}

/** Calls per day, both directions. */
export function DaysCard({ numbers, from, to }: { numbers: CallNumbers; from?: string; to?: string }) {
  const days = chartDays(numbers.byDay, from, to);
  if (days.length === 0) return null;
  return (
    <section aria-labelledby="days-h" className={CARD}>
      <CardTitle id="days-h" title="Calls per day" />
      <DayChart days={days} loadedFrom={null} />
    </section>
  );
}

/** What the assistant's goal came to: its share of answered calls. Nothing when the assistant has no goal. */
export function GoalFigure({ goal }: { goal: CallNumbers['goal'] }) {
  if (!goal) return null;
  return <Figure label={`Goal: ${goal.label}`} value={percentText(goal.rate)} note={countText(goal.count, 'call', 'calls')} />;
}

export function NoCalls({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <EmptyState headingLevel={3} agent="idle" title={title} description={description} action={action} className="rounded-card border border-border py-10" />;
}
