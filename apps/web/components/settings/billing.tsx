'use client';

/**
 * Settings → Billing. The membership (plan, term, dates, minutes left until the next 30 days start,
 * pause days), what minutes are left and where they came from, buying or renewing a membership,
 * extra minutes, upgrading, pausing, cancelling, the minutes each recent call used, and invoices.
 * Paying happens outside the app for now: an order waits until the payment arrives. Until memberships
 * are on sale (the seller's GSTIN is set) the page shows minutes left and how to ask us to start one.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { ErrorState } from '@/components/ui/error-state';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import {
  cancelMembership,
  getBilling,
  pauseMembership,
  resumeMembership,
  undoCancelMembership,
  type Billing,
  type BillingMembership,
} from '@/lib/api';
import { toUserMessage } from '@/lib/errors';
import { SettingsCard } from './sections';
import { day, freeLabel } from './billing-format';
import { Buy, Extra, Upgrade } from './billing-buy';
import { CallLimits } from './call-limits';
import { Calls, Invoices, Orders } from './billing-lists';
import { DAY, istDate, lastDay, minutes, months, nonRefundable, purchaseLastDay, useBillingAction } from './billing-shared';

export { freeLabel, istDate, lastDay, nonRefundable, purchaseLastDay };

const SOURCE_LABEL: Record<Billing['sources'][number]['source'], string> = {
  cycle: 'From your plan',
  extra: 'Extra minutes',
  trial: 'Free trial minutes',
  goodwill: 'Minutes from us',
};

export function BillingSection() {
  const billing = useQuery({ queryKey: ['billing'], queryFn: getBilling });
  const [open, setOpen] = useState<'renew' | 'extra' | null>(null);
  if (billing.isError) {
    return <ErrorState title="Couldn’t load billing" cause={toUserMessage(billing.error).detail} onRetry={() => void billing.refetch()} />;
  }
  if (!billing.data) return <p className="m-0 text-text-2">Loading billing…</p>;
  const b = billing.data;
  if (!b.selling.open) {
    return (
      <div className="space-y-4">
        <MinutesLeft b={b} />
        <SettingsCard title="Start your membership" description="Memberships aren’t on sale in the app yet.">
          <p className="m-0 text-text">
            Write to us and we’ll set up your membership by hand. Your free minutes keep working in the meantime.
          </p>
          <div>
            <Button asChild>
              <a href={`mailto:${b.selling.contactEmail}?subject=${encodeURIComponent('Start my HRVoice membership')}`}>
                Ask us to start your membership
              </a>
            </Button>
          </div>
        </SettingsCard>
        <CallLimits />
        <Calls b={b} />
        <Invoices b={b} />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {b.membership ? <Membership b={b} m={b.membership} open={open} onOpen={(o) => setOpen(open === o ? null : o)} /> : null}
      <MinutesLeft b={b} />
      {b.orders.length ? <Orders b={b} /> : null}
      {/* With a membership, buying again opens from its buttons; without one, choosing a plan is the page. */}
      {!b.membership || (open === 'renew' && !b.membership.renewal) ? <Buy b={b} /> : null}
      {b.membership && b.offer.extra && open === 'extra' ? <Extra b={b} m={b.membership} /> : null}
      <CallLimits />
      <Calls b={b} />
      <Invoices b={b} />
    </div>
  );
}

function Membership({ b, m, open, onOpen }: { b: Billing; m: BillingMembership; open: 'renew' | 'extra' | null; onOpen: (o: 'renew' | 'extra') => void }) {
  const [panel, setPanel] = useState<'pause' | 'upgrade' | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const resume = useBillingAction(resumeMembership, 'resume your membership', () => 'Resumed. Calls that were waiting go out now.');
  const cancel = useBillingAction(cancelMembership, 'cancel your membership', () => `Cancelled. Your membership keeps working until ${lastDay(m.endsAt)}.`);
  const undo = useBillingAction(undoCancelMembership, 'undo the cancellation', () => 'Your membership will continue.');
  const lastCycle = m.cycle >= m.cycles;
  return (
    <SettingsCard
      title={`${m.plan} membership`}
      description={`${minutes(m.minutesPerCycle)} every ${b.offer.cycleDays} days, bought for ${months(m.termMonths)}. Unused minutes end when the next ${b.offer.cycleDays} days start.`}
    >
      {m.pause?.active ? (
        <Alert kind="warning" title={`Paused until ${lastDay(m.pause.endsAt)}`}>
          No calls go out and incoming calls aren’t answered. Your minutes wait for you, and your end date has moved back by the paused days.
        </Alert>
      ) : m.pause ? (
        <Alert kind="info" title={`Pause set from ${day(m.pause.startsAt)} to ${lastDay(m.pause.endsAt)}`}>
          It starts at midnight tonight. Turn call forwarding off before then: HRVoice won’t answer incoming calls during the pause.
        </Alert>
      ) : null}
      {m.cancelled ? (
        <Alert kind="info" title={`Ends on ${lastDay(m.endsAt)}`}>
          You cancelled this membership. It keeps working until then and won’t renew.
        </Alert>
      ) : null}
      <dl className="m-0 grid gap-3 sm:grid-cols-2">
        <Stat label="Minutes left until the next 30 days" value={`${minutes(m.cycleMinutesLeft)}`} />
        <Stat
          label={lastCycle ? 'Last 30 days of your membership' : `Next ${m.minutesPerCycle.toLocaleString('en-IN')} minutes`}
          value={lastCycle ? `Until ${lastDay(m.cycleEndsAt)}` : `On ${day(m.cycleEndsAt)}`}
        />
        <Stat label="Membership" value={`${day(m.startsAt)} to ${lastDay(m.endsAt)}`} note={`Period ${m.cycle} of ${m.cycles}`} />
        <Stat label="Pause days left" value={`${m.pauseDaysLeft} of ${m.pauseDaysAllowed}`} />
      </dl>
      {m.nextPlan ? <p className="m-0 text-text">Moves to {m.nextPlan} when the next 30 days start.</p> : null}
      {m.renewal ? (
        <p className="m-0 text-text">
          Renewed: {m.renewal.plan} for {months(m.renewal.termMonths)} starts the day after {lastDay(m.endsAt)}.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {m.pause ? (
          <Button variant="outline" loading={resume.isPending} onClick={() => resume.mutate(undefined)}>
            {m.pause.active ? 'Resume now' : 'Cancel the pause'}
          </Button>
        ) : m.pauseDaysLeft > 0 ? (
          <Button variant="outline" onClick={() => setPanel(panel === 'pause' ? null : 'pause')} aria-expanded={panel === 'pause'}>
            Pause from tonight
          </Button>
        ) : null}
        {!m.renewal ? (
          <Button variant="outline" onClick={() => onOpen('renew')} aria-expanded={open === 'renew'}>
            Renew
          </Button>
        ) : null}
        {b.offer.extra ? (
          <Button variant="outline" onClick={() => onOpen('extra')} aria-expanded={open === 'extra'}>
            Buy extra minutes
          </Button>
        ) : null}
        {m.upgrades.length ? (
          <Button variant="outline" onClick={() => setPanel(panel === 'upgrade' ? null : 'upgrade')} aria-expanded={panel === 'upgrade'}>
            Upgrade
          </Button>
        ) : null}
        {m.cancelled ? (
          <Button variant="quiet" loading={undo.isPending} onClick={() => undo.mutate(undefined)}>
            Keep my membership
          </Button>
        ) : (
          <Button variant="quiet" onClick={() => setConfirmCancel(true)}>
            Cancel membership
          </Button>
        )}
      </div>
      {panel === 'pause' ? <Pause m={m} onDone={() => setPanel(null)} /> : null}
      {panel === 'upgrade' ? <Upgrade m={m} b={b} onDone={() => setPanel(null)} /> : null}
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel your membership?"
        body={`Nothing is refunded. Your membership keeps working until ${lastDay(m.endsAt)}, with its minutes and pause days, and then it ends. You can undo this until then.`}
        confirmLabel="Cancel membership"
        cancelLabel="Keep membership"
        tone="danger"
        busy={cancel.isPending}
        onConfirm={() => cancel.mutate(undefined, { onSuccess: () => setConfirmCancel(false) })}
      />
    </SettingsCard>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-card-sm border border-border bg-subtle px-4 py-3">
      <dt className="text-meta text-text-2">{label}</dt>
      <dd className="m-0 mt-1 text-text">
        {value}
        {note ? <span className="block text-meta text-text-2">{note}</span> : null}
      </dd>
    </div>
  );
}

function Pause({ m, onDone }: { m: BillingMembership; onDone: () => void }) {
  const now = Date.now();
  const first = istDate(now, 1);
  const last = istDate(now, m.pauseDaysLeft);
  const [until, setUntil] = useState(first);
  const pause = useBillingAction(pauseMembership, 'pause your membership', (d) => `Paused from midnight tonight until the end of ${day(`${d}T12:00:00+05:30`)}.`);
  const days = Math.round((Date.parse(until) - Date.parse(first)) / DAY) + 1;
  return (
    <form
      className="grid gap-4 rounded-card-sm border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        pause.mutate(until, { onSuccess: onDone });
      }}
    >
      <p className="m-0 text-text">
        A pause starts at midnight tonight and ends at the end of the day you pick. Your membership and your current 30 days
        move back by the days you pause, and the minutes you have left wait for you. You can end a pause early; only whole
        days count.
      </p>
      <Alert kind="warning" title="Turn call forwarding off before the pause starts">
        While paused, no calls go out (calls you start wait until you resume) and HRVoice won’t answer incoming or forwarded
        calls. Callers hear that the line isn’t taking calls.
      </Alert>
      <Field label="Last day of the pause" hint={`Up to ${m.pauseDaysLeft} ${m.pauseDaysLeft === 1 ? 'day' : 'days'}.`}>
        <Input type="date" min={first} max={last} value={until} onChange={(e) => setUntil(e.target.value)} className="max-w-xs" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pause.isPending} disabled={!until || until < first || until > last}>
          Pause for {days} {days === 1 ? 'day' : 'days'}
        </Button>
        <Button type="button" variant="quiet" onClick={onDone}>
          Don’t pause
        </Button>
      </div>
    </form>
  );
}

function MinutesLeft({ b }: { b: Billing }) {
  return (
    <SettingsCard
      title="Minutes left"
      description="From your plan, your free trial and any extra minutes you bought."
    >
      <p className="m-0 text-[2.25rem] font-semibold leading-none tabular-nums text-text">{minutes(b.minutesLeft)}</p>
      {b.minutesLeft <= 0 && !b.paused ? (
        <p className="m-0 text-text">New calls wait until you add minutes. A call already on the line always finishes.</p>
      ) : null}
      {b.sources.length ? (
        <dl className="m-0 grid gap-3 sm:grid-cols-2">
          {b.sources.map((s) => (
            <Stat key={s.source} label={SOURCE_LABEL[s.source]} value={minutes(s.minutes)} note={s.validUntil ? `Until ${lastDay(s.validUntil)}` : undefined} />
          ))}
        </dl>
      ) : null}
      <details className="text-meta text-text-2">
        <summary className="cursor-pointer font-medium text-text">How minutes are counted</summary>
        <p className="m-0 mt-2">
        Calls are charged by the second from when someone answers. Unanswered calls, voicemail and calls of 10 seconds or less are free.
        Free trial minutes are used first.
        {b.heldMinutes > 0 ? ` ${minutes(b.heldMinutes)} are set aside for calls on the line now.` : ''} Test calls in your
        browser are free for your first 10 minutes; {minutes(b.freeTestMinutesLeft)} left. Each hiring call stops at{' '}
        {minutes(b.maxCallMinutes)}.
        </p>
      </details>
    </SettingsCard>
  );
}
