import { $Enums } from '@prisma/client';

export const BRANCH_STATUSES = Object.values($Enums.BranchStatus) as readonly $Enums.BranchStatus[];
export type BranchStatus = $Enums.BranchStatus;

export const BRANCH_CREATE_FIELDS = [
  'organization_id', 'name', 'name_ar', 'code', 'address', 'city', 'state', 'country', 'phone', 'email', 'is_main', 'status',
  // #1196: the branch's own printed identity (blank prints the organisation's).
  'license_number', 'tax_id', 'payment_instructions', 'payment_instructions_ar',
] as const;

/**
 * #1196: the four fields a branch may fill to print its own identity. A cleared one is stored as NULL, never as an empty string - `''` would make
 * "is this set?" a lie on the row even though printing still falls back.
 */
export const BRANCH_PRINTED_IDENTITY_FIELDS = ['license_number', 'tax_id', 'payment_instructions', 'payment_instructions_ar'] as const;
/** 041 (MVP v1.40 §8 rule 26): how *Call patient* reaches the branch's waiting room. */
export const CALL_MODES = Object.values($Enums.CallMode) as readonly $Enums.CallMode[];

export const BRANCH_UPDATABLE_FIELDS = [...BRANCH_CREATE_FIELDS.filter((f) => f !== 'organization_id'), 'call_mode'] as const;
