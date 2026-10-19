/**
 * 032 (MVP v1.27 §25 rules B4–B6; research R1, R4; contracts/gateway.md): the payment gateway seam. Card details are
 * entered only on the gateway's own page; the system sees tokens, a brand, the last four digits and an expiry. A sandbox
 * driver stands in until the owner chooses the real gateway (decision D7) — the real driver implements this interface.
 */
export type DeclineKind = 'soft' | 'hard';

export interface CardDetails {
  token: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

export interface CheckoutInput {
  paymentId: string;
  organizationId: string;
  amount: string;
  currency: 'SAR';
  description: string;
  saveCard: boolean;
  returnUrl: string;
}

export interface CardSetupInput {
  organizationId: string;
  returnUrl: string;
}

export interface ChargeInput {
  paymentId: string;
  token: string;
  amount: string;
  currency: 'SAR';
  description: string;
}

export interface ChargeResult {
  status: 'succeeded' | 'failed';
  providerPaymentId: string;
  declineCode?: string;
  declineKind?: DeclineKind;
}

export interface RetrievedPayment {
  status: 'succeeded' | 'failed' | 'pending' | 'canceled';
  kind: 'payment' | 'card_setup';
  amount: string;
  /** Our payment id (a checkout) or the organisation (a card set-up). */
  paymentId: string | null;
  organizationId: string;
  card?: CardDetails;
  declineCode?: string;
  declineKind?: DeclineKind;
}

export interface GatewayEvent {
  eventId: string;
  type: 'payment.succeeded' | 'payment.failed' | 'payment.canceled' | 'card.saved' | 'refund.succeeded';
  providerPaymentId: string;
}

export interface PaymentGateway {
  readonly name: string;
  createCheckout(input: CheckoutInput): Promise<{ sessionId: string; url: string }>;
  createCardSetup(input: CardSetupInput): Promise<{ sessionId: string; url: string }>;
  chargeToken(input: ChargeInput): Promise<ChargeResult>;
  retrievePayment(providerPaymentId: string): Promise<RetrievedPayment | null>;
  refund(input: { providerPaymentId: string; amount: string }): Promise<{ status: 'succeeded' | 'failed'; refundId: string }>;
  verifySignature(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): boolean;
  parseEvent(rawBody: Buffer): GatewayEvent;
}
