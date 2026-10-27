import { requiredString, uuidParam } from '../../shared/validation';

export const validateListDisplays = [uuidParam('branchId')];

export const validateCreateDisplay = [uuidParam('branchId'), requiredString('name', 60)];

export const validateRevokeDisplay = [uuidParam('branchId'), uuidParam('displayId')];
