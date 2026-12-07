import type { CareFinancialRequest, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { money } from '../../shared/money';
import { fromUnits, toUnits } from '../../shared/currency-context';
import { effectivePermissions } from '../permission/permission.service';
import * as financialRequests from '../care-episode/care-financial-request.service';
import { lockCareEpisode, lockCareEpisodes } from '../care-episode/care-episode.lock';
import * as audit from '../audit/audit.service';
import * as invoiceService from '../invoice/invoice.service';
import * as invoiceRepo from '../invoice/invoice.repository';
import * as paymentRepo from './insurer-payment.repository';
import { worksIn } from '../branch/branch.service';
import { RECEIVABLE_STATUSES } from './insurer-payment.constants';
import { invalidateDashboard } from '../../shared/cache';

type Actor = invoiceService.Actor;
type EffectiveGrants = NonNullable<Awaited<ReturnType<typeof effectivePermissions>>>;
type AllocationInput = { invoice_id: string; amount: number | string };
type AllocationPayload = {
  insurer_payment_id: string;
  insurance_company_id: string;
  allocations: Array<{ invoice_id: string; amount: string; expected_insurer_balance: string }>;
};
type ReversalPayload = {
  insurer_payment_id: string;
  allocations: Array<{ allocation_id: string; invoice_id: string; amount: string; expected_insurer_balance: string }>;
};

const holds = (grants: EffectiveGrants, resource: string, action: string) =>
  grants.some((grant) => grant.resource === resource && grant.action === action);
const savedHolds = (value: Prisma.JsonValue, resource: string, action: string) =>
  Array.isArray(value) && value.some((grant) => !!grant && typeof grant === 'object' && !Array.isArray(grant) &&
    grant.resource === resource && grant.action === action);
const requireStrict = () => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
};
const fail = () => conflict('billing.financial_approval_required');
const parsePayload = (row: CareFinancialRequest): AllocationPayload => {
  const value = row.payload;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.insurer_payment_id !== 'string' || typeof value.insurance_company_id !== 'string' ||
      !Array.isArray(value.allocations) || financialRequests.payloadHash(value) !== row.payload_hash) throw fail();
  const allocations = value.allocations as unknown[];
  if (!allocations.length || allocations.some((allocation) => !allocation || typeof allocation !== 'object' ||
      typeof (allocation as Record<string, unknown>).invoice_id !== 'string' ||
      typeof (allocation as Record<string, unknown>).amount !== 'string' ||
      typeof (allocation as Record<string, unknown>).expected_insurer_balance !== 'string')) throw fail();
  return value as unknown as AllocationPayload;
};
const hasPendingAllocations = async (tx: Prisma.TransactionClient, organizationId: string, paymentId: string) => {
  const pending = await tx.careFinancialRequest.findMany({ where: { organization_id: organizationId, request_type: 'insurer_allocation', status: 'pending' } });
  return pending.some((row) => parsePayload(row).insurer_payment_id === paymentId);
};
const present = (row: CareFinancialRequest & {
  requester?: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
}) => ({
  id: row.id, episode_id: row.episode_id, invoice_id: row.invoice_id, request_type: row.request_type,
  status: row.status, payload: row.payload, reason: row.reason, requester_id: row.requester_id,
  requester: row.requester ? { first_name: row.requester.first_name, last_name: row.requester.last_name,
    first_name_ar: row.requester.first_name_ar, last_name_ar: row.requester.last_name_ar } : null,
  decided_by_id: row.decided_by_id, decision_reason: row.decision_reason, expires_at: row.expires_at,
  created_at: row.created_at, decided_at: row.decided_at, executed_at: row.executed_at,
});
const actorIsTeam = (episode: { responsible_provider_id: string; responsible_receptionist_id: string | null }, actorId: string) =>
  episode.responsible_provider_id === actorId || episode.responsible_receptionist_id === actorId;

const parseReversalPayload = (row: CareFinancialRequest): ReversalPayload => {
  const value = row.payload;
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.insurer_payment_id !== 'string' ||
      !Array.isArray(value.allocations) || !value.allocations.length || financialRequests.payloadHash(value) !== row.payload_hash) throw fail();
  const allocations = value.allocations as unknown[];
  if (allocations.some((item) => !item || typeof item !== 'object' || typeof (item as Record<string, unknown>).allocation_id !== 'string' ||
      typeof (item as Record<string, unknown>).invoice_id !== 'string' || typeof (item as Record<string, unknown>).amount !== 'string' ||
      typeof (item as Record<string, unknown>).expected_insurer_balance !== 'string')) throw fail();
  return value as unknown as ReversalPayload;
};

/** Request reversal of every allocation on a payment, limited to invoices in one episode. */
export const submitReversalRequest = async (
  paymentId: string, input: { reason: string; idempotency_key: string }, actor: Actor,
) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (!holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_request')) throw forbidden();
  if (!input.idempotency_key || input.idempotency_key.trim().length < 8) throw conflict('errors.idempotency_key_required');
  const previous = await prisma.careFinancialRequest.findFirst({ where: { organization_id: actor.organization_id, requester_id: actor.id,
    request_type: 'insurer_reversal', idempotency_key: `insurer-reversal:${input.idempotency_key.trim()}` } });
  if (previous) {
    if (previous.reason !== input.reason.trim()) throw conflict('errors.idempotency_conflict');
    return present(previous);
  }
  const preview = await prisma.insurerPayment.findFirst({ where: { id: paymentId, organization_id: actor.organization_id },
    select: { id: true, branch_id: true, reversed_at: true, allocations: { select: { id: true, invoice_id: true, amount: true }, orderBy: { invoice_id: 'asc' } } } });
  if (!preview || preview.reversed_at || !preview.allocations.length || !worksIn(preview.branch_id)) throw notFound('billing.insurer_payment_not_found');
  const pendingAllocations = await prisma.careFinancialRequest.findMany({ where: { organization_id: actor.organization_id, request_type: 'insurer_allocation', status: 'pending' } });
  if (pendingAllocations.some((row) => parsePayload(row).insurer_payment_id === paymentId)) throw conflict('billing.financial_request_stale');
  const rows = await prisma.invoice.findMany({ where: { id: { in: preview.allocations.map((item) => item.invoice_id) }, organization_id: actor.organization_id },
    select: { id: true, encounter_id: true, appointment_id: true, branch_id: true, insurer_balance: true } });
  const links = rows.length === preview.allocations.length ? await prisma.careEpisode.findMany({ where: { organization_id: actor.organization_id, OR: rows.flatMap((invoice) => [
    ...(invoice.encounter_id ? [{ encounter_id: invoice.encounter_id }] : []),
    ...(invoice.appointment_id ? [{ appointment_id: invoice.appointment_id }] : []),
  ]) }, select: { id: true, revision: true, status: true, responsible_provider_id: true, responsible_receptionist_id: true, branch_id: true } }) : [];
  if (links.length !== 1 || links[0].status === 'closed' || !actorIsTeam(links[0], actor.id) || rows.some((invoice) => invoice.branch_id !== links[0].branch_id)) throw conflict('errors.care_episode_assignment_required');
  const episodeSnapshot = links[0];
  const result = await invoiceRepo.transaction(async (tx) => {
    await lockCareEpisodes(tx, [episodeSnapshot.id]);
    const episode = await tx.careEpisode.findFirst({ where: { id: episodeSnapshot.id, organization_id: actor.organization_id } });
    if (!episode || episode.revision !== episodeSnapshot.revision || episode.status === 'closed' || !actorIsTeam(episode, actor.id)) throw conflict('billing.financial_request_stale');
    const existing = await tx.careFinancialRequest.findFirst({ where: { organization_id: actor.organization_id, episode_id: episode.id, idempotency_key: `insurer-reversal:${input.idempotency_key.trim()}` } });
    const paymentRows = await tx.$queryRaw<Array<{ id: string; reversed_at: Date | null }>>`SELECT id, reversed_at FROM insurer_payments WHERE id = ${paymentId}::uuid AND organization_id = ${actor.organization_id}::uuid FOR UPDATE`;
    if (!paymentRows[0] || paymentRows[0].reversed_at) throw conflict('billing.financial_request_stale');
    const allocationRows = await tx.insurerPaymentAllocation.findMany({ where: { insurer_payment_id: paymentId }, orderBy: { invoice_id: 'asc' } });
    if (allocationRows.length !== preview.allocations.length || allocationRows.some((item, index) => item.id !== preview.allocations[index]?.id || item.invoice_id !== preview.allocations[index]?.invoice_id || item.amount.toString() !== preview.allocations[index]?.amount.toString())) throw conflict('billing.financial_request_stale');
    const payload: ReversalPayload = { insurer_payment_id: paymentId, allocations: [] };
    for (const item of allocationRows) {
      const locked = await invoiceRepo.lock(tx, item.invoice_id, actor.organization_id);
      const invoice = locked ? await invoiceRepo.findPlain(tx, item.invoice_id) : null;
      if (!invoice || !worksIn(invoice.branch_id) || invoice.branch_id !== episode.branch_id ||
          invoice.encounter_id !== episode.encounter_id && invoice.appointment_id !== episode.appointment_id) throw conflict('billing.financial_request_stale');
      payload.allocations.push({ allocation_id: item.id, invoice_id: item.invoice_id, amount: item.amount.toString(), expected_insurer_balance: invoice.insurer_balance.toString() });
    }
    if (existing) {
      if (existing.request_type !== 'insurer_reversal' || existing.requester_id !== actor.id || existing.payload_hash !== financialRequests.payloadHash(payload)) throw conflict('errors.idempotency_conflict');
      return existing;
    }
    const row = await financialRequests.create(tx, { organization_id: actor.organization_id, branch_id: episode.branch_id, episode_id: episode.id,
      invoice_id: payload.allocations[0].invoice_id, request_type: 'insurer_reversal', payload: payload as unknown as Prisma.InputJsonValue,
      requester_id: actor.id, requester_grants: grants as unknown as Prisma.InputJsonValue, expected_episode_revision: episode.revision,
      idempotency_key: `insurer-reversal:${input.idempotency_key.trim()}`, reason: input.reason.trim() });
    await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: episode.branch_id, user_id: actor.id,
      action: 'create', entity_type: 'care_episode', entity_id: episode.id, description: 'insurer reversal approval requested',
      changes: { request_id: { before: null, after: row.id }, payload_hash: { before: null, after: row.payload_hash } } });
    return row;
  });
  return present(result);
};

/** Submit an exact, single-episode batch against an already recorded, unapplied insurer receipt. */
export const submitAllocationRequest = async (
  paymentId: string, input: { allocations: AllocationInput[]; reason: string; idempotency_key: string }, actor: Actor,
) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (!holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_request')) throw forbidden();
  if (!input.idempotency_key || input.idempotency_key.trim().length < 8) throw conflict('errors.idempotency_key_required');
  const allocations = [...input.allocations].map((item) => ({ invoice_id: item.invoice_id.toLowerCase(), amount: money(item.amount).toString() }))
    .sort((a, b) => a.invoice_id.localeCompare(b.invoice_id));
  if (!allocations.length || new Set(allocations.map((item) => item.invoice_id)).size !== allocations.length) throw fail();
  const idempotencyKey = `insurer-allocation:${input.idempotency_key.trim()}`;
  const previous = await prisma.careFinancialRequest.findFirst({ where: { organization_id: actor.organization_id, idempotency_key: idempotencyKey } });
  if (previous) {
    const payload = previous.request_type === 'insurer_allocation' ? parsePayload(previous) : null;
    const same = !!payload && previous.requester_id === actor.id && previous.reason === input.reason.trim() && payload.insurer_payment_id === paymentId &&
      payload.allocations.length === allocations.length && payload.allocations.every((item, index) => item.invoice_id === allocations[index].invoice_id && item.amount === allocations[index].amount);
    if (!same) throw conflict('errors.idempotency_conflict');
    return present(previous);
  }
  const invoicePreviews = await prisma.invoice.findMany({ where: { id: { in: allocations.map((item) => item.invoice_id) }, organization_id: actor.organization_id },
    select: { id: true, encounter_id: true, appointment_id: true } });
  if (invoicePreviews.length !== allocations.length) throw conflict('errors.care_episode_assignment_required');
  const episodePreviews = await prisma.careEpisode.findMany({ where: { organization_id: actor.organization_id, OR: invoicePreviews.flatMap((invoice) => [
    ...(invoice.encounter_id ? [{ encounter_id: invoice.encounter_id }] : []),
    ...(invoice.appointment_id ? [{ appointment_id: invoice.appointment_id }] : []),
  ]) }, select: { id: true } });
  if (episodePreviews.length !== 1) throw conflict('errors.care_episode_assignment_required');
  const episodeId = episodePreviews[0].id;
  const result = await invoiceRepo.transaction(async (tx) => {
    await lockCareEpisodes(tx, [episodeId]);
    const episode = await tx.careEpisode.findFirst({ where: { id: episodeId, organization_id: actor.organization_id } });
    if (!episode || episode.status === 'closed' || !actorIsTeam(episode, actor.id)) throw conflict('errors.care_episode_not_responsible');
    const payment = await tx.$queryRaw<Array<{ id: string; organization_id: string; branch_id: string; insurance_company_id: string; amount: string; reversed_at: Date | null }>>`
      SELECT id, organization_id, branch_id, insurance_company_id, amount::text AS amount, reversed_at
      FROM insurer_payments WHERE id = ${paymentId}::uuid AND organization_id = ${actor.organization_id}::uuid FOR UPDATE`;
    const source = payment[0];
    if (!source || source.reversed_at || !worksIn(source.branch_id)) throw notFound('billing.insurer_payment_not_found');
    let episodeBranchId: string | null = null;
    const expectedBalances: AllocationPayload['allocations'] = [];
    for (const item of allocations) {
      const locked = await invoiceRepo.lock(tx, item.invoice_id, actor.organization_id);
      const invoice = locked ? await invoiceRepo.findPlain(tx, item.invoice_id) : null;
      if (!invoice || invoice.insurance_company_id !== source.insurance_company_id || !RECEIVABLE_STATUSES.includes(invoice.status) ||
          !worksIn(invoice.branch_id) || toUnits(item.amount) <= 0 || toUnits(item.amount) > toUnits(invoice.insurer_balance.toString())) throw fail();
      if (invoice.encounter_id !== episode.encounter_id && invoice.appointment_id !== episode.appointment_id) throw conflict('errors.care_episode_assignment_required');
      if (episodeBranchId && episodeBranchId !== invoice.branch_id) throw conflict('errors.care_episode_assignment_required');
      episodeBranchId = invoice.branch_id;
      expectedBalances.push({ invoice_id: item.invoice_id, amount: item.amount, expected_insurer_balance: invoice.insurer_balance.toString() });
    }
    const payload: AllocationPayload = { insurer_payment_id: source.id, insurance_company_id: source.insurance_company_id, allocations: expectedBalances };
    const existing = await tx.careFinancialRequest.findFirst({ where: { organization_id: actor.organization_id, episode_id: episode.id, idempotency_key: idempotencyKey } });
    if (existing) {
      if (existing.request_type !== 'insurer_allocation' || existing.requester_id !== actor.id || existing.payload_hash !== financialRequests.payloadHash(payload)) throw conflict('errors.idempotency_conflict');
      return existing;
    }
    const already = await tx.insurerPaymentAllocation.aggregate({ where: { insurer_payment_id: source.id }, _sum: { amount: true } });
    const pending = await tx.careFinancialRequest.findMany({ where: { organization_id: actor.organization_id, request_type: 'insurer_allocation', status: 'pending' } });
    const pendingTotal = pending.reduce((sum, row) => {
      try { const pendingPayload = parsePayload(row); return pendingPayload.insurer_payment_id === source.id ? sum + pendingPayload.allocations.reduce((n, item) => n + toUnits(item.amount), 0) : sum; }
      catch { return sum; }
    }, 0);
    const total = expectedBalances.reduce((sum, item) => sum + toUnits(item.amount), 0);
    if (total + toUnits(already._sum.amount?.toString() ?? '0') + pendingTotal > toUnits(source.amount)) throw fail();
    const row = await financialRequests.create(tx, {
      organization_id: actor.organization_id, branch_id: episodeBranchId!, episode_id: episode.id,
      invoice_id: expectedBalances[0].invoice_id, request_type: 'insurer_allocation',
      payload: payload as unknown as Prisma.InputJsonValue, requester_id: actor.id,
      requester_grants: grants as unknown as Prisma.InputJsonValue, expected_episode_revision: episode.revision,
      idempotency_key: `insurer-allocation:${input.idempotency_key.trim()}`, reason: input.reason.trim(),
    });
    await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: episodeBranchId!, user_id: actor.id,
      action: 'create', entity_type: 'care_episode', entity_id: episode.id, description: 'insurer allocation approval requested',
      changes: { request_id: { before: null, after: row.id }, payload_hash: { before: null, after: row.payload_hash } } });
    return row;
  });
  return present(result);
};

export const listAllocationRequests = async (actor: Actor, mine: boolean) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (mine ? !holds(grants, 'care_episodes', 'financial_request') : !holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_decide')) throw forbidden();
  await invoiceRepo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const rows = await prisma.careFinancialRequest.findMany({
    where: { organization_id: actor.organization_id, request_type: 'insurer_allocation', ...(mine ? { requester_id: actor.id } : { branch_id: actor.branch_id, status: 'pending' }) },
    include: { requester: { select: { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100,
  });
  return rows.map(present);
};

export const listReversalRequests = async (actor: Actor, mine: boolean) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (mine ? !holds(grants, 'care_episodes', 'financial_request') : !holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_decide')) throw forbidden();
  await invoiceRepo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const rows = await prisma.careFinancialRequest.findMany({
    where: { organization_id: actor.organization_id, request_type: 'insurer_reversal', ...(mine ? { requester_id: actor.id } : { branch_id: actor.branch_id, status: 'pending' }) },
    include: { requester: { select: { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100,
  });
  return rows.map(present);
};

export const decideReversalRequest = async (id: string, actor: Actor, action: 'approve' | 'reject' | 'withdraw', reason?: string) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  const deciding = action !== 'withdraw';
  if (deciding ? !holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_decide') : !holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_request')) throw forbidden();
  const branches = new Set<string>();
  const result = await invoiceRepo.transaction(async (tx) => {
    const row = await tx.careFinancialRequest.findFirst({ where: { id, organization_id: actor.organization_id, request_type: 'insurer_reversal' } });
    if (!row) throw notFound('errors.not_found');
    if (!worksIn(row.branch_id)) throw notFound('errors.not_found');
    await lockCareEpisodes(tx, [row.episode_id]);
    const episode = await tx.careEpisode.findFirst({ where: { id: row.episode_id, organization_id: actor.organization_id } });
    if (!episode) throw conflict('errors.stale_update');
    if (action === 'withdraw') {
      if (row.requester_id !== actor.id || !actorIsTeam(episode, actor.id) ||
          !(await financialRequests.closePending(tx, actor.organization_id, id, 'withdrawn', actor.id, reason?.trim() || null)).count) throw conflict('billing.manual_credit_stale');
      await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id, action: 'update', entity_type: 'care_episode', entity_id: row.episode_id, description: 'insurer reversal request withdrawn', changes: { request_id: { before: id, after: 'withdrawn' } } });
      return tx.careFinancialRequest.findFirstOrThrow({ where: { id, organization_id: actor.organization_id } });
    }
    if (row.requester_id === actor.id || actorIsTeam(episode, actor.id)) throw forbidden();
    if (action === 'reject') {
      await financialRequests.expirePending(tx, actor.organization_id, id);
      if (row.status !== 'pending' || !(await financialRequests.closePending(tx, actor.organization_id, id, 'rejected', actor.id, reason?.trim() || null)).count) throw conflict('billing.manual_credit_stale');
      await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id, action: 'update', entity_type: 'care_episode', entity_id: row.episode_id, description: 'insurer reversal request rejected', changes: { request_id: { before: id, after: 'rejected' } } });
      return tx.careFinancialRequest.findFirstOrThrow({ where: { id, organization_id: actor.organization_id } });
    }
    if (episode.revision !== row.expected_episode_revision || episode.status === 'closed' || !actorIsTeam(episode, row.requester_id)) throw conflict('billing.financial_request_stale');
    const requester = await tx.user.findFirst({ where: { id: row.requester_id, organization_id: actor.organization_id, status: 'active' }, select: { id: true } });
    const requesterGrants = await effectivePermissions(row.requester_id) ?? [];
    if (!requester || !savedHolds(row.requester_grants, 'invoices', 'update') || !savedHolds(row.requester_grants, 'care_episodes', 'financial_request') ||
        !holds(requesterGrants, 'invoices', 'update') || !holds(requesterGrants, 'care_episodes', 'financial_request')) throw conflict('errors.care_episode_original_grant_required');
    const payload = parseReversalPayload(row);
    const payments = await tx.$queryRaw<Array<{ id: string; reversed_at: Date | null; branch_id: string }>>`SELECT id, reversed_at, branch_id FROM insurer_payments WHERE id = ${payload.insurer_payment_id}::uuid AND organization_id = ${actor.organization_id}::uuid FOR UPDATE`;
    if (!payments[0] || payments[0].reversed_at || !worksIn(payments[0].branch_id)) throw conflict('billing.financial_request_stale');
    if (await hasPendingAllocations(tx, actor.organization_id, payload.insurer_payment_id)) throw conflict('billing.financial_request_stale');
    branches.add(payments[0].branch_id);
    for (const item of [...payload.allocations].sort((a, b) => a.invoice_id.localeCompare(b.invoice_id))) {
      const locked = await invoiceRepo.lock(tx, item.invoice_id, actor.organization_id);
      const invoice = locked ? await invoiceRepo.findPlain(tx, item.invoice_id) : null;
      if (!invoice || invoice.branch_id !== episode.branch_id || !worksIn(invoice.branch_id) || invoice.insurer_balance.toString() !== item.expected_insurer_balance ||
          invoice.encounter_id !== episode.encounter_id && invoice.appointment_id !== episode.appointment_id) throw conflict('billing.financial_request_stale');
      branches.add(invoice.branch_id);
    }
    const allocations = await tx.insurerPaymentAllocation.findMany({ where: { insurer_payment_id: payload.insurer_payment_id }, orderBy: { invoice_id: 'asc' } });
    if (allocations.length !== payload.allocations.length || allocations.some((item, index) => item.id !== payload.allocations[index]?.allocation_id || item.invoice_id !== payload.allocations[index]?.invoice_id || item.amount.toString() !== payload.allocations[index]?.amount)) throw conflict('billing.financial_request_stale');
    await financialRequests.expirePending(tx, actor.organization_id, id);
    if (row.status !== 'pending' || !(await financialRequests.approveForExecution(tx, actor.organization_id, id, actor.id, reason?.trim() || null))) throw conflict('billing.manual_credit_stale');
    const reversedAt = new Date();
    if (!(await paymentRepo.markReversed(tx, payload.insurer_payment_id, { reversed_at: reversedAt, reversed_by: actor.id, reversal_reason: row.reason })).count) throw conflict('billing.insurer_payment_reversed');
    for (const item of payload.allocations) await invoiceService.settle(tx, item.invoice_id);
    if (!(await financialRequests.markExecuted(tx, actor.organization_id, id, payload.insurer_payment_id))) throw conflict('billing.manual_credit_stale');
    await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id, action: 'update', entity_type: 'care_episode', entity_id: row.episode_id, description: 'insurer reversal approved and executed', changes: { request_id: { before: id, after: 'executed' }, insurer_payment_id: { before: payload.insurer_payment_id, after: 'reversed' } } });
    await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: payments[0].branch_id, user_id: actor.id, action: 'update', entity_type: 'insurer_payment', entity_id: payload.insurer_payment_id, description: 'insurer payment reversed through approved visit request', changes: { reversed_at: { before: null, after: reversedAt }, reversal_reason: { before: null, after: row.reason } } });
    return tx.careFinancialRequest.findFirstOrThrow({ where: { id, organization_id: actor.organization_id } });
  });
  if (action === 'approve') await Promise.all([...branches].map((branch_id) => invalidateDashboard(actor.organization_id, branch_id)));
  return present(result);
};

export const decideAllocationRequest = async (id: string, actor: Actor, action: 'approve' | 'reject' | 'withdraw', reason?: string) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  const deciding = action !== 'withdraw';
  if (deciding ? !holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_decide') : !holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_request')) throw forbidden();
  const initial = await prisma.careFinancialRequest.findFirst({ where: { id, organization_id: actor.organization_id, request_type: 'insurer_allocation' } });
  if (!initial) throw notFound('errors.not_found');
  const branches = new Set<string>();
  const result = await invoiceRepo.transaction(async (tx) => {
    const row = await tx.careFinancialRequest.findFirst({ where: { id, organization_id: actor.organization_id, request_type: 'insurer_allocation' } });
    if (!row) throw notFound('errors.not_found');
    if (!worksIn(row.branch_id)) throw notFound('errors.not_found');
    if (action === 'withdraw') {
      await lockCareEpisode(tx, row.episode_id);
      const episode = await tx.careEpisode.findFirst({ where: { id: row.episode_id, organization_id: actor.organization_id } });
      if (!episode || row.requester_id !== actor.id || !actorIsTeam(episode, actor.id) || !(await financialRequests.closePending(tx, actor.organization_id, id, 'withdrawn', actor.id, reason ?? null)).count) throw conflict('billing.manual_credit_stale');
      await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id, action: 'update', entity_type: 'care_episode', entity_id: row.episode_id, description: 'insurer allocation request withdrawn', changes: { request_id: { before: id, after: 'withdrawn' } } });
      return tx.careFinancialRequest.findFirstOrThrow({ where: { id, organization_id: actor.organization_id } });
    }
    await lockCareEpisode(tx, row.episode_id);
    const episode = await tx.careEpisode.findFirst({ where: { id: row.episode_id, organization_id: actor.organization_id } });
    if (!episode) throw conflict('errors.stale_update');
    if (row.requester_id === actor.id || actorIsTeam(episode, actor.id)) throw forbidden();
    if (action === 'reject') {
      await financialRequests.expirePending(tx, actor.organization_id, id);
      if (row.status !== 'pending' || !(await financialRequests.closePending(tx, actor.organization_id, id, 'rejected', actor.id, reason?.trim() || null)).count) throw conflict('billing.manual_credit_stale');
      await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id, action: 'update', entity_type: 'care_episode', entity_id: row.episode_id, description: 'insurer allocation request rejected', changes: { request_id: { before: id, after: 'rejected' } } });
      return tx.careFinancialRequest.findFirstOrThrow({ where: { id, organization_id: actor.organization_id } });
    }
    if (episode.revision !== row.expected_episode_revision || episode.status === 'closed' || !actorIsTeam(episode, row.requester_id)) throw conflict('billing.financial_request_stale');
    const requester = await tx.user.findFirst({ where: { id: row.requester_id, organization_id: actor.organization_id, status: 'active' }, select: { id: true } });
    const requesterGrants = await effectivePermissions(row.requester_id) ?? [];
    if (!requester || !savedHolds(row.requester_grants, 'invoices', 'update') || !savedHolds(row.requester_grants, 'care_episodes', 'financial_request') ||
        !holds(requesterGrants, 'invoices', 'update') || !holds(requesterGrants, 'care_episodes', 'financial_request')) throw conflict('errors.care_episode_original_grant_required');
    const payload = parsePayload(row);
    const payment = await tx.$queryRaw<Array<{ id: string; insurance_company_id: string; amount: string; reversed_at: Date | null }>>`
      SELECT id, insurance_company_id, amount::text AS amount, reversed_at FROM insurer_payments
      WHERE id = ${payload.insurer_payment_id}::uuid AND organization_id = ${actor.organization_id}::uuid FOR UPDATE`;
    const source = payment[0];
    if (!source || source.reversed_at || source.insurance_company_id !== payload.insurance_company_id) throw conflict('billing.financial_request_stale');
    const expectedEpisodeIds = new Set<string>();
    for (const item of [...payload.allocations].sort((a, b) => a.invoice_id.localeCompare(b.invoice_id))) {
      const locked = await invoiceRepo.lock(tx, item.invoice_id, actor.organization_id);
      const invoice = locked ? await invoiceRepo.findPlain(tx, item.invoice_id) : null;
      if (!invoice || invoice.insurance_company_id !== source.insurance_company_id || !RECEIVABLE_STATUSES.includes(invoice.status) ||
          invoice.insurer_balance.toString() !== item.expected_insurer_balance || toUnits(item.amount) > toUnits(invoice.insurer_balance.toString())) throw conflict('billing.financial_request_stale');
      const matching = await tx.careEpisode.findMany({ where: { organization_id: actor.organization_id, OR: [
        ...(invoice.encounter_id ? [{ encounter_id: invoice.encounter_id }] : []),
        ...(invoice.appointment_id ? [{ appointment_id: invoice.appointment_id }] : []),
      ] }, select: { id: true } });
      if (matching.length !== 1 || matching[0].id !== episode.id) throw conflict('billing.financial_request_stale');
      expectedEpisodeIds.add(matching[0].id);
    }
    if (expectedEpisodeIds.size !== 1) throw conflict('billing.financial_request_stale');
    const existing = await tx.insurerPaymentAllocation.aggregate({ where: { insurer_payment_id: source.id }, _sum: { amount: true } });
    const amount = payload.allocations.reduce((sum, item) => sum + toUnits(item.amount), 0);
    if (amount + toUnits(existing._sum.amount?.toString() ?? '0') > toUnits(source.amount)) throw conflict('billing.financial_request_stale');
    await financialRequests.expirePending(tx, actor.organization_id, id);
    if (row.status !== 'pending' || !(await financialRequests.approveForExecution(tx, actor.organization_id, id, actor.id, reason?.trim() || null))) throw conflict('billing.manual_credit_stale');
    for (const item of payload.allocations) {
      await paymentRepo.createAllocation(tx, { insurer_payment_id: source.id, invoice_id: item.invoice_id, amount: money(item.amount) });
      await invoiceService.settle(tx, item.invoice_id);
      branches.add((await invoiceRepo.findPlain(tx, item.invoice_id)).branch_id);
    }
    if (!(await financialRequests.markExecuted(tx, actor.organization_id, id, source.id))) throw conflict('billing.manual_credit_stale');
    await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id, action: 'update', entity_type: 'care_episode', entity_id: row.episode_id, description: 'insurer allocation request approved and executed', changes: { request_id: { before: id, after: 'executed' }, allocation_total: { before: null, after: fromUnits(amount) } } });
    return tx.careFinancialRequest.findFirstOrThrow({ where: { id, organization_id: actor.organization_id } });
  });
  await Promise.all([...branches].map((branch_id) => invalidateDashboard(actor.organization_id, branch_id)));
  return present(result);
};
