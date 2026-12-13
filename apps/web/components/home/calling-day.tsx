'use client';

import { useSyncExternalStore } from 'react';
import { cn } from '@/components/ui/cn';

/*
  The top of the Jobs page: today's calling window (9 am to 8 pm India time, when HRVoice
  places calls), where now sits in it, and when a call started now is made.
*/

const OPEN_H = 9;
const CLOSE_H = 20;
const IST_OFFSET_MIN = 330;

export interface CallingDay {
  state: 'before' | 'open' | 'after';
  /** 0 at 9 am, 1 at 8 pm, clamped. */
  progress: number;
  status: string;
  note: string;
}

/** Pure, for tests: what the strip says at `now`. */
export function callingDay(now: Date): CallingDay {
  const minutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + IST_OFFSET_MIN) % 1440;
  const span = (CLOSE_H - OPEN_H) * 60;
  const progress = Math.min(1, Math.max(0, (minutes - OPEN_H * 60) / span));
  if (minutes < OPEN_H * 60) {
    return { state: 'before', progress, status: 'Opens at 9 am', note: 'Calls you start now are made from 9 am.' };
  }
  if (minutes >= CLOSE_H * 60) {
    return { state: 'after', progress, status: 'Closed for today', note: 'Calls you start now are made from 9 am tomorrow.' };
  }
  const left = CLOSE_H * 60 - minutes;
  const h = Math.floor(left / 60);
  const m = left % 60;
  const time = [h ? `${h} h` : null, m ? `${m} min` : null].filter(Boolean).join(' ');
  return { state: 'open', progress, status: 'Open until 8 pm', note: `${time} of calling left today.` };
}

// Ticks the minute; the server and the first client render draw no time, so they always match.
function subscribe(notify: () => void) {
  const id = window.setInterval(notify, 30_000);
  return () => window.clearInterval(id);
}
const minuteNow = () => Math.floor(Date.now() / 60_000);

const TICKS = [
  { h: 9, label: '9 am' },
  { h: 12, label: '12' },
  { h: 15, label: '3 pm' },
  { h: 18, label: '6 pm' },
  { h: 20, label: '8 pm' },
];

export function CallingDayStrip() {
  const minute = useSyncExternalStore(subscribe, minuteNow, () => null);
  const day = minute === null ? null : callingDay(new Date(minute * 60_000));
  const pct = `${(day?.progress ?? 0) * 100}%`;
  return (
    <section
      aria-label="Calling hours today"
      data-tour="calling-hours"
      className="mb-6 grid gap-x-8 gap-y-3 rounded-card border border-border bg-canvas px-5 py-4 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] sm:items-center sm:px-6"
    >
      <div className="min-h-10">
        <p className="m-0 flex items-center gap-2 text-label font-medium text-text">
          <span
            aria-hidden
            className={cn('size-2 rounded-pill', day?.state === 'open' ? 'bg-status-success-text' : 'bg-text-3')}
          />
          {day ? `Calling hours · ${day.status}` : 'Calling hours'}
        </p>
        <p className="m-0 mt-0.5 text-meta text-text-2">{day?.note ?? '9 am to 8 pm, India time.'}</p>
      </div>

      <div aria-hidden className="relative pb-5 pt-1">
        <div className="relative h-1.5 rounded-pill bg-muted">
          <div
            className={cn('absolute inset-y-0 left-0 rounded-pill', day?.state === 'open' ? 'bg-[color-mix(in_srgb,var(--text)_22%,transparent)]' : 'bg-[color-mix(in_srgb,var(--text)_10%,transparent)]')}
            style={{ width: pct }}
          />
          {day?.state === 'open' ? (
            <span
              className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-canvas bg-accent shadow-xs"
              style={{ left: pct }}
            />
          ) : null}
        </div>
        {TICKS.map((t, i) => (
          <span
            key={t.h}
            className={cn(
              'absolute top-4 whitespace-nowrap text-caption tabular-nums text-text-3',
              i === 0 ? 'translate-x-0' : i === TICKS.length - 1 ? '-translate-x-full' : '-translate-x-1/2',
            )}
            style={{ left: `${((t.h - OPEN_H) / (CLOSE_H - OPEN_H)) * 100}%` }}
          >
            {t.label}
          </span>
        ))}
      </div>
    </section>
  );
}
