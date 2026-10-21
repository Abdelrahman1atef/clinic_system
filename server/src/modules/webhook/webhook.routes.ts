import express, { Router } from 'express';
import { receiveTenantWhatsApp, receiveWhatsApp, verifyTenantWhatsApp, verifyWhatsApp, whatsappEnabled } from './webhook.controller';
import { validateReport, validateTenantReport } from './webhook.validator';
import { RAW_BODY_LIMIT } from './webhook.constants';

/**
 * Mounted at /api/v1/webhooks in `app.ts` **before** `express.json()` (023 US8, MVP v1.18 §13 rule 22, research R13):
 * the signature is computed over the exact bytes received, so this router reads the body raw. Public — no JWT
 * (constitution 1.1.0 VII exception; the auth matrix lists both routes as PUBLIC): a report is accepted only when signed
 * with the app secret, the handshake only with the verify token. Not audited (research R14).
 */
export const webhookRawBody = express.raw({ type: 'application/json', limit: RAW_BODY_LIMIT });

const router = Router({ caseSensitive: true });
router.get('/whatsapp', whatsappEnabled, verifyWhatsApp);
router.post('/whatsapp', whatsappEnabled, ...validateReport, receiveWhatsApp);

router.get('/whatsapp/:endpointToken', verifyTenantWhatsApp);
router.post('/whatsapp/:endpointToken', ...validateTenantReport, receiveTenantWhatsApp);

export default router;
