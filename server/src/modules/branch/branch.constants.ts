import { $Enums } from '@prisma/client';

export const BRANCH_STATUSES = Object.values($Enums.BranchStatus) as readonly $Enums.BranchStatus[];
export type BranchStatus = $Enums.BranchStatus;

export const BRANCH_CREATE_FIELDS = [
  'organization_id', 'name', 'name_ar', 'code', 'address', 'city', 'state', 'country', 'phone', 'email', 'is_main', 'status',
] as const;
export const BRANCH_UPDATABLE_FIELDS = BRANCH_CREATE_FIELDS.filter((f) => f !== 'organization_id');
