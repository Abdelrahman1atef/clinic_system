import { env } from '../../config/env';
import { AppError } from '../errors';
import { timedCall } from '../log/outbound';
import { GATEWAY_TIMEOUT_MS, type PaymentGateway } from './gateway';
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
  findByReference: async () => null,
  refund: async () => unavailable(),
  verifySignature: () => false,
  parseEvent: () => unavailable(),
};

/**
 * Audit FIN-10: a call that has not answered within `GATEWAY_TIMEOUT_MS` is abandoned (the driver's request may still finish - every money call carries an
 * idempotency key) and surfaces as an error, which every caller already reads as "outcome unknown": the payment stays pending and is resumed, never repeated.
 */
export const bounded = <T>(operation: string, run: () => Promise<T>, ms: number = GATEWAY_TIMEOUT_MS): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Payment gateway ${operation} timed out after ${ms} ms`)), ms);
    run().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });

const call = <T>(operation: string, run: () => Promise<T>): Promise<T> => timedCall('payment_gateway', operation, () => bounded(operation, run));

const timed = (driver: PaymentGateway): PaymentGateway => ({
  name: driver.name,
  createCheckout: (input) => call('create_checkout', () => driver.createCheckout(input)),
  createCardSetup: (input) => call('create_card_setup', () => driver.createCardSetup(input)),
  chargeToken: (input) => call('charge_token', () => driver.chargeToken(input)),
  retrievePayment: (id) => call('retrieve_payment', () => driver.retrievePayment(id)),
  findByReference: (paymentId) => call('find_by_reference', () => driver.findByReference(paymentId)),
  refund: (input) => call('refund', () => driver.refund(input)),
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
