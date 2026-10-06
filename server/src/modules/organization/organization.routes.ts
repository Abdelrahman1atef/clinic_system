import { Router } from 'express';
import { createOrganization, getLogo, getOrganization, updateOrganization, uploadLogo } from './organization.controller';
import { validateOrganizationId, validateCreateOrganization, validateLogoUpload, validateUpdateOrganization } from './organization.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { uploadImage } from '../../shared/images';

const router = Router();

router.use(authenticate);

// Spec §20: Organization write is Owner-only; read is Owner/Admin. Creation provisions the system roles (§6 rule 1).
router.post('/', requirePermission('organization', 'write'), validateCreateOrganization, validateRequest, createOrganization);
router.get('/:id', requirePermission('organization', 'read'), validateOrganizationId, validateRequest, getOrganization);
router.put('/:id', requirePermission('organization', 'write'), validateUpdateOrganization, validateRequest, updateOrganization);
// 021 US17 (MVP v1.16 §5, §20 v1.16 note): the logo — uploaded with Organization Write, shown in every member's top bar.
router.post('/:id/logo', requirePermission('organization', 'write'), uploadImage, validateLogoUpload, validateRequest, uploadLogo);
router.get('/:id/logo', validateOrganizationId, validateRequest, getLogo);

export default router;
