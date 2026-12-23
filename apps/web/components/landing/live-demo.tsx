'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Mic, PhoneOff } from 'lucide-react';
import { micMessage } from '../candidates/browser-call-panel';
import { FitBlock } from '../candidates/fit-chips';
import { AnswersList } from '../shared/answers-list';
import { ListeningBar } from '../shared/listening-bar';
import { Transcript, toTranscriptTurns } from '../shared/transcript';
import { SIGNUP_HREF } from '../site/kit';
import { Alert } from '../ui/notice';
import { ApiClientError } from '../../lib/api';
import { CallAudioError, openCallAudio, startBrowserCall, type BrowserCall, type CallAudio } from '../../lib/browser-call';
import { demoResult, demoStatus, startDemo, type DemoJob, type DemoResult } from '../../lib/demo';
import { VoiceRibbon, type RibbonMode } from './voice-ribbon';

type Phase = 'idle' | 'connecting' | 'live' | 'writing' | 'done';

const STOPPED = 'The demo stopped before it finished. Please try again.';
const NO_RESULT = 'The call went through, but we couldn’t write up the answers. Please try again.';
const NO_JOB = 'The call ended before you said what you do. Press the button again and introduce yourself.';
const NO_SOUND = 'This browser can’t carry the call. Open this page in the latest Chrome, Edge or Safari, then try again.';
const NO_CONNECTION = 'We couldn’t reach the demo. Check your internet connection, then try again.';

const STEPS = [
  ['Press the button', 'Your browser asks to use your microphone. Allow it.'],
  ['Introduce yourself', 'Say what you do and what you have worked on, as an applicant would. HRVoice picks a job that fits and makes up the pay, the place and the hours.'],
  ['Answer its questions', 'They are about the work you told it about. Ask it anything too: the pay, the timings, working from home.'],
  ['See what you would know', 'Whether you meet what the job needs, your answers and a short summary. We don’t record you, and it’s all deleted within 10 minutes.'],
] as const;

/** What an applicant already knows when the phone rings; the rest they can ask. */
const ON_THE_CALL = ['Pay', 'Place', 'Hours', 'Joining'];

const MODE: Record<Exclude<Phase, 'done'>, RibbonMode> = { idle: 'rest', connecting: 'ringing', live: 'live', writing: 'over' };
const SILENT = { agent: 0, you: 0 };

/**
 * The live demo: one press and the visitor is on a hiring call in the browser, with no account and nothing to fill in.
 * HRVoice asks them to introduce themselves and makes up a job that fits; the job shows beside the call, and what comes back is made of the
 * signed-in app's own parts, so the visitor sees what a hiring team sees.
 */
export function LiveDemo({ autoStart = false }: { /** Opened by the hero's button: the call begins at once. */ autoStart?: boolean }) {
  const [closed, setClosed] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [job, setJob] = useState<DemoJob | null>(null);
  const [result, setResult] = useState<Extract<DemoResult, { state: 'ready' }> | null>(null);

  const browserCall = useRef<BrowserCall | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const endButton = useRef<HTMLButtonElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const audio = useRef<CallAudio | null>(null);
  const callId = useRef('');
  /** The try that is running: cancelling it, starting another or leaving the page moves on, and what still comes back for the old one is dropped. */
  const attempt = useRef(0);
  const pressed = useRef(false);
  const busy = phase === 'connecting' || phase === 'live' || phase === 'writing';

  /** Whether the demo is open, asked again whenever something may have changed it. */
  const checkOpen = () =>
    demoStatus().then(
      (s) => setClosed(s.open ? null : (s.message ?? STOPPED)),
      () => undefined, // pressing the button says what is wrong
    );

  /** Lets go of the try that is running: the line, the sound and the microphone. */
  const letGo = () => {
    attempt.current++;
    browserCall.current?.end();
    browserCall.current = null;
    audio.current?.close();
    audio.current = null;
  };

  useEffect(() => {
    if (autoStart) {
      // Closed: say so. Open, or the answer never came: start, and the call itself says what is wrong.
      void demoStatus().then(
        (s) => (s.open ? void start() : setClosed(s.message ?? STOPPED)),
        () => void start(),
      );
    } else void checkOpen();
    return letGo;
  }, []);

  // Closed, or every line in use: the button comes back by itself when a place is free.
  useEffect(() => {
    if (!closed) return;
    const id = window.setInterval(() => document.hidden || void checkOpen(), 30_000);
    return () => window.clearInterval(id);
  }, [closed]);

  // The sample recording and a live call must not play over each other: the page's play buttons wait while a call runs.
  useEffect(() => {
    if (!busy) return;
    document.querySelectorAll('audio').forEach((a) => a.pause());
    document.documentElement.dataset.demoCall = 'on';
    return () => {
      delete document.documentElement.dataset.demoCall;
    };
  }, [busy]);

  useEffect(() => {
    if (phase !== 'live') return;
    const from = Date.now();
    setSeconds(0);
    const clock = window.setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 1000);
    // The job is made up during the call: look for it, and for another one if they change their mind.
    const look = window.setInterval(() => {
      void demoResult(callId.current).then(
        (r) => r.job && setJob(r.job),
        () => undefined,
      );
    }, 1500);
    return () => {
      window.clearInterval(clock);
      window.clearInterval(look);
    };
  }, [phase]);

  // Every step takes the last one's place and its button with it: bring the top into view, and put the keyboard there.
  useEffect(() => {
    if (!pressed.current) return; // the page just loaded: leave their place alone
    if (phase === 'live' || phase === 'done') top.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    (phase === 'live' ? endButton : phase === 'done' ? resultHeading : heading).current?.focus({ preventScroll: true });
  }, [phase]);

  function giveUp(why: string) {
    setPhase('idle');
    setProblem(why);
    void checkOpen(); // a call that broke closes the demo for a while: say so
  }

  /** The result is written after the hang-up: look every second for up to a minute. */
  async function collect(id: string, mine: number) {
    setPhase('writing');
    // A look that could not reach us (they are offline for a while) is not counted: the result is kept for ten minutes.
    let writing = 0;
    let talking = 0; // still "talking" long after the line dropped: the call never began, or broke
    for (let i = 0; i < 300 && writing < 60 && talking < 15; i++) {
      const found = await demoResult(id).catch((e: unknown) => (e instanceof ApiClientError && e.status === 404 ? 'gone' : null));
      if (attempt.current !== mine) return;
      if (found === 'gone') break; // our server started again: it kept nothing
      if (found?.state === 'ready') {
        if (!found.job) return giveUp(NO_JOB);
        setResult(found);
        setPhase('done');
        return;
      }
      if (found?.state === 'failed') break;
      if (found?.state === 'writing') writing++;
      if (found?.state === 'talking') talking++;
      await new Promise((r) => setTimeout(r, 1000));
      if (attempt.current !== mine) return;
    }
    giveUp(writing >= 60 ? NO_RESULT : STOPPED);
  }

  async function start() {
    if (busy) return;
    letGo();
    const mine = attempt.current;
    pressed.current = true;
    setProblem(null);
    setResult(null);
    setJob(null);
    setPhase('connecting');
    try {
      // The microphone and the sound first, so a refusal or an old browser never uses up one of the visitor's tries.
      const opened = await openCallAudio();
      if (attempt.current !== mine) return opened.close(); // they cancelled or left the page before allowing it
      audio.current = opened;
      const { id, streamUrl } = await startDemo();
      if (attempt.current !== mine) return;
      callId.current = id;
      const call = await startBrowserCall(streamUrl, id, {
        onState: (state) => {
          if (attempt.current !== mine) return;
          if (state === 'ended') void collect(id, mine);
          if (state === 'failed') giveUp(STOPPED);
        },
        onAgentSpeaking: (now) => {
          if (attempt.current !== mine) return;
          setSpeaking(now);
          if (now) setPhase((p) => (p === 'connecting' ? 'live' : p)); // it rings until HRVoice says hello
        },
        onReplyGap: () => {},
      }, opened);
      browserCall.current = call;
      if (attempt.current !== mine) call.end();
    } catch (e) {
      if (attempt.current !== mine) return;
      letGo();
      setPhase('idle');
      if (e instanceof ApiClientError && e.status === 503) void checkOpen();
      else
        setProblem(
          e instanceof CallAudioError
            ? NO_SOUND
            : (micMessage(e) ?? (e instanceof ApiClientError && e.status === 429 && e.serverMessage ? e.serverMessage : e instanceof ApiClientError && e.status > 0 ? STOPPED : NO_CONNECTION)),
        );
    }
  }

  function cancel() {
    letGo();
    setPhase('idle');
  }

  if (phase === 'done' && result?.job) {
    return (
      <div ref={top} className="scroll-mt-28 rounded-canvas border border-border bg-canvas text-text">
        <div className="grid gap-x-10 gap-y-8 p-5 sm:p-8 lg:grid-cols-2">
          <div className="grid min-w-0 content-start gap-6">
            <div role="status">
              <h3 ref={resultHeading} tabIndex={-1} className="m-0 text-title font-semibold outline-none">
                What your hiring team would get
              </h3>
              <p className="mb-0 mt-1 text-body text-text-2">
                {result.job.title}, {result.job.city}
              </p>
            </div>
            {result.summary ? <p className="m-0 text-body leading-relaxed [overflow-wrap:anywhere]">{result.summary}</p> : null}
            {result.fit ? <FitBlock fit={result.fit} /> : null}
          </div>
          <div className="grid min-w-0 content-start gap-6">
            <AnswersList items={result.answers} />
            {result.turns.length ? <Transcript turns={toTranscriptTurns(result.turns, 'You')} label="What was said on the demo call" /> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-border p-5 sm:px-8">
          <Link href={SIGNUP_HREF} className="btn p">
            Create account
          </Link>
          <button type="button" className="btn s" onClick={() => void start()}>
            Take another call
          </button>
        </div>
      </div>
    );
  }

  const mode = phase === 'done' ? 'rest' : MODE[phase];
  return (
    <div ref={top} className="dk trycall">
      <div className="talk">
        <div className="say">
          {phase === 'live' && job ? <p className="who">{job.company} hiring team</p> : null}
          <h3 ref={heading} tabIndex={-1}>
            {phase === 'connecting'
              ? 'Connecting your call'
              : phase === 'live'
                ? job
                  ? `${job.title}, ${job.city}`
                  : 'Tell it about yourself'
                : phase === 'writing'
                  ? 'The call has ended'
                  : closed
                    ? 'Not open right now'
                    : 'Take the call as an applicant'}
          </h3>
          <p role={phase === 'writing' ? 'status' : undefined}>
            {phase === 'connecting'
              ? 'Allow the microphone if your browser asks.'
              : phase === 'live'
                ? job
                  ? 'Answer as you would on a real call. You can interrupt it, or ask about the job.'
                  : 'Say what you do and what you have worked on. For example “I’m a nurse. I’ve worked in an ICU in Pune for five years.”'
                : phase === 'writing'
                  ? 'Writing up what your hiring team would get…'
                  : (closed ?? 'Press the button and introduce yourself. HRVoice interviews you about your own work, as your hiring team would, and you can ask it questions back.')}
          </p>
        </div>

        <VoiceRibbon mode={mode} speaking={speaking} levels={() => browserCall.current?.levels() ?? SILENT} />

        <div className="act">
          {phase === 'connecting' || phase === 'live' ? (
            <>
              <ListeningBar className="lbar grow sm:max-w-80" state={phase === 'connecting' ? 'ringing' : speaking ? 'speaking' : 'listening'} seconds={phase === 'live' ? seconds : null} />
              {phase === 'live' ? (
                <button ref={endButton} type="button" className="btn end" onClick={() => browserCall.current?.end()}>
                  <PhoneOff aria-hidden strokeWidth={1.75} className="size-5" />
                  End the call
                </button>
              ) : (
                <button type="button" className="btn s" onClick={cancel}>
                  Cancel
                </button>
              )}
            </>
          ) : phase === 'writing' ? null : closed ? (
            <>
              <button type="button" className="btn p" data-hero-play>
                Play the sample call
              </button>
              <Link href={SIGNUP_HREF} className="btn s">
                Create account
              </Link>
            </>
          ) : (
            <>
              <button type="button" className="btn p" onClick={() => void start()}>
                <Mic aria-hidden strokeWidth={1.75} className="size-5" />
                Talk to HRVoice now
              </button>
            </>
          )}
        </div>
        {problem && !busy ? <Alert kind="error">{problem}</Alert> : null}
      </div>

      <div className="side">
        {job && busy ? (
          <div key={`${job.title}${job.city}`} className="pp sheet">
            <h4>About this job</h4>
            <dl>
              {job.facts
                .filter((f) => ON_THE_CALL.includes(f.label))
                .map((f) => (
                  <div key={f.label}>
                    <dt>{f.label}</dt>
                    <dd>{f.text}</dd>
                  </div>
                ))}
            </dl>
            <p>You can also ask about the team, the benefits or what happens next.</p>
          </div>
        ) : (
          <ol>
            {STEPS.map(([title, text], i) => (
              <li key={title}>
                <span aria-hidden>{i + 1}</span>
                <p>
                  <b>{title}</b>
                  {text}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
