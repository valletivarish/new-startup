'use client';

import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Select } from '@/components/ui/input';
import { getOrganizationSettings, updateOrganizationSettings } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { SettingsCard } from './sections';

const DAYS = [30, 90, 180, 365];

/** How long call recordings and transcripts are kept. A shorter time deletes older ones, so it asks first. */
export function KeepRecordings({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['organization-settings'], queryFn: getOrganizationSettings });
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const kept = settings.data?.recordingsKeptDays;

  async function save(next: number | null) {
    if (!canEdit || busy) return;
    setBusy(true);
    setError(null);
    try {
      queryClient.setQueryData(['organization-settings'], await updateOrganizationSettings({ recordingsKeptDays: next }));
      setAsking(null);
      toast.success(next === null ? 'Saved. Recordings and written copies are kept until you delete them.' : `Saved. Recordings and written copies are kept for ${next} days.`);
    } catch (e) {
      const text = messageText(toUserMessage(e, 'change how long recordings are kept'));
      if (asking === null) toast.error(text);
      else setError(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="Call recordings"
      description="How long HRVoice keeps the recording and the written copy of what was said. The summary and the answers stay with the person until you delete them."
    >
      {settings.isError ? (
        <p className="m-0 text-text-2">Couldn’t load this setting. Reload the page to try again.</p>
      ) : kept !== undefined ? (
        <label htmlFor={id} className="grid gap-1.5 text-label text-text-2">
          Keep them
          <Select
            id={id}
            value={kept ?? ''}
            disabled={!canEdit || busy}
            onChange={(e) => {
              const next = e.target.value ? Number(e.target.value) : null;
              // Keeping them for longer deletes nothing, so there is nothing to ask.
              if (next === null || (kept && next > kept)) return void save(next);
              setError(null);
              setAsking(next);
            }}
          >
            <option value="">Until you delete them</option>
            {[...new Set([...DAYS, ...(kept ? [kept] : [])])]
              .sort((a, b) => a - b)
              .map((d) => (
                <option key={d} value={d}>
                  For {d} days
                </option>
              ))}
          </Select>
        </label>
      ) : (
        <p className="m-0 text-text-2">Loading…</p>
      )}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title={`Keep recordings for ${asking ?? ''} days?`}
        body={`Recordings and written copies of calls older than ${asking ?? ''} days are deleted within a day, and it can’t be undone. Download anything you need first.`}
        confirmLabel="Delete older ones"
        tone="danger"
        busy={busy}
        error={error}
        onConfirm={() => void save(asking)}
      />
    </SettingsCard>
  );
}
