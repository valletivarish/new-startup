'use client';

import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cn } from '@/components/ui/cn';
import { getOrganizationSettings, type CallingHours } from '@/lib/api';

/*
  The top of the Jobs page: today's calling hours (the hours of the day, India time, the company
  chose for HRVoice to place calls; 9 am to 8 pm unless they changed it), where now sits in
  them, and when a call started now is made.
*/

export const DEFAULT_CALLING_HOURS: CallingHours = { startHour: 9, endHour: 20 };
const IST_OFFSET_MIN = 330;

export const isAnyHour = (h: CallingHours) => h.startHour === 0 && h.endHour === 24;

/** 9 -> "9 am", 20 -> "8 pm", 0 and 24 -> "midnight", 12 -> "noon". */
export function hourLabel(hour: number): string {
  if (hour % 24 === 0) return 'midnight';
  if (hour === 12) return 'noon';
  return hour < 12 ? `${hour} am` : `${hour - 12} pm`;
}

/** "9 am to 8 pm, India time." or "Any hour of the day." */
export function hoursLabel(h: CallingHours): string {
  return isAnyHour(h) ? 'Any hour of the day.' : `${hourLabel(h.startHour)} to ${hourLabel(h.endHour)}, India time.`;
}

export interface CallingDay {
  state: 'before' | 'open' | 'after';
  /** 0 when calling opens, 1 when it closes, clamped. */
  progress: number;
  status: string;
  note: string;
}

/** Pure, for tests: what the strip says at `now` for a company's calling hours. */
export function callingDay(now: Date, hours: CallingHours = DEFAULT_CALLING_HOURS): CallingDay {
  if (isAnyHour(hours)) {
    return { state: 'open', progress: 1, status: 'Calling is open', note: 'Calls go out at any hour.' };
  }
  const open = hours.startHour * 60;
  const close = hours.endHour * 60;
  const minutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + IST_OFFSET_MIN) % 1440;
  const progress = Math.min(1, Math.max(0, (minutes - open) / (close - open)));
  const opens = hourLabel(hours.startHour);
  if (minutes < open) {
    return { state: 'before', progress, status: `Calling opens at ${opens}`, note: 'Calls you start now are made then.' };
  }
  if (minutes >= close) {
    return { state: 'after', progress, status: `Calling closed until ${opens} tomorrow`, note: 'Calls you start now are made then.' };
  }
  const left = close - minutes;
  const h = Math.floor(left / 60);
  const m = left % 60;
  const time = [h ? `${h} h` : null, m ? `${m} min` : null].filter(Boolean).join(' ');
  return { state: 'open', progress, status: 'Calling is open', note: `${time} left, until ${hourLabel(hours.endHour)} India time.` };
}

// Ticks the minute; the server and the first client render draw no time, so they always match.
function subscribe(notify: () => void) {
  const id = window.setInterval(notify, 30_000);
  return () => window.clearInterval(id);
}
const minuteNow = () => Math.floor(Date.now() / 60_000);

export function CallingDayStrip() {
  const minute = useSyncExternalStore(subscribe, minuteNow, () => null);
  const settings = useQuery({ queryKey: ['organization-settings'], queryFn: getOrganizationSettings });
  const hours = settings.data?.callingHours;
  const day = minute === null || !hours ? null : callingDay(new Date(minute * 60_000), hours);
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
      <span className="font-medium text-text">{day?.status ?? 'Calling hours'}</span>
      <span>{day?.note ?? (hours ? hoursLabel(hours) : '')}</span>
    </p>
  );
}
