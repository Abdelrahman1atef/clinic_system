import type { CareFinancialRequest, Prisma } from '@prisma/client';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import * as audit from '../audit/audit.service';
import { effectivePermissions } from '../permission/permission.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { lockActiveEpisodeMembers, lockCareEpisodes, lockUserPermissionRoles } from '../care-episode/care-episode.lock';
import { assertEpisodeTeamResponsible, financialGrantsInBranch } from '../care-episode/care-episode.policy';
import * as financialRequests from '../care-episode/care-financial-request.repository';
import * as episodeRepo from '../care-episode/care-episode.repository';
import * as repo from './invoice.repository';
import * as settlementRepo from './invoice.settlement.repository';
import { finishConfirmation, lockInvoices, normalizeDisposition, useCredit, type Disposition } from './invoice.settlement';
import * as invoiceService from './invoice.service';
import { toUnits } from '../../shared/currency-context';

export type Actor = { id: string; organization_id: string; branch_id: string };

const operationGrants = [['invoices', 'update'], ['payments', 'create']] as const;
const grantsFor = async (userId: string) => (await effectivePermissions(userId)) ?? [];
const has = (grants: Awaited<ReturnType<typeof grantsFor>>, resource: string, action: string) =>
  grants.some((grant) => grant.resource === resource && grant.action === action);
const requireAll = (grants: Awaited<ReturnType<typeof grantsFor>>, pairs: readonly (readonly [string, string])[]) => {
  if (!pairs.every(([resource, action]) => has(grants, resource, action))) throw forbidden('errors.care_episode_original_grant_required');
};

const payloadOf = (row: CareFinancialRequest) => {
  const value = row.payload;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.settlement_id !== 'string' || typeof value.source_invoice_id !== 'string' ||
      typeof value.target_invoice_id !== 'string' || typeof value.amount !== 'string' || typeof value.reason !== 'string' ||
      financialRequests.payloadHash(value) !== row.payload_hash) throw conflict('billing.settlement_credit_unavailable');
  return value as { settlement_id: string; source_invoice_id: string; target_invoice_id: string; amount: string; reason: string };
};

const present = (row: CareFinancialRequest & {
  requester?: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
  invoice?: { invoice_number: string | null } | null;
  target_episode?: { id: string; revision: number; encounter?: { encounter_number: string } | null; appointment?: { appointment_number: string } | null } | null;
}) => ({
  id: row.id,
  request_type: row.request_type,
  status: row.status === 'pending' && row.expires_at <= new Date() ? 'expired' : row.status,
  source_episode_id: row.episode_id,
  target_episode_id: row.target_episode_id,
  expected_episode_revision: row.expected_episode_revision,
  target_episode_revision: row.target_episode_revision,
  target_authorized_by_id: row.target_authorized_by_id,
  target_authorized_at: row.target_authorized_at,
  source_invoice_id: row.invoice_id,
  source_invoice_number: row.invoice?.invoice_number ?? null,
  target_invoice_id: payloadOf(row).target_invoice_id,
  amount: payloadOf(row).amount,
  reason: row.reason,
  requester_id: row.requester_id,
  requester: row.requester ? {
    first_name: row.requester.first_name, last_name: row.requester.last_name,
    first_name_ar: row.requester.first_name_ar, last_name_ar: row.requester.last_name_ar,
  } : null,
  target_visit_number: row.target_episode?.encounter?.encounter_number ?? row.target_episode?.appointment?.appointment_number ?? null,
  expires_at: row.expires_at,
  created_at: row.created_at,
  decided_by_id: row.decided_by_id,
  decision_reason: row.decision_reason,
  executed_at: row.executed_at,
  execution_reference: row.execution_reference,
});

const requestWhere = (actor: Actor, status?: CareFinancialRequest['status']): Prisma.CareFinancialRequestWhereInput => {
  const base = { organization_id: actor.organization_id, request_type: 'patient_credit_application' as const };
  // The expiry job can lag behind the deadline. Keep queue reads side-effect free.
  if (status === 'pending') return { ...base, status, expires_at: { gt: new Date() } };
  if (status === 'expired') return { ...base, OR: [{ status }, { status: 'pending', expires_at: { lte: new Date() } }] };
  return { ...base, ...(status ? { status } : {}) };
};

const requestInclude = {
  requester: { select: { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  invoice: { select: { invoice_number: true } },
  target_episode: { select: { id: true, revision: true, responsible_provider_id: true, responsible_receptionist_id: true,
    encounter: { select: { encounter_number: true } }, appointment: { select: { appointment_number: true } } } },
} satisfies Prisma.CareFinancialRequestInclude;
const approvalQueueInclude = {
  ...requestInclude,
  episode: { select: { responsible_provider_id: true, responsible_receptionist_id: true } },
} satisfies Prisma.CareFinancialRequestInclude;

export const listMine = async (actor: Actor, status?: CareFinancialRequest['status']) => {
  const branchIds = allowedBranchIds();
  const where: Prisma.CareFinancialRequestWhereInput = {
    ...requestWhere(actor, status), requester_id: actor.id,
    ...(branchIds == null ? {} : { branch_id: { in: [...branchIds] } }),
  };
  const items = await financialRequests.findRequests({ where, include: requestInclude, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100 });
  return { items: items.map(present), total: items.length };
};

/** The receiving episode's assigned team gives immutable, one-time consent to the exact cross-episode application. */
export const authorizeTarget = async (id: string, actor: Actor) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
  const actorGrants = await grantsFor(actor.id);
  requireAll(actorGrants, [...operationGrants, ['care_episodes', 'financial_request']]);
  const initial = await financialRequests.findRequest({ where: { id, organization_id: actor.organization_id, request_type: 'patient_credit_application' } });
  if (!initial || initial.request_type !== 'patient_credit_application' || !initial.target_episode_id || !initial.invoice_id) {
    throw notFound('billing.settlement_credit_unavailable');
  }
  if (!worksIn(initial.branch_id)) throw notFound('billing.settlement_credit_unavailable');
  if (initial.requester_id === actor.id) throw forbidden('billing.discount_independent_approval');
  const entitlements = await entitlementService.resolve(actor.organization_id);
  await financialRequests.expirePendingCommitted(actor.organization_id, id, 'patient_credit_application');
  const payload = payloadOf(initial);
  const result = await repo.transaction(async (tx) => {
    await lockCareEpisodes(tx, [initial.episode_id, initial.target_episode_id!]);
    const active = await lockActiveEpisodeMembers(tx, actor.organization_id, [initial.requester_id, actor.id]);
    if (!active.includes(initial.requester_id) || !active.includes(actor.id)) throw conflict('billing.settlement_credit_unavailable');
    await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
    await lockUserPermissionRoles(tx, actor.organization_id, initial.requester_id);
    const currentActorGrants = await financialGrantsInBranch(tx, actor.id, actor.organization_id, initial.branch_id, entitlements);
    requireAll(currentActorGrants, [...operationGrants, ['care_episodes', 'financial_request']]);
    const source = await tx.careEpisode.findFirst({ where: { id: initial.episode_id, organization_id: actor.organization_id } });
    const target = await tx.careEpisode.findFirst({ where: { id: initial.target_episode_id!, organization_id: actor.organization_id } });
    const row = await tx.careFinancialRequest.findFirst({ where: { id, organization_id: actor.organization_id, request_type: 'patient_credit_application' } });
    if (!source || !target || !row || row.status !== 'pending' || row.expires_at <= new Date() ||
        source.revision !== row.expected_episode_revision || target.revision !== row.target_episode_revision ||
        source.status === 'closed' || target.status === 'closed' || payloadOf(row).target_invoice_id !== payload.target_invoice_id) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    await assertEpisodeTeamResponsible(target.id, actor, tx);
    const requesterGrants = await financialGrantsInBranch(tx, row.requester_id, actor.organization_id, initial.branch_id, entitlements);
    requireAll(requesterGrants, [...operationGrants, ['care_episodes', 'financial_request']]);
    await assertEpisodeTeamResponsible(source.id, { id: row.requester_id, organization_id: actor.organization_id }, tx);
    if (row.target_authorized_by_id) {
      if (row.target_authorized_by_id !== actor.id) throw conflict('billing.settlement_credit_unavailable');
      return row;
    }
    if (!(await financialRequests.authorizeTargetEpisode(tx, actor.organization_id, row.id, actor.id, currentActorGrants as unknown as Prisma.InputJsonValue))) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    const authorized = await tx.careFinancialRequest.findFirstOrThrow({ where: { id: row.id, organization_id: actor.organization_id } });
    await audit.recordWithin(tx, {
      organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id,
      action: 'update', entity_type: 'care_financial_request', entity_id: row.id,
      description: 'target care team authorized cross-episode patient credit application',
      changes: { target_authorized_by_id: { before: null, after: actor.id }, target_episode_id: target.id,
        target_invoice_id: payload.target_invoice_id, amount: payload.amount },
    });
    return authorized;
  });
  return present(result);
};

const closeApplication = async (id: string, status: 'rejected' | 'withdrawn', reason: string | undefined, actor: Actor, role: 'requester' | 'target' | 'finance') => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
  const initial = await financialRequests.findRequest({ where: { id, organization_id: actor.organization_id, request_type: 'patient_credit_application' } });
  if (!initial?.target_episode_id || !initial.invoice_id) throw notFound('billing.settlement_credit_unavailable');
  if (!worksIn(initial.branch_id)) throw notFound('billing.settlement_credit_unavailable');
  const grants = await grantsFor(actor.id);
  if (role === 'requester' || role === 'target') requireAll(grants, [...operationGrants, ['care_episodes', 'financial_request']]);
  else requireAll(grants, [...operationGrants, ['care_episodes', 'financial_decide']]);
  if (role === 'requester' && initial.requester_id !== actor.id) throw forbidden('errors.care_episode_original_grant_required');
  if (role === 'target' && (initial.target_authorized_by_id != null || initial.requester_id === actor.id)) {
    throw forbidden('billing.discount_independent_approval');
  }
  if (role === 'finance' && (!initial.target_authorized_by_id || initial.target_authorized_by_id === actor.id || initial.requester_id === actor.id)) {
    throw forbidden('billing.discount_independent_approval');
  }
  const entitlements = await entitlementService.resolve(actor.organization_id);
  await financialRequests.expirePendingCommitted(actor.organization_id, id, 'patient_credit_application');
  const payload = payloadOf(initial);
  const result = await repo.transaction(async (tx) => {
    await lockCareEpisodes(tx, [initial.episode_id, initial.target_episode_id!]);
    const requiredIds = role === 'requester' ? [actor.id] : [initial.requester_id, actor.id,
      ...(initial.target_authorized_by_id ? [initial.target_authorized_by_id] : [])];
    const active = await lockActiveEpisodeMembers(tx, actor.organization_id, requiredIds);
    if (active.length !== new Set(requiredIds).size) throw conflict('billing.settlement_credit_unavailable');
    for (const userId of [...new Set(requiredIds)]) await lockUserPermissionRoles(tx, actor.organization_id, userId);
    const currentActorGrants = await financialGrantsInBranch(tx, actor.id, actor.organization_id, initial.branch_id, entitlements);
    requireAll(currentActorGrants, role === 'finance'
      ? [...operationGrants, ['care_episodes', 'financial_decide']]
      : [...operationGrants, ['care_episodes', 'financial_request']]);
    const row = await tx.careFinancialRequest.findFirst({ where: {
      id, organization_id: actor.organization_id, request_type: 'patient_credit_application',
    } });
    const source = await episodeRepo.episodeAuthorityById(initial.episode_id, actor.organization_id, tx);
    const target = await episodeRepo.episodeAuthorityById(initial.target_episode_id!, actor.organization_id, tx);
    if (!row || !source || !target || row.status !== 'pending' || row.expires_at <= new Date() ||
        source.revision !== row.expected_episode_revision || target.revision !== row.target_episode_revision ||
        source.status === 'closed' || target.status === 'closed' || payloadOf(row).target_invoice_id !== payload.target_invoice_id) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    const requester = { id: row.requester_id, organization_id: actor.organization_id };
    const sourceGrants = await financialGrantsInBranch(tx, row.requester_id, actor.organization_id, initial.branch_id, entitlements);
    requireAll(sourceGrants, [...operationGrants, ['care_episodes', 'financial_request']]);
    await assertEpisodeTeamResponsible(source.id, requester, tx);
    if (role === 'requester') {
      if (actor.id !== row.requester_id) throw forbidden('errors.care_episode_original_grant_required');
    } else if (role === 'target') {
      await assertEpisodeTeamResponsible(target.id, actor, tx);
      if (row.target_authorized_by_id) throw conflict('billing.settlement_credit_unavailable');
    } else {
      if (!row.target_authorized_by_id || !row.target_authorized_at || !row.target_authorizer_grants) throw conflict('billing.settlement_credit_unavailable');
      const targetAuthorizer = { id: row.target_authorized_by_id, organization_id: actor.organization_id };
      const targetGrants = await financialGrantsInBranch(tx, row.target_authorized_by_id, actor.organization_id, initial.branch_id, entitlements);
      requireAll(targetGrants, [...operationGrants, ['care_episodes', 'financial_request']]);
      await assertEpisodeTeamResponsible(target.id, targetAuthorizer, tx);
      if (source.responsible_provider_id === actor.id || source.responsible_receptionist_id === actor.id ||
          target.responsible_provider_id === actor.id || target.responsible_receptionist_id === actor.id) {
        throw forbidden('billing.discount_independent_approval');
      }
    }
    if (!(await financialRequests.closePending(tx, actor.organization_id, row.id, status, actor.id, reason ?? null)).count) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    const closed = await tx.careFinancialRequest.findFirstOrThrow({ where: { id: row.id, organization_id: actor.organization_id } });
    await audit.recordWithin(tx, {
      organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id,
      action: 'update', entity_type: 'care_financial_request', entity_id: row.id,
      description: `cross-episode patient credit application ${role} ${status}`,
      changes: { status: { before: 'pending', after: status }, source_episode_id: source.id, target_episode_id: target.id,
        source_invoice_id: payload.source_invoice_id, target_invoice_id: payload.target_invoice_id, amount: payload.amount,
        decision_reason: reason ?? null },
    });
    return closed;
  });
  return present(result);
};

export const withdraw = (id: string, actor: Actor) => closeApplication(id, 'withdrawn', undefined, actor, 'requester');
export const declineTarget = (id: string, reason: string, actor: Actor) => closeApplication(id, 'rejected', reason, actor, 'target');
export const reject = (id: string, reason: string, actor: Actor) => closeApplication(id, 'rejected', reason, actor, 'finance');

export const listTargetAuthorizations = async (actor: Actor, status: CareFinancialRequest['status'] = 'pending') => {
  const branchIds = allowedBranchIds();
  const where: Prisma.CareFinancialRequestWhereInput = {
    ...requestWhere(actor, status),
    target_authorized_by_id: null,
    target_episode: { is: { OR: [{ responsible_provider_id: actor.id }, { responsible_receptionist_id: actor.id }] } },
    ...(branchIds == null ? {} : { branch_id: { in: [...branchIds] } }),
  };
  const items = await financialRequests.findRequests({ where, include: requestInclude, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100 });
  return { items: items.map(present), total: items.length };
};

export const listApprovalQueue = async (actor: Actor, status: CareFinancialRequest['status'] = 'pending') => {
  const branchIds = allowedBranchIds();
  const where: Prisma.CareFinancialRequestWhereInput = {
    ...requestWhere(actor, status), target_authorized_by_id: { not: null },
    ...(branchIds == null ? {} : { branch_id: { in: [...branchIds] } }),
  };
  type QueueRow = CareFinancialRequest & {
    requester: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
    invoice: { invoice_number: string | null } | null;
    episode: { responsible_provider_id: string | null; responsible_receptionist_id: string | null };
    target_episode: ({ id: string; revision: number; responsible_provider_id: string | null; responsible_receptionist_id: string | null;
      encounter?: { encounter_number: string } | null; appointment?: { appointment_number: string } | null }) | null;
  };
  const rows = await financialRequests.findRequests({ where, include: approvalQueueInclude,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100 }) as unknown as QueueRow[];
  const items = rows.filter((row) => row.requester_id !== actor.id && row.target_authorized_by_id !== actor.id &&
    row.episode.responsible_provider_id !== actor.id && row.episode.responsible_receptionist_id !== actor.id &&
    row.target_episode?.responsible_provider_id !== actor.id && row.target_episode?.responsible_receptionist_id !== actor.id);
  return { items: items.map(present), total: items.length };
};

export const approve = async (id: string, reason: string | undefined, actor: Actor, meta: invoiceService.RequestMeta) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
  const actorGrants = await grantsFor(actor.id);
  requireAll(actorGrants, [...operationGrants, ['care_episodes', 'financial_decide']]);
  const initial = await financialRequests.findRequest({ where: { id, organization_id: actor.organization_id, request_type: 'patient_credit_application' } });
  if (!initial || !initial.target_episode_id || !initial.invoice_id || !initial.target_authorized_by_id) throw notFound('billing.settlement_credit_unavailable');
  if (!worksIn(initial.branch_id)) throw notFound('billing.settlement_credit_unavailable');
  if (initial.requester_id === actor.id || initial.target_authorized_by_id === actor.id) throw forbidden('billing.discount_independent_approval');
  const entitlements = await entitlementService.resolve(actor.organization_id);
  await financialRequests.expirePendingCommitted(actor.organization_id, id, 'patient_credit_application');
  const payload = payloadOf(initial);
  const disposition: Disposition = { kind: 'apply', invoice_id: payload.target_invoice_id, amount: payload.amount };
  const normalized = normalizeDisposition(disposition);
  const today = await invoiceService.organizationToday(actor.organization_id);
  const executed = await repo.transaction(async (tx) => {
    await lockCareEpisodes(tx, [initial.episode_id, initial.target_episode_id!]);
    const activeIds = await lockActiveEpisodeMembers(tx, actor.organization_id, [initial.requester_id, initial.target_authorized_by_id!, actor.id]);
    if (activeIds.length !== 3) throw conflict('billing.settlement_credit_unavailable');
    for (const userId of [actor.id, initial.requester_id, initial.target_authorized_by_id!]) {
      await lockUserPermissionRoles(tx, actor.organization_id, userId);
    }
    const currentActorGrants = await financialGrantsInBranch(tx, actor.id, actor.organization_id, initial.branch_id, entitlements);
    requireAll(currentActorGrants, [...operationGrants, ['care_episodes', 'financial_decide']]);
    const row = await tx.careFinancialRequest.findFirst({ where: { id, organization_id: actor.organization_id, request_type: 'patient_credit_application' } });
    const sourceEpisode = await episodeRepo.episodeAuthorityById(initial.episode_id, actor.organization_id, tx);
    const targetEpisode = await episodeRepo.episodeAuthorityById(initial.target_episode_id!, actor.organization_id, tx);
    if (!row || !sourceEpisode || !targetEpisode || row.status !== 'pending' || row.expires_at <= new Date() ||
        !row.target_authorized_by_id || row.target_authorized_at == null || row.target_authorizer_grants == null ||
        sourceEpisode.revision !== row.expected_episode_revision || targetEpisode.revision !== row.target_episode_revision ||
        sourceEpisode.status === 'closed' || targetEpisode.status === 'closed' || payloadOf(row).target_invoice_id !== payload.target_invoice_id) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    const requester = { id: row.requester_id, organization_id: actor.organization_id };
    const targetAuthorizer = { id: row.target_authorized_by_id, organization_id: actor.organization_id };
    await assertEpisodeTeamResponsible(sourceEpisode.id, requester, tx);
    await assertEpisodeTeamResponsible(targetEpisode.id, targetAuthorizer, tx);
    const requesterGrants = await financialGrantsInBranch(tx, row.requester_id, actor.organization_id, initial.branch_id, entitlements);
    const targetGrants = await financialGrantsInBranch(tx, row.target_authorized_by_id, actor.organization_id, initial.branch_id, entitlements);
    requireAll(requesterGrants, [...operationGrants, ['care_episodes', 'financial_request']]);
    requireAll(targetGrants, [...operationGrants, ['care_episodes', 'financial_request']]);
    if (sourceEpisode.responsible_provider_id === actor.id || sourceEpisode.responsible_receptionist_id === actor.id ||
        targetEpisode.responsible_provider_id === actor.id || targetEpisode.responsible_receptionist_id === actor.id) {
      throw forbidden('billing.discount_independent_approval');
    }
    if (!(await financialRequests.approveForExecution(tx, actor.organization_id, row.id, actor.id, reason ?? null))) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    const invoices = await lockInvoices(tx, payload.source_invoice_id, disposition, actor);
    const contexts = await settlementRepo.episodeContextsForInvoices(tx, actor.organization_id, [payload.source_invoice_id, payload.target_invoice_id]);
    const sourceLink = contexts.filter((context) => context.invoice_id === payload.source_invoice_id);
    const targetLink = contexts.filter((context) => context.invoice_id === payload.target_invoice_id);
    if (sourceLink.length !== 1 || targetLink.length !== 1 || sourceLink[0].episode_id !== sourceEpisode.id ||
        targetLink[0].episode_id !== targetEpisode.id || invoices.source.id !== row.invoice_id || invoices.target?.id !== payload.target_invoice_id) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    const settlement = await settlementRepo.findSettlementById(tx, actor.organization_id, payload.settlement_id);
    if (!settlement || settlement.actor_id !== row.requester_id || settlement.invoice_id !== payload.source_invoice_id ||
        settlement.source !== 'existing_credit' || settlement.result == null ||
        financialRequests.payloadHash(settlement.disposition) !== financialRequests.payloadHash(normalized)) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    if (toUnits(invoices.source.patient_balance.toString()) >= 0) throw conflict('billing.settlement_credit_unavailable');
    validApprovalInvoices(invoices.source, invoices.target!);
    const creditAvailable = Math.max(0, -toUnits(invoices.source.patient_balance.toString()));
    const amount = toUnits(payload.amount);
    if (amount <= 0 || amount > creditAvailable || amount > toUnits(invoices.target!.patient_balance.toString())) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    const result = await useCredit(tx, invoices, settlement, disposition, actor, today);
    await settlementRepo.finishSettlement(tx, actor.organization_id, settlement.id, result, result.amount);
    if (!(await financialRequests.markExecuted(tx, actor.organization_id, row.id, result.application_id ?? settlement.id))) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    await audit.recordWithin(tx, {
      organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id,
      action: 'update', entity_type: 'care_financial_request', entity_id: row.id,
      description: 'cross-episode patient credit application approved and executed',
      changes: { status: { before: 'pending', after: 'executed' }, application_id: result.application_id,
        requester_id: row.requester_id, target_authorized_by_id: row.target_authorized_by_id,
        source_invoice_id: payload.source_invoice_id, target_invoice_id: payload.target_invoice_id, amount: payload.amount,
        decision_reason: reason ?? null },
    });
    return { result, invoices, settlementId: settlement.id };
  });
  await finishConfirmation(executed.invoices, actor, executed.settlementId, meta, 'patient_credit_application_approved');
  return executed.result;
};

const validApprovalInvoices = (source: { status: string }, target: { status: string }) => {
  if (!['issued', 'partially_paid', 'paid', 'overdue'].includes(source.status) ||
      !['issued', 'partially_paid', 'paid', 'overdue'].includes(target.status)) throw conflict('billing.settlement_credit_unavailable');
};
