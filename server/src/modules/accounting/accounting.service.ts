import type { AccountingAccountSourceKey, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { holdCurrency } from '../../shared/currency-lock';
import { dateInZone } from '../../shared/time';
import { AppError, conflict, notFound } from '../../shared/errors';
import { describe, recordWithin } from '../audit/audit.service';
import { captureSourceEvent, countPostingAccounts, createAndSealJournal, findAccountingPeriod, findBookCutover, findActiveAccountingBook, findLatestSourceRevision, findAccountingSourceEvent, lockSourceEvent, markSourceForReview } from './accounting.repository';
import { isBalancedJournal } from './journal-math';
import { holdAccountingPeriods } from './period-lock';

/** Split integer minor units by non-negative weights, assigning residual units by largest remainder
 * and stable input order. This is shared by package deliverables and keeps every allocation conserved. */
export function allocateMinorUnits(total: bigint, weights: readonly bigint[]): bigint[] {
  if (total < 0n || weights.some((weight) => weight < 0n)) throw new AppError(422, 'errors.validation_error');
  if (!weights.length) return [];
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0n);
  if (weightTotal === 0n) {
    const base = total / BigInt(weights.length);
    const remainder = Number(total % BigInt(weights.length));
    return weights.map((_, index) => base + (index < remainder ? 1n : 0n));
  }
  const shares = weights.map((weight, index) => {
    const numerator = total * weight;
    return { index, amount: numerator / weightTotal, remainder: numerator % weightTotal };
  });
  let remaining = total - shares.reduce((sum, share) => sum + share.amount, 0n);
  for (const share of [...shares].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1)) {
    if (remaining === 0n) break;
    share.amount += 1n;
    remaining -= 1n;
  }
  return shares.sort((a, b) => a.index - b.index).map((share) => share.amount);
}

/** Apply the approved progressive-delivery measure once to the package, then conserve its minor units across obligations. */
export function effectiveAllocationAmounts<T extends { planned_procedure_id: string; amount_minor: bigint }>(
  lines: readonly T[], progressPercent: { toString(): string },
): Map<string, bigint> {
  const raw = progressPercent.toString();
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(raw)) throw new AppError(422, 'errors.validation_error');
  const [whole, fraction = ''] = raw.split('.');
  const basisPoints = BigInt(whole) * 100n + BigInt((fraction || '0').padEnd(2, '0'));
  if (basisPoints < 1n || basisPoints > 10_000n) throw new AppError(422, 'errors.validation_error');
  const stable = [...lines].sort((a, b) => a.planned_procedure_id.localeCompare(b.planned_procedure_id));
  const total = stable.reduce((sum, line) => sum + line.amount_minor, 0n);
  const earned = total * basisPoints / 10_000n;
  const shares = allocateMinorUnits(earned, stable.map((line) => line.amount_minor));
  return new Map(stable.map((line, index) => [line.planned_procedure_id, shares[index]]));
}

/** Split an incremental package earning or reversal between billed obligation and unbilled services. */
export function classifyPackageDelta(current: bigint, previouslyPosted: bigint, billedCoverage: bigint) {
  const delta = current - previouslyPosted;
  if (delta >= 0n) {
    const billedCapacity = billedCoverage > previouslyPosted ? billedCoverage - previouslyPosted : 0n;
    const deferred = delta < billedCapacity ? delta : billedCapacity;
    return { delta, deferredDelta: deferred, unbilledDelta: delta - deferred };
  }
  const reverse = -delta;
  const previouslyBilled = previouslyPosted < billedCoverage ? previouslyPosted : billedCoverage;
  const deferredReverse = reverse < previouslyBilled ? reverse : previouslyBilled;
  return { delta, deferredDelta: -deferredReverse, unbilledDelta: delta + deferredReverse };
}

type SourceEvidence = Omit<Prisma.AccountingSourceEventCreateManyInput, 'id' | 'status' | 'captured_at'>;

/** Called within the transaction that records the source evidence. */
export async function captureAccountingSource(tx: Prisma.TransactionClient, evidence: SourceEvidence) {
  const { organization_id, book_id, effective_day, payload_hash } = evidence;
  const day = new Date(effective_day);
  if (!Number.isFinite(day.getTime())) throw new AppError(422, 'errors.validation_error');
  const effectiveDate = day.toISOString().slice(0, 10);
  const month = `${effectiveDate.slice(0, 7)}-01`;
  await holdCurrency(tx, organization_id);
  const book = await findBookCutover(tx, organization_id, book_id);
  if (!book) throw notFound();
  if (effectiveDate < book.cutover_day.toISOString().slice(0, 10)) throw conflict();
  await holdAccountingPeriods(tx, book_id, [month], 'shared');
  const period = await findAccountingPeriod(tx, organization_id, book_id, new Date(month));
  const event = await captureSourceEvent(tx, {
    ...evidence,
    status: period?.status === 'published' ? 'review' : 'pending',
  });
  if (event.payload_hash !== payload_hash ||
      event.predecessor_id !== (evidence.predecessor_id ?? null) ||
      event.effective_day.toISOString().slice(0, 10) !== effectiveDate) {
    throw conflict();
  }
  return event;
}

export interface PostingLine {
  accountId: string;
  branchId: string;
  debitMinor: bigint;
  creditMinor: bigint;
}

interface PostSource {
  organizationId: string;
  bookId: string;
  eventId: string;
  payloadHash: string;
  postingMonth: string;
  actorId: string | null;
  approvalId?: string;
  lines: readonly PostingLine[];
}

/** Post inside a tenant transaction. The caller supplies lines derived from approved source evidence. */
export async function postAccountingSource(tx: Prisma.TransactionClient, input: PostSource) {
  const { organizationId, bookId, eventId, postingMonth, lines } = input;
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(postingMonth) || postingMonth.startsWith('0000')) {
    throw new AppError(422, 'errors.validation_error');
  }

  await holdCurrency(tx, organizationId);
  await holdAccountingPeriods(tx, bookId, [postingMonth], 'shared');
  const event = await lockSourceEvent(tx, organizationId, bookId, eventId);
  if (!event) throw notFound();
  if (event.payload_hash !== input.payloadHash) throw conflict();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true };
  if (event.status !== 'pending') throw conflict();
  if (!isBalancedJournal(lines)) throw new AppError(422, 'errors.validation_error');

  const period = await findAccountingPeriod(tx, organizationId, bookId, new Date(`${postingMonth}T00:00:00Z`));
  if (!period || period.status === 'published') throw conflict();
  const { book } = period;
  if (!book.activated_at || book.currency !== book.organization.currency || event.effective_day < book.cutover_day) {
    throw conflict();
  }
  const accountIds = [...new Set(lines.map(({ accountId }) => accountId))];
  if (await countPostingAccounts(tx, organizationId, bookId, accountIds) !== accountIds.length) {
    throw new AppError(422, 'errors.validation_error');
  }
  const journalId = await createAndSealJournal(tx, {
    organization_id: organizationId,
    book_id: bookId,
    period_id: period.id,
    event_id: event.id,
    effective_day: event.effective_day,
    actor_id: input.actorId,
    approval_id: input.approvalId,
  }, lines.map((line) => ({
    account_id: line.accountId,
    branch_id: line.branchId,
    debit_minor: line.debitMinor,
    credit_minor: line.creditMinor,
  })));
  await recordWithin(tx, {
    organization_id: organizationId,
    user_id: input.actorId,
    system_actor: input.actorId === null,
    action: 'create',
    entity_type: 'accounting_journal',
    entity_id: journalId,
    description: describe('create', 'accounting_journal', journalId),
    changes: { event_id: { before: null, after: event.id }, period_id: { before: null, after: period.id } },
  });
  return { journalId, replayed: false };
}

/** Translate an unambiguous delivered-procedure revision into a journal; unresolved evidence is retained for finance review. */
export async function postProcedureDelivery(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await lockSourceEvent(tx, input.organizationId, input.bookId, input.eventId);
  if (!event) throw notFound();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true, review: false };
  if (event.source_kind !== 'procedure' || event.event_kind !== 'delivery') throw conflict();
  const payload = event.payload as Record<string, unknown>;
  let packageDelta: bigint | null = null;
  if (payload.package_allocation_minor !== undefined || payload.review_code === 'package_allocation_required') {
    const allocationId = typeof payload.allocation_id === 'string' ? payload.allocation_id : null;
    const plannedProcedureId = typeof payload.planned_procedure_id === 'string' ? payload.planned_procedure_id : null;
    const amount = typeof payload.package_allocation_minor === 'string' && /^(0|[1-9]\d*)$/.test(payload.package_allocation_minor)
      ? BigInt(payload.package_allocation_minor) : null;
    const allocation = allocationId && plannedProcedureId ? await tx.treatmentPlanAllocation.findFirst({
      where: { id: allocationId, organization_id: input.organizationId, book_id: input.bookId, status: 'approved',
        version: typeof payload.allocation_version === 'number' ? payload.allocation_version : -1,
        lines: { some: { planned_procedure_id: plannedProcedureId } } },
      include: { lines: true },
    }) : null;
    const approvedAmount = allocation
      ? payload.status === 'completed' ? effectiveAllocationAmounts(allocation.lines, allocation.progress_percent).get(plannedProcedureId!) : 0n
      : undefined;
    if (!allocation || amount === null || amount !== approvedAmount || payload.review_code === 'package_allocation_required') {
      await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
      return { journalId: null, replayed: false, review: true };
    }
    const previousPosted = await tx.accountingSourceEvent.findFirst({
      where: { organization_id: input.organizationId, book_id: input.bookId, source_kind: 'procedure', source_id: event.source_id,
        event_kind: 'delivery', status: 'posted', source_version: { lt: event.source_version } },
      orderBy: { source_version: 'desc' }, select: { payload: true },
    });
    const previousAmount = previousPosted?.payload && typeof (previousPosted.payload as Record<string, unknown>).package_allocation_minor === 'string'
      ? BigInt((previousPosted.payload as Record<string, unknown>).package_allocation_minor as string) : 0n;
    packageDelta = amount - previousAmount;
  }
  const delta = packageDelta ?? (typeof payload.delta_minor === 'string' && /^-?(0|[1-9]\d*)$/.test(payload.delta_minor)
    ? BigInt(payload.delta_minor) : null);
  const branchId = typeof payload.branch_id === 'string' ? payload.branch_id : null;
  const deferredDelta = typeof payload.deferred_delta_minor === 'string' && /^-?(0|[1-9]\d*)$/.test(payload.deferred_delta_minor)
    ? BigInt(payload.deferred_delta_minor) : 0n;
  const unbilledDelta = typeof payload.unbilled_delta_minor === 'string' && /^-?(0|[1-9]\d*)$/.test(payload.unbilled_delta_minor)
    ? BigInt(payload.unbilled_delta_minor) : (delta ?? 0n);
  if (delta === null || !branchId || deferredDelta + unbilledDelta !== delta) throw conflict();
  if (delta === 0n) {
    await tx.accountingSourceEvent.update({
      where: { organization_id_book_id_id: { organization_id: input.organizationId, book_id: input.bookId, id: input.eventId } },
      data: { status: 'posted', processed_at: new Date(), next_attempt_at: null, last_error_code: null },
    });
    return { journalId: null, replayed: false, review: false };
  }
  const [revenue, deferred, unbilled] = await Promise.all([
    tx.accountingAccount.findUnique({ where: { organization_id_book_id_source_mapping: {
      organization_id: input.organizationId, book_id: input.bookId, source_mapping: 'service_revenue',
    } } }),
    tx.accountingAccount.findUnique({ where: { organization_id_book_id_source_mapping: {
      organization_id: input.organizationId, book_id: input.bookId, source_mapping: 'deferred_service',
    } } }),
    tx.accountingAccount.findUnique({ where: { organization_id_book_id_source_mapping: {
      organization_id: input.organizationId, book_id: input.bookId, source_mapping: 'unbilled_service',
    } } }),
  ]);
  if (!revenue || !revenue.allows_posting || revenue.retired_at ||
      (deferredDelta !== 0n && (!deferred || !deferred.allows_posting || deferred.retired_at)) ||
      (unbilledDelta !== 0n && (!unbilled || !unbilled.allows_posting || unbilled.retired_at))) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  const postingMonth = `${event.effective_day.toISOString().slice(0, 7)}-01`;
  const signedLine = (accountId: string, value: bigint): PostingLine | null => value === 0n ? null : ({
    accountId, branchId,
    debitMinor: value > 0n ? value : 0n,
    creditMinor: value < 0n ? -value : 0n,
  });
  const lines = [
    deferredDelta !== 0n ? signedLine(deferred!.id, deferredDelta) : null,
    unbilledDelta !== 0n ? signedLine(unbilled!.id, unbilledDelta) : null,
    delta > 0n
      ? { accountId: revenue.id, branchId, debitMinor: 0n, creditMinor: delta }
      : { accountId: revenue.id, branchId, debitMinor: -delta, creditMinor: 0n },
  ].filter((line): line is PostingLine => line !== null);
  return {
    ...(await postAccountingSource(tx, {
      organizationId: input.organizationId, bookId: input.bookId, eventId: input.eventId,
      payloadHash: event.payload_hash, postingMonth, actorId: input.actorId,
      lines,
    })), review: false,
  };
}

/** Post an actual patient receipt or refund only when the custody account is explicit. */
export async function postPatientPaymentMovement(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await findAccountingSourceEvent(tx, input.organizationId, input.bookId, input.eventId);
  if (!event) throw notFound();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true, review: false };
  const payload = event.payload as Record<string, unknown>;
  const isAdvanceReceipt = event.source_kind === 'patient_advance' && event.event_kind === 'movement' && payload.movement_kind === 'receipt';
  if ((!isAdvanceReceipt && event.source_kind !== 'patient_payment') || (!isAdvanceReceipt && !['receipt', 'refund'].includes(event.event_kind))) throw conflict();
  const amount = typeof payload.amount_minor === 'string' && /^(0|[1-9]\d*)$/.test(payload.amount_minor)
    ? BigInt(payload.amount_minor) : null;
  const branchId = typeof payload.branch_id === 'string' ? payload.branch_id : null;
  const method = payload.payment_method;
  const cashKey = method === 'cash' ? 'cash_drawer' : method === 'card' ? 'processor_clearing' : method === 'bank_transfer' ? 'bank' : null;
  if (!cashKey || amount === null || amount <= 0n || !branchId) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  const cash = await tx.accountingAccount.findUnique({ where: { organization_id_book_id_source_mapping: {
    organization_id: input.organizationId, book_id: input.bookId, source_mapping: cashKey,
  } } });
  const otherKey = isAdvanceReceipt ? 'patient_advance' : event.event_kind === 'receipt' ? 'patient_receivable'
    : payload.refund_kind === 'payment_error' ? 'patient_receivable' : 'credit_payable';
  const offset = await tx.accountingAccount.findUnique({ where: { organization_id_book_id_source_mapping: {
    organization_id: input.organizationId, book_id: input.bookId, source_mapping: otherKey,
  } } });
  if (!cash || !offset || !cash.allows_posting || !offset.allows_posting || cash.retired_at || offset.retired_at) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  const receipt = isAdvanceReceipt || event.event_kind === 'receipt';
  const lines: PostingLine[] = receipt ? [
    { accountId: cash.id, branchId, debitMinor: amount, creditMinor: 0n },
    { accountId: offset.id, branchId, debitMinor: 0n, creditMinor: amount },
  ] : [
    { accountId: offset.id, branchId, debitMinor: amount, creditMinor: 0n },
    { accountId: cash.id, branchId, debitMinor: 0n, creditMinor: amount },
  ];
  return {
    ...(await postAccountingSource(tx, {
      organizationId: input.organizationId, bookId: input.bookId, eventId: input.eventId,
      payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`,
      actorId: input.actorId, lines,
    })), review: false,
  };
}

/** Post the frozen payer and output-tax allocation captured when an invoice was issued. */
export async function postIssuedInvoice(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await findAccountingSourceEvent(tx, input.organizationId, input.bookId, input.eventId);
  if (!event) throw notFound();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true, review: false };
  if (event.source_kind !== 'invoice' || event.event_kind !== 'issued') throw conflict();
  const payload = event.payload as Record<string, unknown>;
  const minor = (key: string) => typeof payload[key] === 'string' && /^(0|[1-9]\d*)$/.test(payload[key] as string)
    ? BigInt(payload[key] as string) : null;
  const subtotal = minor('subtotal_minor');
  const patient = minor('patient_total_minor');
  const insurer = minor('insurer_total_minor');
  const tax = minor('tax_minor');
  const earned = minor('earned_minor');
  const deferredAmount = minor('deferred_minor');
  const branchId = typeof payload.branch_id === 'string' ? payload.branch_id : null;
  if (subtotal === null || patient === null || insurer === null || tax === null || earned === null || deferredAmount === null ||
      earned + deferredAmount !== subtotal || !branchId || patient + insurer !== subtotal + tax) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  if (subtotal + tax === 0n) {
    await tx.accountingSourceEvent.update({
      where: { organization_id_book_id_id: { organization_id: input.organizationId, book_id: input.bookId, id: input.eventId } },
      data: { status: 'posted', processed_at: new Date(), next_attempt_at: null, last_error_code: null },
    });
    return { journalId: null, replayed: false, review: false };
  }
  const keys = [
    ...(patient > 0n ? ['patient_receivable'] as const : []),
    ...(insurer > 0n ? ['insurer_receivable'] as const : []),
    ...(earned > 0n ? ['unbilled_service'] as const : []),
    ...(deferredAmount > 0n ? ['deferred_service'] as const : []),
    ...(tax > 0n ? ['tax_payable'] as const : []),
  ];
  const found = await tx.accountingAccount.findMany({
    where: { organization_id: input.organizationId, book_id: input.bookId, source_mapping: { in: [...keys] }, allows_posting: true, retired_at: null },
  });
  const byKey = new Map(found.map((account) => [account.source_mapping, account]));
  const line = (key: typeof keys[number], debitMinor: bigint, creditMinor: bigint): PostingLine | null => {
    if (debitMinor === 0n && creditMinor === 0n) return null;
    const account = byKey.get(key);
    return account ? { accountId: account.id, branchId, debitMinor, creditMinor } : null;
  };
  const lines = [
    line('patient_receivable', patient, 0n),
    line('insurer_receivable', insurer, 0n),
    line('unbilled_service', 0n, earned),
    line('deferred_service', 0n, deferredAmount),
    line('tax_payable', 0n, tax),
  ].filter((value): value is PostingLine => value !== null);
  if (lines.length < 2 || keys.some((key) => !byKey.has(key)) || !isBalancedJournal(lines)) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  return {
    ...(await postAccountingSource(tx, {
      organizationId: input.organizationId, bookId: input.bookId, eventId: input.eventId,
      payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`,
      actorId: input.actorId, lines,
    })), review: false,
  };
}

/** Post a tax-aware credit note without changing the source invoice or its delivery history. */
export async function postInvoiceCreditMovement(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await findAccountingSourceEvent(tx, input.organizationId, input.bookId, input.eventId);
  if (!event) throw notFound();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true, review: false };
  if (event.source_kind !== 'invoice' || event.event_kind !== 'movement') throw conflict();
  const payload = event.payload as Record<string, unknown>;
  const parse = (key: string) => typeof payload[key] === 'string' && /^(0|[1-9]\d*)$/.test(payload[key] as string) ? BigInt(payload[key] as string) : null;
  const branchId = typeof payload.branch_id === 'string' ? payload.branch_id : null;
  const kind = payload.movement_kind;
  const keys: AccountingAccountSourceKey[] = kind === 'credit_note' ? ['service_revenue', 'deferred_service', 'tax_payable', 'patient_receivable', 'insurer_receivable', 'credit_payable']
    : kind === 'credit_application' ? ['credit_payable', 'patient_receivable'] : [];
  const patientTax = parse('patient_tax_minor');
  const insurerTax = parse('insurer_tax_minor');
  const amounts = kind === 'credit_note'
    ? { earned: parse('earned_net_minor'), deferred: parse('deferred_net_minor'), tax: patientTax === null || insurerTax === null ? null : patientTax + insurerTax, patientAr: parse('patient_ar_minor'), insurerAr: parse('insurer_ar_minor'), liability: parse('credit_liability_minor') }
    : { earned: 0n, deferred: 0n, tax: 0n, patientAr: 0n, insurerAr: 0n, liability: parse('amount_minor') };
  const valid = branchId && keys.length && Object.values(amounts).every((amount) => amount !== null && amount >= 0n);
  if (!valid || (kind === 'credit_note' && (amounts.earned! + amounts.deferred! + amounts.tax! !== (parse('patient_gross_minor') ?? -1n) + (parse('insurer_gross_minor') ?? -1n)
      || amounts.patientAr! + amounts.insurerAr! + amounts.liability! !== (parse('patient_gross_minor') ?? -1n) + (parse('insurer_gross_minor') ?? -1n)))) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId, 'invalid_invoice_credit_payload');
    return { journalId: null, replayed: false, review: true };
  }
  const accounts = await tx.accountingAccount.findMany({ where: { organization_id: input.organizationId, book_id: input.bookId,
    source_mapping: { in: keys }, allows_posting: true, retired_at: null } });
  const map = new Map(accounts.map((account) => [account.source_mapping, account]));
  const lines: PostingLine[] = [];
  const add = (key: string, debit: bigint, credit: bigint) => {
    if (debit === 0n && credit === 0n) return true;
    const account = map.get(key as AccountingAccountSourceKey);
    if (!account) return false;
    lines.push({ accountId: account.id, branchId, debitMinor: debit, creditMinor: credit });
    return true;
  };
  const ready = kind === 'credit_note'
    ? add('service_revenue', amounts.earned!, 0n) && add('deferred_service', amounts.deferred!, 0n) && add('tax_payable', amounts.tax!, 0n)
      && add('patient_receivable', 0n, amounts.patientAr!) && add('insurer_receivable', 0n, amounts.insurerAr!) && add('credit_payable', 0n, amounts.liability!)
    : add('credit_payable', amounts.liability!, 0n) && add('patient_receivable', 0n, amounts.liability!);
  if (!ready || !isBalancedJournal(lines)) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId, ready ? 'unbalanced_invoice_credit' : 'invoice_credit_account_mapping_missing');
    return { journalId: null, replayed: false, review: true };
  }
  return { ...(await postAccountingSource(tx, { organizationId: input.organizationId, bookId: input.bookId, eventId: event.id,
    payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId, lines })), review: false };
}

interface InsurerAllocationSnapshot { invoice_id: string; branch_id: string; amount: { toString(): string } }
interface InsurerPaymentSnapshot {
  id: string; organization_id: string; branch_id: string; insurance_company_id: string; method: string;
  payment_date: Date; amount: { toString(): string }; reversal_reason?: string | null;
}

export async function captureInsurerPaymentMovement(
  tx: Prisma.TransactionClient,
  payment: InsurerPaymentSnapshot,
  allocations: readonly InsurerAllocationSnapshot[],
  reversedAt?: Date,
) {
  const book = await findActiveAccountingBook(tx, payment.organization_id);
  if (!book?.activated_at) return null;
  const prior = await findLatestSourceRevision(tx, payment.organization_id, book.id, 'insurer_payment', payment.id, 'movement');
  if (reversedAt && !prior) return null;
  // `payment_date` is a day. `reversedAt` is an instant, and its day is the clinic's (#973).
  const effectiveDay = reversedAt ? dateInZone(reversedAt, book.timezone) : payment.payment_date.toISOString().slice(0, 10);
  if (effectiveDay < book.cutover_day.toISOString().slice(0, 10)) return null;
  const amountMinor = decimalMinor(payment.amount, book.minor_digits);
  const allocationPayload = allocations.map((allocation) => ({
    invoice_id: allocation.invoice_id,
    branch_id: allocation.branch_id,
    amount_minor: decimalMinor(allocation.amount, book.minor_digits).toString(),
  }));
  const allocated = allocationPayload.reduce((sum, allocation) => sum + BigInt(allocation.amount_minor), 0n);
  if (allocated > amountMinor) throw new AppError(422, 'errors.validation_error');
  const payload = {
    branch_id: payment.branch_id,
    insurance_company_id: payment.insurance_company_id,
    payment_method: payment.method,
    amount_minor: amountMinor.toString(),
    unapplied_minor: (amountMinor - allocated).toString(),
    currency: book.currency,
    allocations: allocationPayload,
  };
  return captureAccountingSource(tx, {
    organization_id: payment.organization_id,
    book_id: book.id,
    source_kind: 'insurer_payment',
    source_id: payment.id,
    event_kind: 'movement',
    source_version: (prior?.source_version ?? 0) + 1,
    predecessor_id: prior?.id ?? null,
    effective_day: new Date(`${effectiveDay}T00:00:00.000Z`),
    payload: { ...payload, reversal: Boolean(reversedAt), reversal_reason: reversedAt ? (payment.reversal_reason ?? null) : null },
    payload_hash: createHash('sha256').update(JSON.stringify({ ...payload, reversal: Boolean(reversedAt), reversal_reason: reversedAt ? (payment.reversal_reason ?? null) : null })).digest('hex'),
  });
}

/**
 * Capture money of a recorded receipt that was allocated to invoices afterwards, which the strict visit policy does through an approval (#974). The receipt is
 * in the bank already, so this moves the amount from unapplied insurer money to the invoices' receivable. A receipt the books never saw has nothing to move.
 */
export async function captureInsurerPaymentAllocation(
  tx: Prisma.TransactionClient,
  payment: InsurerPaymentSnapshot,
  allocations: readonly InsurerAllocationSnapshot[],
  allocatedAt: Date,
) {
  const book = await findActiveAccountingBook(tx, payment.organization_id);
  if (!book?.activated_at) return null;
  const receipt = await findLatestSourceRevision(tx, payment.organization_id, book.id, 'insurer_payment', payment.id, 'movement');
  if (!receipt) return null;
  const prior = await findLatestSourceRevision(tx, payment.organization_id, book.id, 'insurer_payment', payment.id, 'allocation');
  const allocationPayload = allocations.map((allocation) => ({
    invoice_id: allocation.invoice_id,
    branch_id: allocation.branch_id,
    amount_minor: decimalMinor(allocation.amount, book.minor_digits).toString(),
  }));
  const payload = {
    branch_id: payment.branch_id,
    insurance_company_id: payment.insurance_company_id,
    payment_method: payment.method,
    amount_minor: allocationPayload.reduce((sum, allocation) => sum + BigInt(allocation.amount_minor), 0n).toString(),
    unapplied_minor: '0',
    currency: book.currency,
    allocations: allocationPayload,
    reversal: false,
  };
  return captureAccountingSource(tx, {
    organization_id: payment.organization_id,
    book_id: book.id,
    source_kind: 'insurer_payment',
    source_id: payment.id,
    event_kind: 'allocation',
    source_version: (prior?.source_version ?? 0) + 1,
    predecessor_id: receipt.id,
    effective_day: new Date(`${dateInZone(allocatedAt, book.timezone)}T00:00:00.000Z`),
    payload,
    payload_hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
  });
}

/** Post a receipt, its reversal, or an allocation. An allocation is funded by the unapplied money of its receipt where the other two move the bank. */
export async function postInsurerPaymentMovement(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await findAccountingSourceEvent(tx, input.organizationId, input.bookId, input.eventId);
  if (!event) throw notFound();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true, review: false };
  if (event.source_kind !== 'insurer_payment' || !['movement', 'allocation'].includes(event.event_kind)) throw conflict();
  const funding = event.event_kind === 'allocation' ? 'unapplied_insurer' : 'bank';
  const payload = event.payload as Record<string, unknown>;
  const parse = (value: unknown) => typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) ? BigInt(value) : null;
  const amount = parse(payload.amount_minor);
  const unapplied = parse(payload.unapplied_minor);
  const branchId = typeof payload.branch_id === 'string' ? payload.branch_id : null;
  if (payload.payment_method !== 'bank_transfer' || amount === null || amount <= 0n || unapplied === null || unapplied > amount || !branchId || !Array.isArray(payload.allocations)) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  const allocations: Array<{ branch_id: string; amount_minor: string }> = [];
  for (const value of payload.allocations) {
    if (!value || typeof value !== 'object') {
      await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
      return { journalId: null, replayed: false, review: true };
    }
    const row = value as Record<string, unknown>;
    if (typeof row.branch_id !== 'string' || typeof row.amount_minor !== 'string' || parse(row.amount_minor) === null) {
      await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
      return { journalId: null, replayed: false, review: true };
    }
    allocations.push({ branch_id: row.branch_id, amount_minor: row.amount_minor });
  }
  const allocationTotal = allocations.reduce((sum, row) => sum + BigInt(row.amount_minor), 0n);
  if (allocationTotal + unapplied !== amount) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  const reversal = payload.reversal === true;
  const mappingKeys = new Set<string>([funding, ...(unapplied ? ['unapplied_insurer'] : []), ...(allocationTotal ? ['insurer_receivable'] : [])]);
  const accounts = await tx.accountingAccount.findMany({ where: {
    organization_id: input.organizationId, book_id: input.bookId,
    source_mapping: { in: [...mappingKeys] as never },
    allows_posting: true, retired_at: null,
  } });
  const mapped = new Map(accounts.map((account) => [account.source_mapping, account]));
  if ([...mappingKeys].some((key) => !mapped.has(key as never))) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  const lines: PostingLine[] = [];
  const funded = mapped.get(funding)!;
  lines.push({ accountId: funded.id, branchId, debitMinor: reversal ? 0n : amount, creditMinor: reversal ? amount : 0n });
  for (const allocation of allocations) {
    const value = BigInt(allocation.amount_minor);
    if (!value) continue;
    const account = mapped.get('insurer_receivable')!;
    lines.push({ accountId: account.id, branchId: allocation.branch_id, debitMinor: reversal ? value : 0n, creditMinor: reversal ? 0n : value });
  }
  if (unapplied) {
    const account = mapped.get('unapplied_insurer')!;
    lines.push({ accountId: account.id, branchId, debitMinor: reversal ? unapplied : 0n, creditMinor: reversal ? 0n : unapplied });
  }
  return {
    ...(await postAccountingSource(tx, {
      organizationId: input.organizationId, bookId: input.bookId, eventId: input.eventId,
      payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId, lines,
    })), review: false,
  };
}

interface ProcedureDeliverySnapshot {
  id: string;
  organization_id: string;
  encounter_id: string;
  patient_id: string;
  provider_id: string;
  service_id: string | null;
  planned_procedure_id: string | null;
  treatment_plan_id: string | null;
  branch_id?: string;
  status: string;
  performed_at: Date;
  quantity: number;
  unit_price: { toString(): string };
  discount: { toString(): string };
  total_price: { toString(): string };
}

function decimalMinor(value: { toString(): string }, digits: number): bigint {
  const raw = value.toString();
  if (!/^\d+(?:\.\d+)?$/.test(raw)) throw new AppError(422, 'errors.validation_error');
  const [whole, fraction = ''] = raw.split('.');
  const scale = 10n ** BigInt(digits);
  let minor = BigInt(whole) * scale + BigInt((fraction.slice(0, digits) || '0').padEnd(digits, '0'));
  if ((fraction[digits] ?? '0') >= '5') minor += 1n;
  return minor;
}

/** Invoice balances can be negative when a payer has overpaid; source amounts remain non-negative. */
function signedDecimalMinor(value: { toString(): string }, digits: number): bigint {
  const raw = value.toString();
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) throw new AppError(422, 'errors.validation_error');
  const negative = raw.startsWith('-');
  const magnitude = decimalMinor({ toString: () => negative ? raw.slice(1) : raw }, digits);
  return negative ? -magnitude : magnitude;
}

/** Net package amount invoiced for one approved deliverable, allocated by the signed package amounts. */
export async function packageBilledCoverageMinor(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; bookId: string; allocationId: string; plannedProcedureId: string; minorDigits: number },
): Promise<bigint> {
  const allocation = await tx.treatmentPlanAllocation.findFirst({ where: { id: input.allocationId, organization_id: input.organizationId,
    book_id: input.bookId, status: 'approved' }, include: { lines: true } });
  if (!allocation) return 0n;
  const planned = await tx.plannedProcedure.findMany({ where: { id: { in: allocation.lines.map((line) => line.planned_procedure_id) }, organization_id: input.organizationId },
    select: { id: true, treatment_phase_id: true } });
  const phaseById = new Map(planned.map((item) => [item.id, item.treatment_phase_id]));
  const effective = effectiveAllocationAmounts(allocation.lines, allocation.progress_percent);
  const target = allocation.lines.find((line) => line.planned_procedure_id === input.plannedProcedureId);
  if (!target) return 0n;
  const targetAmount = effective.get(input.plannedProcedureId) ?? 0n;
  const targetPhase = phaseById.get(input.plannedProcedureId);
  if (!targetPhase) return 0n;
  const invoiceLines = await tx.invoiceItem.findMany({ where: { organization_id: input.organizationId, plan_agreement_id: allocation.agreement_id,
    invoice: { status: { in: ['issued', 'partially_paid', 'overdue', 'paid', 'refunded'] } } },
    select: { total: true, treatment_phase_id: true } });
  let covered = 0n;
  for (const invoiceLine of invoiceLines) {
    const obligations = allocation.lines.filter((line) => !invoiceLine.treatment_phase_id || phaseById.get(line.planned_procedure_id) === invoiceLine.treatment_phase_id)
      .sort((a, b) => a.planned_procedure_id.localeCompare(b.planned_procedure_id));
    const weights = obligations.map((line) => effective.get(line.planned_procedure_id) ?? 0n);
    const obligationTotal = weights.reduce((sum, value) => sum + value, 0n);
    if (!obligationTotal) continue;
    const invoiceAmount = decimalMinor(invoiceLine.total, input.minorDigits);
    const allocatedInvoice = invoiceAmount < obligationTotal ? invoiceAmount : obligationTotal;
    const shares = allocateMinorUnits(allocatedInvoice, weights);
    const index = obligations.findIndex((line) => line.planned_procedure_id === input.plannedProcedureId);
    if (invoiceLine.treatment_phase_id && invoiceLine.treatment_phase_id !== targetPhase) continue;
    if (index >= 0) covered += shares[index];
  }
  return covered < targetAmount ? covered : targetAmount;
}

const procedureFinancialSnapshot = (row: ProcedureDeliverySnapshot, branchId: string) => ({
  status: row.status,
  branch_id: branchId,
  patient_id: row.patient_id,
  provider_id: row.provider_id,
  service_id: row.service_id,
  planned_procedure_id: row.planned_procedure_id,
  treatment_plan_id: row.treatment_plan_id,
  performed_at: row.performed_at.toISOString(),
  quantity: row.quantity,
  unit_price: row.unit_price.toString(),
  discount: row.discount.toString(),
  total_price: row.total_price.toString(),
});

/** Persist the performed-service evidence inside the clinical source transaction; posting can safely retry later. */
export async function captureProcedureDelivery(
  tx: Prisma.TransactionClient,
  current: ProcedureDeliverySnapshot,
  previous: ProcedureDeliverySnapshot | null = null,
  branchId: string,
) {
  const book = await findActiveAccountingBook(tx, current.organization_id);
  if (!book?.activated_at) return null;
  const effectiveDay = dateInZone(current.performed_at, book.timezone);
  if (effectiveDay < book.cutover_day.toISOString().slice(0, 10)) return null;

  // Fixed-price plans must not recognize the standalone procedure price as package revenue.
  // Until an approved, versioned deliverable allocation exists, retain the evidence for review.
  const plan = current.treatment_plan_id ? await tx.treatmentPlan.findFirst({
    where: { id: current.treatment_plan_id, organization_id: current.organization_id },
    select: { pricing_mode: true, phases: { where: { deleted_at: null }, select: { procedures: { where: { deleted_at: null }, select: { id: true, status: true, final_price: true } } } } },
  }) : null;
  const needsPackageAllocation = plan?.pricing_mode === 'fixed_plan' &&
    (current.status === 'completed' || previous?.status === 'completed');

  const currentNet = current.status === 'completed' ? decimalMinor(current.total_price, book.minor_digits) : 0n;
  const previousNet = previous?.status === 'completed' ? decimalMinor(previous.total_price, book.minor_digits) : 0n;
  let packageCurrent = currentNet;
  let packagePrevious = previousNet;
  let packageReviewCode: string | null = null;
  let packageAllocationId: string | null = null;
  let packageAllocationVersion: number | null = null;
  let packageCurrentDeferred = 0n;
  let packagePreviousDeferred = 0n;
  let packageBilledCoverage = 0n;
  if (needsPackageAllocation) {
    const agreement = await tx.planAgreement.findFirst({ where: { treatment_plan_id: current.treatment_plan_id!, superseded_at: null }, orderBy: { version: 'desc' } });
    const allocation = agreement ? await tx.treatmentPlanAllocation.findFirst({
      where: { organization_id: current.organization_id, book_id: book.id, treatment_plan_id: current.treatment_plan_id!, agreement_id: agreement.id, status: 'approved' },
      orderBy: { version: 'desc' }, include: { lines: true },
    }) : null;
    const allocationLine = allocation?.lines.find((line) => line.planned_procedure_id === current.planned_procedure_id);
    if (!agreement || !allocation || !allocationLine || agreement.pricing_mode !== 'fixed_plan' || current.planned_procedure_id === null) {
      packageReviewCode = 'package_allocation_required';
    } else {
      packageAllocationId = allocation.id;
      packageAllocationVersion = allocation.version;
      const effectiveAmount = effectiveAllocationAmounts(allocation.lines, allocation.progress_percent).get(current.planned_procedure_id!) ?? 0n;
      packageCurrent = current.status === 'completed' ? effectiveAmount : 0n;
      packagePrevious = previous?.status === 'completed' ? effectiveAmount : 0n;
      packageBilledCoverage = await packageBilledCoverageMinor(tx, { organizationId: current.organization_id, bookId: book.id,
        allocationId: allocation.id, plannedProcedureId: current.planned_procedure_id!, minorDigits: book.minor_digits });
      const currentDeferred = packageCurrent < packageBilledCoverage ? packageCurrent : packageBilledCoverage;
      const previousDeferred = packagePrevious < packageBilledCoverage ? packagePrevious : packageBilledCoverage;
      packageCurrentDeferred = currentDeferred;
      packagePreviousDeferred = previousDeferred;
    }
  }
  const billingLineWhere: Prisma.InvoiceItemWhereInput = {
    organization_id: current.organization_id,
    OR: [
      { procedure_id: current.id },
      ...(current.planned_procedure_id ? [{ planned_procedure_id: current.planned_procedure_id }] : []),
    ],
    invoice: { status: { in: ['issued', 'partially_paid', 'overdue', 'paid', 'refunded'] } },
  };
  const billedLines = await tx.invoiceItem.findMany({ where: billingLineWhere, select: { total: true } });
  const billedMinor = billedLines.reduce((sum, line) => sum + decimalMinor(line.total, book.minor_digits), 0n);
  const recognizedCurrent = needsPackageAllocation && !packageReviewCode ? packageCurrent : currentNet;
  const recognizedPrevious = needsPackageAllocation && !packageReviewCode ? packagePrevious : previousNet;
  const currentDeferred = needsPackageAllocation && !packageReviewCode ? packageCurrentDeferred
    : recognizedCurrent < billedMinor ? recognizedCurrent : billedMinor;
  const previousDeferred = needsPackageAllocation && !packageReviewCode ? packagePreviousDeferred
    : recognizedPrevious < billedMinor ? recognizedPrevious : billedMinor;
  const packageDeltas = needsPackageAllocation && !packageReviewCode
    ? classifyPackageDelta(packageCurrent, packagePrevious, packageBilledCoverage)
    : null;
  const deferredDelta = packageDeltas?.deferredDelta ?? currentDeferred - previousDeferred;
  const unbilledDelta = packageDeltas?.unbilledDelta ?? (recognizedCurrent - currentDeferred) - (recognizedPrevious - previousDeferred);
  const snapshot = { ...procedureFinancialSnapshot(current, branchId), recognized_minor: recognizedCurrent.toString(), deferred_minor: currentDeferred.toString(),
    unbilled_minor: (recognizedCurrent - currentDeferred).toString() };
  if (previous && JSON.stringify(snapshot) === JSON.stringify({ ...procedureFinancialSnapshot(previous, branchId),
    recognized_minor: recognizedPrevious.toString(), deferred_minor: previousDeferred.toString(), unbilled_minor: (recognizedPrevious - previousDeferred).toString() })) return null;

  const prior = await findLatestSourceRevision(tx, current.organization_id, book.id, 'procedure', current.id, 'delivery');
  const sourceVersion = (prior?.source_version ?? 0) + 1;
  const payload = {
    ...snapshot,
    planned_procedure_id: current.planned_procedure_id,
    treatment_plan_id: current.treatment_plan_id,
    net_minor: needsPackageAllocation ? currentNet.toString() : recognizedCurrent.toString(),
    ...(needsPackageAllocation ? { package_allocation_minor: packageCurrent.toString(), ...(packageAllocationId ? {
      allocation_id: packageAllocationId, allocation_version: packageAllocationVersion,
      package_deferred_minor: packageCurrentDeferred.toString(), package_unbilled_minor: (packageCurrent - packageCurrentDeferred).toString(),
    } : {}) } : {}),
    delta_minor: (needsPackageAllocation ? packageCurrent - packagePrevious : currentNet - previousNet).toString(),
    deferred_delta_minor: deferredDelta.toString(),
    unbilled_delta_minor: unbilledDelta.toString(),
    ...(packageReviewCode ? { review_code: packageReviewCode } : {}),
    currency: book.currency,
  };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return captureAccountingSource(tx, {
    organization_id: current.organization_id,
    book_id: book.id,
    source_kind: 'procedure',
    source_id: current.id,
    event_kind: 'delivery',
    source_version: sourceVersion,
    predecessor_id: prior?.id ?? null,
    effective_day: new Date(`${effectiveDay}T00:00:00.000Z`),
    payload,
    payload_hash: payloadHash,
  });
}

interface PatientPaymentSnapshot {
  id: string;
  organization_id: string;
  invoice_id: string;
  patient_id: string;
  kind: 'payment' | 'refund';
  refund_kind?: string | null;
  payment_method: string;
  payment_date: Date;
  amount: { toString(): string };
}

/** Persist actual patient cash movements with the payment/refund transaction. */
export async function capturePatientPaymentMovement(
  tx: Prisma.TransactionClient, payment: PatientPaymentSnapshot, branchId: string,
) {
  const book = await findActiveAccountingBook(tx, payment.organization_id);
  if (!book?.activated_at) return null;
  // payment_date is a database DATE, unlike procedure.performed_at (an instant).
  const effectiveDay = payment.payment_date.toISOString().slice(0, 10);
  if (effectiveDay < book.cutover_day.toISOString().slice(0, 10)) return null;
  const amountMinor = decimalMinor(payment.amount, book.minor_digits);
  const eventKind = payment.kind === 'refund' ? 'refund' : 'receipt';
  const payload = {
    branch_id: branchId,
    invoice_id: payment.invoice_id,
    patient_id: payment.patient_id,
    payment_kind: payment.kind,
    refund_kind: payment.refund_kind ?? null,
    payment_method: payment.payment_method,
    amount_minor: amountMinor.toString(),
    currency: book.currency,
  };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return captureAccountingSource(tx, {
    organization_id: payment.organization_id,
    book_id: book.id,
    source_kind: 'patient_payment',
    source_id: payment.id,
    event_kind: eventKind,
    source_version: 1,
    predecessor_id: null,
    effective_day: new Date(`${effectiveDay}T00:00:00.000Z`),
    payload,
    payload_hash: payloadHash,
  });
}

/** Capture an invoice-free patient deposit in the same transaction as its operational receipt. */
export async function capturePatientAdvanceMovement(tx: Prisma.TransactionClient, advance: {
  id: string; organization_id: string; patient_id: string; payment_method: string; received_on: Date;
  amount: { toString(): string };
}, branchId: string) {
  const book = await findActiveAccountingBook(tx, advance.organization_id);
  if (!book?.activated_at) return null;
  const effectiveDay = advance.received_on.toISOString().slice(0, 10);
  if (effectiveDay < book.cutover_day.toISOString().slice(0, 10)) return null;
  const prior = await findLatestSourceRevision(tx, advance.organization_id, book.id, 'patient_advance', advance.id, 'movement');
  const payload = {
    movement_kind: 'receipt', branch_id: branchId, patient_id: advance.patient_id, payment_kind: 'advance',
    payment_method: advance.payment_method, amount_minor: decimalMinor(advance.amount, book.minor_digits).toString(), currency: book.currency,
  };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return captureAccountingSource(tx, {
    organization_id: advance.organization_id, book_id: book.id, source_kind: 'patient_advance', source_id: advance.id,
    event_kind: 'movement', source_version: (prior?.source_version ?? 0) + 1, predecessor_id: prior?.id ?? null,
    effective_day: new Date(`${effectiveDay}T00:00:00.000Z`), payload, payload_hash: payloadHash,
  });
}

export async function capturePatientAdvanceApplication(tx: Prisma.TransactionClient, application: {
  id: string; organization_id: string; advance_id: string; advance: { branch_id: string }; invoice: { branch_id: string; id: string; patient_id: string };
  amount: { toString(): string }; applied_on: Date;
}) {
  const book = await findActiveAccountingBook(tx, application.organization_id);
  if (!book) return null;
  const day = application.applied_on.toISOString().slice(0, 10);
  if (day < book.cutover_day.toISOString().slice(0, 10)) return null;
  const prior = await findLatestSourceRevision(tx, application.organization_id, book.id, 'patient_advance', application.advance_id, 'movement');
  const payload = {
    movement_kind: 'application',
    branch_id: application.invoice.branch_id, advance_branch_id: application.advance.branch_id,
    invoice_id: application.invoice.id, patient_id: application.invoice.patient_id,
    amount_minor: decimalMinor(application.amount, book.minor_digits).toString(), currency: book.currency,
  };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return captureAccountingSource(tx, {
    organization_id: application.organization_id, book_id: book.id, source_kind: 'patient_advance',
    source_id: application.advance_id, event_kind: 'movement', source_version: (prior?.source_version ?? 0) + 1, predecessor_id: prior?.id ?? null,
    effective_day: new Date(`${day}T00:00:00.000Z`), payload, payload_hash: payloadHash,
  });
}

/** Applying a patient advance reduces a liability and a receivable without recognizing revenue or moving cash. */
export async function postPatientAdvanceApplication(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await findAccountingSourceEvent(tx, input.organizationId, input.bookId, input.eventId);
  if (!event) throw notFound();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true, review: false };
  const payload = event.payload as Record<string, unknown>;
  if (event.source_kind !== 'patient_advance' || event.event_kind !== 'movement' || payload.movement_kind !== 'application') throw conflict();
  const amount = typeof payload.amount_minor === 'string' && /^(0|[1-9]\d*)$/.test(payload.amount_minor) ? BigInt(payload.amount_minor) : null;
  const invoiceBranch = typeof payload.branch_id === 'string' ? payload.branch_id : null;
  const advanceBranch = typeof payload.advance_branch_id === 'string' ? payload.advance_branch_id : null;
  const accounts = await tx.accountingAccount.findMany({ where: { organization_id: input.organizationId, book_id: input.bookId,
    source_mapping: { in: ['patient_advance', 'patient_receivable'] }, allows_posting: true, retired_at: null } });
  const liability = accounts.find((account) => account.source_mapping === 'patient_advance');
  const receivable = accounts.find((account) => account.source_mapping === 'patient_receivable');
  if (!amount || amount <= 0n || !invoiceBranch || !advanceBranch || !liability || !receivable) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  return {
    ...(await postAccountingSource(tx, { organizationId: input.organizationId, bookId: input.bookId, eventId: event.id,
      payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId,
      lines: [
        { accountId: liability.id, branchId: advanceBranch, debitMinor: amount, creditMinor: 0n },
        { accountId: receivable.id, branchId: invoiceBranch, debitMinor: 0n, creditMinor: amount },
      ],
    })), review: false,
  };
}

export async function capturePatientAdvanceRefund(tx: Prisma.TransactionClient, refund: {
  id: string; organization_id: string; advance_id: string; payment_method: string; refunded_on: Date; amount: { toString(): string };
}, branchId: string) {
  const book = await findActiveAccountingBook(tx, refund.organization_id);
  if (!book?.activated_at) return null;
  const day = refund.refunded_on.toISOString().slice(0, 10);
  if (day < book.cutover_day.toISOString().slice(0, 10)) return null;
  const prior = await findLatestSourceRevision(tx, refund.organization_id, book.id, 'patient_advance', refund.advance_id, 'movement');
  const payload = { movement_kind: 'refund', branch_id: branchId, advance_id: refund.advance_id, payment_method: refund.payment_method,
    amount_minor: decimalMinor(refund.amount, book.minor_digits).toString(), currency: book.currency };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return captureAccountingSource(tx, { organization_id: refund.organization_id, book_id: book.id,
    source_kind: 'patient_advance', source_id: refund.advance_id, event_kind: 'movement',
    source_version: (prior?.source_version ?? 0) + 1, predecessor_id: prior?.id ?? null,
    effective_day: new Date(`${day}T00:00:00.000Z`), payload, payload_hash: payloadHash });
}

export async function capturePatientAdvanceReversal(tx: Prisma.TransactionClient, reversal: {
  id: string; organization_id: string; advance_id: string; amount: { toString(): string }; reversed_on: Date; reason: string;
}, advance: { branch_id: string; payment_method: string }) {
  const book = await findActiveAccountingBook(tx, reversal.organization_id);
  if (!book?.activated_at) return null;
  const day = reversal.reversed_on.toISOString().slice(0, 10);
  if (day < book.cutover_day.toISOString().slice(0, 10)) return null;
  const prior = await findLatestSourceRevision(tx, reversal.organization_id, book.id, 'patient_advance', reversal.advance_id, 'movement');
  if (!prior) return null;
  const payload = { movement_kind: 'reversal', branch_id: advance.branch_id, advance_id: reversal.advance_id,
    payment_method: advance.payment_method, amount_minor: decimalMinor(reversal.amount, book.minor_digits).toString(),
    reversal_id: reversal.id, reason: reversal.reason, currency: book.currency };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return captureAccountingSource(tx, { organization_id: reversal.organization_id, book_id: book.id,
    source_kind: 'patient_advance', source_id: reversal.advance_id, event_kind: 'movement', source_version: prior.source_version + 1,
    predecessor_id: prior.id, effective_day: new Date(`${day}T00:00:00.000Z`), payload, payload_hash: payloadHash });
}

/** Capture an insurer's reviewed denial disposition with its immutable payer reason and contract evidence. */
export async function captureInsurerAdjudication(tx: Prisma.TransactionClient, adjudication: {
  id: string; organization_id: string; invoice_id: string; credit_note_id?: string | null; decision: string; amount: { toString(): string };
  payer_reason: string; contract_reference: string; decided_on: Date; invoice: { branch_id: string }; resolves_adjudication_id?: string | null;
  pricing?: { recognized_minor: string; deferred_minor: string; tax_minor: string };
}) {
  if (['await_appeal', 'appeal_upheld'].includes(adjudication.decision)) return null;
  const book = await findActiveAccountingBook(tx, adjudication.organization_id);
  if (!book?.activated_at) return null;
  const day = adjudication.decided_on.toISOString().slice(0, 10);
  if (day < book.cutover_day.toISOString().slice(0, 10)) return null;
  const payload = {
    branch_id: adjudication.invoice.branch_id, invoice_id: adjudication.invoice_id,
    decision: adjudication.decision,
    resolves_adjudication_id: adjudication.resolves_adjudication_id ?? null,
    amount_minor: decimalMinor(adjudication.amount, book.minor_digits).toString(), currency: book.currency,
    payer_reason: adjudication.payer_reason, contract_reference: adjudication.contract_reference,
    ...(adjudication.credit_note_id ? { credit_note_id: adjudication.credit_note_id } : {}),
    ...(adjudication.pricing ?? {}),
  };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return captureAccountingSource(tx, { organization_id: adjudication.organization_id, book_id: book.id,
    source_kind: 'insurer_adjudication', source_id: adjudication.id, event_kind: 'decision', source_version: 1,
    predecessor_id: null, effective_day: new Date(`${day}T00:00:00.000Z`), payload, payload_hash: payloadHash });
}

/** Post a denial disposition without changing the original invoice or its service revenue. */
export async function postInsurerAdjudication(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await findAccountingSourceEvent(tx, input.organizationId, input.bookId, input.eventId);
  if (!event) throw notFound();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true, review: false };
  const payload = event.payload as Record<string, unknown>;
  const amount = typeof payload.amount_minor === 'string' && /^(0|[1-9]\d*)$/.test(payload.amount_minor) ? BigInt(payload.amount_minor) : null;
  const branchId = typeof payload.branch_id === 'string' ? payload.branch_id : null;
  const decision = payload.decision;
  const keys = decision === 'transfer_to_patient' ? ['patient_receivable', 'insurer_receivable'] as const
    : decision === 'credit_loss' ? ['operating_expense', 'insurer_receivable'] as const
      : decision === 'reprice_service' ? ['service_revenue', 'deferred_service', 'tax_payable', 'insurer_receivable'] as const : [] as const;
  if (event.source_kind !== 'insurer_adjudication' || event.event_kind !== 'decision' || !amount || amount <= 0n || !branchId || !keys.length) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  const accounts = await tx.accountingAccount.findMany({ where: { organization_id: input.organizationId, book_id: input.bookId,
    source_mapping: { in: [...keys] }, allows_posting: true, retired_at: null } });
  const mapped = new Map(accounts.map((account) => [account.source_mapping, account]));
  const insurer = mapped.get('insurer_receivable');
  let lines: PostingLine[] = [];
  if (decision === 'transfer_to_patient' || decision === 'credit_loss') {
    const debit = mapped.get(decision === 'transfer_to_patient' ? 'patient_receivable' : 'operating_expense');
    if (debit && insurer) lines = [
      { accountId: debit.id, branchId, debitMinor: amount, creditMinor: 0n },
      { accountId: insurer.id, branchId, debitMinor: 0n, creditMinor: amount },
    ];
  } else if (decision === 'reprice_service') {
    const exact = (key: string) => typeof payload[key] === 'string' && /^(0|[1-9]\d*)$/.test(payload[key] as string)
      ? BigInt(payload[key] as string) : null;
    const recognized = exact('recognized_minor');
    const deferred = exact('deferred_minor');
    const tax = exact('tax_minor');
    const revenue = mapped.get('service_revenue');
    const deferredAccount = mapped.get('deferred_service');
    const taxAccount = mapped.get('tax_payable');
    if (recognized !== null && deferred !== null && tax !== null && recognized + deferred + tax === amount && insurer &&
        (!recognized || revenue) && (!deferred || deferredAccount) && (!tax || taxAccount) && typeof payload.credit_note_id === 'string') {
      lines = [
        ...(recognized ? [{ accountId: revenue!.id, branchId, debitMinor: recognized, creditMinor: 0n }] : []),
        ...(deferred ? [{ accountId: deferredAccount!.id, branchId, debitMinor: deferred, creditMinor: 0n }] : []),
        ...(tax ? [{ accountId: taxAccount!.id, branchId, debitMinor: tax, creditMinor: 0n }] : []),
        { accountId: insurer.id, branchId, debitMinor: 0n, creditMinor: amount },
      ];
    }
  }
  if (!insurer || !lines.length) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  return { ...(await postAccountingSource(tx, { organizationId: input.organizationId, bookId: input.bookId, eventId: event.id,
    payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId,
    lines,
  })), review: false };
}

export async function postPatientAdvanceRefund(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await findAccountingSourceEvent(tx, input.organizationId, input.bookId, input.eventId);
  if (!event) throw notFound();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true, review: false };
  const payload = event.payload as Record<string, unknown>;
  if (event.source_kind !== 'patient_advance' || event.event_kind !== 'movement' || !['refund', 'reversal'].includes(String(payload.movement_kind))) throw conflict();
  const amount = typeof payload.amount_minor === 'string' && /^(0|[1-9]\d*)$/.test(payload.amount_minor) ? BigInt(payload.amount_minor) : null;
  const branchId = typeof payload.branch_id === 'string' ? payload.branch_id : null;
  const method = payload.payment_method;
  const cashKey = method === 'cash' ? 'cash_drawer' : method === 'card' ? 'processor_clearing' : method === 'bank_transfer' ? 'bank' : null;
  const accounts = await tx.accountingAccount.findMany({ where: { organization_id: input.organizationId, book_id: input.bookId,
    source_mapping: { in: ['patient_advance', 'cash_drawer', 'processor_clearing', 'bank'] }, allows_posting: true, retired_at: null } });
  const liability = accounts.find((account) => account.source_mapping === 'patient_advance');
  const cash = accounts.find((account) => account.source_mapping === cashKey);
  if (!amount || amount <= 0n || !branchId || !cashKey || !liability || !cash) {
    await markSourceForReview(tx, input.organizationId, input.bookId, input.eventId);
    return { journalId: null, replayed: false, review: true };
  }
  return { ...(await postAccountingSource(tx, { organizationId: input.organizationId, bookId: input.bookId, eventId: event.id,
    payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId,
    lines: [
      { accountId: liability.id, branchId, debitMinor: amount, creditMinor: 0n },
      { accountId: cash.id, branchId, debitMinor: 0n, creditMinor: amount },
    ],
  })), review: false };
}

interface IssuedInvoiceSnapshot {
  id: string;
  organization_id: string;
  patient_id: string;
  insurance_company_id: string | null;
  invoice_date: Date;
  subtotal: { toString(): string };
  patient_total: { toString(): string };
  insurer_total: { toString(): string };
  tax_amount: { toString(): string };
  vat_rate: { toString(): string };
  vat_exempt_reason: string;
}

interface IssuedInvoiceLineSnapshot {
  id: string;
  procedure_id: string | null;
  planned_procedure_id: string | null;
  plan_agreement_id: string | null;
  treatment_phase_id: string | null;
  line_kind: string;
  total: { toString(): string };
  patient_share: { toString(): string };
  insurer_share: { toString(): string };
  patient_tax: { toString(): string };
  insurer_tax: { toString(): string };
  vat_exempt: boolean;
}

/**
 * #129: what issuing a document did to the ledger, said out loud instead of returned as a bare `null`.
 *
 * `null` used to mean "no source event", which covered two different situations that a person at the desk cannot tell apart and that the screen
 * said nothing about: the clinic has no activated book (nothing is being recorded at all yet), or the document's own day is before the book's
 * cutover day (the ledger starts later than this document). Both are legitimate; neither is a reason to issue silently.
 */
export type LedgerOutcome = { posted: true } | { posted: false; reason: 'no_active_book' | 'before_cutover' };

/** Snapshot issued invoice tax and payer allocations before the invoice transaction commits. */
export async function captureIssuedInvoice(
  tx: Prisma.TransactionClient, invoice: IssuedInvoiceSnapshot, lines: readonly IssuedInvoiceLineSnapshot[], branchId: string,
): Promise<LedgerOutcome> {
  const book = await findActiveAccountingBook(tx, invoice.organization_id);
  if (!book?.activated_at) return { posted: false, reason: 'no_active_book' };
  const effectiveDay = invoice.invoice_date.toISOString().slice(0, 10);
  if (effectiveDay < book.cutover_day.toISOString().slice(0, 10)) return { posted: false, reason: 'before_cutover' };
  const subtotalMinor = decimalMinor(invoice.subtotal, book.minor_digits);
  const earnedByLine = new Map<string, bigint>();
  let earnedMinor = 0n;
  for (const line of lines) {
    const lineValue = decimalMinor(line.total, book.minor_digits);
    let lineEarned = line.procedure_id ? lineValue : 0n;
    if (line.plan_agreement_id) {
      const allocation = await tx.treatmentPlanAllocation.findFirst({ where: { organization_id: invoice.organization_id, book_id: book.id,
        agreement_id: line.plan_agreement_id, status: 'approved' }, orderBy: { version: 'desc' }, include: { lines: true } });
      if (allocation) {
        const effective = effectiveAllocationAmounts(allocation.lines, allocation.progress_percent);
        const planned = await tx.plannedProcedure.findMany({ where: { organization_id: invoice.organization_id,
          id: { in: allocation.lines.map((item) => item.planned_procedure_id) }, status: 'completed', deleted_at: null,
          ...(line.treatment_phase_id ? { treatment_phase_id: line.treatment_phase_id } : {}) }, select: { id: true } });
        const completedIds = new Set(planned.map((item) => item.id));
        const completedValue = allocation.lines.filter((item) => completedIds.has(item.planned_procedure_id))
          .reduce((sum, item) => sum + (effective.get(item.planned_procedure_id) ?? 0n), 0n);
        lineEarned = completedValue < lineValue ? completedValue : lineValue;
      }
    }
    earnedByLine.set(line.id, lineEarned);
    earnedMinor += lineEarned;
  }
  if (earnedMinor > subtotalMinor) throw new AppError(422, 'errors.validation_error');
  const payload = {
    branch_id: branchId,
    patient_id: invoice.patient_id,
    insurance_company_id: invoice.insurance_company_id,
    currency: book.currency,
    subtotal_minor: subtotalMinor.toString(),
    earned_minor: earnedMinor.toString(),
    deferred_minor: (subtotalMinor - earnedMinor).toString(),
    patient_total_minor: decimalMinor(invoice.patient_total, book.minor_digits).toString(),
    insurer_total_minor: decimalMinor(invoice.insurer_total, book.minor_digits).toString(),
    tax_minor: decimalMinor(invoice.tax_amount, book.minor_digits).toString(),
    vat_rate: invoice.vat_rate.toString(),
    vat_exempt_reason: invoice.vat_exempt_reason,
    allocations: lines.map((line) => ({
      invoice_line_id: line.id,
      procedure_id: line.procedure_id,
      planned_procedure_id: line.planned_procedure_id,
      plan_agreement_id: line.plan_agreement_id,
      treatment_phase_id: line.treatment_phase_id,
      line_kind: line.line_kind,
      total_minor: decimalMinor(line.total, book.minor_digits).toString(),
      patient_minor: decimalMinor(line.patient_share, book.minor_digits).toString(),
      insurer_minor: decimalMinor(line.insurer_share, book.minor_digits).toString(),
      patient_tax_minor: decimalMinor(line.patient_tax, book.minor_digits).toString(),
      insurer_tax_minor: decimalMinor(line.insurer_tax, book.minor_digits).toString(),
      vat_exempt: line.vat_exempt,
      earned_minor: (earnedByLine.get(line.id) ?? 0n).toString(),
      deferred_minor: (decimalMinor(line.total, book.minor_digits) - (earnedByLine.get(line.id) ?? 0n)).toString(),
    })),
  };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  await captureAccountingSource(tx, {
    organization_id: invoice.organization_id,
    book_id: book.id,
    source_kind: 'invoice',
    source_id: invoice.id,
    event_kind: 'issued',
    source_version: 1,
    predecessor_id: null,
    effective_day: new Date(`${effectiveDay}T00:00:00.000Z`),
    payload,
    payload_hash: payloadHash,
  });
  return { posted: true };
}

/** Capture a credit note as an ordered invoice movement, preserving original line tax and earned/deferred evidence. */
export async function captureInvoiceCreditNote(tx: Prisma.TransactionClient, input: {
  note: { id: string; organization_id: string; invoice_id: string; invoice_item_id: string | null; patient_amount: { toString(): string };
    insurer_amount: { toString(): string }; patient_tax: { toString(): string }; insurer_tax: { toString(): string }; created_at: Date };
  invoice: { branch_id: string; patient_balance: { toString(): string }; insurer_balance: { toString(): string } };
}) {
  const book = await findActiveAccountingBook(tx, input.note.organization_id);
  if (!book?.activated_at) return null;
  const day = dateInZone(input.note.created_at, book.timezone);
  if (day < book.cutover_day.toISOString().slice(0, 10)) return null;
  const patient = decimalMinor(input.note.patient_amount, book.minor_digits);
  const insurer = decimalMinor(input.note.insurer_amount, book.minor_digits);
  const patientTax = decimalMinor(input.note.patient_tax, book.minor_digits);
  const insurerTax = decimalMinor(input.note.insurer_tax, book.minor_digits);
  const net = patient + insurer - patientTax - insurerTax;
  if (patient < 0n || insurer < 0n || patientTax > patient || insurerTax > insurer || net <= 0n) throw new AppError(422, 'errors.validation_error');
  const issued = await tx.accountingSourceEvent.findFirst({ where: { organization_id: input.note.organization_id, book_id: book.id,
    source_kind: 'invoice', source_id: input.note.invoice_id, event_kind: 'issued' }, orderBy: { source_version: 'desc' }, select: { payload: true } });
  const original = issued?.payload as Record<string, unknown> | undefined;
  const allocations = Array.isArray(original?.allocations) ? original.allocations as Array<Record<string, unknown>> : [];
  const line = input.note.invoice_item_id ? allocations.find((row) => row.invoice_line_id === input.note.invoice_item_id) : null;
  const lineGross = line && typeof line.total_minor === 'string' ? BigInt(line.total_minor) : null;
  const lineEarned = line && typeof line.earned_minor === 'string' ? BigInt(line.earned_minor) : null;
  const originalSubtotal = typeof original?.subtotal_minor === 'string' ? BigInt(original.subtotal_minor) : null;
  const originalEarned = typeof original?.earned_minor === 'string' ? BigInt(original.earned_minor) : null;
  const ratioBase = lineGross && lineEarned !== null ? lineGross : originalSubtotal;
  const ratioEarned = lineGross && lineEarned !== null ? lineEarned : originalEarned;
  if (!ratioBase || ratioEarned === null || ratioEarned < 0n || ratioEarned > ratioBase) return null;
  const earned = (net * ratioEarned + ratioBase / 2n) / ratioBase;
  const patientBefore = signedDecimalMinor(input.invoice.patient_balance, book.minor_digits) + patient;
  const insurerBefore = signedDecimalMinor(input.invoice.insurer_balance, book.minor_digits) + insurer;
  const patientAr = patientBefore <= 0n ? 0n : patientBefore < patient ? patientBefore : patient;
  const insurerAr = insurerBefore <= 0n ? 0n : insurerBefore < insurer ? insurerBefore : insurer;
  const payload = { movement_kind: 'credit_note', branch_id: input.invoice.branch_id, invoice_id: input.note.invoice_id, patient_id: original?.patient_id ?? null,
    credit_note_id: input.note.id, invoice_item_id: input.note.invoice_item_id, currency: book.currency,
    patient_gross_minor: patient.toString(), insurer_gross_minor: insurer.toString(), patient_tax_minor: patientTax.toString(), insurer_tax_minor: insurerTax.toString(),
    earned_net_minor: earned.toString(), deferred_net_minor: (net - earned).toString(),
    patient_ar_minor: patientAr.toString(), insurer_ar_minor: insurerAr.toString(),
    credit_liability_minor: (patient + insurer - patientAr - insurerAr).toString() };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const prior = await findLatestSourceRevision(tx, input.note.organization_id, book.id, 'invoice', input.note.invoice_id, 'movement');
  return captureAccountingSource(tx, { organization_id: input.note.organization_id, book_id: book.id, source_kind: 'invoice',
    source_id: input.note.invoice_id, event_kind: 'movement', source_version: (prior?.source_version ?? 0) + 1,
    predecessor_id: prior?.id ?? null, effective_day: new Date(`${day}T00:00:00.000Z`), payload, payload_hash: payloadHash });
}

/** Capture the liability-to-receivable movement for same-patient credit application; the source invoice's chain orders it after the credit. */
export async function capturePatientCreditApplication(tx: Prisma.TransactionClient, application: {
  id: string; organization_id: string; source_invoice_id: string; target_invoice_id: string; source_branch_id: string; target_branch_id: string;
  actor_id: string; amount: { toString(): string }; applied_date: Date;
}) {
  const book = await findActiveAccountingBook(tx, application.organization_id);
  if (!book?.activated_at) return null;
  const day = application.applied_date.toISOString().slice(0, 10);
  if (day < book.cutover_day.toISOString().slice(0, 10) || application.source_branch_id !== application.target_branch_id) return null;
  const amount = decimalMinor(application.amount, book.minor_digits);
  if (amount <= 0n) throw new AppError(422, 'errors.validation_error');
  const payload = { movement_kind: 'credit_application', application_id: application.id, source_invoice_id: application.source_invoice_id,
    target_invoice_id: application.target_invoice_id, branch_id: application.source_branch_id, destination_branch_id: application.target_branch_id,
    actor_id: application.actor_id, amount_minor: amount.toString(), currency: book.currency };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const prior = await findLatestSourceRevision(tx, application.organization_id, book.id, 'invoice', application.source_invoice_id, 'movement');
  return captureAccountingSource(tx, { organization_id: application.organization_id, book_id: book.id, source_kind: 'invoice',
    source_id: application.source_invoice_id, event_kind: 'movement', source_version: (prior?.source_version ?? 0) + 1,
    predecessor_id: prior?.id ?? null, effective_day: new Date(`${day}T00:00:00.000Z`), payload, payload_hash: payloadHash });
}
