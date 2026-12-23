/**
 * InvoiceIssuer: a tax invoice for every paid order. One implementation today, the Indian GST
 * invoice; the number series, our GSTIN and state, and the SAC code are configuration.
 *
 * CA to confirm: SAC code, the invoice number format (GST allows 16 characters: letters, digits, - and
 * /, unique within a financial year), and the CGST + SGST / IGST split by the buyer's state.
 */

import { sql } from '@platform/db';

import type { Tx } from './ledger.js';

export interface InvoiceConfig {
  series: string;
  sellerName: string;
  sellerGstin: string;
  sellerState: string;
  sac: string;
}

export interface Invoice {
  id: string;
  number: string;
  issuedAt: string;
  description: string;
  minutes: number | null;
  taxableInr: number;
  gstInr: number;
  totalInr: number;
  gstRatePercent: number;
  /** CGST + SGST when the buyer is in the seller's state, IGST otherwise (and when unknown). */
  split: 'cgst_sgst' | 'igst';
  /** The split of gstInr: the half-and-half CGST and SGST, or all of it as IGST. The others are 0. */
  cgstInr: number;
  sgstInr: number;
  igstInr: number;
  sellerName: string;
  sellerGstin: string | null;
  sellerState: string;
  /** Where the service is supplied: the buyer's state. */
  placeOfSupply: string | null;
  buyerName: string;
  buyerGstin: string | null;
  buyerState: string | null;
  sac: string;
  paymentRef: string;
}

export interface InvoiceInput {
  organizationId: string;
  orderId: string;
  description: string;
  minutes: number | null;
  taxablePaise: number;
  gstPaise: number;
  totalPaise: number;
  gstRateBp: number;
  buyerName: string;
  buyerGstin: string | null;
  buyerState: string | null;
  paymentRef: string;
  at: Date;
}

export interface InvoiceIssuer {
  issue(tx: Tx, input: InvoiceInput): Promise<Invoice>;
  list(tx: Tx, organizationId: string): Promise<Invoice[]>;
  get(tx: Tx, organizationId: string, id: string): Promise<Invoice | null>;
}

/** Indian financial year of `t` (April to March, India time), as "2026-27". */
export function financialYear(t: Date): string {
  const ist = new Date(t.getTime() + 330 * 60_000);
  const y = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}

export const invoiceNumber = (series: string, fy: string, n: number) => `${series}/${fy}/${String(n).padStart(4, '0')}`;

const COLUMNS = sql`id, number, issued_at::text, description, minutes, taxable_paise::text, gst_paise::text, total_paise::text, gst_rate_bp,
  seller_name, seller_gstin, seller_state, buyer_name, buyer_gstin, buyer_state, sac, payment_ref`;

const inr = (paise: unknown) => Math.round(Number(paise)) / 100;

function toInvoice(r: Record<string, unknown>): Invoice {
  const buyerState = (r['buyer_state'] as string | null) ?? null;
  const split = buyerState && buyerState.toLowerCase() === String(r['seller_state']).toLowerCase() ? 'cgst_sgst' : 'igst';
  // The odd paisa of an odd GST amount goes to SGST, so the two always add up to the tax.
  const gst = Math.round(Number(r['gst_paise']));
  const cgst = split === 'cgst_sgst' ? Math.floor(gst / 2) : 0;
  return {
    id: String(r['id']),
    number: String(r['number']),
    issuedAt: String(r['issued_at']),
    description: String(r['description']),
    minutes: r['minutes'] === null ? null : Number(r['minutes']),
    taxableInr: inr(r['taxable_paise']),
    gstInr: inr(r['gst_paise']),
    totalInr: inr(r['total_paise']),
    gstRatePercent: Number(r['gst_rate_bp']) / 100,
    split,
    cgstInr: cgst / 100,
    sgstInr: split === 'cgst_sgst' ? (gst - cgst) / 100 : 0,
    igstInr: split === 'igst' ? gst / 100 : 0,
    sellerName: String(r['seller_name']),
    sellerGstin: (r['seller_gstin'] as string | null) ?? null,
    sellerState: String(r['seller_state']),
    placeOfSupply: buyerState,
    buyerName: String(r['buyer_name']),
    buyerGstin: (r['buyer_gstin'] as string | null) ?? null,
    buyerState,
    sac: String(r['sac']),
    paymentRef: String(r['payment_ref']),
  };
}

export function createGstInvoiceIssuer(config: InvoiceConfig): InvoiceIssuer {
  return {
    async issue(tx, i) {
      const fy = financialYear(i.at);
      // Numbers run without gaps within a financial year: the counter row stays locked until commit.
      const counter = await tx.execute<{ last_number: number }>(sql`
        insert into invoice_counters (financial_year, last_number) values (${fy}, 1)
        on conflict (financial_year) do update set last_number = invoice_counters.last_number + 1
        returning last_number
      `);
      const rows = await tx.execute<Record<string, unknown>>(sql`
        insert into credit_invoices (
          organization_id, number, order_id, description, minutes, taxable_paise, gst_paise, total_paise, gst_rate_bp, sac,
          seller_name, seller_gstin, seller_state, buyer_name, buyer_gstin, buyer_state, payment_ref, issued_at
        ) values (
          ${i.organizationId}, ${invoiceNumber(config.series, fy, counter[0]!.last_number)}, ${i.orderId}, ${i.description},
          ${i.minutes}, ${i.taxablePaise}, ${i.gstPaise}, ${i.totalPaise}, ${i.gstRateBp}, ${config.sac},
          ${config.sellerName}, ${config.sellerGstin || null}, ${config.sellerState},
          ${i.buyerName}, ${i.buyerGstin}, ${i.buyerState}, ${i.paymentRef}, ${i.at.toISOString()}::timestamptz
        ) returning ${COLUMNS}
      `);
      return toInvoice(rows[0]!);
    },
    async list(tx, organizationId) {
      const rows = await tx.execute<Record<string, unknown>>(sql`
        select ${COLUMNS} from credit_invoices where organization_id = ${organizationId} order by issued_at desc
      `);
      return rows.map(toInvoice);
    },
    async get(tx, organizationId, id) {
      const rows = await tx.execute<Record<string, unknown>>(sql`
        select ${COLUMNS} from credit_invoices where id = ${id} and organization_id = ${organizationId}
      `);
      return rows[0] ? toInvoice(rows[0]) : null;
    },
  };
}
