'use client';

import Link from 'next/link';
import { useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { OpenChatButton } from '../site/chat';
import { SIGNUP_HREF } from '../site/kit';
import {
  CALL_CAP_MINUTES,
  EXTRA_PER_MINUTE,
  MIN_EXTRA,
  PLANS,
  TERMS,
  TYPICAL_MINUTES,
  formatInr,
  monthlyMinutes,
  planFor,
  termPrice,
} from '../site/pricing-math';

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

/** A premium voice uses 1.5 plan minutes for each minute of a call. */
const PREMIUM_RATE = 1.5;
const n = (x: number) => x.toLocaleString('en-IN');
const TERM_LABEL: Record<number, string> = { 1: '1 month', 3: '3 months', 6: '6 months, 5% off', 12: '12 months, 7% off' };

/**
 * Pricing, built from the design pictures in reports/landing/design: the months switch and four plan cards,
 * with the calculator as the tall card beside them (both are children of the section's grid in pricing.tsx). The plan that fits the calculator is the dark card, and
 * each card's "about N calls" follows the calculator's minutes and voice. Past the biggest plan it is Custom.
 */
export function PriceCalc() {
  const [calls, setCalls] = useState(200);
  const [minutesEach, setMinutesEach] = useState(TYPICAL_MINUTES);
  const [premium, setPremium] = useState(true);
  const [months, setMonths] = useState(1);
  const term = TERMS.find((t) => t.months === months) ?? TERMS[0];
  const rate = premium ? PREMIUM_RATE : 1;
  const minutes = Math.ceil(monthlyMinutes(calls, minutesEach) * rate);
  const fit = planFor(minutes, term);
  const top = PLANS[PLANS.length - 1]!;
  const custom = minutes > top.minutes;
  const short = Math.max(0, minutes - fit.plan.minutes);
  const extraCost = fit.extraMinutes * EXTRA_PER_MINUTE;
  /** How far along its track a slider is, 0 to 1, for the filled part. */
  const at = (value: number, min: number, max: number) => ({ '--f': (value - min) / (max - min) }) as CSSProperties;
  return (
    <>
      <div className="plans" data-pop>
        <div className="seg months" role="group" aria-label="How many months you pay for at once">
          {TERMS.map((t) => (
            <button key={t.months} type="button" aria-pressed={t.months === months} onClick={() => setMonths(t.months)}>
              {TERM_LABEL[t.months]}
            </button>
          ))}
        </div>
        <ul className="tiers">
          {PLANS.map((p) => {
            const fits = !custom && p.id === fit.plan.id;
            const price = termPrice(p, term);
            const covers = Math.floor(p.minutes / (minutesEach * rate) / 5) * 5;
            return (
              <li key={p.id} data-fit={fits ? '' : undefined}>
                <h3>
                  {p.label}
                  {fits ? <span className="sr"> fits the calls you entered</span> : null}
                </h3>
                <p className="cost">
                  <b>{formatInr(price)}</b> a month
                  {term.months > 1 ? (
                    <span>
                      {formatInr(price * term.months)} for {term.months} months
                    </span>
                  ) : null}
                </p>
                <p className="gets">{n(p.minutes)} minutes a month</p>
                <p>
                  about {n(covers)} calls of {minutesEach} minutes with a {premium ? 'premium' : 'standard'} voice
                </p>
              </li>
            );
          })}
          <li data-fit={custom ? '' : undefined}>
            <h3>
              Custom
              {custom ? <span className="sr"> fits the calls you entered</span> : null}
            </h3>
            <p className="gets">For more than {n(top.minutes)} minutes a month, at a price worked out with you.</p>
            <OpenChatButton tab="person" className="btn talk">
              Talk to a person
            </OpenChatButton>
          </li>
        </ul>
      </div>
      <div className="calc" data-pop role="group" aria-labelledby="calc-h">
        <h3 id="calc-h">What would your month cost?</h3>
        <label htmlFor="calls">Calls each month</label>
        <div className="slide">
          <input
            id="calls"
            type="range"
            min={20}
            max={1000}
            step={10}
            value={calls}
            style={at(calls, 20, 1000)}
            onChange={(e) => setCalls(Number(e.target.value))}
          />
          <b aria-hidden>{n(calls)}</b>
        </div>
        <label htmlFor="minutes-each">Minutes on each call</label>
        <div className="slide">
          <input
            id="minutes-each"
            type="range"
            min={2}
            max={CALL_CAP_MINUTES}
            step={1}
            value={minutesEach}
            style={at(minutesEach, 2, CALL_CAP_MINUTES)}
            onChange={(e) => setMinutesEach(Number(e.target.value))}
          />
          <b aria-hidden>{minutesEach}</b>
        </div>
        <span id="voice-l" className="lbl">
          Voice
        </span>
        <div className="seg" role="group" aria-labelledby="voice-l">
          <button type="button" aria-pressed={premium} onClick={() => setPremium(true)}>
            Premium
          </button>
          <button type="button" aria-pressed={!premium} onClick={() => setPremium(false)}>
            Standard
          </button>
        </div>
        <output className="total" htmlFor="calls minutes-each">
          {custom ? 'Custom' : formatInr(fit.total)}
        </output>
        <p className="per">{custom ? 'A price worked out with you' : 'Each month'}</p>
        <p className="why">
          {premium
            ? `A premium voice uses a minute and a half for each minute on a call, so you need ${n(minutes)} minutes a month.`
            : `You need ${n(minutes)} minutes a month.`}{' '}
          {custom
            ? `${top.label}, our biggest plan, gives ${n(top.minutes)}, so tell us what you need.`
            : `${fit.plan.label} gives ${n(fit.plan.minutes)} minutes for ${formatInr(termPrice(fit.plan, term))}${
                !fit.extraMinutes
                  ? ', which covers them.'
                  : fit.extraMinutes > short
                    ? `. Extra minutes are sold from ${formatInr(MIN_EXTRA)}, so the other ${n(short)} add ${formatInr(extraCost)} and you get ${n(fit.extraMinutes)}.`
                    : `, and the other ${n(short)} add ${formatInr(extraCost)} at ₹${EXTRA_PER_MINUTE} a minute.`
              }`}
        </p>
        {custom ? (
          <OpenChatButton tab="person" className="btn p">
            Talk to a person
          </OpenChatButton>
        ) : (
          <Link className="btn p" href={SIGNUP_HREF}>
            Create account
          </Link>
        )}
      </div>
    </>
  );
}
