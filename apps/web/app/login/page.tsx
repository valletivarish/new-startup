'use client';

/**
 * Sign in, create account and forgot password: one form that changes mode. Company name on
 * register creates the company at once, so newcomers never meet workspace-switching words.
 */

import { FREE_TEST_MINUTES } from '@/lib/offer';
import { AgreeBox } from '@/components/site/legal/agree-box';
import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  SESSION_ENDED_MESSAGE,
  ensureOrganization,
  me,
  myOrganizations,
  requestPasswordReset,
  signIn,
  signUp,
  switchOrganization,
  takeSessionEndedNotice,
} from '../../lib/api';
import { safeReturnPath } from '../../lib/auth-redirect';
import { authErrorMessage } from '../../lib/auth-errors';
import { ApiClientError, type UserMessage } from '../../lib/errors';
import { Button } from '@/components/ui/button';
import { Field, Input, PasswordInput } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { AuthShell } from '@/components/layout/AuthShell';
import { AuthSkeleton } from '@/components/auth/skeleton';
import { AUTH_EASE, AuthPitch } from '@/components/auth/pitch';
import { Grow } from '@/components/auth/grow';
import { FirstGoalStep, GOAL_REPLIES } from '@/components/auth/first-goal-step';
import { saveFirstGoal, type Goal } from '@/components/home/first-goal';

type Mode = 'login' | 'register' | 'forgot';

const INVITE_LEAD = 'Use the email your invite was sent to. You’ll join your team’s company straight after.';

/** Creating an account asks one thing at a time, in this order. */
const STEPS = ['name', 'company', 'email', 'password'] as const;
const STEP_TITLES = ['What’s your name?', 'Which company is this for?', 'What’s your work email?', 'Choose a password'];
const STEP_LEADS = [
  '',
  'HRVoice says this name at the start of every call.',
  'You’ll sign in with it.',
  'Use at least 8 characters.',
];

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const asked = params.get('mode');
  // Only a path on this site, and never sign-in itself (lib/auth-redirect).
  const nextPath = safeReturnPath(params.get('next')) ?? '/jobs';
  const joiningViaInvite = nextPath.startsWith('/invitations/accept');

  const [mode, setMode] = useState<Mode>(asked === 'register' || asked === 'forgot' ? asked : 'login');
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<UserMessage | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const switched = useRef(false);
  const [step, setStep] = useState(0);
  const movedAt = useRef(-Infinity); // not 0: a first press in the first 300 ms after the page loads must count
  // Once the account exists: the company's id, while sign-up asks its last question, and the answer given.
  const [welcome, setWelcome] = useState<string | null>(null);
  const [goal, setGoal] = useState<Goal | null>(null);
  // One question at a time when making a new company's account; an invited person has a shorter form.
  const stepped = mode === 'register' && !joiningViaInvite;
  const lastStep = !stepped || step === STEPS.length - 1;
  const asks = (field: (typeof STEPS)[number]) => !stepped || STEPS[step] === field;

  // Once, after the app sent an expired session here. The guard keeps a Strict Mode rerun from clearing it.
  useEffect(() => {
    if (takeSessionEndedNotice()) setSessionEnded(true);
  }, []);

  // A new mode reads as a new page: focus its title, so a screen reader announces it (not on first load).
  useEffect(() => {
    if (switched.current && !stepped) heading.current?.focus();
  }, [mode, stepped]);

  function switchTo(next: Mode) {
    switched.current = true;
    setMode(next);
    setStep(0);
    setError(null);
    setSentTo(null);
  }

  // Title, the line under it, the button, and the way to the other mode: [prompt, link, mode].
  const copy: Record<
    Mode,
    {
      title: string;
      lead: string;
      action: string;
      other: [string, string, Mode];
    }
  > = {
    login: {
      title: 'Sign in',
      lead: joiningViaInvite ? INVITE_LEAD : 'Welcome back.',
      action: 'Sign in',
      other: ['New here?', 'Create an account', 'register'],
    },
    register: {
      title: joiningViaInvite ? 'Join your company' : 'Create your account',
      lead: joiningViaInvite ? INVITE_LEAD : '',
      action: 'Create account',
      other: ['Already have an account?', 'Sign in', 'login'],
    },
    forgot: {
      title: 'Reset your password',
      lead: 'Enter the email you sign in with and we’ll send you a link to choose a new one.',
      action: 'Send reset link',
      other: ['Remembered it?', 'Back to sign in', 'login'],
    },
  };
  const {
    other: [prompt, otherLabel, otherMode],
  } = copy[mode];
  const title = stepped ? STEP_TITLES[step] : copy[mode].title;
  const lead = stepped ? STEP_LEADS[step] : copy[mode].lead;
  const action = lastStep ? copy[mode].action : 'Continue';

  // Beside the card, HRVoice answers what was just typed.
  const firstName = name.trim().split(/\s+/)[0];
  const pitch = welcome ? (
    <AuthPitch
      beat={goal ? 7 : 6}
      {...(goal
        ? GOAL_REPLIES[goal]
        : { title: `You’re in, ${firstName}.`, sub: 'One more question, so your first screen shows the right steps.' })}
    />
  ) : stepped ? (
    <AuthPitch
      beat={step + 1}
      {...[
        {
          title: 'Let’s set up your account.',
          sub: `Four short questions. Then you can try a test call in your browser, and your first ${FREE_TEST_MINUTES} minutes of test calls are free.`,
        },
        {
          title: `Good to meet you, ${firstName}.`,
          sub: 'Each call opens with your company’s name, so people know who is phoning.',
        },
        {
          title: `${company.trim()}. Got it.`,
          sub: 'Your email is how you sign in.',
        },
        {
          title: 'Last one.',
          sub: 'Then you add your first job and hear a test call.',
        },
      ][step]!}
    />
  ) : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!lastStep) {
      // A second Enter while the next question is still sliding in must not skip it.
      if (performance.now() - movedAt.current < 300) return;
      movedAt.current = performance.now();
      setError(null);
      setStep(step + 1);
      return;
    }
    setError(null);
    setSentTo(null);
    setSessionEnded(false);
    setBusy(true);
    try {
      if (mode === 'forgot') {
        await requestPasswordReset(email.trim(), `${window.location.origin}/reset-password`);
        setSentTo(email.trim());
        setBusy(false);
        return;
      }
      if (mode === 'register') {
        try {
          await signUp({ email, password, name, acceptedTerms: agreed });
        } catch (e) {
          // An earlier try may have made the account and then failed on the company. The same
          // email and password finish that signup instead of dead-ending on "already exists".
          if (!(e instanceof ApiClientError) || !e.code.startsWith('USER_ALREADY_EXISTS')) throw e;
          await signIn({ email, password }).catch(() => {
            throw e;
          });
        }
        if (!joiningViaInvite) {
          const made = await ensureOrganization(company.trim() || `${name.trim()}'s company`);
          setWelcome(made.id);
          return;
        }
      } else {
        await signIn({ email, password });
        if (!joiningViaInvite) {
          const profile = await me();
          if (!profile.activeOrganization) {
            // Open their first workspace if they have one. With none (new, removed or paused), the app
            // says so and offers to join or create one, rather than quietly making a company for them.
            const first = (await myOrganizations()).organizations[0];
            if (first) await switchOrganization(first.id);
          }
        }
      }
      // Busy until the next page replaces this one, so a second press can't send it again.
      router.push(nextPath);
    } catch (e) {
      setError(authErrorMessage(e, mode));
      setBusy(false);
    }
  }

  return (
    <AuthShell pitch={pitch}>
      <MotionConfig reducedMotion="user">
        {stepped && !welcome ? (
          <div
            className="auth-steps"
            role="progressbar"
            aria-label={`Question ${step + 1} of ${STEPS.length}`}
            aria-valuemin={1}
            aria-valuemax={STEPS.length}
            aria-valuenow={step + 1}
          >
            {STEPS.map((s, i) => (
              <span key={s} data-done={i <= step ? '' : undefined} />
            ))}
          </div>
        ) : null}
        <Grow>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={welcome ? 'welcome' : `${mode}-${stepped ? step : ''}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: AUTH_EASE }}
            >
              {welcome ? (
                <FirstGoalStep
                  onSkip={() => router.push(nextPath)}
                  onChoose={(answer) => {
                    saveFirstGoal(welcome, answer);
                    setGoal(answer);
                    // Long enough to read what HRVoice says back, then the app opens on those steps.
                    setTimeout(() => router.push(nextPath), 1300);
                  }}
                />
              ) : (
                <>
                  <h1
                    ref={heading}
                    tabIndex={-1}
                    className="m-0 text-page text-text focus-visible:shadow-none focus-visible:outline-none"
                  >
                    {title}
                  </h1>
                  {lead ? <p className="mb-0 mt-2 text-body text-text-2">{lead}</p> : null}

                  <form onSubmit={(e) => void submit(e)} className="mt-6 grid gap-4">
                    {sessionEnded && mode === 'login' ? <Alert kind="info">{SESSION_ENDED_MESSAGE}</Alert> : null}

                    {mode === 'register' && (
                      <>
                        {asks('name') && (
                          <Field label="Your name">
                            <Input
                              value={name}
                              onChange={(e) => setName(e.target.value)}
                              required
                              autoComplete="name"
                              autoFocus={stepped}
                            />
                          </Field>
                        )}
                        {!joiningViaInvite && asks('company') && (
                          <Field label="Company name">
                            <Input
                              value={company}
                              onChange={(e) => setCompany(e.target.value)}
                              required
                              minLength={2}
                              autoComplete="organization"
                              autoFocus
                            />
                          </Field>
                        )}
                      </>
                    )}
                    {asks('email') && (
                      <Field label="Email">
                        <Input
                          type="email"
                          autoFocus={stepped}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                          autoComplete="email"
                        />
                      </Field>
                    )}
                    {mode !== 'forgot' && asks('password') && (
                      <div className="grid gap-1">
                        <Field
                          label="Password"
                          hint={mode === 'register' && !stepped ? 'At least 8 characters' : undefined}
                        >
                          <PasswordInput
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            autoFocus={stepped}
                            minLength={mode === 'register' ? 8 : undefined}
                            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                          />
                        </Field>
                        {mode === 'login' && (
                          <Button
                            type="button"
                            variant="link"
                            size="sm"
                            onClick={() => switchTo('forgot')}
                            className="justify-self-end px-0"
                          >
                            Forgot password?
                          </Button>
                        )}
                      </div>
                    )}

                    {mode === 'register' && lastStep ? <AgreeBox checked={agreed} onChange={setAgreed} /> : null}

                    {error ? (
                      <Alert kind="error" title={error.title}>
                        {error.detail}
                      </Alert>
                    ) : null}
                    {sentTo ? (
                      <Alert kind="info" title="Check your email">
                        If an account uses {sentTo}, a reset link is on its way. Nothing after a few minutes? Check
                        spam, then send it again.
                      </Alert>
                    ) : null}

                    <Button type="submit" size="lg" loading={busy} className="mt-1 w-full">
                      {action}
                    </Button>
                    {stepped && step > 0 ? (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="justify-self-center"
                        onClick={() => {
                          setError(null);
                          setStep(step - 1);
                        }}
                      >
                        Back
                      </Button>
                    ) : null}
                  </form>

                  <p className="mb-0 mt-6 flex flex-wrap items-center justify-center gap-x-1 border-t border-border pt-4 text-body text-text-2">
                    {prompt}
                    <Button type="button" variant="link" size="sm" className="px-1" onClick={() => switchTo(otherMode)}>
                      {otherLabel}
                    </Button>
                  </p>
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </Grow>
      </MotionConfig>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthShell>
          <AuthSkeleton />
        </AuthShell>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
