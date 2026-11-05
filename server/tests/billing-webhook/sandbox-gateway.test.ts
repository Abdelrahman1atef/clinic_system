import redis from '../../src/config/redis';
import { AUTHENTICATION_REQUIRED } from '../../src/shared/payments/gateway';
import { completeSession, parseToken, readSession, sandboxGateway, signBody, validSessionSignature, TEST_CARDS } from '../../src/shared/payments/sandbox';

/** 032 (research R4; contracts/gateway.md): the sandbox gateway behaves like a hosted page with tokenised renewals. */
const checkout = () =>
  sandboxGateway.createCheckout({ paymentId: 'p1', organizationId: 'o1', amount: '343.85', currency: 'SAR', description: 'Clinic — monthly', saveCard: true, returnUrl: '/admin/subscription?payment=p1' });

describe('sandbox gateway', () => {
  afterAll(() => redis.quit().catch(() => undefined));

  it('opens a signed page link with no card data in it', async () => {
    const { sessionId, url } = await checkout();
    expect(url).toMatch(new RegExp(`/api/v1/webhooks/payments/sandbox/pay/${sessionId}\\?sig=[0-9a-f]{64}$`));
    expect(validSessionSignature(sessionId, new URL(url).searchParams.get('sig'))).toBe(true);
    expect(validSessionSignature(sessionId, 'f'.repeat(64))).toBe(false);
    expect(await readSession(sessionId)).toMatchObject({ kind: 'payment', paymentId: 'p1', amount: '343.85' });
  });

  it('turns a succeeding test card into a signed payment.succeeded callback with a token that remembers the card', async () => {
    const { sessionId } = await checkout();
    const done = await completeSession(sessionId, 'visa-4242');
    expect(done).not.toBeNull();
    expect(sandboxGateway.verifySignature(done!.rawBody, { 'x-signature': done!.signature })).toBe(true);
    const event = sandboxGateway.parseEvent(done!.rawBody);
    expect(event.type).toBe('payment.succeeded');
    const payment = await sandboxGateway.retrievePayment(event.providerPaymentId);
    expect(payment).toMatchObject({ status: 'succeeded', paymentId: 'p1', amount: '343.85', card: { brand: 'visa', last4: '4242' } });
    expect(parseToken(payment!.card!.token)).toMatchObject({ behaviour: 'success', card: { last4: '4242' } });
    expect(await readSession(sessionId)).toBeNull();
  });

  it('declines soft and hard test cards and cancels', async () => {
    const soft = await completeSession((await checkout()).sessionId, 'mc-0002');
    expect(await sandboxGateway.retrievePayment(sandboxGateway.parseEvent(soft!.rawBody).providerPaymentId)).toMatchObject({ status: 'failed', declineKind: 'soft' });
    const hard = await completeSession((await checkout()).sessionId, 'visa-0069');
    expect(await sandboxGateway.retrievePayment(sandboxGateway.parseEvent(hard!.rawBody).providerPaymentId)).toMatchObject({ status: 'failed', declineKind: 'hard' });
    const cancel = await completeSession((await checkout()).sessionId, null);
    expect(sandboxGateway.parseEvent(cancel!.rawBody).type).toBe('payment.canceled');
  });

  it('charges tokens by their test behaviour', async () => {
    const tokenOf = async (cardId: string) => {
      const done = await completeSession((await checkout()).sessionId, cardId);
      return (await sandboxGateway.retrievePayment(sandboxGateway.parseEvent(done!.rawBody).providerPaymentId))!.card!.token;
    };
    const charge = async (token: string) => sandboxGateway.chargeToken({ paymentId: 'p2', token, amount: '10.00', currency: 'SAR', description: 'renewal' });
    expect((await charge(await tokenOf('visa-4242'))).status).toBe('succeeded');
    expect(await charge(await tokenOf('visa-4000'))).toMatchObject({ status: 'failed', declineKind: 'soft' });
    expect(await charge(await tokenOf('visa-4100'))).toMatchObject({ status: 'failed', declineKind: 'hard' });
    expect(await charge('not-a-token')).toMatchObject({ status: 'failed', declineKind: 'hard' });
  });

  // Audit FIN-10 (C5-10): the port's new contract, as the sandbox plays it.
  it('answers a card that needs 3-D Secure with a soft decline and the authentication code, and finds a payment by our own id', async () => {
    const done = await completeSession((await checkout()).sessionId, 'visa-3220');
    const token = (await sandboxGateway.retrievePayment(sandboxGateway.parseEvent(done!.rawBody).providerPaymentId))!.card!.token;
    const result = await sandboxGateway.chargeToken({ paymentId: 'p-ref-1', token, amount: '10.00', currency: 'SAR', description: 'renewal' });
    expect(result).toMatchObject({ status: 'failed', declineKind: 'soft', declineCode: AUTHENTICATION_REQUIRED });
    expect(await sandboxGateway.findByReference('p-ref-1')).toMatchObject({ status: 'failed', paymentId: 'p-ref-1', amount: '10.00' });
    expect(await sandboxGateway.findByReference('never-seen')).toBeNull();
  });

  it('refuses a tampered or unsigned callback', () => {
    const body = Buffer.from(JSON.stringify({ eventId: 'e', type: 'payment.succeeded', providerPaymentId: 'x' }));
    expect(sandboxGateway.verifySignature(body, { 'x-signature': signBody(body) })).toBe(true);
    expect(sandboxGateway.verifySignature(Buffer.from(`${body.toString()} `), { 'x-signature': signBody(body) })).toBe(false);
    expect(sandboxGateway.verifySignature(body, {})).toBe(false);
  });

  it('offers no test card with a full card number', () => {
    for (const card of TEST_CARDS) expect(card.last4).toMatch(/^\d{4}$/);
  });

  it('answers a repeated idempotency key with the first charge or refund instead of a second one (audit AUD-11)', async () => {
    const key = `test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const charge = { paymentId: 'p1', token: 'tok_sbx.success.visa.4242.122099.abcdef123456', amount: '343.85', currency: 'SAR' as const, description: 'Renewal' };
    const first = await sandboxGateway.chargeToken({ ...charge, idempotencyKey: key });
    const again = await sandboxGateway.chargeToken({ ...charge, idempotencyKey: key });
    expect(first.status).toBe('succeeded');
    expect(again).toEqual(first);
    expect((await sandboxGateway.chargeToken({ ...charge, idempotencyKey: `${key}-other` })).providerPaymentId).not.toBe(first.providerPaymentId);
    expect((await sandboxGateway.chargeToken(charge)).providerPaymentId).not.toBe(first.providerPaymentId); // no key, no replay
    const refund = { providerPaymentId: first.providerPaymentId, amount: '10.00', idempotencyKey: `${key}-refund` };
    expect(await sandboxGateway.refund(refund)).toEqual(await sandboxGateway.refund(refund));
  });
});
