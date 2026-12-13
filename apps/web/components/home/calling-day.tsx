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

export function CallingDayStrip() {
  const minute = useSyncExternalStore(subscribe, minuteNow, () => null);
  const day = minute === null ? null : callingDay(new Date(minute * 60_000));
  return (
    <p
      aria-label="Calling hours today"
      data-tour="calling-hours"
      className="m-0 mb-6 flex min-h-6 flex-wrap items-center gap-x-2 text-label text-text-2"
    >
      <span
        aria-hidden
        className={cn('size-2 shrink-0 rounded-pill', day?.state === 'open' ? 'bg-status-success-text' : 'bg-text-3')}
      />
      <span className="font-medium text-text">{day ? `Calling ${day.status.charAt(0).toLowerCase()}${day.status.slice(1)}` : 'Calling hours'}</span>
      {day ? <span>{day.note}</span> : null}
      <span className="text-text-3">Calls are made 9 am to 8 pm, India time.</span>
    </p>
  );
}
