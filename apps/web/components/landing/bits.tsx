'use client';

import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { formatInr, monthlyTotal } from '../site/pricing-math';

const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

/**
 * One FAQ answer as native details (it opens by keyboard and without script). With motion
 * allowed, the answer's height and opacity ease open and shut over 200ms; a second press while
 * it is closing stops the close.
 */
export function FaqItem({ question, open, children }: { question: string; open?: boolean; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const run = useRef<{ anim: Animation; closing: boolean } | null>(null);

  const toggle = (event: MouseEvent) => {
    const d = details.current;
    const b = body.current;
    if (!d || !b || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    event.preventDefault();
    if (run.current?.closing) {
      run.current.anim.cancel();
      run.current = null;
      return;
    }
    run.current?.anim.cancel();
    const frames = (h: number) => [
      { height: '0px', opacity: 0 },
      { height: `${h}px`, opacity: 1 },
    ];
    if (!d.open) {
      d.open = true;
      run.current = {
        anim: b.animate(frames(b.offsetHeight), {
          duration: 200,
          easing: EASE_OUT,
        }),
        closing: false,
      };
    } else {
      const anim = b.animate(frames(b.offsetHeight).reverse(), {
        duration: 200,
        easing: EASE_OUT,
      });
      run.current = { anim, closing: true };
      anim.onfinish = () => {
        d.open = false;
        run.current = null;
      };
    }
  };

  return (
    <details ref={details} open={open} data-pop>
      <summary onClick={toggle}>{question}</summary>
      <div ref={body}>
        <p>{children}</p>
      </div>
    </details>
  );
}

/** Completed calls a month in, the month's bill before GST out. */
export function PriceCalc() {
  const [calls, setCalls] = useState(200);
  return (
    <div className="calc dk">
      <label htmlFor="calls">Completed calls each month</label>
      <output htmlFor="calls">{calls.toLocaleString('en-IN')}</output>
      <input
        id="calls"
        type="range"
        min={20}
        max={1000}
        step={10}
        value={calls}
        onChange={(e) => setCalls(Number(e.target.value))}
      />
      <div className="ticks" aria-hidden>
        <span>20</span>
        <span>250</span>
        <span>500</span>
        <span>750</span>
        <span>1,000</span>
      </div>
      <dl className="totals">
        <div>
          <dt>Each month, before GST</dt>
          <dd>{formatInr(monthlyTotal(calls))}</dd>
        </div>
      </dl>
    </div>
  );
}
