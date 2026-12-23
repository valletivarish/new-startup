'use client';

import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { DEFAULT_CALLING_HOURS, hourLabel, isAnyHour } from '@/components/home/calling-day';
import { Select } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { getOrganizationSettings, updateOrganizationSettings, type CallingHours as Hours } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { SettingsCard } from './sections';

const ANY_HOUR: Hours = { startHour: 0, endHour: 24 };
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The hours of the day in which HRVoice may phone this company's candidates. */
export function CallingHours({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['organization-settings'], queryFn: getOrganizationSettings });
  const [busy, setBusy] = useState(false);
  const fromId = useId();
  const untilId = useId();
  const hours = settings.data?.callingHours;

  async function save(next: Hours) {
    if (!canEdit || busy) return;
    setBusy(true);
    try {
      queryClient.setQueryData(['organization-settings'], await updateOrganizationSettings({ callingHours: next }));
      toast.success(
        isAnyHour(next)
          ? 'Saved. Calls now go out at any hour of the day.'
          : `Saved. Calls now go out from ${hourLabel(next.startHour)} to ${hourLabel(next.endHour)}, India time.`,
      );
    } catch (e) {
      toast.error(messageText(toUserMessage(e, 'change the calling hours')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="Calling hours"
      description="When HRVoice may phone people, in India time. A call that comes up outside these hours waits and is made when they next open."
    >
      {settings.isError ? (
        <p className="m-0 text-text-2">Couldn’t load the calling hours. Reload the page to try again.</p>
      ) : hours ? (
        <div className="grid gap-4">
          <Segmented
            label="When calls go out"
            options={[
              { value: 'set', label: 'Only between' },
              { value: 'any', label: 'Any time' },
            ]}
            value={isAnyHour(hours) ? 'any' : 'set'}
            onValueChange={(v) => {
              if (!canEdit || busy) return;
              const next = v === 'any' ? ANY_HOUR : DEFAULT_CALLING_HOURS;
              if (isAnyHour(next) !== isAnyHour(hours)) void save(next);
            }}
          />
          {isAnyHour(hours) ? (
            <p className="m-0 text-text-2">
              People can be called at night too. Choose Only between if you want calls kept to the daytime.
            </p>
          ) : (
            <div className="flex flex-wrap items-end gap-4">
              <label htmlFor={fromId} className="grid gap-1.5 text-label text-text-2">
                From
                <Select
                  id={fromId}
                  value={hours.startHour}
                  disabled={!canEdit || busy}
                  onChange={(e) => void save({ startHour: Number(e.target.value), endHour: hours.endHour })}
                >
                  {Array.from({ length: hours.endHour }, (_, h) => (
                    <option key={h} value={h}>
                      {capital(hourLabel(h))}
                    </option>
                  ))}
                </Select>
              </label>
              <label htmlFor={untilId} className="grid gap-1.5 text-label text-text-2">
                Until
                <Select
                  id={untilId}
                  value={hours.endHour}
                  disabled={!canEdit || busy}
                  onChange={(e) => void save({ startHour: hours.startHour, endHour: Number(e.target.value) })}
                >
                  {Array.from({ length: 24 - hours.startHour }, (_, i) => hours.startHour + 1 + i).map((h) => (
                    <option key={h} value={h}>
                      {capital(hourLabel(h))}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
          )}
        </div>
      ) : (
        <p className="m-0 text-text-2">Loading…</p>
      )}
    </SettingsCard>
  );
}
