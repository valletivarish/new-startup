'use client';

/** Settings → Billing: choosing a membership, upgrading, and buying extra minutes. Each asks for the buyer's state. */

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, Input, Select } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { checkout, type Billing, type BillingMembership, type CheckoutInput } from '@/lib/api';
import { SettingsCard } from './sections';
import { inr } from './billing-format';
import { lastDay, minutes, months, nonRefundable, purchaseLastDay, useBillingAction } from './billing-shared';

/** The buyer's state decides whether the invoice shows CGST and SGST or IGST. */
function StateField({ states, value, onChange, gstin }: { states: string[]; value: string; onChange: (v: string) => void; gstin: boolean }) {
  return (
    <Field label="Your state" hint={gstin ? 'It must match the state in your GSTIN.' : 'It decides whether your invoice shows CGST and SGST or IGST.'}>
      <Select value={value} onChange={(e) => onChange(e.target.value)} className="max-w-xs">
        <option value="">Choose your state</option>
        {states.map((st) => (
          <option key={st} value={st}>
            {st}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function Upgrade({ m, b, onDone }: { m: BillingMembership; b: Billing; onDone: () => void }) {
  const [planId, setPlanId] = useState(m.upgrades[0]!.planId);
  const [accepted, setAccepted] = useState(false);
  const [state, setState] = useState('');
  const u = m.upgrades.find((x) => x.planId === planId) ?? m.upgrades[0]!;
  const plan = b.offer.plans.find((p) => p.id === u.planId);
  const buy = useBillingAction(checkout, 'place the order', () => 'Order placed. We’ll email you payment details; the upgrade is set once the payment arrives.');
  return (
    <form
      className="grid gap-4 rounded-card-sm border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        buy.mutate({ kind: 'upgrade', planId: u.planId, acceptTerms: true, buyerState: state }, { onSuccess: onDone });
      }}
    >
      <Segmented label="Upgrade to" options={m.upgrades.map((x) => ({ value: x.planId, label: x.plan }))} value={u.planId} onValueChange={setPlanId} />
      <p className="m-0 text-text">
        From your next 30 days you get {minutes(plan?.minutesPerCycle ?? 0)} every 30 days. You pay the difference for the{' '}
        {u.cycles} {u.cycles === 1 ? 'period' : 'periods'} left: {inr(u.taxableInr)} + GST {inr(u.gstInr)} ={' '}
        <strong className="font-semibold">{inr(u.totalInr)}</strong>.
      </p>
      <StateField states={b.offer.states} value={state} onChange={setState} gstin={false} />
      <Checkbox checked={accepted} onChange={(e) => setAccepted(e.target.checked)} label={nonRefundable(lastDay(m.endsAt))} />
      <div>
        <Button type="submit" loading={buy.isPending} disabled={!accepted || !state}>
          Upgrade to {u.plan} for {inr(u.totalInr)}
        </Button>
      </div>
    </form>
  );
}

export function Buy({ b }: { b: Billing }) {
  const renewing = b.membership;
  const plans = b.offer.plans;
  const [planId, setPlanId] = useState(renewing?.planId && plans.some((p) => p.id === renewing.planId) ? renewing.planId : (plans[1] ?? plans[0])!.id);
  const [term, setTerm] = useState(b.offer.terms.at(-1)!.months);
  const [gstin, setGstin] = useState('');
  const [state, setState] = useState('');
  const [accepted, setAccepted] = useState(false);
  const buy = useBillingAction(checkout, 'place the order', () => 'Order placed. We’ll email you payment details; your membership starts once the payment arrives.');
  const price = b.offer.prices.find((p) => p.planId === planId && p.months === term)!;
  const t = b.offer.terms.find((x) => x.months === term)!;
  const plan = plans.find((p) => p.id === planId)!;
  const endsOn = purchaseLastDay(Date.now(), term, b.offer.cycleDays, renewing ? renewing.endsAt : null);
  return (
    <SettingsCard
      title={renewing ? 'Renew your membership' : 'Choose a membership'}
      description={`Pick a plan and how many months to buy. You pay once, up front, plus ${b.offer.gstPercent}% GST, and get a GST tax invoice.`}
    >
      <div id="buy" className="grid gap-4">
        <fieldset className="m-0 grid gap-3 border-0 p-0 sm:grid-cols-3">
          <legend className="mb-2 text-meta text-text-2">Plan</legend>
          {plans.map((p) => (
            <label
              key={p.id}
              className="flex cursor-pointer flex-col gap-1 rounded-card-sm border border-border px-4 py-3 has-[:checked]:border-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2"
            >
              <input type="radio" name="plan" value={p.id} checked={planId === p.id} onChange={() => setPlanId(p.id)} className="sr-only" />
              <span className="font-medium text-text">{p.label}</span>
              <span className="text-meta text-text-2">{minutes(p.minutesPerCycle)} every {b.offer.cycleDays} days</span>
              <span className="tabular-nums text-text">{inr(p.monthlyInr)} a month</span>
            </label>
          ))}
        </fieldset>
        <Segmented
          label="How many months"
          options={b.offer.terms.map((x) => ({ value: String(x.months), label: months(x.months) }))}
          value={String(term)}
          onValueChange={(v) => setTerm(Number(v))}
        />
        <p className="m-0 text-meta text-text-2">
          {t.discountPercent ? `${t.discountPercent}% off. ` : ''}
          {t.pauseDays ? `Includes ${t.pauseDays} pause days.` : 'One month has no pause days.'} {inr(price.perMinuteInr)} a minute.
        </p>
        <p className="m-0 text-text">
          {plan.label} for {months(term)}: {inr(price.taxableInr)} + GST {inr(price.gstInr)} ={' '}
          <strong className="font-semibold">{inr(price.totalInr)}</strong>
          {renewing ? `, starting the day after ${lastDay(renewing.endsAt)}` : ''}.
        </p>
        <Field label="Your GSTIN (optional)" hint="Printed on the invoice so you can claim the GST back.">
          <Input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} maxLength={15} className="max-w-xs" />
        </Field>
        <StateField states={b.offer.states} value={state} onChange={setState} gstin={Boolean(gstin.trim())} />
        <Checkbox checked={accepted} onChange={(e) => setAccepted(e.target.checked)} label={nonRefundable(endsOn)} />
        <div>
          <Button
            loading={buy.isPending}
            disabled={!accepted || (!state && !gstin.trim())}
            onClick={() =>
              buy.mutate({
                kind: 'membership',
                planId,
                months: term,
                acceptTerms: true,
                ...(state ? { buyerState: state } : {}),
                ...(gstin.trim() ? { buyerGstin: gstin.trim() } : {}),
              } as CheckoutInput)
            }
          >
            Buy {plan.label} for {inr(price.totalInr)}
          </Button>
        </div>
      </div>
    </SettingsCard>
  );
}

export function Extra({ b, m }: { b: Billing; m: BillingMembership }) {
  const extra = b.offer.extra!;
  const least = Math.ceil(extra.minInr / extra.perMinuteInr);
  const [count, setCount] = useState(String(least));
  const [accepted, setAccepted] = useState(false);
  const [state, setState] = useState('');
  const n = Number(count);
  const valid = Number.isInteger(n) && n >= least;
  const total = Math.round(n * extra.perMinuteInr * (1 + b.offer.gstPercent / 100) * 100) / 100;
  const buy = useBillingAction(checkout, 'place the order', () => 'Order placed. We’ll email you payment details; the minutes are added once the payment arrives.');
  return (
    <SettingsCard
      title="Extra minutes"
      description={`If your plan’s minutes run out: ${inr(extra.perMinuteInr)} a minute plus GST, from ${inr(extra.minInr)} (${least} minutes). They end with your current 30 days, on ${lastDay(m.cycleEndsAt)}.`}
    >
      <Field label="Minutes" error={count && !valid ? `At least ${least} minutes.` : undefined} announce={false}>
        <Input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} className="max-w-xs" />
      </Field>
      <StateField states={b.offer.states} value={state} onChange={setState} gstin={false} />
      <Checkbox
        checked={accepted}
        onChange={(e) => setAccepted(e.target.checked)}
        label={`Non-refundable. Extra minutes end on ${lastDay(m.cycleEndsAt)}.`}
      />
      <div>
        <Button variant="outline" loading={buy.isPending} disabled={!accepted || !valid || !state} onClick={() => buy.mutate({ kind: 'extra', minutes: n, acceptTerms: true, buyerState: state })}>
          {valid ? `Buy ${n.toLocaleString('en-IN')} minutes for ${inr(total)}` : 'Buy minutes'}
        </Button>
      </div>
    </SettingsCard>
  );
}
