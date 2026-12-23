'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { BriefcaseBusiness, PhoneCall, PhoneIncoming } from 'lucide-react';
import type { Goal } from '@/components/home/first-goal';
import { Button } from '@/components/ui/button';
import { AUTH_EASE } from './pitch';

const GOALS = [
  {
    goal: 'hiring',
    label: 'Call people who applied for a job',
    detail: 'Each person is asked your questions and you get the answers.',
    Icon: BriefcaseBusiness,
  },
  {
    goal: 'customers',
    label: 'Call my customers',
    detail: 'For example, remind them of an order or an appointment.',
    Icon: PhoneCall,
  },
  {
    goal: 'phone',
    label: 'Answer my phone',
    detail: 'Calls to your shop or office are answered for you.',
    Icon: PhoneIncoming,
  },
] as const;

/** What HRVoice says back to each answer, beside the card, before the app opens. */
export const GOAL_REPLIES: Record<Goal, { title: string; sub: string }> = {
  hiring: {
    title: 'Good. Let’s get your first job ready.',
    sub: 'You add the job and its questions, then hear a practice call.',
  },
  customers: {
    title: 'Good. Let’s pick your first customer call.',
    sub: 'You choose what is said, then hear a practice call.',
  },
  phone: {
    title: 'Good. Let’s set up your phone.',
    sub: 'You choose what callers are told, then hear a practice call.',
  },
};

/**
 * The last question of sign-up, asked once the account exists: what HRVoice should do first. The answer decides the
 * first steps the app shows; skipping leaves the same question on the first screen.
 */
export function FirstGoalStep({ onChoose, onSkip }: { onChoose: (goal: Goal) => void; onSkip: () => void }) {
  const [chosen, setChosen] = useState<Goal | null>(null);
  return (
    <div>
      <h1 className="m-0 text-page text-text">What do you want to start with?</h1>
      <ul role="list" className="m-0 mt-6 grid list-none gap-2 p-0">
        {GOALS.map(({ goal, label, detail, Icon }, i) => (
          <motion.li
            key={goal}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: chosen && chosen !== goal ? 0.35 : 1, y: 0 }}
            transition={{ duration: 0.22, ease: AUTH_EASE, delay: chosen ? 0 : i * 0.04 }}
          >
            <button
              type="button"
              disabled={chosen !== null}
              aria-pressed={chosen === goal}
              onClick={() => {
                setChosen(goal);
                onChoose(goal);
              }}
              className="auth-choice"
            >
              <span aria-hidden className="auth-choice-icon">
                <Icon strokeWidth={1.5} />
              </span>
              <span className="min-w-0">
                <span className="block text-md font-medium text-text">{label}</span>
                <span className="mt-0.5 block text-meta text-text-2">{detail}</span>
              </span>
            </button>
          </motion.li>
        ))}
      </ul>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="mx-auto mt-4 flex"
        disabled={chosen !== null}
        onClick={onSkip}
      >
        Skip for now
      </Button>
    </div>
  );
}
