'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Check, Pause, Play } from 'lucide-react';
import { isSampleCallHref } from '../site/sample-call-open';
import { SAMPLE_CALL, SAMPLE_COMPANY, SAMPLE_JOB } from '../site/sample-data';
import { clampTime, clock, DURATION, percentAt, positionText, turnIndexAt } from '../site/sample-call-timeline';

const AUDIO_SRC = '/audio/sample-call.mp3';
const FIRST_NAME = SAMPLE_CALL.candidate.split(' ')[0];
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
/** The silent preview rests on the finished call this long before it starts again. */
const REST = 6;

/** The three requirements the hiring team wrote, each met at the second the answer came. */
const REQUIREMENTS = [
  {
    at: 13.33,
    need: '3+ years as a software engineer',
    met: 'About four years',
  },
  {
    at: 34.79,
    need: 'Notice period of 30 days or less',
    met: 'Thirty days, can be shortened',
  },
  {
    at: 45.09,
    need: 'Three office days a week in Pune',
    met: 'Fine with that, lives in Pune',
  },
] as const;

type Status = 'wait' | 'live' | 'done';
const statusAt = (now: number): Status => (now >= DURATION - 0.5 ? 'done' : now > 0 ? 'live' : 'wait');

/**
 * The sample call on the hero: who is being called and a player, the call's lines as they are
 * said (the last three), and the job's requirements ticking as each answer comes. Until someone
 * presses play it runs silently at real speed, rests on the finished call and starts again; once
 * the recording plays it follows the audio. Every "Hear a sample call" button and every time
 * button on the page ([data-hero-play], [data-seek], #sample-call links) plays it from here.
 * The server and reduced motion show the finished call.
 *
 * Motion from the emailed page: each new line is typed in with a caret while the card's edge
 * brightens; the preview holds while the pointer or focus is on the card. The page scrolls past it
 * normally. The hero's "Hear a sample call" plays in place and shows the time.
 */
export function CallDemo() {
  const card = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [now, setNow] = useState<number>(DURATION);
  const [playing, setPlaying] = useState(false);
  const [heard, setHeard] = useState(false);
  const silent = useRef(true);
  const reduce = useRef(false);
  const lastStatus = useRef<Status>('done');
  const [land, setLand] = useState(false);
  const [typed, setTyped] = useState(Infinity);
  const held = useRef(false);

  // The clock: the silent preview's own time until the recording plays, then the recording's.
  useEffect(() => {
    reduce.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduce.current) setNow(0);
    const el = card.current;
    let preview = 0;
    let last = performance.now();
    let frame = 0;
    let onScreen = true;
    const tick = (t: number) => {
      const dt = Math.max(0, Math.min(0.1, (t - last) / 1000));
      last = t;
      if (onScreen && !reduce.current) {
        if (!silent.current) setNow(audio.current?.currentTime ?? 0);
        else if (!held.current) {
          preview = (preview + dt) % (DURATION + REST);
          setNow(Math.min(DURATION, preview));
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const seen = new IntersectionObserver(([entry]) => (onScreen = entry?.isIntersecting ?? true));
    if (el) seen.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
    };
  }, []);

  const play = (at?: number) => {
    const el = audio.current;
    if (!el) return;
    silent.current = false;
    setHeard(true);
    if (at !== undefined) el.currentTime = clampTime(at);
    void el.play();
  };

  // Buttons elsewhere on the page: bring the card into view and play from their second.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest<HTMLElement>('[data-hero-play], [data-seek], a[href^="#sample-call"]');
      if (!button || (button.tagName === 'A' && !isSampleCallHref(button.getAttribute('href')))) return;
      event.preventDefault();
      if (document.documentElement.dataset.demoCall) return; // a live demo call is running: the recording would play into it
      // the hero's button plays in place, and pauses on a second press
      if (button.closest('.hero') && button.hasAttribute('data-hero-play')) {
        if (audio.current && !audio.current.paused) audio.current.pause();
        else play(silent.current ? 0 : undefined);
        return;
      }
      card.current?.scrollIntoView({
        behavior: reduce.current ? 'auto' : 'smooth',
        block: 'center',
      });
      play(Number(button.dataset.seek ?? 0));
    };
    document.addEventListener('click', onClick);
    if (isSampleCallHref(window.location.hash)) card.current?.scrollIntoView({ block: 'center' });
    return () => document.removeEventListener('click', onClick);
  }, []);

  const current = turnIndexAt(now);
  const from = Math.max(0, current - 2);
  const lines = SAMPLE_CALL.turns.slice(from, Math.max(current + 1, 1));
  const status = statusAt(now);

  // The finished chip lands once, when a call that was running ends.
  useEffect(() => {
    setLand(status === 'done' && lastStatus.current === 'live' && !reduce.current);
    lastStatus.current = status;
  }, [status]);

  // Each new line is typed in, three characters every 24 ms, with a caret.
  useEffect(() => {
    if (reduce.current || current < 0) {
      setTyped(Infinity);
      return;
    }
    const full = SAMPLE_CALL.turns[current]?.text.length ?? 0;
    let n = 0;
    setTyped(0);
    const id = window.setInterval(() => {
      n = Math.min(full, n + 3);
      setTyped(n >= full ? Infinity : n);
      if (n >= full) window.clearInterval(id);
    }, 24);
    return () => window.clearInterval(id);
  }, [current]);
  const typing = typed !== Infinity;

  // The hero's button shows the call's time while it plays.
  const second = Math.floor(now);
  useEffect(() => {
    document.querySelectorAll<HTMLElement>('.hero [data-hero-play]').forEach((b) => {
      b.classList.toggle('is-playing', playing);
      b.setAttribute('aria-pressed', String(playing));
      const t = b.querySelector('.muted');
      if (t) t.textContent = heard ? clock(second) : clock(DURATION);
    });
  }, [playing, heard, second]);

  // Lines that stay glide up to their new place (FLIP); the new one fades in by CSS.
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const items = list.current?.querySelectorAll<HTMLLIElement>('li[data-k]') ?? [];
    const next = new Map<string, number>();
    items.forEach((li) => {
      const top = li.getBoundingClientRect().top;
      next.set(li.dataset.k ?? '', top);
      const before = tops.current.get(li.dataset.k ?? '');
      if (!reduce.current && before !== undefined && before !== top) {
        li.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], {
          duration: 240,
          easing: EASE_OUT,
        });
      }
    });
    tops.current = next;
  }, [current]);

  const seekFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    play(((event.clientX - box.left) / box.width) * DURATION);
  };
  const seekByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    play(now + step);
  };
  const percent = percentAt(now);
  const met = REQUIREMENTS.filter((r) => now >= r.at + 1.5).length;

  return (
    <div
      ref={card}
      className={typing ? 'call is-typing' : 'call'}
      onPointerEnter={() => (held.current = true)}
      onPointerLeave={() => (held.current = false)}
      onFocus={() => (held.current = true)}
      onBlur={() => (held.current = false)}
    >
      <div className="head">
        <span className="av" aria-hidden>
          {SAMPLE_CALL.candidate
            .split(' ')
            .map((w) => w[0])
            .join('')}
        </span>
        <div className="who">
          <b>{SAMPLE_CALL.candidate}</b>
          <span>
            {SAMPLE_JOB.title} at {SAMPLE_COMPANY}, {SAMPLE_JOB.location}
          </span>
        </div>
        <div className="status">
          {status === 'done' ? (
            <span className={land ? 'chip meets land' : 'chip meets'}>
              <Check aria-hidden strokeWidth={2.5} />
              Meets all 3 requirements
            </span>
          ) : status === 'live' ? (
            <span className="chip meets">
              <span className="meter" aria-hidden>
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
              On the call
            </span>
          ) : (
            <span className="chip wait">Calling…</span>
          )}
        </div>
        <div className="listen">
          <div className="player">
            <button
              type="button"
              className="pb"
              aria-label={playing ? 'Pause the sample call' : 'Play the sample call'}
              onClick={() => (playing ? audio.current?.pause() : play(silent.current ? 0 : undefined))}
            >
              {playing ? <Pause aria-hidden fill="currentColor" /> : <Play aria-hidden fill="currentColor" />}
            </button>
            <span className="time">{clock(now)}</span>
            <div
              className="track"
              role="slider"
              tabIndex={0}
              aria-label="Position in the sample call"
              aria-valuemin={0}
              aria-valuemax={DURATION}
              aria-valuenow={Math.floor(now)}
              aria-valuetext={positionText(now)}
              onPointerDown={seekFromPointer}
              onKeyDown={seekByKey}
            >
              <span>
                <i style={{ width: `${percent}%` }} />
                <b style={{ left: `${percent}%` }} />
              </span>
            </div>
            <span className="time">{clock(DURATION)}</span>
            <audio
              ref={audio}
              src={AUDIO_SRC}
              preload="none"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
            />
          </div>
        </div>
      </div>
      <div className="body">
        <div>
          <p className="ct">
            <span className="n">1</span>The call, as it happens
          </p>
          <ol ref={list} className="tx" aria-live={playing ? 'polite' : 'off'}>
            {lines.map((turn, i) => {
              const k = from + i;
              const isNow = k === current;
              return (
                <li
                  key={k}
                  data-k={k}
                  data-who={turn.speaker === 'agent' ? 'hr' : 'cand'}
                  className={isNow ? (reduce.current ? 'now' : 'now in') : undefined}
                >
                  <b>{turn.speaker === 'agent' ? 'HRVoice' : FIRST_NAME}</b>
                  <span>{isNow && typing ? turn.text.slice(0, typed) : turn.text}</span>
                </li>
              );
            })}
            {current < SAMPLE_CALL.turns.length - 1 ? (
              <li className="more" aria-hidden>
                <i />
                <i />
                <i />
              </li>
            ) : null}
          </ol>
        </div>
        <div>
          <p className="ct">
            <span className="n">2</span>Your requirements
            <span className="count">
              {met} of {REQUIREMENTS.length} met
            </span>
          </p>
          <ul className="reqs">
            {REQUIREMENTS.map((r) => {
              const ok = now >= r.at + 1.5;
              return (
                <li key={r.need} className={ok ? 'req ok' : 'req'}>
                  <span className="ic">
                    <Check aria-hidden strokeWidth={3} />
                  </span>
                  <span>
                    <b>{r.need}</b>
                    <span className="ev">
                      {ok ? `${r.met}, at ${clock(r.at)}` : now >= r.at - 4 ? 'Asking now' : 'Not asked yet'}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
