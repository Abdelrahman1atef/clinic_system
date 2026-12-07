import { AppError } from '../../shared/errors';

export type PayrollComponentMatch = { row_key: string; amount_minor: bigint };
export type PayrollComponentDisposition = 'create_accrual' | 'confirm_existing' | 'duplicate_replay' | 'review_conflict';

/** Resolve a payroll row against its idempotent import history and an existing compensation accrual.
 * Amounts are minor units so import matching never depends on floating point conversion. */
export function classifyPayrollComponent(input: {
  row_key: string;
  amount_minor: bigint;
  imported?: PayrollComponentMatch | null;
  existing_accrual?: { amount_minor: bigint } | null;
}): PayrollComponentDisposition {
  if (!input.row_key.trim() || input.amount_minor <= 0n) throw new AppError(422, 'validation.invalid_value');
  if (input.imported) {
    return input.imported.row_key === input.row_key && input.imported.amount_minor === input.amount_minor
      ? 'duplicate_replay' : 'review_conflict';
  }
  if (input.existing_accrual) return input.existing_accrual.amount_minor === input.amount_minor
    ? 'confirm_existing' : 'review_conflict';
  return 'create_accrual';
}
