import { createHash, randomUUID } from 'node:crypto';
import type { Prisma, AccountingAccount } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import { captureAccountingSource } from './accounting.service';
import { allocateMinorAmount } from './costing';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const asDay = (value: string) => new Date(`${value}T00:00:00.000Z`);
const monthStart = (value: Date) => new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), 1));
const dayString = (value: Date) => value.toISOString().slice(0, 10);
const mapped = (account: AccountingAccount | null, mapping: string) => account?.source_mapping === mapping;

async function activeBook(tx: Prisma.TransactionClient, organizationId: string) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } } });
  if (!book) throw conflict('accounting.book_not_activated');
  return book;
}

async function account(tx: Prisma.TransactionClient, organizationId: string, bookId: string, id: string) {
  return tx.accountingAccount.findFirst({ where: { id, organization_id: organizationId, book_id: bookId } });
}

async function captureLines(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; sourceKind: 'cost_contract' | 'fixed_asset';
  sourceId: string; eventKind: string; effectiveDay: Date; branchId: string; lines: Array<{ account_id: string; debit_minor: bigint; credit_minor: bigint }>;
  predecessorId?: string | null }) {
  const payload = { branch_id: input.branchId, lines: input.lines.map((line) => ({ account_id: line.account_id,
    debit_minor: line.debit_minor.toString(), credit_minor: line.credit_minor.toString() })) };
  return captureAccountingSource(tx, { organization_id: input.organizationId, book_id: input.bookId, source_kind: input.sourceKind,
    source_id: input.sourceId, event_kind: input.eventKind, source_version: 1, predecessor_id: input.predecessorId ?? null,
    effective_day: input.effectiveDay, payload, payload_hash: hash(payload), attempt_count: 0, next_attempt_at: new Date() });
}

function monthCount(start: Date, end: Date) {
  if (start.getUTCDate() !== 1 || end.getUTCDate() !== 1 || end < start) throw conflict('accounting.schedule_month_range_invalid');
  const count = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth() + 1;
  if (count < 1 || count > 1200) throw conflict('accounting.schedule_month_range_invalid');
  return count;
}

export async function createContractSchedule(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string;
  branchIds?: readonly string[]; idempotencyKey: string; body: { branch_id: string; name: string; mode: 'prepaid' | 'accrual';
    start_month: string; end_month: string; total_minor: string; expense_account_id: string; prepayment_account_id?: string; funding_account_id?: string } }) {
  const book = await activeBook(tx, input.organizationId);
  const branch = await tx.branch.findFirst({ where: { id: input.body.branch_id, organization_id: input.organizationId }, select: { id: true } });
  if (!branch || (input.branchIds && !input.branchIds.includes(branch.id))) throw notFound('errors.branch_not_found');
  const start = asDay(`${input.body.start_month}-01`);
  const end = asDay(`${input.body.end_month}-01`);
  const count = monthCount(start, end);
  const amount = BigInt(input.body.total_minor);
  if (amount < BigInt(count)) throw conflict('accounting.schedule_amount_too_small');
  const normalized = { ...input.body, name: input.body.name.trim(), total_minor: amount.toString(), idempotency_key: input.idempotencyKey };
  const requestHash = hash(normalized);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78101, hashtext(${`${input.organizationId}:contract:${input.idempotencyKey}`}))) SELECT true AS locked FROM held`;
  const prior = await tx.accountingContractSchedule.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    idempotency_key: input.idempotencyKey }, include: { lines: { orderBy: { line_number: 'asc' } } } });
  if (prior) {
    if (prior.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    const payment = prior.mode === 'prepaid' ? await tx.accountingSourceEvent.findFirst({ where: { organization_id: input.organizationId,
      book_id: book.id, source_kind: 'cost_contract', source_id: prior.id, event_kind: 'payment' }, select: { id: true } }) : null;
    return { ...prior, total_minor: prior.total_minor.toString(), payment_event_id: payment?.id ?? null,
      lines: prior.lines.map((line) => ({ ...line, amount_minor: line.amount_minor.toString() })), replayed: true };
  }
  const expense = await account(tx, input.organizationId, book.id, input.body.expense_account_id);
  if (!expense || expense.type !== 'expense') throw conflict('accounting.expense_account_required');
  let prepayment: AccountingAccount | null = null;
  let funding: AccountingAccount | null = null;
  if (input.body.mode === 'prepaid') {
    if (!input.body.prepayment_account_id || !input.body.funding_account_id) throw conflict('accounting.prepayment_accounts_required');
    prepayment = await account(tx, input.organizationId, book.id, input.body.prepayment_account_id);
    funding = await account(tx, input.organizationId, book.id, input.body.funding_account_id);
    if (!mapped(prepayment, 'prepaid_expense') || !funding || !['bank', 'cash_drawer'].includes(funding.source_mapping ?? '')) {
      throw conflict('accounting.prepayment_accounts_invalid');
    }
  } else {
    if (input.body.prepayment_account_id || input.body.funding_account_id) throw conflict('accounting.accrual_accounts_invalid');
    if (!await tx.accountingAccount.findFirst({ where: { organization_id: input.organizationId, book_id: book.id, source_mapping: 'supplier_payable' } })) {
      throw conflict('accounting.mapping_missing');
    }
  }

  const contractId = randomUUID();
  const contract = await tx.accountingContractSchedule.create({ data: { id: contractId, organization_id: input.organizationId,
    book_id: book.id, branch_id: branch.id, name: normalized.name, mode: input.body.mode, start_day: start, end_day: end,
    total_minor: amount, expense_account_id: expense.id, prepayment_account_id: prepayment?.id ?? null,
    funding_account_id: funding?.id ?? null, actor_id: input.actorId, idempotency_key: input.idempotencyKey, request_hash: requestHash } });
  let predecessorId: string | null = null;
  let paymentEventId: string | null = null;
  if (input.body.mode === 'prepaid') {
    const payment = await captureLines(tx, { organizationId: input.organizationId, bookId: book.id, sourceKind: 'cost_contract',
      sourceId: contract.id, eventKind: 'payment', effectiveDay: start, branchId: branch.id, lines: [
        { account_id: prepayment!.id, debit_minor: amount, credit_minor: 0n }, { account_id: funding!.id, debit_minor: 0n, credit_minor: amount },
      ] });
    predecessorId = payment.id;
    paymentEventId = payment.id;
  }
  const amounts = allocateMinorAmount(amount, Array.from({ length: count }, (_, index) => ({ id: String(index + 1).padStart(4, '0'), weight: 1n })));
  const createdLines = [];
  for (let index = 0; index < count; index += 1) {
    const lineId = randomUUID();
    const event = await captureLines(tx, { organizationId: input.organizationId, bookId: book.id, sourceKind: 'cost_contract',
      sourceId: lineId, eventKind: input.body.mode === 'prepaid' ? 'release' : 'accrual',
      effectiveDay: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index, 1)), branchId: branch.id,
      predecessorId, lines: input.body.mode === 'prepaid' ? [
        { account_id: expense.id, debit_minor: amounts[index].amount_minor, credit_minor: 0n },
        { account_id: prepayment!.id, debit_minor: 0n, credit_minor: amounts[index].amount_minor },
      ] : [
        { account_id: expense.id, debit_minor: amounts[index].amount_minor, credit_minor: 0n },
        { account_id: (await tx.accountingAccount.findFirstOrThrow({ where: { organization_id: input.organizationId, book_id: book.id,
          source_mapping: 'supplier_payable' } })).id, debit_minor: 0n, credit_minor: amounts[index].amount_minor },
      ] });
    await tx.accountingContractScheduleLine.create({ data: { id: lineId, organization_id: input.organizationId, book_id: book.id,
      contract_id: contract.id, line_number: index + 1, period_start: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index, 1)),
      amount_minor: amounts[index].amount_minor, event_id: event.id } });
    predecessorId = event.id;
    createdLines.push({ id: lineId, line_number: index + 1, period_start: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index, 1)),
      amount_minor: amounts[index].amount_minor.toString(), event_id: event.id });
  }
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_contract_schedule',
    entity_id: contract.id, description: `create ${input.body.mode} cost schedule ${contract.name}`, changes: { total_minor: { before: null, after: amount.toString() } } });
  return { ...contract, total_minor: amount.toString(), payment_event_id: paymentEventId, lines: createdLines, replayed: false };
}

function addMonthsClamped(date: Date, months: number) {
  const monthStartDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(monthStartDate.getUTCFullYear(), monthStartDate.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(monthStartDate.getUTCFullYear(), monthStartDate.getUTCMonth(), Math.min(date.getUTCDate(), lastDay)));
}

function depreciationPeriods(inService: Date, months: number, depreciable: bigint) {
  const end = addMonthsClamped(inService, months);
  const periods: Array<{ period: Date; effectiveDay: Date; weight: bigint }> = [];
  const lcm = 28n * 29n * 30n * 31n; // a common multiple of every Gregorian month length
  for (let cursor = monthStart(inService); cursor < end; cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))) {
    const next = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
    const monthEndDay = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
    const coveredStart = cursor < inService ? inService : cursor;
    const coveredEnd = next < end ? next : end;
    const coveredDays = BigInt(Math.round((coveredEnd.getTime() - coveredStart.getTime()) / 86_400_000));
    const daysInMonth = BigInt(monthEndDay.getUTCDate());
    periods.push({ period: cursor, effectiveDay: cursor < inService ? inService : cursor, weight: coveredDays * (lcm / daysInMonth) });
  }
  const totalWeight = periods.reduce((sum, row) => sum + row.weight, 0n);
  let assigned = 0n;
  return periods.map((row, index) => {
    const amount = index === periods.length - 1 ? depreciable - assigned : depreciable * row.weight / totalWeight;
    assigned += amount;
    return { period: row.period, effectiveDay: row.effectiveDay, amount };
  }).filter((row) => row.amount > 0n);
}

export async function createFixedAsset(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; branchIds?: readonly string[];
  idempotencyKey: string; body: { branch_id: string; asset_number: string; name: string; location?: string; asset_account_id: string;
    funding_account_id: string; cost_minor: string; residual_minor: string; acquired_on: string; in_service_on: string; useful_months: number } }) {
  const book = await activeBook(tx, input.organizationId);
  const branch = await tx.branch.findFirst({ where: { id: input.body.branch_id, organization_id: input.organizationId }, select: { id: true } });
  if (!branch || (input.branchIds && !input.branchIds.includes(branch.id))) throw notFound('errors.branch_not_found');
  const cost = BigInt(input.body.cost_minor);
  const residual = BigInt(input.body.residual_minor);
  const acquired = asDay(input.body.acquired_on);
  const inService = asDay(input.body.in_service_on);
  if (acquired > inService || residual >= cost || cost - residual < BigInt(input.body.useful_months)) throw conflict('accounting.asset_values_invalid');
  const normalized = { ...input.body, name: input.body.name.trim(), location: input.body.location?.trim() ?? null,
    cost_minor: cost.toString(), residual_minor: residual.toString(), idempotency_key: input.idempotencyKey };
  const requestHash = hash(normalized);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78102, hashtext(${`${input.organizationId}:asset:${input.idempotencyKey}`}))) SELECT true AS locked FROM held`;
  const prior = await tx.accountingFixedAsset.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    idempotency_key: input.idempotencyKey }, include: { schedule_lines: { orderBy: { line_number: 'asc' } } } });
  if (prior) {
    if (prior.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    return { ...prior, cost_minor: prior.cost_minor.toString(), residual_minor: prior.residual_minor.toString(),
      disposal_proceeds_minor: prior.disposal_proceeds_minor?.toString() ?? null,
      schedule_lines: prior.schedule_lines.map((line) => ({ ...line, amount_minor: line.amount_minor.toString() })), replayed: true };
  }
  const assetAccount = await account(tx, input.organizationId, book.id, input.body.asset_account_id);
  const funding = await account(tx, input.organizationId, book.id, input.body.funding_account_id);
  if (!assetAccount || assetAccount.type !== 'asset' || assetAccount.source_mapping || !funding
    || !['bank', 'cash_drawer'].includes(funding.source_mapping ?? '')) throw conflict('accounting.asset_accounts_invalid');
  const depreciationExpense = await tx.accountingAccount.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    source_mapping: 'depreciation_expense' } });
  const accumulated = await tx.accountingAccount.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    source_mapping: 'accumulated_depreciation' } });
  if (!depreciationExpense || !accumulated) throw conflict('accounting.mapping_missing');

  const assetId = randomUUID();
  const acquisitionEvent = await captureLines(tx, { organizationId: input.organizationId, bookId: book.id, sourceKind: 'fixed_asset',
    sourceId: assetId, eventKind: 'acquisition', effectiveDay: acquired, branchId: branch.id, lines: [
      { account_id: assetAccount.id, debit_minor: cost, credit_minor: 0n }, { account_id: funding.id, debit_minor: 0n, credit_minor: cost },
    ] });
  const asset = await tx.accountingFixedAsset.create({ data: { id: assetId, organization_id: input.organizationId, book_id: book.id,
    branch_id: branch.id, asset_number: input.body.asset_number, name: normalized.name, location: normalized.location,
    asset_account_id: assetAccount.id, funding_account_id: funding.id, cost_minor: cost, residual_minor: residual,
    acquired_on: acquired, in_service_on: inService, useful_months: input.body.useful_months, acquisition_event_id: acquisitionEvent.id,
    actor_id: input.actorId, idempotency_key: input.idempotencyKey, request_hash: requestHash } });
  let predecessorId = acquisitionEvent.id;
  const schedule = depreciationPeriods(inService, input.body.useful_months, cost - residual);
  const createdLines = [];
  for (let index = 0; index < schedule.length; index += 1) {
    const scheduleLineId = randomUUID();
    const item = schedule[index];
    const event = await captureLines(tx, { organizationId: input.organizationId, bookId: book.id, sourceKind: 'fixed_asset',
      sourceId: scheduleLineId, eventKind: 'depreciation', effectiveDay: item.effectiveDay, branchId: branch.id, predecessorId,
      lines: [{ account_id: depreciationExpense.id, debit_minor: item.amount, credit_minor: 0n },
        { account_id: accumulated.id, debit_minor: 0n, credit_minor: item.amount }] });
    await tx.accountingAssetScheduleLine.create({ data: { id: scheduleLineId, organization_id: input.organizationId, book_id: book.id,
      asset_id: asset.id, line_number: index + 1, period_start: item.period, amount_minor: item.amount, event_id: event.id } });
    predecessorId = event.id;
    createdLines.push({ id: scheduleLineId, period_start: item.period, amount_minor: item.amount.toString(), event_id: event.id });
  }
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_fixed_asset',
    entity_id: asset.id, description: `acquire fixed asset ${asset.asset_number}`, changes: { cost_minor: { before: null, after: cost.toString() } } });
  return { ...asset, cost_minor: cost.toString(), residual_minor: residual.toString(), schedule_lines: createdLines, replayed: false };
}

export async function disposeFixedAsset(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; branchIds?: readonly string[];
  assetId: string; idempotencyKey: string; body: { disposed_on: string; proceeds_minor: string; cash_account_id: string;
    gain_account_id: string; loss_account_id: string; reason: string } }) {
  const book = await activeBook(tx, input.organizationId);
  await tx.$queryRaw`SELECT id FROM accounting_fixed_assets WHERE id = ${input.assetId}::uuid AND organization_id = ${input.organizationId}::uuid
    AND book_id = ${book.id}::uuid FOR UPDATE`;
  const asset = await tx.accountingFixedAsset.findFirst({ where: { id: input.assetId, organization_id: input.organizationId, book_id: book.id },
    include: { schedule_lines: true } });
  if (!asset || (input.branchIds && !input.branchIds.includes(asset.branch_id))) throw notFound('accounting.asset_not_found');
  const disposed = asDay(input.body.disposed_on);
  if (disposed < asset.in_service_on) throw conflict('accounting.asset_disposal_date_invalid');
  const idempotencyHash = hash({ asset_id: asset.id, ...input.body, proceeds_minor: BigInt(input.body.proceeds_minor).toString() });
  const prior = await tx.accountingFixedAsset.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    id: asset.id, disposal_event_id: { not: null } } });
  if (prior?.disposal_event_id) {
    if (prior.disposal_request_hash !== idempotencyHash) throw conflict('accounting.idempotency_conflict');
    return { id: prior.id, disposal_event_id: prior.disposal_event_id, disposed_on: dayString(prior.disposed_on!),
      disposal_proceeds_minor: prior.disposal_proceeds_minor?.toString() ?? '0', replayed: true };
  }
  if (asset.disposed_on) throw conflict('accounting.asset_already_disposed');
  const periodCutoff = monthStart(disposed);
  const elapsed = asset.schedule_lines.filter((line) => line.period_start < periodCutoff);
  const future = asset.schedule_lines.filter((line) => line.period_start >= periodCutoff);
  const postedEvents = elapsed.length ? await tx.accountingSourceEvent.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    id: { in: elapsed.map((line) => line.event_id) } }, select: { id: true, status: true, effective_day: true } }) : [];
  if (postedEvents.some((event) => event.status !== 'posted')) throw conflict('accounting.asset_depreciation_not_posted');
  const postedFuture = await tx.accountingSourceEvent.count({ where: { organization_id: input.organizationId, book_id: book.id,
    id: { in: future.map((line) => line.event_id) }, status: 'posted' } });
  if (postedFuture) throw conflict('accounting.asset_future_depreciation_posted');
  if (future.length) await tx.accountingSourceEvent.updateMany({ where: { organization_id: input.organizationId, book_id: book.id,
    id: { in: future.map((line) => line.event_id) }, status: { in: ['pending', 'review'] } }, data: { status: 'superseded', next_attempt_at: null } });
  const accumulated = elapsed.reduce((sum, line) => sum + line.amount_minor, 0n);
  const cost = asset.cost_minor;
  if (accumulated > cost - asset.residual_minor) throw conflict('accounting.asset_accumulated_invalid');
  const bookValue = cost - accumulated;
  const proceeds = BigInt(input.body.proceeds_minor);
  const cash = await account(tx, input.organizationId, book.id, input.body.cash_account_id);
  const gain = await account(tx, input.organizationId, book.id, input.body.gain_account_id);
  const loss = await account(tx, input.organizationId, book.id, input.body.loss_account_id);
  const accumulatedAccount = await tx.accountingAccount.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    source_mapping: 'accumulated_depreciation' } });
  if (!cash || !['bank', 'cash_drawer'].includes(cash.source_mapping ?? '') || !gain || gain.type !== 'revenue'
    || !loss || loss.type !== 'expense' || !accumulatedAccount) throw conflict('accounting.asset_disposal_accounts_invalid');
  const lines = [
    ...(proceeds ? [{ account_id: cash.id, debit_minor: proceeds, credit_minor: 0n }] : []),
    ...(accumulated ? [{ account_id: accumulatedAccount.id, debit_minor: accumulated, credit_minor: 0n }] : []),
    { account_id: asset.asset_account_id, debit_minor: 0n, credit_minor: cost },
    ...(proceeds > bookValue ? [{ account_id: gain.id, debit_minor: 0n, credit_minor: proceeds - bookValue }] : []),
    ...(proceeds < bookValue ? [{ account_id: loss.id, debit_minor: bookValue - proceeds, credit_minor: 0n }] : []),
  ];
  const payload = { branch_id: asset.branch_id, lines: lines.map((line) => ({ account_id: line.account_id,
    debit_minor: line.debit_minor.toString(), credit_minor: line.credit_minor.toString() })) };
  const event = await captureAccountingSource(tx, { organization_id: input.organizationId, book_id: book.id, source_kind: 'fixed_asset',
    source_id: asset.id, event_kind: 'disposal', source_version: 1, predecessor_id: elapsed.length
      ? elapsed.sort((left, right) => left.line_number - right.line_number).at(-1)!.event_id : asset.acquisition_event_id,
    effective_day: disposed, payload, payload_hash: idempotencyHash, attempt_count: 0, next_attempt_at: new Date() });
  await tx.accountingFixedAsset.update({ where: { organization_id_book_id_id: { organization_id: input.organizationId, book_id: book.id, id: asset.id } },
    data: { disposed_on: disposed, disposal_event_id: event.id, disposal_proceeds_minor: proceeds, disposal_request_hash: idempotencyHash } });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'update', entity_type: 'accounting_fixed_asset',
    entity_id: asset.id, description: `dispose fixed asset ${asset.asset_number}: ${input.body.reason.trim()}`,
    changes: { disposed_on: { before: null, after: dayString(disposed) }, proceeds_minor: { before: null, after: proceeds.toString() } } });
  return { id: asset.id, disposal_event_id: event.id, disposed_on: dayString(disposed), disposal_proceeds_minor: proceeds.toString(), replayed: false };
}

export async function listCostSchedules(tx: Prisma.TransactionClient, input: { organizationId: string; branchIds?: readonly string[] }) {
  const book = await activeBook(tx, input.organizationId);
  const [contracts, assets] = await Promise.all([
    tx.accountingContractSchedule.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
      ...(input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {}) }, include: { lines: { orderBy: { line_number: 'asc' } } },
      orderBy: [{ start_day: 'desc' }, { created_at: 'desc' }], take: 500 }),
    tx.accountingFixedAsset.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
      ...(input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {}) }, include: { schedule_lines: { orderBy: { line_number: 'asc' } } },
      orderBy: [{ in_service_on: 'desc' }, { created_at: 'desc' }], take: 500 }),
  ]);
  const eventIds = [...contracts.flatMap((row) => row.lines.map((line) => line.event_id)),
    ...assets.flatMap((row) => [row.acquisition_event_id, ...row.schedule_lines.map((line) => line.event_id), ...(row.disposal_event_id ? [row.disposal_event_id] : [])])];
  const events = eventIds.length ? await tx.accountingSourceEvent.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    id: { in: eventIds } }, select: { id: true, status: true, last_error_code: true } }) : [];
  const state = new Map(events.map((event) => [event.id, { status: event.status, error_code: event.last_error_code }]));
  return { contracts: contracts.map((row) => ({ ...row, total_minor: row.total_minor.toString(),
    lines: row.lines.map((line) => ({ ...line, amount_minor: line.amount_minor.toString(), posting: state.get(line.event_id) })) })),
    assets: assets.map((row) => ({ ...row, cost_minor: row.cost_minor.toString(), residual_minor: row.residual_minor.toString(),
      disposal_proceeds_minor: row.disposal_proceeds_minor?.toString() ?? null,
      acquisition_posting: state.get(row.acquisition_event_id), disposal_posting: row.disposal_event_id ? state.get(row.disposal_event_id) : null,
      schedule_lines: row.schedule_lines.map((line) => ({ ...line, amount_minor: line.amount_minor.toString(), posting: state.get(line.event_id) })) })) };
}
