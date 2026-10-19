import { env } from '../../config/env';
import { AppError } from '../errors';
import { timedCall } from '../log/outbound';
import type { PaymentGateway } from './gateway';
import { sandboxGateway } from './sandbox';

/**
 * 032 (research R1, R4): the configured gateway (`PAYMENT_GATEWAY`), every outside call timed and logged once
 * (`outbound.call`, target `payment_gateway`). `none` answers 503 `errors.payments_unavailable` to anything that needs it.
 */
const unavailable = (): never => {
  throw new AppError(503, 'errors.payments_unavailable');
};

const noneGateway: PaymentGateway = {
  name: 'none',
  createCheckout: async () => unavailable(),
  createCardSetup: async () => unavailable(),
  chargeToken: async () => unavailable(),
  retrievePayment: async () => null,
  refund: async () => unavailable(),
  verifySignature: () => false,
  parseEvent: () => unavailable(),
};

const timed = (driver: PaymentGateway): PaymentGateway => ({
  name: driver.name,
  createCheckout: (input) => timedCall('payment_gateway', 'create_checkout', () => driver.createCheckout(input)),
  createCardSetup: (input) => timedCall('payment_gateway', 'create_card_setup', () => driver.createCardSetup(input)),
  chargeToken: (input) => timedCall('payment_gateway', 'charge_token', () => driver.chargeToken(input)),
  retrievePayment: (id) => timedCall('payment_gateway', 'retrieve_payment', () => driver.retrievePayment(id)),
  refund: (input) => timedCall('payment_gateway', 'refund', () => driver.refund(input)),
  verifySignature: (raw, headers) => driver.verifySignature(raw, headers),
  parseEvent: (raw) => driver.parseEvent(raw),
});

let override: PaymentGateway | null = null;

/** Test seam: replace the gateway (a fake) or restore the configured one with `undefined`. */
export const setPaymentGateway = (gateway: PaymentGateway | undefined) => {
  override = gateway ?? null;
};

export const paymentGateway = (): PaymentGateway => override ?? timed(env.PAYMENT_GATEWAY === 'sandbox' ? sandboxGateway : noneGateway);

/** The gateway a callback names (`/webhooks/payments/:provider`), or null for an unknown one. */
export const gatewayNamed = (provider: string): PaymentGateway | null => {
  const gateway = paymentGateway();
  return gateway.name === provider && gateway.name !== 'none' ? gateway : null;
};

export type { PaymentGateway } from './gateway';
