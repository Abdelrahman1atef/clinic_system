import { Router } from 'express';
import { getSettings, updateFees, updateSettings } from './billing-settings.controller';
import { validateUpdateFees, validateUpdateSettings } from './billing-settings.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** Mounted at /api/v1/billing-settings (022, MVP v1.17 §12 rule 12): every role reads, Owner and Admin write. */
/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('services', 'read'), getSettings);
router.put('/', requirePermission('billing_settings', 'write'), validateUpdateSettings, validate422, updateSettings);

/** Mounted at /api/v1/users (after the user routes): `PUT /users/:id/fees`. */
export const providerFeeRoutes = Router({ caseSensitive: true });
providerFeeRoutes.use(authenticate);
providerFeeRoutes.put('/:id/fees', requirePermission('billing_settings', 'write'), validateUpdateFees, validate422, updateFees);

export default router;
