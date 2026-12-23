'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Field, Input, Select } from '@/components/ui/input';
import { adminOrganizations } from '@/lib/support-api';
import { toUserMessage } from '@/lib/errors';
import {
  cancelOrgOrder,
  correctMinutes,
  getOrgBilling,
  getOrgLedger,
  getOrgLimits,
  invoiceCsvUrl,
  markOrderPaid,
  setOrgLimits,
  settleCallAgain,
  type OrgLimits,
} from '../costs-api';
import { draftOf, limitsFrom, type LimitsDraft } from './limits-form';

const CARD = 'rounded-card border border-border bg-canvas p-5 sm:p-6';

/** Calls a company may place, its longest call, orders waiting for payment, minutes given for a billing error, and the month's usage sheet. */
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
            Workspace limits and minutes
          </h2>
          <p className="m-0 mt-1 text-body text-text-2">
            How many calls a company can place, how long each may run, and minutes it has paid for.
          </p>
        </div>
        <Button asChild variant="secondary" size="sm">
          <a href={invoiceCsvUrl(month)} download>
            Download usage sheet ({month})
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
          <TopUpForm key={`top-${chosen}`} organizationId={chosen} />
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
      {field('monthlyCap', 'Calls a month', 'Leave empty for no cap.')}
      {field('maxCallMinutes', 'Longest call (minutes)', 'Leave empty for 8 minutes.')}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={!dirty} loading={save.isPending}>
          Save limits
        </Button>
      </div>
    </form>
  );
}

/** Orders waiting for a payment made outside the app, the latest ledger rows, and a signed correction of minutes. */
function TopUpForm({ organizationId }: { organizationId: string }) {
  const billing = useQuery({ queryKey: ['admin-billing', organizationId], queryFn: () => getOrgBilling(organizationId) });
  const ledger = useQuery({ queryKey: ['admin-ledger', organizationId], queryFn: () => getOrgLedger(organizationId) });
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [gift, setGift] = useState({ minutes: '', reason: '' });
  const paid = useMutation({
    mutationFn: (orderId: string) => {
      const amount = Number((amounts[orderId] ?? '').replace(/,/g, ''));
      return markOrderPaid({ organizationId, orderId, paymentRef: (refs[orderId] ?? '').trim(), ...(amount > 0 ? { paidInr: amount } : {}) });
    },
    onSuccess: ({ invoice }) => {
      toast.success(`Marked paid. Invoice ${invoice.number}.`);
      void billing.refetch();
      void ledger.refetch();
    },
    onError: (err) => toast.error(toUserMessage(err).detail),
  });
  const cancel = useMutation({
    mutationFn: (orderId: string) => cancelOrgOrder({ organizationId, orderId }),
    onSuccess: () => {
      toast.success('Order cancelled.');
      void billing.refetch();
    },
    onError: (err) => toast.error(toUserMessage(err).detail),
  });
  const give = useMutation({
    mutationFn: () => correctMinutes({ organizationId, minutes: Number(gift.minutes), reason: gift.reason.trim() }),
    onSuccess: () => {
      toast.success(Number(gift.minutes) > 0 ? `Gave ${gift.minutes} minutes.` : `Took back ${Math.abs(Number(gift.minutes))} minutes.`);
      setGift({ minutes: '', reason: '' });
      void ledger.refetch();
    },
    onError: (err) => toast.error(toUserMessage(err).detail),
  });
  const again = useMutation({
    mutationFn: (voiceSessionId: string) => settleCallAgain({ organizationId, voiceSessionId }),
    onSuccess: ({ changed }) => {
      toast.success(changed ? 'The call was settled again and the ledger changed.' : 'Nothing changed: the call was already settled correctly.');
      void ledger.refetch();
    },
    onError: (err) => toast.error(toUserMessage(err).detail),
  });
  const orders = billing.data?.orders ?? [];
  return (
    <div className="grid gap-5 border-t border-border pt-5">
      <h3 className="m-0 text-body font-semibold text-text">Orders waiting for payment</h3>
      {orders.length === 0 ? (
        <p className="m-0 text-text-2">{billing.isLoading ? 'Loading…' : 'None.'}</p>
      ) : (
        <ul className="m-0 grid list-none gap-4 p-0">
          {orders.map((o) => (
            <li key={o.id} className="grid gap-3 rounded-card-sm border border-border p-4 sm:grid-cols-[1fr_auto] sm:items-end">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={`${o.description}: ₹${o.totalInr.toLocaleString('en-IN')} with GST`} hint="The bank or UPI reference. Each can be used once.">
                  <Input value={refs[o.id] ?? ''} onChange={(e) => setRefs({ ...refs, [o.id]: e.target.value })} />
                </Field>
                <Field label="Amount received (₹)" hint="Leave empty if it is the full amount. A different amount is refused.">
                  <Input inputMode="decimal" value={amounts[o.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [o.id]: e.target.value })} />
                </Field>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" loading={paid.isPending && paid.variables === o.id} disabled={!(refs[o.id] ?? '').trim()} onClick={() => paid.mutate(o.id)}>
                  Mark paid and issue invoice
                </Button>
                <Button type="button" variant="quiet" loading={cancel.isPending && cancel.variables === o.id} onClick={() => cancel.mutate(o.id)}>
                  Cancel order
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        className="grid gap-5 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          give.mutate();
        }}
      >
        <h3 className="m-0 text-body font-semibold text-text sm:col-span-2">Give or take back minutes</h3>
        <Field label="Minutes" hint="A minus takes minutes back, for a wrong grant.">
          <Input inputMode="numeric" value={gift.minutes} onChange={(e) => setGift({ ...gift, minutes: e.target.value })} />
        </Field>
        <Field label="Reason" hint="Kept with the minutes and in the audit log.">
          <Input value={gift.reason} onChange={(e) => setGift({ ...gift, reason: e.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" loading={give.isPending} disabled={!Number.isInteger(Number(gift.minutes)) || Number(gift.minutes) === 0 || gift.reason.trim().length < 3}>
            {Number(gift.minutes) < 0 ? 'Take back minutes' : 'Give minutes'}
          </Button>
        </div>
      </form>
      <h3 className="m-0 text-body font-semibold text-text">Latest minutes ledger</h3>
      {ledger.isError ? (
        <p className="m-0 text-text-2">Couldn’t load the ledger.</p>
      ) : (ledger.data?.rows ?? []).length === 0 ? (
        <p className="m-0 text-text-2">{ledger.isLoading ? 'Loading…' : 'No rows yet.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="text-meta text-text-2">
                <th className="py-2 pr-4 font-medium">When</th>
                <th className="py-2 pr-4 font-medium">What</th>
                <th className="py-2 pr-4 text-right font-medium">Minutes</th>
                <th className="py-2 font-medium">Note</th>
              </tr>
            </thead>
            <tbody>
              {ledger.data!.rows.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="whitespace-nowrap py-2 pr-4 text-text-2">{new Date(r.at).toLocaleString('en-IN')}</td>
                  <td className="py-2 pr-4 text-text">{r.kind}{r.source ? ` (${r.source})` : ''}</td>
                  <td className="py-2 pr-4 text-right tabular-nums text-text">{r.minutes.toLocaleString('en-IN', { maximumFractionDigits: 3 })}</td>
                  <td className="py-2 text-text-2">
                    {r.note ?? ''}
                    {r.voiceSessionId ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="quiet"
                        loading={again.isPending && again.variables === r.voiceSessionId}
                        onClick={() => again.mutate(r.voiceSessionId!)}
                      >
                        Settle this call again
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
