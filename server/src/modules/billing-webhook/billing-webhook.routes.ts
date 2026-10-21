import express, { Router } from 'express';
import { receive, sandboxChoose, sandboxPage } from './billing-webhook.controller';
import { validateCallback, validateSandboxChoice, validateSandboxSession } from './billing-webhook.validator';

/**
 * 032 (MVP v1.27 §25 rule B5; constitution 1.4.3 VII webhook exception): mounted at /api/v1/webhooks/payments in
 * `app.ts` **before** the WhatsApp webhook router and `express.json()` — the callback's signature is checked over the
 * exact bytes, so it reads its body raw. Public (no JWT): the signature is the check; the sandbox page answers only while
 * `PAYMENT_GATEWAY=sandbox`, and only for a session link signed by the server. Not audited by the middleware — every
 * callback is recorded in `gateway_events` and its effect in the subscription's events.
 */
const RAW_LIMIT = '256kb';

const router = Router({ caseSensitive: true });
router.get('/sandbox/pay/:session', validateSandboxSession, sandboxPage);
router.post('/sandbox/pay/:session', express.urlencoded({ extended: false, limit: '4kb' }), validateSandboxSession, validateSandboxChoice, sandboxChoose);
router.post('/:provider', express.raw({ type: () => true, limit: RAW_LIMIT }), validateCallback, receive);

export default router;
