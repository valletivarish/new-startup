'use client';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUp, Loader2 } from 'lucide-react';
import { cn } from '../ui/cn';
import { ApiClientError, formatApiError } from '../../lib/api';
import { looksLikeEmail, POLL_MS, VISITOR_CHAT_KEY, type Ticket } from '../../lib/support';
import { clockTime, groupMessages, shouldForgetChat, shouldPollChat } from '../../lib/support-chat-ui';
import { getVisitorChat, replyVisitorChat, startVisitorChat } from '../../lib/support-api';
import { useOnline } from '../../lib/use-online';

/*
  The "Talk to a person" side of the "Ask anything" panel: a real conversation with the team,
  not the instant helper. The visitor's email is asked once, before the first message (replies
  also go there). The chat's key is kept in this browser only, so a reload finds the
  conversation again; the thread refreshes every 4 seconds while this tab is showing.
*/

const FIELD =
  'w-full rounded-[12px] border border-white/15 bg-white/[0.06] px-3.5 text-[0.9375rem] text-white placeholder:text-white/55 focus-visible:border-white/50 focus-visible:outline-none';

export function readChatToken(): string | null {
  try {
    return window.localStorage.getItem(VISITOR_CHAT_KEY);
  } catch {
    return null;
  }
}

/** The team's face in the conversation: an initial, not a photo. */
export function TeamAvatar({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-7 shrink-0 select-none place-items-center rounded-full border border-white/20 bg-white/10 text-[0.75rem] font-medium text-white',
        className,
      )}
    >
      H
    </span>
  );
}

export function SupportConversation({ active }: { active: boolean }) {
  const [token, setToken] = useState<string | null>(null);
  const [chat, setChat] = useState<Ticket | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [email, setEmail] = useState('');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<{
    field: 'email' | 'body' | null;
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  const ids = useId();
  const log = useRef<HTMLDivElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const bodyField = useRef<HTMLTextAreaElement>(null);
  const seen = useRef<Set<string> | null>(null);

  // Read the stored key when the tab shows, not on every page load (other tabs may have changed it).
  useEffect(() => {
    if (active) setToken(readChatToken());
  }, [active]);

  // The thread: loaded when this tab shows, refreshed every few seconds while it does.
  useEffect(() => {
    if (!token || !active) return;
    let stop = false;
    const load = () =>
      getVisitorChat(token)
        .then((t) => {
          if (stop) return;
          setChat(t);
          setUnreachable(false);
        })
        .catch((err) => {
          if (stop) return;
          // Only a chat the server no longer knows is dropped; a lost connection keeps it.
          if (err instanceof ApiClientError && shouldForgetChat(err.status)) {
            try {
              window.localStorage.removeItem(VISITOR_CHAT_KEY);
            } catch {
              /* storage blocked */
            }
            setToken(null);
            setChat(null);
            seen.current = null;
          } else setUnreachable(true);
        });
    void load();
    const poll = () => shouldPollChat({ token, active, hidden: document.hidden }) && void load();
    const timer = window.setInterval(poll, POLL_MS);
    // Polling pauses in a hidden page; catch up the moment it is visible again.
    document.addEventListener('visibilitychange', poll);
    return () => {
      stop = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [token, active]);

  // Focus the first thing to type in when the tab shows.
  useEffect(() => {
    if (!active) return;
    const t = window.setTimeout(() => (emailField.current ?? bodyField.current)?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [active, token]);

  // The composer grows with what is typed, up to about five lines.
  useEffect(() => {
    const el = bodyField.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draft]);

  const rows = useMemo(() => groupMessages(chat?.messages ?? [], new Date()), [chat]);
  // Messages that arrive after the first load ease in; the thread as first loaded does not.
  const fresh = useMemo(() => {
    const now = new Set((chat?.messages ?? []).map((m) => m.id));
    return now;
  }, [chat]);
  const animate = useRef<Set<string>>(new Set());
  if (chat) {
    if (seen.current === null) seen.current = new Set(fresh);
    else
      for (const id of fresh)
        if (!seen.current.has(id)) {
          animate.current.add(id);
          seen.current.add(id);
        }
  }

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [rows.length, unreachable]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    const body = draft.trim();
    if (!token && !looksLikeEmail(email)) {
      setError({
        field: 'email',
        text: 'Add the email address we should reply to.',
      });
      return emailField.current?.focus();
    }
    if (!body) {
      setError({ field: 'body', text: 'Write your message first.' });
      return bodyField.current?.focus();
    }
    setBusy(true);
    setError(null);
    try {
      if (token) {
        await replyVisitorChat(token, body);
        setChat(await getVisitorChat(token));
      } else {
        const out = await startVisitorChat({ email: email.trim(), body });
        try {
          window.localStorage.setItem(VISITOR_CHAT_KEY, out.token);
        } catch {
          /* storage blocked: the chat lasts this visit */
        }
        setToken(out.token);
        setChat(out.ticket);
      }
      setDraft('');
      bodyField.current?.focus();
    } catch (err) {
      setError({
        field: null,
        text: formatApiError(err, 'That didn’t send. Your message is still here. Try again in a minute.'),
      });
    } finally {
      setBusy(false);
    }
  }

  // Enter sends, Shift+Enter starts a new line. Not while an input method is composing.
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const hasThread = !!token;

  return (
    <div className={cn('min-h-0 flex-1 flex-col', active ? 'flex' : 'hidden')}>
      <div
        ref={log}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Conversation with the HRVoice team"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {!hasThread ? (
          <div className="grid gap-2 rounded-[16px] border border-white/10 bg-white/[0.04] p-4">
            <p className="m-0 text-[0.9375rem] font-medium text-white">This goes to the team</p>
            <p className="m-0 text-[0.875rem] leading-relaxed text-white/75">
              A person reads your message and replies here and by email. Tell us what you’re trying to do, or what went wrong.
            </p>
          </div>
        ) : !chat ? (
          <p role="status" className="m-0 text-center text-[0.875rem] text-white/65">
            {unreachable ? 'We can’t reach HRVoice right now. Your conversation is saved. We’ll keep trying.' : 'Loading your conversation…'}
          </p>
        ) : (
          <ol className="m-0 flex list-none flex-col p-0">
            <li className="mb-2 text-center text-[0.75rem] text-white/55">Reference #{chat.ref}</li>
            {rows.map((r) => {
              if (r.kind === 'day')
                return (
                  <li key={r.key} className="my-3 text-center text-[0.75rem] text-white/55">
                    {r.label}
                  </li>
                );
              const m = r.message;
              const pop = animate.current.has(m.id) ? 'chat-pop' : '';
              if (m.authorKind === 'system')
                return (
                  <li key={m.id} className={cn('my-2 px-6 text-center text-[0.8125rem] leading-snug text-white/55', pop)}>
                    {m.body}
                  </li>
                );
              const mine = m.authorKind === 'customer';
              return (
                <li
                  key={m.id}
                  className={cn('flex gap-2', mine ? 'justify-end' : 'items-end justify-start', r.first ? 'mt-3 first:mt-0' : 'mt-0.5', pop)}
                >
                  {!mine ? r.last ? <TeamAvatar /> : <span aria-hidden className="size-7 shrink-0" /> : null}
                  <div className={cn('flex min-w-0 max-w-[82%] flex-col', mine ? 'items-end' : 'items-start')}>
                    <p
                      className={cn(
                        'm-0 whitespace-pre-wrap break-words px-3.5 py-2.5 text-[0.9375rem] leading-normal',
                        mine ? 'rounded-[18px] bg-[#f4efe6] text-[#141210]' : 'rounded-[18px] bg-white/[0.09] text-white',
                        mine ? (r.last ? 'rounded-br-[6px]' : '') : r.last ? 'rounded-bl-[6px]' : '',
                      )}
                    >
                      <span className="sr-only">{mine ? 'You: ' : 'HRVoice team: '}</span>
                      {m.body}
                    </p>
                    {r.last ? (
                      <time dateTime={m.createdAt} className="mt-1 text-[0.6875rem] text-white/55">
                        {clockTime(m.createdAt)}
                      </time>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <form onSubmit={send} noValidate className="grid gap-2 border-t border-white/10 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3">
        {!hasThread ? (
          <div className="grid gap-1">
            <label htmlFor={`${ids}-email`} className="text-[0.8125rem] font-medium text-white/85">
              Your email
            </label>
            <input
              ref={emailField}
              id={`${ids}-email`}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-describedby={`${ids}-why`}
              aria-invalid={error?.field === 'email' || undefined}
              className={cn(FIELD, 'h-11')}
            />
            <p id={`${ids}-why`} className="m-0 text-[0.75rem] text-white/60">
              So we can reply by email.
            </p>
          </div>
        ) : null}
        <div className="flex items-end gap-2">
          <div className="grid min-w-0 flex-1 gap-1">
            <label htmlFor={`${ids}-body`} className={hasThread ? 'sr-only' : 'text-[0.8125rem] font-medium text-white/85'}>
              {hasThread ? 'Your message' : 'What do you need help with?'}
            </label>
            <textarea
              ref={bodyField}
              id={`${ids}-body`}
              rows={1}
              maxLength={5000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              aria-invalid={error?.field === 'body' || undefined}
              aria-describedby={`${ids}-keys`}
              placeholder={hasThread ? 'Write a message' : 'Write your message'}
              className={cn(FIELD, 'min-h-11 resize-none py-[0.6875rem] leading-snug')}
            />
          </div>
          <button
            type="submit"
            aria-label={busy ? 'Sending' : 'Send message'}
            aria-busy={busy || undefined}
            disabled={busy || !draft.trim() || !online}
            className="grid size-11 shrink-0 place-items-center rounded-full bg-[#6b3bff] text-white transition-[opacity,scale] focus-visible:outline-white focus-visible:[box-shadow:0_0_0_2px_#050505] disabled:opacity-40 motion-safe:active:[scale:0.95]"
          >
            {busy ? (
              <Loader2 aria-hidden strokeWidth={2} className="size-5 motion-safe:animate-spin" />
            ) : (
              <ArrowUp aria-hidden strokeWidth={2} className="size-5" />
            )}
          </button>
        </div>
        <p id={`${ids}-keys`} className="m-0 text-[0.75rem] text-white/55 max-sm:hidden">
          Enter to send. Shift+Enter for a new line.
        </p>
        {!online ? (
          <p role="status" className="m-0 text-[0.8125rem] text-white/75">
            You’re offline. Your message stays here until you’re back online.
          </p>
        ) : null}
        <p role="alert" className={error ? 'm-0 text-[0.8125rem] text-[#ffb4a8]' : 'sr-only'}>
          {error?.text}
        </p>
      </form>
    </div>
  );
}
