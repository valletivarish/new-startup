'use client';

import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Select } from '@/components/ui/input';
import { getOrganizationSettings, updateOrganizationSettings } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { SettingsCard } from './sections';

const TIMES = [
  { value: 0, label: 'Don’t call again' },
  { value: 1, label: 'Once more' },
  { value: 2, label: 'Twice more' },
  { value: 3, label: '3 more times' },
];

/** How many more times HRVoice calls a person who didn't pick up. */
export function CallAgain({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['organization-settings'], queryFn: getOrganizationSettings });
  const [busy, setBusy] = useState(false);
  const id = useId();
  const times = settings.data?.callAgainTimes;

  async function save(next: number) {
    if (!canEdit || busy) return;
    setBusy(true);
    try {
      queryClient.setQueryData(['organization-settings'], await updateOrganizationSettings({ callAgainTimes: next }));
      toast.success(
        next === 0
          ? 'Saved. HRVoice won’t call again when someone doesn’t pick up.'
          : `Saved. HRVoice calls again up to ${next} ${next === 1 ? 'time' : 'times'} when someone doesn’t pick up.`,
      );
    } catch (e) {
      toast.error(messageText(toUserMessage(e, 'change how often HRVoice calls again')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="If nobody picks up"
      description="HRVoice tries again later: after 30 minutes if the line was busy, after 3 hours if nobody answered. It stays inside your calling hours. If someone asks to be called later, HRVoice calls at the time they gave."
    >
      {settings.isError ? (
        <p className="m-0 text-text-2">Couldn’t load this setting. Reload the page to try again.</p>
      ) : times !== undefined ? (
        <label htmlFor={id} className="grid gap-1.5 text-label text-text-2">
          Try again
          <Select id={id} value={times} disabled={!canEdit || busy} onChange={(e) => void save(Number(e.target.value))}>
            {TIMES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>
        </label>
      ) : (
        <p className="m-0 text-text-2">Loading…</p>
      )}
    </SettingsCard>
  );
}
