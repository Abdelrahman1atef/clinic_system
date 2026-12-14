import type { InvoiceDiscountRequest, Prisma } from '@prisma/client';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { amount, toUnits } from '../../shared/currency-context';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import * as repo from './invoice.repository';
import type { Actor, RequestMeta } from './invoice.service';
import { organizationToday } from './invoice.service';
import {
  assertPaid, auditConfirmation, discountFigures, finishConfirmation, issueDiscount, lockInvoices, movementGrants, requireGrants,
  type Disposition,
} from './invoice.settlement';
import * as settlements from './invoice.settlement.repository';
import { notifyDiscount } from './invoice.discount-notice';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { lockInvoiceEpisode } from './invoice.settlement';
import { effectivePermissions } from '../permission/permission.service';
import * as financialRequests from '../care-episode/care-financial-request.repository';
import { lockActiveEpisodeMember, lockUserPermissionRoles } from '../care-episode/care-episode.lock';
import { assertEpisodeFinanceApproverIndependent, assertFinancialActorGrants } from '../care-episode/care-episode.policy';

type Status = InvoiceDiscountRequest['status'];

const present = (row: InvoiceDiscountRequest & { invoice?: { invoice_number: string | null }; settlement?: { disposition: Prisma.JsonValue } }) => ({
  id: row.id, invoice_id: row.invoice_id, branch_id: row.branch_id, status: row.status,
  invoice_number: row.invoice?.invoice_number ?? null,
  reason: row.reason, requested_by: row.requested_by, patient_amount: amount(row.patient_amount),
  discount_type: row.discount_type, discount_value: row.discount_value.toString(),
  disposition: row.settlement?.disposition ?? null,
  expires_at: row.expires_at,
  decided_at: row.decided_at, decided_by: row.decided_by, decision_reason: row.decision_reason, created_at: row.created_at,
});

export const list = async (actor: Actor, mine: boolean, status: Status | undefined, skip: number, take: number) => {
  await settlements.expireDiscountRequests(actor.organization_id);
  await repo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const branches = allowedBranchIds();
  const where: Prisma.InvoiceDiscountRequestWhereInput = {
    organization_id: actor.organization_id,
    ...(branches == null ? {} : { branch_id: { in: [...branches] } }),
    ...(mine ? { requested_by: actor.id, status } : { status: status ?? 'requested' }),
  };
  const result = await settlements.listDiscountRequests(where, skip, take);
  return { ...result, items: result.items.map(present) };
};

const dispositionOf = (value: Prisma.JsonValue): Disposition => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (value.kind === 'retain') return { kind: 'retain' };
    if (value.kind === 'apply' && typeof value.invoice_id === 'string' && typeof value.amount === 'string') {
      return { kind: 'apply', invoice_id: value.invoice_id, amount: value.amount };
    }
    if (value.kind === 'refund' && Array.isArray(value.allocations)) {
      const allocations = value.allocations.map((entry) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
          typeof entry.payment_id !== 'string' || typeof entry.amount !== 'string') throw conflict('billing.discount_stale');
        return { payment_id: entry.payment_id, amount: entry.amount };
      });
      return { kind: 'refund', allocations };
    }
  }
  throw conflict('billing.discount_stale');
};

const load = async (actor: Actor, id: string, tx?: repo.Tx) => {
  const row = await settlements.findDiscountRequest(actor.organization_id, id, tx);
  if (!row || !worksIn(row.branch_id)) throw notFound('billing.discount_request_not_found');
  return row;
};

export const approve = async (id: string, reason: string | undefined, actor: Actor, meta: RequestMeta) => {
  await settlements.expireDiscountRequests(actor.organization_id);
  await repo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const request = await load(actor, id);
  if (request.requested_by === actor.id) throw forbidden('billing.discount_independent_approval');
  const disposition = dispositionOf(request.settlement.disposition);
  await requireGrants(actor, movementGrants(disposition));
  if (CARE_EPISODE_POLICY_MODE === 'strict') {
    await requireGrants(actor, [['care_episodes', 'financial_decide']]);
  }
  if (request.status === 'approved' && request.decided_by === actor.id && request.settlement.result) return request.settlement.result;
  const today = await organizationToday(actor.organization_id);
  const done = await repo.transaction(async (tx) => {
    const episode = CARE_EPISODE_POLICY_MODE === 'strict'
      ? await lockInvoiceEpisode(tx, request.invoice_id, { id: request.requested_by, organization_id: actor.organization_id })
      : null;
    if (episode) await assertEpisodeFinanceApproverIndependent(episode, actor, tx, request.branch_id, [
      ['invoices', 'update'], ['invoices', 'discount'], ['care_episodes', 'financial_decide'],
      ...movementGrants(disposition),
    ]);
    const invoices = await lockInvoices(tx, request.invoice_id, disposition, actor);
    const row = await load(actor, id, tx);
    if (row.status === 'approved' && row.decided_by === actor.id && row.settlement.result) {
      return { result: row.settlement.result };
    }
    if (row.status !== 'requested') throw conflict('billing.discount_stale');
    let financialId: string | null = null;
    if (CARE_EPISODE_POLICY_MODE === 'strict' && (episode != null || row.expected_episode_revision != null)) {
      if (!episode || row.expected_episode_revision == null || episode.revision !== row.expected_episode_revision) throw conflict('billing.discount_stale');
      if (!row.care_financial_request_id) throw conflict('billing.discount_stale');
      const financial = await tx.careFinancialRequest.findFirst({
        where: { id: row.care_financial_request_id, organization_id: actor.organization_id },
      });
      const payload = financial?.payload;
      if (!financial || financial.request_type !== 'discount' || financial.episode_id !== episode.id ||
          financial.expected_episode_revision !== row.expected_episode_revision || financial.requester_id !== row.requested_by ||
          financial.invoice_id !== row.invoice_id || financial.payload_hash !== financialRequests.payloadHash(payload) ||
          !payload || typeof payload !== 'object' || Array.isArray(payload) ||
          payload.legacy_request_id !== row.id || payload.settlement_id !== row.settlement_id ||
          payload.discount_type !== row.discount_type || typeof payload.discount_value !== 'string' ||
          toUnits(payload.discount_value) !== toUnits(row.discount_value.toString()) ||
          payload.patient_amount !== amount(row.patient_amount) || payload.reason !== row.reason ||
          financialRequests.payloadHash(payload.disposition) !== financialRequests.payloadHash(row.settlement.disposition)) {
        throw conflict('billing.discount_stale');
      }
      if (financial.status !== 'pending' || !(await financialRequests.approveForExecution(tx, actor.organization_id, financial.id, actor.id, reason ?? null))) {
        throw conflict('billing.discount_stale');
      }
      financialId = financial.id;
      const requesterActive = await lockActiveEpisodeMember(tx, actor.organization_id, row.requested_by);
      const requester = requesterActive
        ? await tx.user.findFirst({ where: { id: row.requested_by, organization_id: actor.organization_id, status: 'active' }, select: { id: true } })
        : null;
      await lockUserPermissionRoles(tx, actor.organization_id, row.requested_by);
      const grants = requester ? await effectivePermissions(requester.id) : null;
      const requiredRequesterGrants = [['invoices', 'discount'], ['care_episodes', 'financial_request'], ...movementGrants(disposition)];
      if (!requester || !grants || requiredRequesterGrants.some(([resource, action]) =>
        !grants.some((grant) => grant.resource === resource && grant.action === action))) {
        throw conflict('billing.discount_stale');
      }
    }
    await assertPaid(tx, invoices.source);
    const { amount: confirmed } = await discountFigures(tx, invoices.source, {
      kind: 'post_payment_discount', reason: row.reason,
      ...(row.discount_type === 'fixed' ? { amount: row.discount_value.toString() } : { percentage: row.discount_value.toString() }),
    });
    if (confirmed !== amount(row.patient_amount)) throw conflict('billing.discount_stale');
    const result = await issueDiscount(tx, invoices, row.settlement, disposition, confirmed, actor, today, async () => {
      const decided = await settlements.decideDiscountRequest(tx, actor.organization_id, id, {
        status: 'approved', decided_by: actor.id, decided_at: new Date(), decision_reason: reason || null,
      });
      if (!decided.count) throw conflict('billing.discount_stale');
    });
    if (financialId && !(await financialRequests.markExecuted(tx, actor.organization_id, financialId, row.settlement_id))) {
      throw conflict('billing.discount_stale');
    }
    return { result, invoices };
  });
  if (done.invoices) {
    await finishConfirmation(done.invoices, actor, request.settlement_id, meta, 'discount_approved');
    await notifyDiscount(request, 'approved');
  }
  return done.result;
};

export const close = async (
  id: string, status: 'declined' | 'withdrawn', reason: string | undefined, actor: Actor, meta: RequestMeta,
) => {
  await settlements.expireDiscountRequests(actor.organization_id);
  await repo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const row = await load(actor, id);
  if (status === 'withdrawn' && row.requested_by !== actor.id) throw notFound('billing.discount_request_not_found');
  // The requester withdraws; only another user declines (rule 49 (b)).
  if (status === 'declined' && row.requested_by === actor.id) throw forbidden('billing.discount_independent_approval');
  const result = await repo.transaction(async (tx) => {
    if (row.care_financial_request_id) {
      const episode = await lockInvoiceEpisode(tx, row.invoice_id, { id: row.requested_by, organization_id: actor.organization_id });
      if (!episode || episode.revision !== row.expected_episode_revision) throw conflict('billing.discount_stale');
      if (status === 'withdrawn') {
        await assertFinancialActorGrants(tx, actor, row.branch_id, [
          ['invoices', 'discount'], ['care_episodes', 'financial_request'], ...movementGrants(dispositionOf(row.settlement.disposition)),
        ]);
      } else await assertEpisodeFinanceApproverIndependent(episode, actor, tx, row.branch_id, [
        ['invoices', 'update'], ['invoices', 'discount'], ['care_episodes', 'financial_decide'],
      ]);
    }
    const changed = await settlements.decideDiscountRequest(tx, actor.organization_id, id, {
      status, decided_by: actor.id, decided_at: new Date(), decision_reason: reason || null,
    });
    if (!changed.count) throw conflict('billing.discount_stale');
    if (row.care_financial_request_id && status === 'declined') {
      const closed = await financialRequests.closePending(tx, actor.organization_id, row.care_financial_request_id, 'rejected', actor.id, reason ?? null);
      if (!closed.count) throw conflict('billing.discount_stale');
    } else if (row.care_financial_request_id && status === 'withdrawn') {
      const closed = await financialRequests.closePending(tx, actor.organization_id, row.care_financial_request_id, 'withdrawn', actor.id, reason ?? null);
      if (!closed.count) throw conflict('billing.discount_stale');
    }
    return present(await load(actor, id, tx));
  });
  await auditConfirmation(actor, row.invoice_id, row.branch_id, row.settlement_id, meta,
    status === 'declined' ? 'discount_declined' : 'discount_withdrawn');
  if (status === 'declined') await notifyDiscount(row, 'declined');
  return result;
};
