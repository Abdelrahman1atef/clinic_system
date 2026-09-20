import { Router } from 'express';
import { getOrganization, updateOrganization } from './organization.controller';
import { validateOrganizationId, validateUpdateOrganization } from './organization.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { denyAll } from '../../shared/guards';

const router = Router();

// Spec §5 reserves organisation creation for the super admin. Until the RBAC
// matrix exists (feature 002) the route stays registered but closed for everyone;
// the seed script is the only bootstrap path (clarification Q2).
router.post('/', authenticate, denyAll);
router.get('/:id', authenticate, validateOrganizationId, validateRequest, getOrganization);
router.put('/:id', authenticate, validateUpdateOrganization, validateRequest, updateOrganization);

export default router;
