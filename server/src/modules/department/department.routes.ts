import { Router } from 'express';
import * as controller from './department.controller';
import {
  validateCreateDepartment, validateDepartmentId, validateDepartmentMember, validateDepartmentMemberId,
  validateDepartmentService, validateDepartmentServiceId, validateListDepartments, validateUpdateDepartment,
} from './department.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * 079 WP-12 T080-01: a department is part of a branch's structure, so it is managed under the branch permissions - reads
 * for every role, writes for Owner and Admin. The decision and what would make it wrong later are on issue #760.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);

router.get('/', requirePermission('branches', 'read'), validateListDepartments, validateRequest, controller.listDepartments);
router.post('/', requirePermission('branches', 'write'), validateCreateDepartment, validateRequest, controller.createDepartment);
router.get('/:id', requirePermission('branches', 'read'), validateDepartmentId, validateRequest, controller.getDepartment);
router.put('/:id', requirePermission('branches', 'write'), validateUpdateDepartment, validateRequest, controller.updateDepartment);
router.delete('/:id', requirePermission('branches', 'write'), validateDepartmentId, validateRequest, controller.deleteDepartment);

router.post('/:id/members', requirePermission('branches', 'write'), validateDepartmentMember, validateRequest, controller.addDepartmentMember);
router.delete('/:id/members/:userId', requirePermission('branches', 'write'), validateDepartmentMemberId, validateRequest, controller.removeDepartmentMember);
router.post('/:id/services', requirePermission('branches', 'write'), validateDepartmentService, validateRequest, controller.addDepartmentService);
router.delete('/:id/services/:serviceId', requirePermission('branches', 'write'), validateDepartmentServiceId, validateRequest, controller.removeDepartmentService);

export default router;
