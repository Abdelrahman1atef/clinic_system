import { Router } from 'express';
import * as controller from './subscription.controller';
import { validateChange, validateCheckout, validateIdParam } from './subscription.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/subscription (032, MVP v1.27 §25 part 3, §20 Subscription Read / Manage — Owner only). Writes are
 * recorded by the subscription service (entity `subscription`); support sessions are refused every write by the deny
 * list; checkout, pay and card stay open while the clinic is suspended or cancelled (config/tenant-status.ts).
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('subscription', 'read'), controller.overview);
router.get('/payments/:id', requirePermission('subscription', 'read'), validateIdParam, validateRequest, controller.paymentStatus);
router.get('/invoices/:id', requirePermission('subscription', 'read'), validateIdParam, validateRequest, controller.invoice);
router.post('/checkout', requirePermission('subscription', 'manage'), validateCheckout, validateRequest, controller.checkout);
router.post('/pay', requirePermission('subscription', 'manage'), controller.pay);
router.post('/preview-change', requirePermission('subscription', 'manage'), validateChange, validateRequest, controller.previewChange);
router.post('/change', requirePermission('subscription', 'manage'), validateChange, validateRequest, controller.change);
router.delete('/scheduled-change', requirePermission('subscription', 'manage'), controller.unschedule);
router.post('/cancel', requirePermission('subscription', 'manage'), controller.cancel);
router.post('/resume', requirePermission('subscription', 'manage'), controller.resume);
router.post('/card', requirePermission('subscription', 'manage'), controller.cardSetup);

export default router;
