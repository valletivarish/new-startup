'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Field, Input, Select } from '@/components/ui/input';
import { adminOrganizations } from '@/lib/support-api';
import { toUserMessage } from '@/lib/errors';
import { getOrgLimits, invoiceCsvUrl, setOrgLimits, type OrgLimits } from '../costs-api';
import { draftOf, limitsFrom, type LimitsDraft } from './limits-form';

const CARD = 'rounded-card border border-border bg-canvas p-5 sm:p-6';

/** Calls a company may place, what we charge it per completed screen, and the month's invoice sheet. */
export function WorkspaceLimitsCard({ month }: { month: string }) {
  const orgs = useQuery({ queryKey: ['admin-costs', 'orgs'], queryFn: adminOrganizations });
  const [orgId, setOrgId] = useState('');
  const list = orgs.data?.organizations ?? [];
  const chosen = orgId || list[0]?.id || '';
  return (
    <section className={CARD} aria-labelledby="limits-h">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="limits-h" className="m-0 text-title text-text">
            Workspace limits and price
          </h2>
          <p className="m-0 mt-1 text-body text-text-2">
            How many calls a company can place, and what it pays for each completed screen.
          </p>
        </div>
        <Button asChild variant="secondary" size="sm">
          <a href={invoiceCsvUrl(month)} download>
            Download invoice sheet ({month})
          </a>
        </Button>
      </div>
      {orgs.isError ? (
        <ErrorState
          title="Couldn’t load workspaces"
          cause={toUserMessage(orgs.error).detail}
          onRetry={() => void orgs.refetch()}
        />
      ) : list.length === 0 ? null : (
        <div className="mt-4 grid gap-5">
          <Field label="Workspace" className="max-w-sm">
            <Select value={chosen} onChange={(e) => setOrgId(e.target.value)}>
              {list.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
          <LimitsForm key={chosen} organizationId={chosen} />
        </div>
      )}
    </section>
  );
}

function LimitsForm({ organizationId }: { organizationId: string }) {
  const queryClient = useQueryClient();
  const key = ['admin-costs', 'limits', organizationId];
  const held = useQuery({ queryKey: key, queryFn: () => getOrgLimits(organizationId).then((r) => r.limits) });
  const [edits, setEdits] = useState<Partial<LimitsDraft>>({});
  const [error, setError] = useState<{ field: keyof OrgLimits; message: string } | null>(null);
  const save = useMutation({
    mutationFn: (limits: OrgLimits) => setOrgLimits(organizationId, limits).then((r) => r.limits),
    onSuccess: (limits) => {
      queryClient.setQueryData(key, limits);
      setEdits({});
      toast.success('Limits saved');
    },
    onError: (err) => toast.error(toUserMessage(err).detail),
  });

  if (held.isError) {
    return <ErrorState title="Couldn’t load limits" cause={toUserMessage(held.error).detail} onRetry={() => void held.refetch()} />;
  }
  if (!held.data) return <p className="m-0 text-body text-text-2">Loading limits…</p>;

  const draft: LimitsDraft = { ...draftOf(held.data), ...edits };
  const dirty = Object.keys(edits).length > 0;
  const field = (name: keyof OrgLimits, label: string, hint: string) => (
    <Field label={label} hint={hint} error={error?.field === name ? error.message : null}>
      <Input
        inputMode="decimal"
        value={draft[name]}
        onChange={(e) => {
          setEdits({ ...edits, [name]: e.target.value });
          setError(null);
        }}
      />
    </Field>
  );
  return (
    <form
      className="grid gap-5 sm:grid-cols-2"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const parsed = limitsFrom(draft);
        if ('error' in parsed) setError({ field: parsed.field, message: parsed.error });
        else save.mutate(parsed.limits);
      }}
    >
      {field('callsPerDay', 'Calls a day', 'Phone calls the company can place each day.')}
      {field('maxConcurrent', 'Calls at once', 'Calls that can be on the line at the same time.')}
      {field('monthlyCap', 'Completed screens a month', 'Leave empty for no cap.')}
      {field('pricePerScreenInr', 'Price per completed screen (₹)', 'Leave empty while the company is on a free trial.')}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={!dirty} loading={save.isPending}>
          Save limits
        </Button>
      </div>
    </form>
  );
}
