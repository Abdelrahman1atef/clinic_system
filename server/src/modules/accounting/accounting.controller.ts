import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { withRequestOrganization } from '../../config/db';
import { successResponse } from '../../utils/response';
import { bankCsvPreviewBody, bookRemindersBody, bookSetupBody, openingBody } from './accounting.validator';
import { prepareBookSetup, readBookSetup, saveBookReminders } from './book-setup.service';
import { activateAccountingBook } from './opening.service';
import { recordWithin } from '../audit/audit.service';
import { allowedBranchIds } from '../branch/branch.service';
import { matchedData } from 'express-validator';
import { createHash } from 'node:crypto';
import { allocateMinorUnits, classifyPackageDelta, effectiveAllocationAmounts, packageBilledCoverageMinor } from './accounting.service';
import { minorDigits } from '../../shared/currency-units';
import { previewBankCsv } from './bank-csv';

export async function getBookSetup(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, await withRequestOrganization(organizationId, (tx) => readBookSetup(tx, organizationId)));
}

export async function listAccountingAccounts(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { organization_id: organizationId } = currentUser(req);
  const accounts = await withRequestOrganization(organizationId, async (tx) => {
    const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } }, select: { id: true } });
    if (!book) throw conflict('accounting.book_not_activated');
    return tx.accountingAccount.findMany({ where: { organization_id: organizationId, book_id: book.id },
      select: { id: true, code: true, name_en: true, name_ar: true, type: true, source_mapping: true, allows_posting: true, is_control: true },
      orderBy: { code: 'asc' }, take: 500 });
  });
  return successResponse(res, accounts);
}

/** Validate tenant-owned bank/processor account selection and return a non-mutating CSV preview. */
export async function previewBankStatementCsv(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { organization_id: organizationId } = currentUser(req);
  const input = bankCsvPreviewBody(req);
  const preview = await withRequestOrganization(organizationId, async (tx) => {
    const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } }, select: { id: true } });
    if (!book) throw conflict('accounting.book_not_activated');
    const account = await tx.accountingAccount.findFirst({ where: { id: input.account_id, organization_id: organizationId, book_id: book.id,
      allows_posting: true, retired_at: null, source_mapping: { in: ['bank', 'processor_clearing'] } }, select: { id: true } });
    if (!account) throw notFound('accounting.account_not_found');
    const organization = await tx.organization.findFirst({ where: { id: organizationId }, select: { currency: true } });
    return previewBankCsv(input.csv, { minor_digits: minorDigits(organization?.currency), statement_id: input.statement_id });
  });
  return successResponse(res, preview);
}

export async function createBookSetup(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const input = bookSetupBody(req);
  const book = await withRequestOrganization(organizationId, async (tx) => {
    await prepareBookSetup(tx, organizationId, actorId, input);
    return readBookSetup(tx, organizationId);
  });
  return successResponse(res, book);
}

export async function updateBookReminders(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const reminders = bookRemindersBody(req);
  return successResponse(res, await withRequestOrganization(organizationId, (tx) =>
    saveBookReminders(tx, organizationId, actorId, reminders),
  ));
}

export async function activateOpening(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const input = openingBody(req);
  const result = await withRequestOrganization(organizationId, (tx) =>
    activateAccountingBook(tx, { ...input, actorId, organizationId }),
  );
  return successResponse(res, result);
}

/** An authorized finance user can explicitly return a reviewed source event to the durable posting queue. */
export async function retryAccountingEvent(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const eventId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const result = await withRequestOrganization(organizationId, async (tx) => {
    const event = await tx.accountingSourceEvent.findFirst({
      where: { id: eventId, organization_id: organizationId },
      select: { id: true, book_id: true, status: true, predecessor_id: true, last_error_code: true, attempt_count: true, payload: true },
    });
    if (!event) throw notFound();
    const branchIds = allowedBranchIds();
    const eventBranch = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
      ? (event.payload as Record<string, unknown>).branch_id : null;
    if (branchIds && (typeof eventBranch !== 'string' || !branchIds.includes(eventBranch))) throw notFound();
    if (event.status !== 'review') throw conflict();
    if (event.predecessor_id) {
      const predecessor = await tx.accountingSourceEvent.findFirst({
        where: { id: event.predecessor_id, organization_id: organizationId, book_id: event.book_id }, select: { status: true },
      });
      if (predecessor?.status !== 'posted') throw conflict();
    }
    await tx.accountingSourceEvent.update({
      where: { organization_id_book_id_id: { organization_id: organizationId, book_id: event.book_id, id: event.id } },
      data: { status: 'pending', attempt_count: 0, next_attempt_at: new Date(), last_error_code: null },
    });
    await recordWithin(tx, {
      organization_id: organizationId, user_id: actorId, action: 'update', entity_type: 'accounting_source_event', entity_id: event.id,
      description: `retry accounting_source_event ${event.id}`,
      changes: {
        status: { before: 'review', after: 'pending' }, attempt_count: { before: event.attempt_count, after: 0 },
        last_error_code: { before: event.last_error_code, after: null },
      },
    });
    return { id: event.id, status: 'pending' as const };
  });
  return successResponse(res, result);
}

export async function listAccountingEvents(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { organization_id: organizationId } = currentUser(req);
  const { status } = matchedData<{ status: 'review' | 'pending' }>(req, { locations: ['query'] });
  const eventStatus = status ?? 'review';
  const branchIds = allowedBranchIds();
  const items = await withRequestOrganization(organizationId, (tx) => tx.$queryRaw<Array<{
    id: string; book_id: string; source_kind: string; source_id: string; event_kind: string; source_version: number;
    effective_day: string; status: 'review' | 'pending'; attempt_count: number; last_attempt_at: Date | null;
    next_attempt_at: Date | null; last_error_code: string | null; captured_at: Date; branch_id: string | null;
  }>>`SELECT id, book_id, source_kind, source_id, event_kind, source_version, effective_day::text,
      status::text AS status, attempt_count, last_attempt_at, next_attempt_at, last_error_code, captured_at,
      payload->>'branch_id' AS branch_id
    FROM accounting_source_events
    WHERE organization_id = ${organizationId}::uuid AND status = ${eventStatus}::"AccountingEventStatus"
      AND (${branchIds === undefined}::boolean OR payload->>'branch_id' = ANY(${branchIds ?? []}::text[]))
    ORDER BY effective_day, captured_at, id LIMIT 200`);
  return successResponse(res, { items });
}

/** Branch-scoped allocation inbox for preparers and independent approvers. */
export async function listPlanAllocations(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { organization_id: organizationId } = currentUser(req);
  const branchIds = allowedBranchIds();
  const items = await withRequestOrganization(organizationId, async (tx) => {
    const rows = await tx.treatmentPlanAllocation.findMany({
    where: { organization_id: organizationId, ...(branchIds ? { plan: { branch_id: { in: [...branchIds] } } } : {}) },
    include: { lines: true, plan: { select: { plan_number: true, title: true, branch_id: true,
      patient: { select: { first_name: true, last_name: true, patient_number: true } } } } },
    orderBy: [{ status: 'asc' }, { created_at: 'desc' }], take: 100,
    });
    return rows.map((item) => ({ ...item,
      lines: item.lines.map((line) => ({ ...line, amount_minor: line.amount_minor.toString() })) }));
  });
  return successResponse(res, { items });
}

/** Prepare an immutable, complete allocation revision. A different finance actor must approve it. */
export async function preparePlanAllocation(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const planId = Array.isArray(req.params.planId) ? req.params.planId[0] : req.params.planId;
  const body = matchedData<{ reason: string; lines?: { planned_procedure_id: string; amount_minor: string }[];
    allocation_method?: 'relative_standalone' | 'equal'; progress_percent?: number }>(req, { locations: ['body'] });
  const branchIds = allowedBranchIds();
  const result = await withRequestOrganization(organizationId, async (tx) => {
    const plan = await tx.treatmentPlan.findFirst({ where: { id: planId, organization_id: organizationId },
      include: { phases: { where: { deleted_at: null }, include: { procedures: { where: { deleted_at: null, status: { not: 'cancelled' } },
        select: { id: true, final_price: true, service_id: true, dental_kind: true, tooth_number: true, tooth_surfaces: true } } } } } });
    if (!plan || (branchIds && !branchIds.includes(plan.branch_id))) throw notFound();
    if (plan.pricing_mode !== 'fixed_plan') throw conflict();
    const agreement = await tx.planAgreement.findFirst({ where: { treatment_plan_id: plan.id, superseded_at: null }, orderBy: { version: 'desc' } });
    if (!agreement || agreement.pricing_mode !== 'fixed_plan') throw conflict();
    const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } } });
    if (!book) throw conflict();
    await tx.$queryRaw`SELECT id FROM treatment_plans WHERE id = ${plan.id}::uuid FOR UPDATE`;
    const pendingDraft = await tx.treatmentPlanAllocation.findFirst({ where: { treatment_plan_id: plan.id, status: 'draft' }, select: { id: true } });
    if (pendingDraft) throw conflict('accounting.allocation_draft_exists');
    const current = await tx.treatmentPlanAllocation.findFirst({ where: { treatment_plan_id: plan.id, status: 'approved' }, orderBy: { version: 'desc' }, include: { lines: true } });
    const allItems = plan.phases.flatMap((phase) => phase.procedures);
    const expectedIds = allItems.map((item) => item.id).sort();
    const toMinor = (rawValue: string) => {
      if (!/^\d+(?:\.\d+)?$/.test(rawValue)) throw conflict();
      const [whole, fraction = ''] = rawValue.split('.');
      let value = BigInt(whole) * (10n ** BigInt(book.minor_digits)) + BigInt((fraction.slice(0, book.minor_digits) || '0').padEnd(book.minor_digits, '0'));
      if ((fraction[book.minor_digits] ?? '0') >= '5') value += 1n;
      return value;
    };
    const total = toMinor(agreement.agreed_total.toString());
    const allocationMethod = body.allocation_method ?? 'manual';
    let rows = [...(body.lines ?? [])].sort((a, b) => a.planned_procedure_id.localeCompare(b.planned_procedure_id));
    if (allocationMethod !== 'manual') {
      rows = [];
      const distribute = (items: typeof allItems, amount: bigint) => {
        const sortedItems = [...items].sort((a, b) => a.id.localeCompare(b.id));
        if (allocationMethod === 'equal') {
          const signatures = new Set(sortedItems.map((item) => JSON.stringify({ service_id: item.service_id, dental_kind: item.dental_kind,
            tooth_number: item.tooth_number, tooth_surfaces: [...item.tooth_surfaces].sort(), final_price: item.final_price.toString() })));
          if (signatures.size > 1) throw conflict('accounting.equal_allocation_requires_identical_deliverables');
        }
        const weights = allocationMethod === 'equal' ? sortedItems.map(() => 1n) : sortedItems.map((item) => toMinor(item.final_price.toString()));
        const shares = allocateMinorUnits(amount, weights);
        sortedItems.forEach((item, index) => rows.push({ planned_procedure_id: item.id, amount_minor: shares[index].toString() }));
      };
      if (agreement.billing_schedule === 'by_phase') {
        const phaseAmounts = agreement.phase_amounts as { phase_id: string; amount: string }[] | null;
        if (!phaseAmounts) throw conflict();
        for (const phase of plan.phases) {
          const amount = phaseAmounts.find((item) => item.phase_id === phase.id)?.amount;
          if (!amount) throw conflict();
          distribute(phase.procedures, toMinor(amount));
        }
      } else {
        distribute(allItems, total);
      }
      rows.sort((a, b) => a.planned_procedure_id.localeCompare(b.planned_procedure_id));
    }
    const effectiveIds = expectedIds;
    if (new Set(rows.map((row) => row.planned_procedure_id)).size !== rows.length || rows.map((row) => row.planned_procedure_id).join('|') !== effectiveIds.join('|')) throw conflict();
    const lineTotal = rows.reduce((sum, row) => sum + BigInt(row.amount_minor), 0n);
    if (lineTotal !== total) throw conflict();
    const version = (current?.version ?? 0) + 1;
    const phaseAmounts = agreement.phase_amounts as { phase_id: string; amount: string }[] | null;
    if (agreement.billing_schedule === 'by_phase') {
      for (const phase of plan.phases) {
        const ids = phase.procedures.map((item) => item.id).sort();
        const phaseRows = rows.filter((row) => ids.includes(row.planned_procedure_id));
        const phaseRaw = phaseAmounts?.find((item) => item.phase_id === phase.id)?.amount;
        if (!phaseRaw) throw conflict();
        const expectedPhase = toMinor(phaseRaw);
        const phaseTotal = phaseRows.reduce((sum, row) => sum + BigInt(row.amount_minor), 0n);
        if (phaseTotal !== expectedPhase) throw conflict();
      }
    }
    const allocation = await tx.treatmentPlanAllocation.create({ data: { organization_id: organizationId, book_id: book.id,
      treatment_plan_id: plan.id, agreement_id: agreement.id, version, allocation_method: allocationMethod, progress_percent: body.progress_percent ?? 100,
      reason: body.reason, predecessor_id: current?.id ?? null, prepared_by: actorId, status: 'draft', approved_at: null, lines: { create: rows.map((row) => ({
        planned_procedure_id: row.planned_procedure_id, amount_minor: BigInt(row.amount_minor),
      })) } }, include: { lines: true } });
    const persistedLines = [...allocation.lines];
    await recordWithin(tx, { organization_id: organizationId, user_id: actorId, action: 'create', entity_type: 'treatment_plan_allocation',
      entity_id: allocation.id, description: `prepare treatment plan allocation ${plan.id} v${version}`,
        changes: { agreement_id: { before: null, after: agreement.id }, allocation_method: { before: null, after: allocationMethod },
          line_count: { before: 0, after: persistedLines.length }, progress_percent: { before: null, after: allocation.progress_percent },
        predecessor_id: { before: current?.id ?? null, after: allocation.id } } });
    return { ...allocation, lines: persistedLines.map((line) => ({ ...line, amount_minor: line.amount_minor.toString() })) };
  });
  return successResponse(res, result, 'accounting.allocation_prepared');
}

/** Approve a prepared allocation with an independent authorized actor. */
export async function approvePlanAllocation(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const allocationId = Array.isArray(req.params.allocationId) ? req.params.allocationId[0] : req.params.allocationId;
  const result = await withRequestOrganization(organizationId, async (tx) => {
    const allocation = await tx.treatmentPlanAllocation.findFirst({ where: { id: allocationId, organization_id: organizationId }, include: { lines: true } });
    if (!allocation || allocation.status !== 'draft') throw notFound();
    if (allocation.prepared_by === actorId) throw conflict('accounting.independent_approval_required');
    const book = await tx.accountingBook.findFirstOrThrow({ where: { id: allocation.book_id, organization_id: organizationId }, select: { minor_digits: true } });
    const branchIds = allowedBranchIds();
    const plan = await tx.treatmentPlan.findFirst({ where: { id: allocation.treatment_plan_id, organization_id: organizationId }, select: { branch_id: true } });
    if (!plan || (branchIds && !branchIds.includes(plan.branch_id))) throw notFound();
    const priorApprovers = await tx.treatmentPlanAllocation.findMany({ where: { treatment_plan_id: allocation.treatment_plan_id, status: 'approved' }, select: { approved_by: true } });
    const posted = await tx.accountingSourceEvent.findFirst({ where: { organization_id: organizationId, book_id: allocation.book_id,
      source_kind: 'procedure', status: 'posted', payload: { path: ['treatment_plan_id'], equals: allocation.treatment_plan_id } }, select: { id: true } });
    if (posted && priorApprovers.some((row) => row.approved_by === actorId)) throw conflict('accounting.independent_approval_required');
    await tx.$queryRaw`SELECT id FROM treatment_plans WHERE id = ${allocation.treatment_plan_id}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM treatment_plan_allocations WHERE id = ${allocation.id}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
    const lockedDraft = await tx.treatmentPlanAllocation.findFirst({ where: { id: allocation.id, organization_id: organizationId, status: 'draft' }, select: { id: true } });
    if (!lockedDraft) throw conflict();
    const approved = await tx.treatmentPlanAllocation.update({ where: { id: allocation.id }, data: { status: 'approved', approved_by: actorId, approved_at: new Date() } });
    const currentEvents = await tx.accountingSourceEvent.findMany({
      where: { organization_id: organizationId, book_id: allocation.book_id, source_kind: 'procedure', event_kind: 'delivery',
        payload: { path: ['treatment_plan_id'], equals: allocation.treatment_plan_id } },
      orderBy: [{ source_id: 'asc' }, { source_version: 'desc' }],
      select: { id: true, source_id: true, source_version: true, effective_day: true, payload: true, status: true },
    });
    const latestByProcedure = new Map<string, (typeof currentEvents)[number]>();
    for (const event of currentEvents) if (!latestByProcedure.has(event.source_id)) latestByProcedure.set(event.source_id, event);
    const effectiveAmounts = effectiveAllocationAmounts(allocation.lines, allocation.progress_percent);
    for (const line of allocation.lines) {
      const latest = latestByProcedure.get(line.planned_procedure_id) ?? currentEvents.find((event) => (event.payload as Record<string, unknown>).planned_procedure_id === line.planned_procedure_id);
      if (!latest) continue;
      const oldPayload = latest.payload as Record<string, unknown>;
      if (oldPayload.status !== 'completed') continue;
      const effectiveAmount = effectiveAmounts.get(line.planned_procedure_id) ?? 0n;
      const { review_code: discardedReviewCode, ...sourceSnapshot } = oldPayload;
      void discardedReviewCode;
      const coverage = await packageBilledCoverageMinor(tx, { organizationId, bookId: allocation.book_id, allocationId: allocation.id,
        plannedProcedureId: line.planned_procedure_id, minorDigits: book.minor_digits });
      const packageDeferred = effectiveAmount < coverage ? effectiveAmount : coverage;
      const packageUnbilled = effectiveAmount - packageDeferred;
      const payload = { ...sourceSnapshot, planned_procedure_id: line.planned_procedure_id, treatment_plan_id: allocation.treatment_plan_id,
        allocation_id: allocation.id, allocation_version: allocation.version, package_allocation_minor: effectiveAmount.toString(),
        package_deferred_minor: packageDeferred.toString(), package_unbilled_minor: packageUnbilled.toString(),
        delta_minor: effectiveAmount.toString(), deferred_delta_minor: packageDeferred.toString(), unbilled_delta_minor: packageUnbilled.toString() };
      await tx.accountingSourceEvent.updateMany({
        where: { organization_id: organizationId, book_id: allocation.book_id, source_kind: 'procedure', source_id: latest.source_id,
          event_kind: 'delivery', status: { in: ['pending', 'review'] } },
        data: { status: 'superseded', next_attempt_at: null },
      });
      const predecessor = await tx.accountingSourceEvent.findFirst({ where: { organization_id: organizationId, book_id: allocation.book_id,
        source_kind: 'procedure', source_id: latest.source_id, event_kind: 'delivery' }, orderBy: { source_version: 'desc' },
        select: { id: true, source_version: true, status: true, payload: true } });
      const sourceVersion = (predecessor?.source_version ?? latest.source_version) + 1;
      const priorPosted = predecessor?.status === 'posted' ? predecessor : await tx.accountingSourceEvent.findFirst({ where: { organization_id: organizationId,
        book_id: allocation.book_id, source_kind: 'procedure', source_id: latest.source_id, event_kind: 'delivery', status: 'posted' }, orderBy: { source_version: 'desc' }, select: { id: true, payload: true } });
      const priorAmount = priorPosted?.payload && typeof (priorPosted.payload as Record<string, unknown>).package_allocation_minor === 'string'
        ? BigInt((priorPosted.payload as Record<string, unknown>).package_allocation_minor as string) : 0n;
      const classified = classifyPackageDelta(effectiveAmount, priorAmount, coverage);
      payload.delta_minor = classified.delta.toString();
      payload.deferred_delta_minor = classified.deferredDelta.toString();
      payload.unbilled_delta_minor = classified.unbilledDelta.toString();
      const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      await tx.accountingSourceEvent.create({ data: { organization_id: organizationId, book_id: allocation.book_id, source_kind: 'procedure',
        source_id: latest.source_id, event_kind: 'delivery', source_version: sourceVersion, predecessor_id: predecessor?.id ?? null,
        effective_day: latest.effective_day, payload, payload_hash: hash, status: 'pending', next_attempt_at: new Date() } });
    }
    await recordWithin(tx, { organization_id: organizationId, user_id: actorId, action: 'update', entity_type: 'treatment_plan_allocation', entity_id: approved.id,
      description: `approve treatment plan allocation ${approved.treatment_plan_id} v${approved.version}`,
      changes: { status: { before: 'draft', after: 'approved' }, approved_by: { before: null, after: actorId } } });
    return { ...approved, lines: allocation.lines.map((line) => ({ ...line, amount_minor: line.amount_minor.toString() })) };
  });
  return successResponse(res, result, 'accounting.allocation_approved');
}
