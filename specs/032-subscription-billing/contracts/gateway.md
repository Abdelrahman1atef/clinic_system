# Payment gateway seam and callbacks (032)

## Port (`shared/payments/gateway.ts`)

```ts
interface PaymentGateway {
  name: string;                                   // 'sandbox' | real driver later (D7)
  createCheckout(input: { paymentId: string; amount: string; currency: 'SAR'; description: string;
                          saveCard: boolean; returnUrl: string; customerRef: string }): Promise<{ sessionId: string; url: string }>;
  createCardSetup(input: { organizationId: string; returnUrl: string }): Promise<{ sessionId: string; url: string }>;
  chargeToken(input: { paymentId: string; token: string; amount: string; currency: 'SAR'; description: string;
                       idempotencyKey?: string })
    : Promise<{ status: 'succeeded' | 'failed'; providerPaymentId: string; declineCode?: string; declineKind?: 'soft' | 'hard' }>;
  retrievePayment(providerPaymentId: string): Promise<{ status: 'succeeded' | 'failed' | 'pending' | 'canceled';
    amount: string; paymentId: string; card?: { token: string; brand: string; last4: string; expMonth: number; expYear: number };
    declineCode?: string; declineKind?: 'soft' | 'hard' }>;
  refund(input: { providerPaymentId: string; amount: string; idempotencyKey?: string })
    : Promise<{ status: 'succeeded' | 'failed'; refundId: string }>;
  verifySignature(rawBody: Buffer, headers: Record<string, string | undefined>): boolean;
  parseEvent(rawBody: Buffer): { eventId: string; type: string; providerPaymentId: string };
}
```

**Idempotency (audit 2026-10-19, AUD-11/16):** the same `idempotencyKey` twice is one charge or one refund — the driver
answers the first result again (the sandbox keeps it in Redis for 30 days; a real driver passes it as the gateway's own
idempotency key). Keys: off-session charge = our payment id (an attempt the gateway never answered is resumed with it);
refund of a payment that paid nothing = `unapplied:<payment id>`; finance refund = `refund:<payment id>:<refunded
before, halalas>:<amount, halalas>`.

## Callback — `POST /api/v1/webhooks/payments/:provider`

Raw body; `X-Signature: sha256=<hex HMAC of the body with PAYMENT_WEBHOOK_SECRET>` (sandbox; a real driver checks its
own scheme). Unknown provider → 404. Bad signature → 401, recorded in `gateway_events` with `signature_valid=false`.
Duplicate `event_id` → 200 `{ status: 'duplicate' }`. Otherwise the payment is re-read with `retrievePayment` and
applied once → 200 `{ status: 'applied' | 'ignored' }`.

Event types: `payment.succeeded`, `payment.failed`, `payment.canceled`, `card.saved`, `refund.succeeded`.

## Sandbox hosted page

`GET /api/v1/webhooks/payments/sandbox/pay/:session?sig=` — HTML (bilingual), no card field: buttons for the test cards
(R4). `POST` the same path with `card=<test id>` → outcome recorded, signed callback dispatched to the handler above,
303 to the session's return URL. Refused (404) unless `PAYMENT_GATEWAY=sandbox`; the session signature is an HMAC of the
session id with `PAYMENT_WEBHOOK_SECRET`.
