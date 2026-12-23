'use client';

import { useEffect, useRef, useState } from 'react';
import { Mic, PhoneOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconTile } from '@/components/ui/empty-state';
import { Alert } from '@/components/ui/notice';
import { AnswersList } from '@/components/shared/answers-list';
import { Transcript, toTranscriptTurns } from '@/components/shared/transcript';
import { ApiClientError, endVoiceSession, getJobCandidateResults, startJobBrowserCall, type CandidateScreeningResults } from '@/lib/api';
import { startBrowserCall, type BrowserCall } from '@/lib/browser-call';
import { answerItems } from './answers';

type State = 'idle' | 'connecting' | 'live' | 'ended' | 'failed';

/** Microphone trouble in plain words, or null when the error is about something else. */
export function micMessage(e: unknown): string | null {
  const name = e instanceof Error ? e.name : '';
  const text = (e instanceof Error ? e.message : String(e ?? '')).toLowerCase();
  if (name === 'NotAllowedError' || name === 'SecurityError' || /permission|denied|not allowed/.test(text)) {
    return 'The microphone is blocked. Allow it for this site in your browser’s address bar, then try again.';
  }
  if (name === 'NotFoundError' || /no microphone|requested device not found/.test(text)) {
    return 'No microphone was found. Connect one, then try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The microphone is being used by another app. Close that app, then try again.';
  }
  return null;
}

const OUR_FAULT = 'Something went wrong on our side, not yours. Try again in a minute. If it keeps happening, press Get help at the top.';
const LINE_DOWN = 'This is on our side, not your internet. Try again in a minute. If it keeps happening, press Get help at the top and tell us.';
const NO_INTERNET = 'We could not reach HRVoice. Check your internet connection, then try again.';

/**
 * Why a practice call failed, in words that say what to do: the microphone, the internet, a limit we
 * set, or our side. `e` is the thrown error or the reason the call line gave.
 */
export function callProblem(e: unknown): string {
  const mic = micMessage(e);
  if (mic) return mic;
  if (e instanceof Error ? /microphone/i.test(e.message) : /microphone/i.test(String(e ?? ''))) {
    return 'The microphone stopped working. Check it is plugged in, then start a new practice call.';
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return NO_INTERNET;
  // The call line is ours: when it cannot be reached and the browser is online, the fault is not theirs.
  if (/call line/i.test(e instanceof Error ? e.message : String(e ?? ''))) return LINE_DOWN;
  if (e instanceof ApiClientError) {
    if (e.status === 0) return NO_INTERNET;
    if ([409, 429, 503].includes(e.status) && e.serverMessage) return e.serverMessage;
    return OUR_FAULT;
  }
  const text = e instanceof Error ? e.message : String(e ?? '');
  if (/failed to fetch|network/i.test(text) || e instanceof TypeError) return NO_INTERNET;
  return OUR_FAULT;
}

/**
 * The one practice call: you play the candidate in your browser, on HRVoice's own call engine, and nobody's phone
 * rings. When it ends the card shows the summary, the answers and the transcript once they are saved.
 * onActiveChange lets the sheet stay on this person while the call runs.
 */
export function BrowserCallPanel({
  jobId,
  agentId,
  candidateId,
  candidateName,
  questions = [],
  onActiveChange,
}: {
  jobId: string;
  agentId: string;
  candidateId: string;
  candidateName: string;
  questions?: readonly { id: string; label: string }[];
  onActiveChange?: (active: boolean) => void;
}) {
  const [state, setState] = useState<State>('idle');
  const [error, setError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [session, setSession] = useState<CandidateScreeningResults | null>(null);
  const [waiting, setWaiting] = useState(false);
  const callRef = useRef<BrowserCall | null>(null);
  const sessionId = useRef<string | null>(null);
  const wentLive = useRef(false);
  const alive = useRef(true);

  const live = state === 'connecting' || state === 'live';
  const active = live || waiting;
  const onActive = useRef(onActiveChange);
  onActive.current = onActiveChange;
  useEffect(() => {
    onActive.current?.(active);
  }, [active]);
  useEffect(
    () => () => {
      alive.current = false;
      callRef.current?.end();
      onActive.current?.(false);
    },
    [],
  );

  // The summary and answers are written after the hang-up: look a few times, then say they will appear on the person.
  async function collect(id: string) {
    setWaiting(true);
    try {
      for (let i = 0; i < 8 && alive.current; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const res = await getJobCandidateResults(jobId, candidateId).catch(() => null);
        const found = res?.sessions?.find((s) => s.voiceSessionId === id) ?? (res?.results?.voiceSessionId === id ? res.results : null);
        if (found) {
          setSession(found);
          if (found.summary && (found.structuredAnswers || i >= 3)) break;
        }
      }
    } finally {
      if (alive.current) setWaiting(false);
    }
  }

  // A call that never got going must not stay open: it would block the next try and use up free practice time.
  const closeFailed = () => {
    if (sessionId.current) void endVoiceSession(agentId, sessionId.current).catch(() => undefined);
  };

  async function start() {
    setError(null);
    setSession(null);
    wentLive.current = false;
    setState('connecting');
    try {
      // Ask for the microphone first, so a refusal never leaves a half-started call behind.
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
      const { voiceSessionId, callId, streamUrl } = await startJobBrowserCall(jobId, candidateId);
      sessionId.current = voiceSessionId;
      callRef.current = await startBrowserCall(streamUrl, callId, {
        onState: (s, reason) => {
          setState(s);
          if (s === 'live') wentLive.current = true;
          if (reason) setError(callProblem(reason));
          if (s === 'failed') closeFailed();
          if (s === 'ended' && sessionId.current) void collect(sessionId.current);
        },
        onAgentSpeaking: setSpeaking,
        onReplyGap: () => {},
      });
    } catch (e) {
      setState('failed');
      setError(callProblem(e));
      closeFailed();
    }
  }

  const turns = toTranscriptTurns(session?.transcript?.filter((t) => t.message?.trim()), 'You');
  const answers = answerItems(session?.structuredAnswers ?? null, questions);
  const summary = session?.summary?.trim();

  return (
    <section aria-labelledby="test-call-heading" className="rounded-card border border-border bg-canvas p-5 text-text sm:p-6">
      <div className="flex items-start gap-3">
        <IconTile className="max-sm:hidden">
          <Mic />
        </IconTile>
        <div className="min-w-0 flex-1 pt-0.5">
          <h3 id="test-call-heading" className="m-0 text-title font-semibold text-text">
            Practice call
          </h3>
          <p className="mb-0 mt-0.5 text-meta text-text-3">You play {candidateName}. No phone rings.</p>
        </div>
      </div>
      <div className="mt-4 grid gap-4">
        {live ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="destructive-secondary" onClick={() => callRef.current?.end()}>
              <PhoneOff aria-hidden strokeWidth={1.5} />
              End practice call
            </Button>
            <span className="text-body text-text-2" role="status">
              {state === 'connecting' ? 'Connecting. Allow the microphone if your browser asks.' : speaking ? 'HRVoice is speaking' : 'Listening'}
            </span>
          </div>
        ) : (
          <>
            {state === 'idle' ? (
              <p className="m-0 max-w-[60ch] text-body text-text-2">
                HRVoice asks you this job’s questions, the way it would ask {candidateName}. Allow the microphone when your
                browser asks.
              </p>
            ) : null}
            <div>
              <Button onClick={() => void start()} disabled={waiting}>
                <Mic aria-hidden strokeWidth={1.5} />
                {state === 'idle' ? 'Start practice call' : 'New practice call'}
              </Button>
            </div>
          </>
        )}
        {waiting ? <p className="m-0 text-body text-text-2" role="status">The call ended. Writing up what was said…</p> : null}
        {error ? <Alert kind="error" title={wentLive.current ? 'The practice call stopped' : 'The practice call did not start'}>{error}</Alert> : null}
        {state === 'ended' && !waiting && !summary && answers.length === 0 && turns.length === 0 ? (
          <p className="m-0 text-meta text-text-3">The summary, answers and what was said will appear on this person once they’re saved.</p>
        ) : null}
        {summary || answers.length > 0 || turns.length > 0 ? (
          <div className="grid gap-5 border-t border-border pt-4">
            {summary ? (
              <section aria-label="Summary" className="rounded-card-sm bg-subtle p-4">
                <h4 className="m-0 text-label font-semibold text-text">Summary</h4>
                <p className="mb-0 mt-1.5 text-body leading-relaxed text-text [overflow-wrap:anywhere]">{summary}</p>
              </section>
            ) : null}
            {answers.length > 0 ? (
              <section aria-label="Answers" className="grid gap-3">
                <h4 className="m-0 text-label font-semibold text-text">Answers</h4>
                <AnswersList items={answers} />
              </section>
            ) : null}
            {turns.length > 0 ? (
              <section aria-label="What was said" className="grid gap-3">
                <h4 className="m-0 text-label font-semibold text-text">What was said</h4>
                <Transcript turns={turns} label="What was said in the practice call" />
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
