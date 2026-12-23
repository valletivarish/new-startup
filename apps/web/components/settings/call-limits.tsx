'use client';

/**
 * Billing → Limits (06 O20). The Owner or an Administrator can lower the calls a day, the calls at once and the longest call.
 * Never raise them: that is for our team, and the server says so. A lowered limit holds from the next call; a call already
 * on the line is not cut.
 */

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { call } from '@/lib/api';
import { ApiClientError, toUserMessage } from '@/lib/errors';
import { SettingsCard } from './sections';

interface Limits {
  callsPerDay: number;
  callsAtOnce: number;
  longestCallSeconds: number;
}
interface LimitsView extends Limits {
  ceiling: Limits;
  lowest: Limits;
  canLower: boolean;
}

const key = ['organization-call-limits'] as const;
const KEYS: { name: keyof Limits; label: string; hint: (v: LimitsView) => string }[] = [
  { name: 'callsPerDay', label: 'Calls a day', hint: (v) => `At least ${v.lowest.callsPerDay}. Now ${v.ceiling.callsPerDay}.` },
  { name: 'callsAtOnce', label: 'Calls at once', hint: (v) => `At least ${v.lowest.callsAtOnce}. Now ${v.ceiling.callsAtOnce}.` },
  {
    name: 'longestCallSeconds',
    label: 'Longest call, in seconds',
    hint: (v) => `At least ${v.lowest.longestCallSeconds}. Now ${v.ceiling.longestCallSeconds} (${Math.floor(v.ceiling.longestCallSeconds / 60)} min ${v.ceiling.longestCallSeconds % 60} s).`,
  },
];

export function CallLimits() {
  const queryClient = useQueryClient();
  const limits = useQuery({ queryKey: key, queryFn: () => call<LimitsView>('/backend/organization/call-limits'), retry: false });
  const [draft, setDraft] = useState<Record<keyof Limits, string> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (limits.data) setDraft({ callsPerDay: String(limits.data.callsPerDay), callsAtOnce: String(limits.data.callsAtOnce), longestCallSeconds: String(limits.data.longestCallSeconds) });
  }, [limits.data]);

  const save = useMutation({
    mutationFn: () => {
      const change: Partial<Limits> = {};
      for (const k of KEYS) {
        const n = Number(draft![k.name]);
        if (n !== limits.data![k.name]) change[k.name] = n;
      }
      return call<LimitsView>('/backend/organization/call-limits', { method: 'PUT', body: JSON.stringify(change) });
    },
    onSuccess: (next) => {
      queryClient.setQueryData(key, next);
      setError('');
      toast.success('Saved. The new limits apply from the next call.');
    },
    onError: (e) => setError(toUserMessage(e, 'save the limits').detail),
  });

  // Someone without access to usage simply has no card.
  if (limits.error instanceof ApiClientError && limits.error.status === 403) return null;
  if (limits.isError) return <p className="m-0 text-text-2">Couldn’t load your call limits. Reload the page to try again.</p>;
  if (!limits.data || !draft) return null;
  const v = limits.data;
  const changed = KEYS.some((k) => Number(draft[k.name]) !== v[k.name]);

  return (
    <SettingsCard
      title="Limits"
      description="How many calls your company makes. You can lower these. To raise them, ask us. A call already on the line isn’t cut."
      onSubmit={(e) => {
        e.preventDefault();
        if (v.canLower && changed) save.mutate();
      }}
      footer={
        v.canLower ? (
          <Button type="submit" loading={save.isPending} disabled={!changed}>
            Save limits
          </Button>
        ) : undefined
      }
    >
      {KEYS.map((k) => (
        <Field key={k.name} label={k.label} hint={k.hint(v)}>
          <Input
            type="number"
            inputMode="numeric"
            min={v.lowest[k.name]}
            max={v.ceiling[k.name]}
            disabled={!v.canLower}
            value={draft[k.name]}
            onChange={(e) => setDraft({ ...draft, [k.name]: e.target.value })}
          />
        </Field>
      ))}
      {!v.canLower ? <p className="m-0 text-meta text-text-3">Only the Owner or an Administrator can lower these.</p> : null}
      {error ? (
        <p role="alert" className="m-0 text-meta text-status-danger-text">
          {error}
        </p>
      ) : null}
    </SettingsCard>
  );
}
