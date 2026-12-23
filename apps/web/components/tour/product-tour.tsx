'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

/*
  The first-visit tour: one part of the screen at a time, lit up with a short note, Back / Next /
  Skip. It runs once per person per browser on the Jobs page (new sign-ups and invited teammates
  alike), and again whenever someone picks "Take the tour" in Get help (startTour()).
  Targets are [data-tour="…"] elements; a step whose target isn't on the page (no permission, no
  sample job) is left out, so the tour never describes something that isn't there.
*/

interface Step {
  target?: string;
  title: string;
  body: string;
  /** The last step's main button: follows the lit link instead of just closing. */
  action?: string;
}

const STEPS: Step[] = [
  {
    title: 'Welcome to HRVoice',
    body: 'HRVoice phones people for you and brings back what they said. For hiring, use Jobs and Candidates: HRVoice asks your questions and you choose who to shortlist. For customer calls or answering your phone, use Assistants, Campaigns and Contacts.',
  },
  {
    target: 'nav-jobs',
    title: 'Jobs',
    body: 'This page lists your jobs. Each job has its description, the questions HRVoice asks and the candidates HRVoice calls.',
  },
  {
    target: 'create-job',
    title: 'Create a job',
    body: 'Add a new job here. You enter the job title first, then the description and the questions every candidate is asked.',
  },
  {
    target: 'calling-hours',
    title: 'Calling hours',
    body: 'HRVoice only phones people during your calling hours. A call you start outside them waits until the hours open. You choose the hours in Settings.',
  },
  {
    target: 'nav-people',
    title: 'Candidates',
    body: 'Everyone you’ve added to any job, in one list. Open a candidate to listen to their call, read their answers and decide whether to shortlist them.',
  },
  {
    target: 'nav-reports',
    title: 'Reports',
    body: 'How many calls HRVoice made each day, how each call ended, how many candidates are at each stage and how many calling minutes you’ve used.',
  },
  {
    target: 'nav-settings',
    title: 'Settings',
    body: 'Your company details, your teammates, calling hours and the documents HRVoice uses to answer candidates’ questions.',
  },
  {
    target: 'help',
    title: 'Get help',
    body: 'Message the HRVoice team from here. You can also start this tour again from here.',
  },
  {
    target: 'next-step',
    title: 'Try it on the sample job',
    body: 'We added a sample job so you can try HRVoice before you set up your own. A practice call plays in your browser, so you hear how HRVoice talks to a candidate. No phone rings, and it’s free.',
    action: 'Hear a practice call',
  },
];

const EVENT = 'hrvoice:tour';
const doneKey = (userId: string) => `tour.done.${userId}`;

/** Starts the tour from anywhere (Get help's "Take the tour"). */
export function startTour() {
  window.dispatchEvent(new Event(EVENT));
}

function findTarget(name: string | undefined): DOMRect | null {
  if (!name) return null;
  for (const el of document.querySelectorAll(`[data-tour="${name}"]`)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) return r;
  }
  return null;
}

const PAD = 6;
const CARD_W = 340;

export function ProductTour({ userId }: { userId: string | null }) {
  const pathname = usePathname();
  const router = useRouter();
  // The steps are picked when the tour starts, from what's on the page then.
  const opener = useRef<Element | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const start = useCallback(() => {
    opener.current = document.activeElement;
    setSteps(STEPS.filter((s) => !s.target || document.querySelector(`[data-tour="${s.target}"]`)));
    setIndex(0);
  }, []);
  const [steps, setSteps] = useState<Step[]>([]);
  const [index, setIndex] = useState<number | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  // First visit to Jobs.
  useEffect(() => {
    if (!userId || pathname !== '/jobs') return;
    let seen = true;
    try {
      seen = window.localStorage.getItem(doneKey(userId)) === '1';
    } catch {
      // Storage blocked: never auto-start, the tour is still in Get help.
    }
    if (seen) return;
    // Start once the page has finished loading (no placeholders left), so every step's target is there.
    let tries = 0;
    const id = window.setInterval(() => {
      tries += 1;
      if (document.querySelector('#main-content [aria-busy="true"]') && tries < 20) return;
      window.clearInterval(id);
      start();
    }, 500);
    return () => window.clearInterval(id);
  }, [userId, pathname, start]);

  useEffect(() => {
    window.addEventListener(EVENT, start);
    return () => window.removeEventListener(EVENT, start);
  }, [start]);

  const finish = useCallback(() => {
    setIndex(null);
    if (!userId) return;
    try {
      window.localStorage.setItem(doneKey(userId), '1');
    } catch {
      // Storage blocked: it may show again next visit.
    }
  }, [userId]);

  const step = index === null ? null : steps[index];

  // Bring the target into view, then measure it; re-measure on scroll and resize.
  useLayoutEffect(() => {
    if (!step) return;
    const el = step.target ? document.querySelector(`[data-tour="${step.target}"]`) : null;
    el?.scrollIntoView({ block: 'nearest' });
    const measure = () => setRect(findTarget(step.target));
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [step]);

  useEffect(() => {
    if (step) nextRef.current?.focus();
  }, [step]);

  // While the tour is open, the rest of the app can't be reached by keyboard or screen reader.
  const open = index !== null;
  useEffect(() => {
    const root = rootRef.current;
    if (!open || !root?.parentElement) return;
    const others = [...root.parentElement.children].filter((el): el is HTMLElement => el !== root && el instanceof HTMLElement && !el.inert);
    others.forEach((el) => (el.inert = true));
    return () => {
      others.forEach((el) => (el.inert = false));
      // Back to where the person was, once the app can take focus again.
      const back = opener.current instanceof HTMLElement && opener.current !== document.body && opener.current.isConnected ? opener.current : document.getElementById('main-content');
      back?.focus();
    };
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') finish();
    if (e.key === 'ArrowRight') setIndex((i) => (i !== null && i < steps.length - 1 ? i + 1 : i));
    if (e.key === 'ArrowLeft') setIndex((i) => (i ? i - 1 : i));
  };

  if (index === null || !step) return null;
  const last = index === steps.length - 1;

  // The card sits beside the lit area: right of it when there's room (the sidebar), else below or above.
  let cardStyle: React.CSSProperties;
  if (rect) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const roomRight = vw - rect.right > CARD_W + 32;
    const left = roomRight
      ? rect.right + 16
      : Math.min(Math.max(16, rect.left + rect.width / 2 - CARD_W / 2), vw - CARD_W - 16);
    const top = roomRight
      ? Math.min(Math.max(16, rect.top - 8), vh - 260)
      : rect.bottom + 16 + 240 < vh
        ? rect.bottom + 16
        : Math.max(16, rect.top - 16 - 240);
    cardStyle = { left, top, width: CARD_W };
  } else {
    cardStyle = {
      left: '50%',
      top: '50%',
      width: Math.min(CARD_W + 60, window.innerWidth - 32),
      transform: 'translate(-50%, -50%)',
    };
  }

  return (
    <div ref={rootRef} className="fixed inset-0 z-[60]" onKeyDown={onKey}>
      {/* The dim layer, with a hole over the target. Clicking outside the card skips nothing. */}
      {rect ? (
        <div
          aria-hidden
          className="pointer-events-none fixed rounded-input motion-safe:transition-[top,left,width,height] motion-safe:duration-200 motion-safe:ease-[var(--ease-out)]"
          style={{
            top: rect.top - PAD,
            left: rect.left - PAD,
            width: rect.width + PAD * 2,
            height: rect.height + PAD * 2,
            boxShadow: '0 0 0 9999px rgb(24 24 27 / 0.45), 0 0 0 2px var(--canvas)',
          }}
        />
      ) : (
        <div aria-hidden className="fixed inset-0 bg-[rgb(24_24_27/0.45)]" />
      )}

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        className="fixed rounded-card border border-border bg-canvas p-5 text-text shadow-float"
        style={cardStyle}
      >
        <p className="m-0 text-caption tabular-nums text-text-3">
          {index + 1} of {steps.length}
        </p>
        <h2 id="tour-title" className="m-0 mt-1 text-title font-medium">
          {step.title}
        </h2>
        <p id="tour-body" className="m-0 mt-1.5 text-label text-text-2">
          {step.body}
        </p>
        <div className="mt-5 flex items-center justify-between gap-2">
          {index === 0 ? (
            // The tour is a quiet link: the loud button just gets on with the work.
            <Button variant="tertiary" size="sm" onClick={() => setIndex(1)}>
              Show me around
            </Button>
          ) : last && !step.action ? (
            <span />
          ) : (
            <Button variant="tertiary" size="sm" onClick={finish}>
              {last ? 'Not now' : 'Skip the tour'}
            </Button>
          )}
          <div className="flex gap-2">
            {index > 0 ? (
              <Button variant="secondary" size="sm" onClick={() => setIndex(index - 1)}>
                Back
              </Button>
            ) : null}
            <Button
              ref={nextRef}
              size="sm"
              onClick={() => {
                if (index === 0) return finish();
                if (!last) return setIndex(index + 1);
                const href = step.action && document.querySelector(`[data-tour="${step.target}"]`)?.getAttribute('href');
                finish();
                if (href) router.push(href);
              }}
            >
              {index === 0 ? 'Get started' : last ? (step.action ?? 'Done') : 'Next'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
