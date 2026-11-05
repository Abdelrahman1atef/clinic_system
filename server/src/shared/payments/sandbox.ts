import crypto from 'crypto';
import redis from '../../config/redis';
import { env } from '../../config/env';
import { AUTHENTICATION_REQUIRED } from './gateway';
import type { CardDetails, CardSetupInput, ChargeInput, ChargeResult, CheckoutInput, GatewayEvent, PaymentGateway, RefundInput, RetrievedPayment } from './gateway';

/**
 * 032 (research R4): the sandbox gateway — behaves like a hosted payment page with tokenised renewals, without any card
 * field. Its page (served by the billing-webhook module) offers test cards as buttons; a choice is recorded here and
 * turned into a signed callback exactly like a real gateway's. Tokens carry their test behaviour in their own text, so
 * renewals keep working across restarts; checkout sessions (30 minutes) and payment results (30 days) live in Redis.
 */
export type CardBehaviour = 'success' | 'renew_soft' | 'renew_hard' | 'soft' | 'hard' | 'auth';

export interface TestCard {
  id: string;
  brand: 'visa' | 'mada' | 'mastercard';
  last4: string;
  behaviour: CardBehaviour;
  label: string;
  label_ar: string;
}

/** The test cards of the sandbox page (and of the tests). */
export const TEST_CARDS: readonly TestCard[] = [
  { id: 'visa-4242', brand: 'visa', last4: '4242', behaviour: 'success', label: 'Visa •••• 4242 — succeeds', label_ar: 'فيزا •••• 4242 — تنجح' },
  { id: 'mada-5000', brand: 'mada', last4: '5000', behaviour: 'success', label: 'mada •••• 5000 — succeeds', label_ar: 'مدى •••• 5000 — تنجح' },
  { id: 'visa-4000', brand: 'visa', last4: '4000', behaviour: 'renew_soft', label: 'Visa •••• 4000 — succeeds now, renewals fail (insufficient funds)', label_ar: 'فيزا •••• 4000 — تنجح الآن ويفشل التجديد (رصيد غير كافٍ)' },
  { id: 'visa-4100', brand: 'visa', last4: '4100', behaviour: 'renew_hard', label: 'Visa •••• 4100 — succeeds now, expires before renewal', label_ar: 'فيزا •••• 4100 — تنجح الآن وتنتهي قبل التجديد' },
  { id: 'mc-0002', brand: 'mastercard', last4: '0002', behaviour: 'soft', label: 'Mastercard •••• 0002 — declined (insufficient funds)', label_ar: 'ماستركارد •••• 0002 — مرفوضة (رصيد غير كافٍ)' },
  { id: 'visa-3220', brand: 'visa', last4: '3220', behaviour: 'auth', label: 'Visa •••• 3220 — succeeds now, renewals need 3-D Secure', label_ar: 'فيزا •••• 3220 — تنجح الآن والتجديد يتطلب التحقق (3-D Secure)' },
  { id: 'visa-0069', brand: 'visa', last4: '0069', behaviour: 'hard', label: 'Visa •••• 0069 — declined (expired card)', label_ar: 'فيزا •••• 0069 — مرفوضة (بطاقة منتهية)' },
];

const SESSION_TTL = 30 * 60;
const PAYMENT_TTL = 30 * 24 * 60 * 60;
const sessionKey = (id: string) => `pay:sbx:session:${id}`;
const paymentKey = (id: string) => `pay:sbx:payment:${id}`;
/** Audit 2026-10-19 (AUD-11): the first answer to an idempotency key, replayed for the same key (as a real gateway does). */
const idemKey = (operation: 'charge' | 'refund', key: string) => `pay:sbx:idem:${operation}:${key}`;
const remembered = async <T>(operation: 'charge' | 'refund', key: string | undefined, run: () => Promise<T>): Promise<T> => {
  if (!key) return run();
  const seen = await redis.get(idemKey(operation, key));
  if (seen) return JSON.parse(seen) as T;
  const result = await run();
  // NX: if two calls raced, the first stored answer wins and the second caller gets it on its next try.
  await redis.set(idemKey(operation, key), JSON.stringify(result), 'EX', PAYMENT_TTL, 'NX');
  return result;
};

interface Session {
  kind: 'payment' | 'card_setup';
  paymentId: string | null;
  organizationId: string;
  amount: string;
  description: string;
  saveCard: boolean;
  returnUrl: string;
}

const random = (prefix: string) => `${prefix}_${crypto.randomBytes(12).toString('hex')}`;

const hmac = (text: string) => crypto.createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET).update(text).digest('hex');

/** The signature of a sandbox page link — the session id is the only thing in the address. */
export const sessionSignature = (sessionId: string) => hmac(`session:${sessionId}`);

export const validSessionSignature = (sessionId: string, signature: unknown): boolean => {
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) return false;
  return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sessionSignature(sessionId), 'hex'));
};

const pageUrl = (sessionId: string) =>
  `${env.CLIENT_URL.replace(/\/$/, '')}/api/v1/webhooks/payments/sandbox/pay/${sessionId}?sig=${sessionSignature(sessionId)}`;

/** A token that remembers its test card: `tok_sbx.<behaviour>.<brand>.<last4>.<MMYYYY>.<random>`. */
const tokenFor = (card: TestCard, exp: { month: number; year: number }) =>
  `tok_sbx.${card.behaviour}.${card.brand}.${card.last4}.${String(exp.month).padStart(2, '0')}${exp.year}.${crypto.randomBytes(6).toString('hex')}`;

export const parseToken = (token: string): { behaviour: CardBehaviour; card: CardDetails } | null => {
  const parts = token.split('.');
  if (parts.length !== 6 || parts[0] !== 'tok_sbx') return null;
  const [, behaviour, brand, last4, exp] = parts;
  return { behaviour: behaviour as CardBehaviour, card: { token, brand, last4, expMonth: Number(exp.slice(0, 2)), expYear: Number(exp.slice(2)) } };
};

/** Test cards expire in two years, except the one meant to expire before the next renewal (next month). */
const expiryOf = (card: TestCard, now: Date) => {
  if (card.behaviour === 'renew_hard') {
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return { month: next.getUTCMonth() + 1, year: next.getUTCFullYear() };
  }
  return { month: 12, year: now.getUTCFullYear() + 2 };
};

/** FIN-10: our payment id -> the gateway's, so a payment can be found without the gateway's answer ever having reached us. */
const referenceKey = (paymentId: string) => `pay:sbx:ref:${paymentId}`;

const storePayment = async (providerPaymentId: string, payment: RetrievedPayment) => {
  await redis.set(paymentKey(providerPaymentId), JSON.stringify(payment), 'EX', PAYMENT_TTL);
  if (payment.paymentId) await redis.set(referenceKey(payment.paymentId), providerPaymentId, 'EX', PAYMENT_TTL);
};

export const readSession = async (sessionId: string): Promise<Session | null> => {
  const raw = await redis.get(sessionKey(sessionId));
  return raw ? (JSON.parse(raw) as Session) : null;
};

/**
 * The page's choice: records the payment (or the saved card), ends the session and returns the signed callback a real
 * gateway would send, plus where to send the browser back to. `cardId` null = the visitor cancelled.
 */
export const completeSession = async (sessionId: string, cardId: string | null, now: Date = new Date()) => {
  const session = await readSession(sessionId);
  if (!session) return null;
  await redis.del(sessionKey(sessionId));
  const card = cardId ? TEST_CARDS.find((c) => c.id === cardId) : undefined;
  const providerPaymentId = random(session.kind === 'card_setup' ? 'seti_sbx' : 'pay_sbx');
  let type: GatewayEvent['type'];
  let payment: RetrievedPayment;
  if (!card) {
    type = 'payment.canceled';
    payment = { status: 'canceled', kind: session.kind, amount: session.amount, paymentId: session.paymentId, organizationId: session.organizationId };
  } else if (card.behaviour === 'soft' || card.behaviour === 'hard') {
    type = 'payment.failed';
    payment = {
      status: 'failed', kind: session.kind, amount: session.amount, paymentId: session.paymentId, organizationId: session.organizationId,
      declineCode: card.behaviour === 'soft' ? 'insufficient_funds' : 'expired_card', declineKind: card.behaviour,
    };
  } else {
    const exp = expiryOf(card, now);
    const details: CardDetails = { token: tokenFor(card, exp), brand: card.brand, last4: card.last4, expMonth: exp.month, expYear: exp.year };
    type = session.kind === 'card_setup' ? 'card.saved' : 'payment.succeeded';
    payment = {
      status: 'succeeded', kind: session.kind, amount: session.amount, paymentId: session.paymentId, organizationId: session.organizationId,
      card: session.saveCard || session.kind === 'card_setup' ? details : undefined,
    };
  }
  await storePayment(providerPaymentId, payment);
  const event: GatewayEvent = { eventId: random('evt_sbx'), type, providerPaymentId };
  const rawBody = Buffer.from(JSON.stringify(event));
  return { rawBody, signature: `sha256=${hmac(rawBody.toString('utf8'))}`, returnUrl: session.returnUrl };
};

/** Signs a body as the sandbox gateway does (tests and the sandbox page). */
export const signBody = (rawBody: Buffer) => `sha256=${hmac(rawBody.toString('utf8'))}`;

/** One off-session charge of a saved test card — the token says how it behaves. */
const chargeOnce = async (input: ChargeInput): Promise<ChargeResult> => {
  const parsed = parseToken(input.token);
  const providerPaymentId = random('pay_sbx');
  const behaviour = parsed?.behaviour ?? 'hard';
  const now = new Date();
  const expired = parsed ? parsed.card.expYear < now.getUTCFullYear() || (parsed.card.expYear === now.getUTCFullYear() && parsed.card.expMonth < now.getUTCMonth() + 1) : true;
  let result: ChargeResult;
  if (behaviour === 'auth') result = { status: 'failed', providerPaymentId, declineCode: AUTHENTICATION_REQUIRED, declineKind: 'soft' };
  else if (behaviour === 'renew_soft' || behaviour === 'soft') result = { status: 'failed', providerPaymentId, declineCode: 'insufficient_funds', declineKind: 'soft' };
  else if (behaviour === 'renew_hard' || behaviour === 'hard' || expired) result = { status: 'failed', providerPaymentId, declineCode: 'expired_card', declineKind: 'hard' };
  else result = { status: 'succeeded', providerPaymentId };
  await storePayment(providerPaymentId, {
    status: result.status, kind: 'payment', amount: input.amount, paymentId: input.paymentId, organizationId: '',
    declineCode: result.declineCode, declineKind: result.declineKind,
  });
  return result;
};

export const sandboxGateway: PaymentGateway = {
  name: 'sandbox',

  async createCheckout(input: CheckoutInput) {
    const sessionId = random('cs_sbx');
    const session: Session = {
      kind: 'payment', paymentId: input.paymentId, organizationId: input.organizationId, amount: input.amount, description: input.description,
      saveCard: input.saveCard, returnUrl: input.returnUrl,
    };
    await redis.set(sessionKey(sessionId), JSON.stringify(session), 'EX', SESSION_TTL);
    return { sessionId, url: pageUrl(sessionId) };
  },

  async createCardSetup(input: CardSetupInput) {
    const sessionId = random('cs_sbx');
    const session: Session = { kind: 'card_setup', paymentId: null, organizationId: input.organizationId, amount: '0.00', description: '', saveCard: true, returnUrl: input.returnUrl };
    await redis.set(sessionKey(sessionId), JSON.stringify(session), 'EX', SESSION_TTL);
    return { sessionId, url: pageUrl(sessionId) };
  },

  async chargeToken(input: ChargeInput): Promise<ChargeResult> {
    return remembered('charge', input.idempotencyKey, () => chargeOnce(input));
  },

  async retrievePayment(providerPaymentId: string) {
    const raw = await redis.get(paymentKey(providerPaymentId));
    return raw ? (JSON.parse(raw) as RetrievedPayment) : null;
  },

  async findByReference(paymentId: string) {
    const providerPaymentId = await redis.get(referenceKey(paymentId));
    return providerPaymentId ? sandboxGateway.retrievePayment(providerPaymentId) : null;
  },

  async refund(input: RefundInput) {
    return remembered('refund', input.idempotencyKey, async () => ({ status: 'succeeded' as const, refundId: random('re_sbx') }));
  },

  verifySignature(rawBody: Buffer, headers) {
    const header = headers['x-signature'];
    const value = Array.isArray(header) ? header[0] : header;
    if (typeof value !== 'string' || !value.startsWith('sha256=')) return false;
    const given = value.slice(7);
    if (!/^[0-9a-f]{64}$/.test(given)) return false;
    return crypto.timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(hmac(rawBody.toString('utf8')), 'hex'));
  },

  parseEvent(rawBody: Buffer): GatewayEvent {
    const parsed = JSON.parse(rawBody.toString('utf8')) as Partial<GatewayEvent>;
    if (typeof parsed.eventId !== 'string' || typeof parsed.type !== 'string' || typeof parsed.providerPaymentId !== 'string') {
      throw new Error('Malformed gateway event');
    }
    return { eventId: parsed.eventId, type: parsed.type as GatewayEvent['type'], providerPaymentId: parsed.providerPaymentId };
  },
};
