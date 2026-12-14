import type { CareFinancialRequest, Prisma } from '@prisma/client';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import { effectivePermissions } from '../permission/permission.service';
import * as financialRequests from '../care-episode/care-financial-request.repository';
import { lockActiveEpisodeMember, lockCareEpisode, lockUserPermissionRoles } from '../care-episode/care-episode.lock';
import { assertEpisodeFinanceApproverIndependent, financialGrantsInBranch } from '../care-episode/care-episode.policy';
import * as entitlementService from '../entitlement/entitlement.service';
import * as repo from './invoice.repository';
import * as credit from './invoice.credit';
import * as invoiceService from './invoice.service';
import { lockInvoiceEpisode } from './invoice.settlement';
import * as auditService from '../audit/audit.service';

type Actor = invoiceService.Actor;
export type CreditPayload = Pick<credit.CreditNoteInput, 'reason' | 'patient_amount' | 'insurer_amount'>;

const grants = async (userId: string) => (await effectivePermissions(userId)) ?? [];
const hasGrant = (items: Awaited<ReturnType<typeof grants>>, resource: string, action: string) =>
  items.some((grant) => grant.resource === resource && grant.action === action);
const normalize = (input: CreditPayload) => ({
  reason: input.reason.trim(),
  patient_amount: input.patient_amount == null ? null : String(input.patient_amount),
  insurer_amount: input.insurer_amount == null ? null : String(input.insurer_amount),
});
const validPayload = (row: CareFinancialRequest): CreditPayload => {
  const value = row.payload;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.reason !== 'string' || typeof value.patient_amount !== 'string' && value.patient_amount !== null ||
      typeof value.insurer_amount !== 'string' && value.insurer_amount !== null ||
      financialRequests.payloadHash(value) !== row.payload_hash) throw conflict('billing.manual_credit_stale');
  return value as unknown as CreditPayload;
};
const present = (row: CareFinancialRequest & {
  requester?: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
  invoice?: { invoice_number: string | null } | null;
}) => ({
  id: row.id, invoice_id: row.invoice_id, episode_id: row.episode_id, request_type: row.request_type,
  status: row.status, payload: row.payload, reason: row.reason, requester_id: row.requester_id,
  requester: row.requester ? { first_name: row.requester.first_name, last_name: row.requester.last_name,
    first_name_ar: row.requester.first_name_ar, last_name_ar: row.requester.last_name_ar } : null,
  invoice_number: row.invoice?.invoice_number ?? null,
  decided_by_id: row.decided_by_id, decision_reason: row.decision_reason, expires_at: row.expires_at,
  created_at: row.created_at, decided_at: row.decided_at, executed_at: row.executed_at,
  execution_reference: row.execution_reference,
});

/** Create an exact-value manual credit request by the currently responsible provider or receptionist. */
export const submit = async (invoiceId: string, key: string, input: CreditPayload, actor: Actor) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
  const actorGrants = await grants(actor.id);
  if (!hasGrant(actorGrants, 'care_episodes', 'financial_request')) {
    throw forbidden('errors.care_episode_original_grant_required');
  }
  const payload = normalize(input);
  const entitlements = await entitlementService.resolve(actor.organization_id);
  if (!payload.reason || payload.patient_amount == null && payload.insurer_amount == null) throw conflict('billing.manual_credit_stale');
  const result = await repo.transaction(async (tx) => {
    const episode = await lockInvoiceEpisode(tx, invoiceId, actor);
    if (!episode) throw conflict('errors.care_episode_assignment_required');
    if (!await lockActiveEpisodeMember(tx, actor.organization_id, actor.id)) throw forbidden('errors.account_inactive');
    await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
    const invoice = await repo.lock(tx, invoiceId, actor.organization_id);
    if (!invoice || !worksIn(invoice.branch_id)) throw notFound('billing.invoice_not_found');
    const current = await financialGrantsInBranch(tx, actor.id, actor.organization_id, invoice.branch_id, entitlements);
    if (!hasGrant(current, 'care_episodes', 'financial_request')) throw forbidden('errors.care_episode_original_grant_required');
    const existing = await tx.careFinancialRequest.findFirst({
      where: { organization_id: actor.organization_id, episode_id: episode.id, idempotency_key: `manual-credit:${key}` },
    });
    if (existing) {
      if (existing.requester_id !== actor.id || existing.request_type !== 'manual_credit' ||
          existing.payload_hash !== financialRequests.payloadHash(payload) || existing.invoice_id !== invoiceId) {
        throw conflict('errors.idempotency_conflict');
      }
      return existing;
    }
    const request = await financialRequests.create(tx, {
      organization_id: actor.organization_id, branch_id: invoice.branch_id, episode_id: episode.id,
      invoice_id: invoiceId, request_type: 'manual_credit', payload: payload as Prisma.InputJsonValue,
      requester_id: actor.id, requester_grants: current as unknown as Prisma.InputJsonValue,
      expected_episode_revision: episode.revision, idempotency_key: `manual-credit:${key}`, reason: payload.reason,
    });
    await auditService.recordWithin(tx, {
      organization_id: actor.organization_id, branch_id: invoice.branch_id, user_id: actor.id,
      action: 'create', entity_type: 'care_financial_request', entity_id: request.id,
      description: 'manual invoice credit requested', changes: { request_type: 'manual_credit', invoice_id: invoiceId, payload },
    });
    return request;
  });
  return present(result);
};

export const list = async (actor: Actor, mine: boolean, status?: CareFinancialRequest['status'], skip = 0, take = 25) => {
  await repo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const branchIds = allowedBranchIds();
  const where: Prisma.CareFinancialRequestWhereInput = {
    organization_id: actor.organization_id, request_type: 'manual_credit',
    ...(branchIds == null ? {} : { branch_id: { in: [...branchIds] } }),
    ...(mine ? { requester_id: actor.id, ...(status ? { status } : {}) } : { status: status ?? 'pending' }),
  };
  const [items, total] = await Promise.all([
    financialRequests.findRequests({ where, include: {
      requester: { select: { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      invoice: { select: { invoice_number: true } },
    }, orderBy: { created_at: 'desc' }, skip, take }),
    financialRequests.countRequests({ where }),
  ]);
  return { items: items.map(present), total, skip, take };
};

/** Approve and execute in one episode-first transaction. Values are never supplied by the approver. */
export const approve = async (id: string, decisionReason: string | undefined, actor: Actor) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
  const actorGrants = await grants(actor.id);
  if (!hasGrant(actorGrants, 'invoices', 'update') || !hasGrant(actorGrants, 'care_episodes', 'financial_decide')) {
    throw forbidden('errors.care_episode_original_grant_required');
  }
  const initial = await financialRequests.findRequest({ where: { id, organization_id: actor.organization_id, request_type: 'manual_credit' } });
  if (!initial || !initial.invoice_id) throw notFound('billing.manual_credit_not_found');
  if (!worksIn(initial.branch_id)) throw notFound('billing.manual_credit_not_found');
  if (initial.requester_id === actor.id) throw forbidden('billing.discount_independent_approval');
  await financialRequests.expirePendingCommitted(actor.organization_id, id, 'manual_credit');
  const today = await invoiceService.organizationToday(actor.organization_id);
  const entitlements = await entitlementService.resolve(actor.organization_id);
  const executed = await repo.transaction(async (tx) => {
    if (!(await lockCareEpisode(tx, initial.episode_id))) throw conflict('billing.manual_credit_stale');
    const episode = await tx.careEpisode.findFirst({ where: { id: initial.episode_id, organization_id: actor.organization_id } });
    const row = await tx.careFinancialRequest.findFirst({ where: { id, organization_id: actor.organization_id, request_type: 'manual_credit' } });
    if (!episode || !row || row.status !== 'pending' || row.expires_at <= new Date() ||
        episode.revision !== row.expected_episode_revision || episode.status === 'closed') throw conflict('billing.manual_credit_stale');
    await assertEpisodeFinanceApproverIndependent(episode, actor, tx, row.branch_id, [['invoices', 'update'], ['care_episodes', 'financial_decide']]);
    const payload = validPayload(row);
    const requesterActive = await lockActiveEpisodeMember(tx, actor.organization_id, row.requester_id);
    const requester = requesterActive
      ? await tx.user.findFirst({ where: { id: row.requester_id, organization_id: actor.organization_id, status: 'active' }, select: { id: true } })
      : null;
    await lockUserPermissionRoles(tx, actor.organization_id, row.requester_id);
    const requesterGrants = requester ? await financialGrantsInBranch(tx, requester.id, actor.organization_id, row.branch_id, entitlements) : [];
    if (!requester || (episode.responsible_provider_id !== requester.id && episode.responsible_receptionist_id !== requester.id) ||
        !hasGrant(requesterGrants, 'care_episodes', 'financial_request')) {
      throw conflict('billing.manual_credit_stale');
    }
    if (!(await financialRequests.approveForExecution(tx, actor.organization_id, id, actor.id, decisionReason ?? null))) {
      throw conflict('billing.manual_credit_stale');
    }
    const credited = await credit.createCreditNoteIn(tx, row.invoice_id!, payload, actor, today);
    if (!(await financialRequests.markExecuted(tx, actor.organization_id, id, credited.created.id))) throw conflict('billing.manual_credit_stale');
    await auditService.recordWithin(tx, {
      organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id,
      action: 'update', entity_type: 'care_financial_request', entity_id: row.id,
      description: 'manual invoice credit approved and executed',
      changes: { status: { before: 'pending', after: 'executed' }, credit_note_id: credited.created.id, requester_id: row.requester_id },
    });
    return credited;
  });
  return credit.presentCreditResult(actor.organization_id, initial.invoice_id, executed);
};

export const close = async (id: string, action: 'rejected' | 'withdrawn', reason: string | undefined, actor: Actor) => {
  const row = await financialRequests.findRequest({ where: { id, organization_id: actor.organization_id, request_type: 'manual_credit' } });
  if (!row) throw notFound('billing.manual_credit_not_found');
  if (!worksIn(row.branch_id)) throw notFound('billing.manual_credit_not_found');
  if (action === 'withdrawn' && row.requester_id !== actor.id) throw notFound('billing.manual_credit_not_found');
  if (action === 'rejected' && row.requester_id === actor.id) throw forbidden('billing.discount_independent_approval');
  if (action === 'withdrawn' || action === 'rejected') {
    if (action === 'rejected') {
      const actorGrants = await grants(actor.id);
      if (!hasGrant(actorGrants, 'invoices', 'update') || !hasGrant(actorGrants, 'care_episodes', 'financial_decide')) {
        throw forbidden('errors.care_episode_original_grant_required');
      }
    }
    await financialRequests.expirePendingCommitted(actor.organization_id, id, 'manual_credit');
  }
  const entitlements = await entitlementService.resolve(actor.organization_id);
  const changed = await repo.transaction(async (tx) => {
    if (!(await lockCareEpisode(tx, row.episode_id))) throw conflict('billing.manual_credit_stale');
    const episode = await tx.careEpisode.findFirst({ where: { id: row.episode_id, organization_id: actor.organization_id } });
    if (!episode || episode.revision !== row.expected_episode_revision || episode.status === 'closed' || row.expires_at <= new Date()) throw conflict('billing.manual_credit_stale');
    if (action === 'withdrawn') {
      if (!await lockActiveEpisodeMember(tx, actor.organization_id, actor.id)) throw forbidden('errors.account_inactive');
      await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
      const current = await financialGrantsInBranch(tx, actor.id, actor.organization_id, row.branch_id, entitlements);
      if (!hasGrant(current, 'care_episodes', 'financial_request')) throw forbidden('errors.care_episode_original_grant_required');
      if (episode.responsible_provider_id !== actor.id && episode.responsible_receptionist_id !== actor.id) throw conflict('billing.manual_credit_stale');
    } else {
      await assertEpisodeFinanceApproverIndependent(episode, actor, tx, row.branch_id, [['invoices', 'update'], ['care_episodes', 'financial_decide']]);
    }
    const changed = await financialRequests.closePending(tx, actor.organization_id, id, action, actor.id, reason ?? null);
    if (changed.count) await auditService.recordWithin(tx, {
      organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id,
      action: 'update', entity_type: 'care_financial_request', entity_id: row.id,
      description: action === 'rejected' ? 'manual invoice credit rejected' : 'manual invoice credit request withdrawn',
      changes: { status: { before: 'pending', after: action }, decision_reason: { before: row.decision_reason, after: reason ?? null } },
    });
    return changed;
  });
  if (!changed.count) throw conflict('billing.manual_credit_stale');
  return present((await financialRequests.findRequestOrThrow({ where: { id, organization_id: actor.organization_id } })));
};
