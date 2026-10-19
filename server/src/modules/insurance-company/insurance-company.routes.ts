import { Router } from 'express';
import { createCompany, listCompanies, updateCompany } from './insurance-company.controller';
import { validateCreateCompany, validateListCompanies, validateUpdateCompany } from './insurance-company.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/insurance-companies (MVP v1.16 §7, §20 *Insurance Companies*): every role reads, Owner, Admin and
 * Accountant maintain the list. There is no DELETE — a company is deactivated (`PUT` with `is_active: false`).
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('insurance_companies', 'read'), validateListCompanies, validateRequest, listCompanies);
router.post('/', requirePermission('insurance_companies', 'write'), validateCreateCompany, validateRequest, createCompany);
router.put('/:id', requirePermission('insurance_companies', 'write'), validateUpdateCompany, validateRequest, updateCompany);

export default router;
