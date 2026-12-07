import type { AccountingAccountSourceKey } from '@prisma/client';
import type { PostingLine } from './accounting.service';

export type RevenueAccountIds = Readonly<Partial<Record<AccountingAccountSourceKey, string>>>;

interface RevenueContext {
  branchId: string;
  accounts: RevenueAccountIds;
}

function amount(value: bigint) {
  if (value < 0n) throw new RangeError('Accounting amounts cannot be negative');
  return value;
}

function line(context: RevenueContext, key: AccountingAccountSourceKey, debitMinor: bigint, creditMinor: bigint): PostingLine {
  const accountId = context.accounts[key];
  if (!accountId) throw new RangeError(`Missing accounting source mapping: ${key}`);
  return { accountId, branchId: context.branchId, debitMinor, creditMinor };
}

function positiveLines(lines: PostingLine[]) {
  return lines.filter(({ debitMinor, creditMinor }) => debitMinor !== 0n || creditMinor !== 0n);
}

/** Earn only the delivered amount. Deferred consideration is released first; the remainder is an open receivable. */
export function deliveredRevenueLines(input: RevenueContext & {
  amountMinor: bigint;
  deferredAppliedMinor: bigint;
  patientReceivableMinor: bigint;
  insurerReceivableMinor: bigint;
}): PostingLine[] {
  const earned = amount(input.amountMinor);
  const deferred = amount(input.deferredAppliedMinor);
  const patient = amount(input.patientReceivableMinor);
  const insurer = amount(input.insurerReceivableMinor);
  if (earned === 0n || deferred > earned || patient + insurer !== earned - deferred) throw new RangeError('Revenue allocation does not reconcile');
  return positiveLines([
    ...(deferred ? [line(input, 'deferred_service', deferred, 0n)] : []),
    ...(patient ? [line(input, 'patient_receivable', patient, 0n)] : []),
    ...(insurer ? [line(input, 'insurer_receivable', insurer, 0n)] : []),
    line(input, 'service_revenue', 0n, earned),
  ]);
}

/** An issued invoice before performance creates a receivable and deferred obligation, never earned revenue. */
export function deferredInvoiceLines(input: RevenueContext & {
  patientMinor: bigint;
  insurerMinor: bigint;
  patientTaxMinor: bigint;
  insurerTaxMinor: bigint;
  taxMinor: bigint;
}): PostingLine[] {
  const patient = amount(input.patientMinor);
  const insurer = amount(input.insurerMinor);
  const patientTax = amount(input.patientTaxMinor);
  const insurerTax = amount(input.insurerTaxMinor);
  const tax = amount(input.taxMinor);
  const service = patient + insurer;
  if (service === 0n || patientTax + insurerTax !== tax) throw new RangeError('Invoice amounts do not reconcile');
  return positiveLines([
    line(input, 'patient_receivable', patient + patientTax, 0n),
    line(input, 'insurer_receivable', insurer + insurerTax, 0n),
    line(input, 'deferred_service', 0n, service),
    ...(tax ? [line(input, 'tax_payable', 0n, tax)] : []),
  ]);
}

/** Physical receipt of an advance moves cash once and creates a patient liability. */
export function patientAdvanceReceiptLines(input: RevenueContext & {
  cashAccount: 'bank' | 'cash_drawer' | 'processor_clearing';
  amountMinor: bigint;
}): PostingLine[] {
  const received = amount(input.amountMinor);
  if (received === 0n) throw new RangeError('Receipt must be positive');
  return [line(input, input.cashAccount, received, 0n), line(input, 'patient_advance', 0n, received)];
}

/** Applying an advance is a balance transfer, not another cash receipt or revenue event. */
export function applyAdvanceLines(input: RevenueContext & { amountMinor: bigint }): PostingLine[] {
  const applied = amount(input.amountMinor);
  if (applied === 0n) throw new RangeError('Application must be positive');
  return [line(input, 'patient_advance', applied, 0n), line(input, 'patient_receivable', 0n, applied)];
}

/** A payment correction reinstates the receivable only when the matching cash movement is actually reversed. */
export function correctPatientPaymentLines(input: RevenueContext & {
  cashAccount: 'bank' | 'cash_drawer' | 'processor_clearing';
  amountMinor: bigint;
}): PostingLine[] {
  const returned = amount(input.amountMinor);
  if (returned === 0n) throw new RangeError('Correction must be positive');
  return [line(input, 'patient_receivable', returned, 0n), line(input, input.cashAccount, 0n, returned)];
}

/** Apply a retained patient credit to an invoice without moving cash. */
export function applyPatientCreditLines(input: RevenueContext & { amountMinor: bigint }): PostingLine[] {
  const applied = amount(input.amountMinor);
  if (applied === 0n) throw new RangeError('Application must be positive');
  return [line(input, 'credit_payable', applied, 0n), line(input, 'patient_receivable', 0n, applied)];
}

/** Refund a previously retained patient credit only when the corresponding cash is disbursed. */
export function refundPatientCreditLines(input: RevenueContext & {
  cashAccount: 'bank' | 'cash_drawer';
  amountMinor: bigint;
}): PostingLine[] {
  const refunded = amount(input.amountMinor);
  if (refunded === 0n) throw new RangeError('Refund must be positive');
  return [line(input, 'credit_payable', refunded, 0n), line(input, input.cashAccount, 0n, refunded)];
}

/** Reverse earned and deferred consideration, reverse tax, then retain any amount due as a patient credit. */
export function revenueCreditLines(input: RevenueContext & {
  earnedMinor: bigint;
  deferredMinor: bigint;
  taxMinor: bigint;
  receivableReductionMinor: bigint;
  patientCreditMinor: bigint;
}): PostingLine[] {
  const earned = amount(input.earnedMinor);
  const deferred = amount(input.deferredMinor);
  const tax = amount(input.taxMinor);
  const receivable = amount(input.receivableReductionMinor);
  const credit = amount(input.patientCreditMinor);
  if (earned + deferred + tax === 0n || receivable + credit !== earned + deferred + tax) {
    throw new RangeError('Credit disposition does not reconcile');
  }
  return positiveLines([
    ...(earned ? [line(input, 'service_revenue', earned, 0n)] : []),
    ...(deferred ? [line(input, 'deferred_service', deferred, 0n)] : []),
    ...(tax ? [line(input, 'tax_payable', tax, 0n)] : []),
    ...(receivable ? [line(input, 'patient_receivable', 0n, receivable)] : []),
    ...(credit ? [line(input, 'credit_payable', 0n, credit)] : []),
  ]);
}
