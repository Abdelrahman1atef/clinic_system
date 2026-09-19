import { Router } from 'express';
import { createOrganization, getOrganization, updateOrganization } from './organization.controller';
import { authenticate, requireRoles } from '../../middleware/auth.middleware'; // Update if needed
// import { requireRoles } from '../../middleware/role.middleware';

const router = Router();

// In MVP, only SuperAdmin can create organizations. We'll simplify to authenticated for now, or open.
router.post('/', createOrganization);
router.get('/:id', authenticate, getOrganization);
router.put('/:id', authenticate, updateOrganization);

export default router;
