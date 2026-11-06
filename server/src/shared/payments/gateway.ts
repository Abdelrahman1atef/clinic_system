/**
 * 032 (MVP v1.27 §25 rules B4–B6; research R1, R4; contracts/gateway.md): the payment gateway seam. Card details are
 * entered only on the gateway's own page; the system sees tokens, a brand, the last four digits and an expiry. A sandbox
 * driver stands in until the owner chooses the real gateway (decision D7) — the real driver implements this interface.
 */
export type DeclineKind = 'soft' | 'hard';

/**
 * Audit FIN-10 (C5-10), the contract a real driver follows - written before the driver, as the finding asks:
 *  - CURRENCY: an ISO code on every checkout and charge (`SAR` today; the type no longer pins it).
 *  - 3-D SECURE: an off-session charge the card issuer wants authenticated is NOT a success and NOT a hard decline: the driver answers
 *    `{ status: 'failed', declineKind: 'soft', declineCode: AUTHENTICATION_REQUIRED, actionUrl? }`. The renewal then takes the failed-payment path
 *    (retries, notices) and the Owner authenticates by paying the open invoice on the hosted page.
 *  - LOOKUP BY OUR ID: `findByReference(paymentId)` finds a payment the gateway took although its answer never arrived (a time-out), so the
 *    runbook's sweep of pending payments needs no provider id.
 *  - ASYNC REFUNDS: a refund may answer `pending`; the callers treat anything but `succeeded` as not refunded (fail closed) until the driver's
 *    `refund.succeeded` / `refund.failed` events are wired.
 *  - EVENTS: `refund.failed` and `dispute.opened` are confirm-and-record events; they never settle a payment.
 *  - TIME-OUTS: every call is bounded by `GATEWAY_TIMEOUT_MS` by the factory (`index.ts`), so a hung gateway can never hold the clinic billing lock.
 * `verifySignature` replay tolerance (a signed timestamp) is provider-specific and belongs to the driver.
 */
export const AUTHENTICATION_REQUIRED = 'authentication_required';
export const GATEWAY_TIMEOUT_MS = 15_000;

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
  /** ISO 4217 code (FIN-10); only SAR is billed today. */
  currency: string;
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
  currency: string;
  description: string;
  /**
   * Audit 2026-10-19 (AUD-11): the same key twice is one charge — the gateway answers the first result again (a retry after a
   * time-out never charges twice). The caller uses its own payment id.
   */
  idempotencyKey?: string;
}

export interface RefundInput {
  providerPaymentId: string;
  amount: string;
  /** Audit 2026-10-19 (AUD-11/16): the same key twice is one refund. */
  idempotencyKey?: string;
}

export interface ChargeResult {
  status: 'succeeded' | 'failed';
  providerPaymentId: string;
  declineCode?: string;
  declineKind?: DeclineKind;
  /** FIN-10: with `authentication_required`, where the cardholder can authenticate, when the gateway gives one. */
  actionUrl?: string;
}

export interface RefundResult {
  status: 'succeeded' | 'pending' | 'failed';
  refundId: string;
}

export interface RetrievedPayment {
  status: 'succeeded' | 'failed' | 'pending' | 'canceled';
  kind: 'payment' | 'card_setup';
  amount: string;
  /** Audit FIN-09: the currency the gateway took the money in, when it says (compared with ours; absent = not checked). */
  currency?: string;
  /** Our payment id (a checkout) or the organisation (a card set-up). */
  paymentId: string | null;
  organizationId: string;
  card?: CardDetails;
  declineCode?: string;
  declineKind?: DeclineKind;
}

export interface GatewayEvent {
  eventId: string;
  type: 'payment.succeeded' | 'payment.failed' | 'payment.canceled' | 'card.saved' | 'refund.succeeded' | 'refund.failed' | 'dispute.opened';
  providerPaymentId: string;
}

export interface PaymentGateway {
  readonly name: string;
  createCheckout(input: CheckoutInput): Promise<{ sessionId: string; url: string }>;
  createCardSetup(input: CardSetupInput): Promise<{ sessionId: string; url: string }>;
  chargeToken(input: ChargeInput): Promise<ChargeResult>;
  retrievePayment(providerPaymentId: string): Promise<RetrievedPayment | null>;
  /** FIN-10: the payment this system started under its own payment id, or null when the gateway never saw it. */
  findByReference(paymentId: string): Promise<RetrievedPayment | null>;
  refund(input: RefundInput): Promise<RefundResult>;
  verifySignature(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): boolean;
  parseEvent(rawBody: Buffer): GatewayEvent;
}
