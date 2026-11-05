import { bounded } from '../../src/shared/payments';
import { GATEWAY_TIMEOUT_MS } from '../../src/shared/payments/gateway';

/**
 * Audit FIN-10 (C5-10): every gateway call is bounded, so a hung gateway can never hold the clinic billing lock (5 minutes, never extended). The error is the
 * "outcome unknown" every caller already handles: the payment stays pending and is resumed under its idempotency key.
 */
describe('payment gateway time-out', () => {
  afterEach(() => jest.useRealTimers());

  it('is 15 seconds by default', () => {
    expect(GATEWAY_TIMEOUT_MS).toBe(15_000);
  });

  it('abandons a call that never answers', async () => {
    jest.useFakeTimers();
    const hung = bounded('charge_token', () => new Promise<never>(() => undefined), 50);
    jest.advanceTimersByTime(60);
    await expect(hung).rejects.toThrow(/charge_token timed out after 50 ms/);
  });

  it('passes an answer, and an error, through untouched', async () => {
    await expect(bounded('refund', async () => 'ok', 1000)).resolves.toBe('ok');
    await expect(bounded('refund', async () => Promise.reject(new Error('declined')), 1000)).rejects.toThrow('declined');
  });
});
