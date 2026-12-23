'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Mic, PhoneOff, Send } from 'lucide-react';
import { ACTIONS_KEY, listActions } from '@/components/connections/api';
import { micMessage } from '@/components/candidates/browser-call-panel';
import { AnswersList } from '@/components/shared/answers-list';
import { Transcript, toTranscriptTurns } from '@/components/shared/transcript';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/cn';
import { IconTile } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { ApiClientError } from '@/lib/api';
import { startBrowserCall, type BrowserCall } from '@/lib/browser-call';
import {
  chat,
  getCall,
  getCallTranscript,
  practiceStatus,
  sayOf,
  startPracticeCall,
  type AssistantConfig,
  type AssistantDetail,
  type CallDetail,
} from './assistants-api';
import { DEFAULT_VOICE, previewUrl } from '@/lib/voices';
import { savedText } from '../calls/labels';
import { minutesLeft, premiumReason } from './words';

/** The microphone problem in the words of the BRD, or null when the error is about something else. */
const micWords = (e: unknown) => {
  const m = micMessage(e);
  return m?.startsWith('The microphone is blocked') ? 'Allow the microphone in your browser, then try again.' : m;
};

const NOT_STARTED = 'The call could not start, so nothing was heard and no practice minutes were used. Try again in a minute. If it keeps happening, press Get help at the top.';

type State = 'idle' | 'connecting' | 'live' | 'ended' | 'failed';
type Which = 'draft' | 'published';

/**
 * Practice: talk to it in your browser, or type to it. No person is called. The voice call is saved on the Calls
 * page as a practice call; typing keeps nothing. Copies the job's test call panel.
 */
export function PracticeView({ a, can }: { a: AssistantDetail; can: (permission: string) => boolean }) {
  const [which, setWhich] = useState<Which>(a.draft ? 'draft' : 'published');
  const config = (which === 'draft' ? a.draft?.configuration : a.published?.configuration) ?? a.draft?.configuration ?? a.published?.configuration;
  const canTest = can('agents.test');
  const status = useQuery({ queryKey: ['assistant-practice', a.id], queryFn: () => practiceStatus(a.id), enabled: canTest });
  const actions = useQuery({ queryKey: ACTIONS_KEY, queryFn: listActions, enabled: canTest && can('integrations.read') });
  if (!config) return null;
  if (!canTest) {
    return <Alert kind="info">You can look at this assistant. Someone with practice access can talk to it or type to it.</Alert>;
  }
  const premium = premiumReason(config);
  const writes = (config.actions ?? []).some((id) => actions.data?.actions.find((x) => x.id === id)?.kind === 'write');
  return (
    <div className="grid max-w-3xl gap-6">
      {a.draft && a.published ? (
        <div className="grid justify-items-start gap-1.5">
          <span className="text-label font-medium text-text">Which version?</span>
          <Segmented
            label="Which version to practise"
            options={[
              { value: 'draft', label: 'Not live yet' },
              { value: 'published', label: `Live, version ${a.published.number}` },
            ]}
            value={which}
            onValueChange={setWhich}
          />
        </div>
      ) : (
        <p className="m-0 text-meta text-text-3">{a.draft ? 'You are practising the saved version that is not live yet.' : 'You are practising the live version.'}</p>
      )}
      <VoicePractice a={a} which={which} config={config} status={status.data ?? null} onUsed={() => void status.refetch()} premium={premium} />
      <TypedPractice key={`${which}`} a={a} which={which} />
      {writes ? (
        <Alert kind="info" title="A practice call can change your records">
          A practice call can change things in your own system, like a real call. Use a test order when you practise.
          {config.calendar ? ' It never touches your calendar.' : ''}
        </Alert>
      ) : null}
    </div>
  );
}

function VoicePractice({
  a,
  which,
  config,
  status,
  onUsed,
  premium,
}: {
  a: AssistantDetail;
  which: Which;
  config: AssistantConfig;
  status: { freeSecondsLeft: number; paidSecondsLeft: number; canPractise: boolean; reason: string | null } | null;
  onUsed: () => void;
  premium: string | null;
}) {
  const [state, setState] = useState<State>('idle');
  const [error, setError] = useState<string | null>(null);
  const [mic, setMic] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [result, setResult] = useState<CallDetail | null>(null);
  const [turns, setTurns] = useState<ReturnType<typeof toTranscriptTurns>>([]);
  const call = useRef<BrowserCall | null>(null);
  const sessionId = useRef<string | null>(null);
  const alive = useRef(true);
  const heard = useRef(false);

  useEffect(
    () => () => {
      alive.current = false;
      call.current?.end();
    },
    [],
  );

  const live = state === 'connecting' || state === 'live';

  // The summary and answers are written after the hang-up: look a few times, then say where they will be.
  async function collect(id: string) {
    setWaiting(true);
    try {
      for (let i = 0; i < 8 && alive.current; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const found = await getCall(id).catch(() => null);
        if (found) {
          setResult(found);
          if (found.summary || i >= 3) {
            if (found.hasTranscript) await getCallTranscript(id).then((t) => alive.current && setTurns(toTranscriptTurns(t.turns)), () => undefined);
            break;
          }
        }
      }
    } finally {
      if (alive.current) setWaiting(false);
      onUsed();
    }
  }

  async function start() {
    setError(null);
    setMic(false);
    setResult(null);
    setTurns([]);
    heard.current = false;
    setState('connecting');
    try {
      // Ask for the microphone first, so a refusal never leaves a half-started call behind.
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
      const started = await startPracticeCall(a.id, which);
      sessionId.current = started.voiceSessionId;
      call.current = await startBrowserCall(started.streamUrl, started.callId, {
        onState: (s, reason) => {
          // A call that ends before the assistant said anything never really started: say so, and nothing is used.
          const silent = s === 'ended' && !heard.current;
          setState(silent ? 'failed' : s);
          if (reason) setError(micWords(reason) ?? NOT_STARTED);
          else if (silent) setError(NOT_STARTED);
          else if (s === 'ended' && sessionId.current) void collect(sessionId.current);
        },
        onAgentSpeaking: (on) => {
          if (on) heard.current = true;
          setSpeaking(on);
        },
        onReplyGap: () => {},
      });
    } catch (e) {
      setState('failed');
      const m = micWords(e);
      setMic(m !== null);
      setError(
        m ??
          (e instanceof ApiClientError && (e.status === 0 || e.status >= 500)
            ? NOT_STARTED
            : sayOf(e, 'start the practice call')),
      );
    }
  }

  const answers = result
    ? config.fields.map((f) => ({ question: f.label || f.key, answer: savedText(result.answers[f.key]) }))
    : [];
  const blocked = status !== null && !status.canPractise;

  return (
    <section aria-labelledby="practice-heading" className="rounded-card border border-border bg-canvas p-5 text-text sm:p-6">
      <div className="flex items-start gap-3">
        <IconTile className="max-sm:hidden">
          <Mic />
        </IconTile>
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 id="practice-heading" className="m-0 text-title font-semibold text-text">
            Hear a practice call
          </h2>
          <p className="mb-0 mt-0.5 text-meta text-text-3">You play the person it calls. No phone rings.</p>
        </div>
      </div>
      <div className="mt-4 grid gap-4">
        {live ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="destructive-secondary" onClick={() => call.current?.end()}>
              <PhoneOff aria-hidden strokeWidth={1.5} />
              End practice call
            </Button>
            <span className="text-body text-text-2" role="status">
              {state === 'connecting' ? 'Connecting. Allow the microphone if your browser asks.' : speaking ? `${a.name} is speaking` : 'Listening'}
            </span>
          </div>
        ) : (
          <>
            {state === 'idle' ? (
              <p className="m-0 max-w-[60ch] text-body text-text-2">
                It opens with your own greeting and asks what you set it to ask. Allow the microphone when your browser asks.
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => void start()} disabled={waiting || blocked}>
                <Mic aria-hidden strokeWidth={1.5} />
                {state === 'idle' ? 'Hear a practice call' : 'Another practice call'}
              </Button>
              {status && status.canPractise ? (
                <span className="text-meta text-text-3">
                  {status.freeSecondsLeft > 0 ? premium ? `About ${minutesLeft(Math.floor(status.freeSecondsLeft / 1.5))} left to practise with this voice` : `${minutesLeft(status.freeSecondsLeft)} of free practice left` : 'Your free practice is used. Calls now use your minutes.'}
                </span>
              ) : null}
            </div>
          </>
        )}
        {blocked ? <Alert kind="info">{status.reason ?? 'Practice by voice is not available now. Typing still works.'}</Alert> : null}
        {premium ? <p className="m-0 text-meta text-text-3">{premium} Free practice minutes count the same way.</p> : null}
        {waiting ? (
          <p className="m-0 text-body text-text-2" role="status">
            The call ended. Writing up what was said…
          </p>
        ) : null}
        {error ? (
          <Alert kind="error" title={error === NOT_STARTED ? 'The practice call did not start' : 'The practice call stopped'}>
            {error}
            {mic ? ' You can type to it below instead.' : ' You can hear a short sample of its voice, or type to it below.'}
            {!mic ? (
              <div className="mt-2">
                <Button size="sm" variant="secondary" onClick={() => void new Audio(previewUrl(config.identity.voice ?? DEFAULT_VOICE, config.conversation.style ?? 'warm')).play().catch(() => undefined)}>
                  Hear a sample of its voice
                </Button>
              </div>
            ) : null}
          </Alert>
        ) : null}
        {state === 'ended' && !waiting && !result ? (
          <p className="m-0 text-meta text-text-3">The summary and answers will be on the Results tab once they are saved. Practice calls are marked as practice.</p>
        ) : null}
        {result ? (
          <div className="grid gap-5 border-t border-border pt-4">
            {result.result ? (
              <p className="m-0 text-body">
                <span className="font-medium">Ended as: </span>
                {result.result.label}
              </p>
            ) : null}
            {result.summary ? (
              <section aria-label="Summary" className="rounded-card-sm bg-subtle p-4">
                <h3 className="m-0 text-label font-semibold text-text">Summary</h3>
                <p className="mb-0 mt-1.5 text-body leading-relaxed text-text [overflow-wrap:anywhere]">{result.summary}</p>
              </section>
            ) : null}
            {answers.length > 0 ? (
              <section aria-label="Saved answers" className="grid gap-3">
                <h3 className="m-0 text-label font-semibold text-text">Saved answers</h3>
                <AnswersList items={answers} />
              </section>
            ) : null}
            {turns.length > 0 ? (
              <section aria-label="Transcript" className="grid gap-3">
                <h3 className="m-0 text-label font-semibold text-text">Transcript</h3>
                <Transcript turns={turns} label="Transcript of the practice call" contactLabel="You" agentLabel={a.name} />
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

type Message = { role: 'person' | 'assistant'; text: string };
const MAX_MESSAGES = 30;

/** Typing to it: no minutes, nothing kept. The browser sends the conversation each time; the 31st message is refused. */
function TypedPractice({ a, which }: { a: AssistantDetail; which: Which }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const full = messages.length >= MAX_MESSAGES;

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, busy]);

  async function ask(next: Message[]) {
    setBusy(true);
    setError(null);
    try {
      const r = await chat(a.id, next);
      setMessages([...next, { role: 'assistant', text: r.reply }]);
      setEnded(r.ended);
    } catch (e) {
      setError(sayOf(e, 'get a reply'));
    } finally {
      setBusy(false);
    }
  }

  function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy || ended || full) return;
    setDraft('');
    const next = [...messages, { role: 'person' as const, text }];
    setMessages(next);
    void ask(next);
  }

  return (
    <section aria-labelledby="typed-heading" className="rounded-card border border-border bg-canvas p-5 text-text sm:p-6">
      <h2 id="typed-heading" className="m-0 text-title font-semibold text-text">
        Try it by typing
      </h2>
      <p className="mb-0 mt-0.5 text-meta text-text-3">
        Replies follow your {which === 'draft' ? 'saved version' : 'live version'}. This uses no phone minutes and nothing is kept.
      </p>
      <div className="mt-4 grid gap-4">
        {messages.length === 0 ? (
          <div>
            <Button variant="secondary" loading={busy} onClick={() => void ask([])}>
              Start a chat
            </Button>
          </div>
        ) : (
          <>
            <ol aria-label="Chat" className="m-0 grid max-h-96 list-none gap-2 overflow-y-auto p-0">
              {messages.map((m, i) => (
                <li key={i} className={cn('max-w-[85%] rounded-card-sm px-3 py-2 text-body [overflow-wrap:anywhere]', m.role === 'person' ? 'justify-self-end bg-subtle text-text' : 'justify-self-start border border-border text-text')}>
                  <span className="mb-0.5 block text-caption text-text-3">{m.role === 'person' ? 'You' : a.name}</span>
                  {m.text}
                </li>
              ))}
              {busy ? (
                <li className="justify-self-start text-meta text-text-3" role="status">
                  {a.name} is typing…
                </li>
              ) : null}
              <div ref={end} />
            </ol>
            {ended || full ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="m-0 text-body text-text-2">{ended ? 'The conversation ended.' : 'A chat ends after 30 messages. Start a new one to keep trying it.'}</p>
                <Button variant="secondary" size="sm" onClick={() => { setMessages([]); setEnded(false); void ask([]); }}>
                  Start again
                </Button>
              </div>
            ) : (
              <form onSubmit={send} className="flex gap-2">
                <Input aria-label="Your message" value={draft} maxLength={1000} onChange={(e) => setDraft(e.target.value)} placeholder="Type what the person would say" autoComplete="off" />
                <Button type="submit" disabled={!draft.trim() || busy}>
                  <Send aria-hidden strokeWidth={1.5} />
                  Send
                </Button>
              </form>
            )}
            <p className="m-0 text-meta text-text-3">
              {messages.length} of {MAX_MESSAGES} messages
            </p>
          </>
        )}
        {error ? <Alert kind="error">{error}</Alert> : null}
      </div>
    </section>
  );
}
