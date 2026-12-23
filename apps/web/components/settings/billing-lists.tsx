import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cancelBillingOrder, type Billing } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { day, freeLabel, inr, length } from './billing-format';
import { SettingsCard } from './sections';

export function Orders({ b }: { b: Billing }) {
  const queryClient = useQueryClient();
  const cancel = useMutation({
    mutationFn: cancelBillingOrder,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['billing'] });
      toast.success('Order cancelled.');
    },
    onError: (e) => toast.error(messageText(toUserMessage(e, 'cancel the order'))),
  });
  return (
    <SettingsCard title="Waiting for payment" description="We email you the payment details. Each order starts once its payment arrives.">
      <ul className="m-0 grid list-none gap-3 p-0">
        {b.orders.map((o) => (
          <li key={o.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-card-sm border border-border px-4 py-3">
            <span className="text-text">{o.description}</span>
            <span className="flex items-center gap-3">
              <span className="tabular-nums text-text">{inr(o.totalInr)} with GST</span>
              <Button variant="quiet" loading={cancel.isPending && cancel.variables === o.id} onClick={() => cancel.mutate(o.id)}>
                Cancel order
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </SettingsCard>
  );
}

export function Calls({ b }: { b: Billing }) {
  return (
    <SettingsCard title="Recent calls" description="Your last 20 phone calls and the minutes each one used.">
      {b.calls.length === 0 ? (
        <p className="m-0 text-text-2">No phone calls yet. Practice calls in your browser aren’t listed here. After the first 10 free minutes they use your minutes.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="text-meta text-text-2">
                <th className="py-2 pr-4 font-medium">Date</th>
                <th className="py-2 pr-4 font-medium">Call</th>
                <th className="py-2 pr-4 text-right font-medium">Length</th>
                <th className="py-2 text-right font-medium">Minutes used</th>
              </tr>
            </thead>
            <tbody>
              {b.calls.map((c) => (
                <tr key={c.voiceSessionId} className="border-t border-border">
                  <td className="whitespace-nowrap py-2 pr-4 text-text-2">{day(c.at)}</td>
                  <td className="py-2 pr-4 text-text">{c.kind === 'reception' ? 'Reception call' : c.kind === 'other' ? 'Call' : (c.job ?? 'Screening')}</td>
                  <td className="py-2 pr-4 text-right tabular-nums text-text-2">{length(c.seconds)}</td>
                  <td className="py-2 text-right tabular-nums text-text">{freeLabel(c.free) ?? c.minutesUsed.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsCard>
  );
}

export function Invoices({ b }: { b: Billing }) {
  return (
    <SettingsCard title="Invoices" description="A GST tax invoice for every payment.">
      {b.invoices.length === 0 ? (
        <p className="m-0 text-text-2">No invoices yet. You’ll get one for every payment.</p>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0">
          {b.invoices.map((i) => (
            <li key={i.id} className="rounded-card-sm border border-border px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-medium text-text">{i.number}</span>
                <span className="text-meta text-text-2">{day(i.issuedAt)}</span>
              </div>
              <p className="m-0 mt-1 text-meta tabular-nums text-text-2">
                {i.description} · {inr(i.taxableInr)} + {i.split === 'igst' ? 'IGST' : 'CGST and SGST'} {inr(i.gstInr)} ={' '}
                <span className="text-text">{inr(i.totalInr)}</span>
              </p>
              <p className="m-0 mt-1">
                <a className="text-meta" href={`/settings/billing/invoices/${i.id}`}>
                  Open to print or save as PDF
                </a>
              </p>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
