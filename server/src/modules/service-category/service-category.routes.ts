import { readClinicContent } from '../../middleware/role.middleware';
import { Router } from 'express';
import { createCategory, listCategories, updateCategory } from './service-category.controller';
import { validateCreateCategory, validateUpdateCategory } from './service-category.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** Mounted at /api/v1/service-categories (022, MVP v1.17 §12): every role reads, Owner and Admin maintain. */
/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', readClinicContent, listCategories);
router.post('/', requirePermission('services', 'write'), validateCreateCategory, validate422, createCategory);
router.put('/:id', requirePermission('services', 'write'), validateUpdateCategory, validate422, updateCategory);

export default router;
