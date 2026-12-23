'use client';

/**
 * A printable GST tax invoice, drawn from the invoice as it was issued (seller, buyer, SAC, place of
 * supply, CGST and SGST or IGST). "Print" saves it as a PDF too. Only the invoice prints.
 * CA to confirm: this layout and the wording of the lines.
 */

import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { day, inr } from '@/components/settings/billing-format';
import { getBillingInvoice } from '@/lib/api';
import { toUserMessage } from '@/lib/errors';

const PRINT_ONLY_THE_INVOICE = `@media print {
  body * { visibility: hidden; }
  #invoice, #invoice * { visibility: visible; }
  #invoice { position: absolute; left: 0; top: 0; width: 100%; border: 0; padding: 0; }
}`;

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const invoice = useQuery({ queryKey: ['billing-invoice', id], queryFn: () => getBillingInvoice(id) });
  if (invoice.isError) {
    return <ErrorState title="Couldn’t load this invoice" cause={toUserMessage(invoice.error).detail} onRetry={() => void invoice.refetch()} />;
  }
  if (!invoice.data) return <p className="m-0 text-text-2">Loading the invoice…</p>;
  const i = invoice.data;
  const split =
    i.split === 'cgst_sgst'
      ? [
          [`CGST at ${i.gstRatePercent / 2}%`, i.cgstInr],
          [`SGST at ${i.gstRatePercent / 2}%`, i.sgstInr],
        ]
      : [[`IGST at ${i.gstRatePercent}%`, i.igstInr]];
  return (
    <div className="space-y-4">
      <style>{PRINT_ONLY_THE_INVOICE}</style>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => window.print()}>Print or save as PDF</Button>
        <Button asChild variant="quiet">
          <a href="/settings/billing">Back to billing</a>
        </Button>
      </div>
      <article id="invoice" aria-label={`Tax invoice ${i.number}`} className="grid gap-6 rounded-card border border-border bg-canvas p-6 text-text sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="m-0 text-title">Tax invoice</h1>
            <p className="m-0 mt-1 tabular-nums">{i.number}</p>
          </div>
          <dl className="m-0 grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-right">
            <dt className="text-text-2">Date</dt>
            <dd className="m-0 tabular-nums">{day(i.issuedAt)}</dd>
            <dt className="text-text-2">Payment reference</dt>
            <dd className="m-0">{i.paymentRef}</dd>
          </dl>
        </header>

        <div className="grid gap-6 sm:grid-cols-2">
          <section aria-label="Seller">
            <h2 className="m-0 text-label font-medium text-text-2">From</h2>
            <p className="m-0 mt-1 font-medium">{i.sellerName}</p>
            <p className="m-0">GSTIN: {i.sellerGstin ?? 'pending'}</p>
            <p className="m-0">State: {i.sellerState}</p>
          </section>
          <section aria-label="Buyer">
            <h2 className="m-0 text-label font-medium text-text-2">To</h2>
            <p className="m-0 mt-1 font-medium">{i.buyerName}</p>
            <p className="m-0">GSTIN: {i.buyerGstin ?? 'not given'}</p>
            <p className="m-0">Place of supply: {i.placeOfSupply ?? 'not given'}</p>
          </section>
        </div>

        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border text-text-2">
              <th className="py-2 pr-4 font-medium">Description</th>
              <th className="py-2 pr-4 font-medium">SAC</th>
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border">
              <td className="py-2 pr-4">{i.description}</td>
              <td className="py-2 pr-4 tabular-nums">{i.sac}</td>
              <td className="py-2 text-right tabular-nums">{inr(i.taxableInr)}</td>
            </tr>
            {split.map(([label, amount]) => (
              <tr key={String(label)} className="border-b border-border">
                <td className="py-2 pr-4" colSpan={2}>
                  {label}
                </td>
                <td className="py-2 text-right tabular-nums">{inr(Number(amount))}</td>
              </tr>
            ))}
            <tr>
              <td className="py-2 pr-4 font-semibold" colSpan={2}>
                Total
              </td>
              <td className="py-2 text-right font-semibold tabular-nums">{inr(i.totalInr)}</td>
            </tr>
          </tbody>
        </table>
      </article>
    </div>
  );
}
