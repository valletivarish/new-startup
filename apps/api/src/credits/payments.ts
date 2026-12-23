/**
 * PaymentProvider: how an order gets paid, behind one interface, registered like the phone providers.
 *
 * Today there is only `manual`: the order waits, we email payment details, and a platform admin marks
 * it paid (POST /admin/credits/orders/:id/paid). A gateway (UPI, cards) is a second provider: its
 * createCheckout returns a redirect, its verifyWebhook turns the gateway's callback into a
 * PaymentEvent, and the webhook route calls CreditsService.fulfil with it, exactly as the admin does.
 */

export interface CheckoutOrder {
  id: string;
  organizationId: string;
  description: string;
  totalPaise: number;
}

export interface Checkout {
  provider: PaymentProviderId;
  /** Where to send the buyer to pay; none for manual payment. */
  redirectUrl: string | null;
}

export interface PaymentEvent {
  orderId: string;
  paymentRef: string;
  paidPaise: number;
}

export type PaymentProviderId = 'manual';

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  createCheckout(order: CheckoutOrder): Promise<Checkout>;
  /** A verified payment from the provider's callback, or null when it is not one (or not genuine). */
  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: string): Promise<PaymentEvent | null>;
  /** Unused: memberships are non-refundable, and billing errors are settled in minutes. */
  refund(paymentRef: string, paise: number): Promise<void>;
}

export const manualProvider: PaymentProvider = {
  id: 'manual',
  async createCheckout() {
    return { provider: 'manual', redirectUrl: null };
  },
  async verifyWebhook() {
    return null;
  },
  async refund() {
    throw new Error('Manual payments are refunded outside the app.');
  },
};

export const PAYMENT_PROVIDERS: Record<PaymentProviderId, PaymentProvider> = { manual: manualProvider };
