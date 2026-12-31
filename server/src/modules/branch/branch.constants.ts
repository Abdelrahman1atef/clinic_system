import { $Enums } from '@prisma/client';

export const BRANCH_STATUSES = Object.values($Enums.BranchStatus) as readonly $Enums.BranchStatus[];
export type BranchStatus = $Enums.BranchStatus;

export const BRANCH_CREATE_FIELDS = [
  'organization_id', 'name', 'name_ar', 'code', 'address', 'city', 'state', 'country', 'phone', 'email', 'is_main', 'status',
  // #1196: the branch's own printed identity (blank prints the organisation's). Blank clears to NULL at the validator (`optionalText`).
  'license_number', 'tax_id', 'payment_instructions', 'payment_instructions_ar', 'address_ar',
] as const;
/** 041 (MVP v1.40 §8 rule 26): how *Call patient* reaches the branch's waiting room. */
export const CALL_MODES = Object.values($Enums.CallMode) as readonly $Enums.CallMode[];

export const BRANCH_UPDATABLE_FIELDS = [...BRANCH_CREATE_FIELDS.filter((f) => f !== 'organization_id'), 'call_mode'] as const;
