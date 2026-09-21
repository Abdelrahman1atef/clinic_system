import { Router } from 'express';
import { createOrganization, getOrganization, updateOrganization } from './organization.controller';
import { validateOrganizationId, validateCreateOrganization, validateUpdateOrganization } from './organization.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();

router.use(authenticate);

// Spec §20: Organization write is Owner-only; read is Owner/Admin. Creation provisions the system roles (§6 rule 1).
router.post('/', requirePermission('organization', 'write'), validateCreateOrganization, validateRequest, createOrganization);
router.get('/:id', requirePermission('organization', 'read'), validateOrganizationId, validateRequest, getOrganization);
router.put('/:id', requirePermission('organization', 'write'), validateUpdateOrganization, validateRequest, updateOrganization);

export default router;
