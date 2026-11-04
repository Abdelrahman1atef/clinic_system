import { Router } from 'express';
import * as controller from './clinic-einvoice.controller';
import * as v from './clinic-einvoice.validator';
import './clinic-einvoice.hooks';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';

/**
 * Mounted at /api/v1/einvoicing (063, MVP v1.63 §12 rule 43, §20 `einvoicing` *Read* — Owner, Admin, Accountant; *Manage* — Owner).
 * Writes record their own audit entries in the service. The gateway steps are rate-limited per clinic so a stuck screen cannot hammer ZATCA.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);

const gatewayLimit = rateLimit({ bucket: 'einvoicing:gateway', limit: 20, windowSeconds: 3600, key: (req) => (req as never as { user?: { organization_id?: string } }).user?.organization_id ?? 'anon', failOpen: false });

router.get('/status', requirePermission('einvoicing', 'read'), controller.status);
router.put('/settings', requirePermission('einvoicing', 'manage'), v.validateSettings, validateRequest, controller.updateSettings);

router.post('/onboarding/start', requirePermission('einvoicing', 'manage'), controller.start);
router.post('/onboarding/compliance-csid', requirePermission('einvoicing', 'manage'), gatewayLimit, v.validateOtp, validateRequest, controller.complianceCsid);
router.post('/onboarding/compliance-checks', requirePermission('einvoicing', 'manage'), gatewayLimit, controller.complianceChecks);
router.post('/onboarding/production-csid', requirePermission('einvoicing', 'manage'), gatewayLimit, controller.productionCsid);

router.post('/certificate/renew', requirePermission('einvoicing', 'manage'), gatewayLimit, v.validateOtp, validateRequest, controller.renew);
router.post('/certificate/revoke', requirePermission('einvoicing', 'manage'), v.validateRevoke, validateRequest, controller.revoke);

router.put('/switch', requirePermission('einvoicing', 'manage'), v.validateSwitch, validateRequest, controller.setSwitch);
router.put('/emergency', requirePermission('einvoicing', 'manage'), v.validateEmergency, validateRequest, controller.setEmergency);

router.get('/documents', requirePermission('einvoicing', 'read'), v.validateDocumentList, validateRequest, controller.listDocuments);
router.get('/documents/:id', requirePermission('einvoicing', 'read'), v.validateDocumentId, validateRequest, controller.getDocument);
router.get('/documents/:id/xml', requirePermission('einvoicing', 'read'), v.validateDocumentId, validateRequest, controller.downloadXml);
router.post('/documents/:id/retry', requirePermission('einvoicing', 'manage'), v.validateDocumentId, validateRequest, controller.retry);

export default router;
