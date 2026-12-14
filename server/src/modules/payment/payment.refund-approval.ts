import type { Prisma } from '@prisma/client';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { invalidateDashboard } from '../../shared/cache';
import { announceVisitActivity } from '../../shared/visit-activity';
import * as audit from '../audit/audit.service';
import * as identity from '../identity/identity.repository';
import { effectivePermissions } from '../permission/permission.service';
import { lockActiveEpisodeMember, lockActiveEpisodeMembers, lockCareEpisode, lockUserPermissionRoles } from '../care-episode/care-episode.lock';
import * as financialRequests from '../care-episode/care-financial-request.repository';
import { assertEpisodeFinanceApproverIndependent, financialGrantsInBranch } from '../care-episode/care-episode.policy';
import * as entitlementService from '../entitlement/entitlement.service';
import * as invoiceRepo from '../invoice/invoice.repository';
import * as invoiceService from '../invoice/invoice.service';
import * as paymentRepo from './payment.repository';
import * as paymentService from './payment.service';
import type { Actor, RefundInput, RequestMeta } from './payment.service';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import { isoDate } from '../../shared/time';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';

type EffectiveGrant = { resource: string; action: string };
type RequestPayload = { payment_id: string; invoice_id: string; amount: string; reason: string; refund_kind: string };
const holds = (grants: EffectiveGrant[], resource: string, action: string) => grants.some((grant) => grant.resource === resource && grant.action === action);
const requestGrants = (grants: EffectiveGrant[]) => holds(grants, 'payments', 'refund') && holds(grants, 'care_episodes', 'financial_request');
const requireStrict = () => { if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive'); };

const paymentContext = (tx: Prisma.TransactionClient, paymentId: string, organizationId: string) =>
  tx.payment.findFirst({
    where: { id: paymentId, organization_id: organizationId, kind: 'payment' },
    select: { id: true, invoice_id: true, amount: true },
  });

const episodeForInvoice = async (tx: Prisma.TransactionClient, invoiceId: string, organizationId: string, lock: boolean) => {
  const invoice = await tx.invoice.findFirst({
    where: { id: invoiceId, organization_id: organizationId },
    select: { id: true, branch_id: true, encounter_id: true, appointment_id: true },
  });
  if (!invoice) throw notFound('billing.invoice_not_found');
  const parent = invoice.encounter_id ? { encounter_id: invoice.encounter_id } : invoice.appointment_id ? { appointment_id: invoice.appointment_id } : null;
  if (!parent) return { invoice, episode: null };
  let episode = await tx.careEpisode.findFirst({ where: { organization_id: organizationId, ...parent } });
  if (!episode) throw conflict('errors.care_episode_assignment_required');
  if (lock && !(await lockCareEpisode(tx, episode.id))) throw conflict('errors.stale_update');
  if (lock) episode = await tx.careEpisode.findFirst({ where: { id: episode.id, organization_id: organizationId } });
  if (!episode) throw conflict('errors.stale_update');
  return { invoice, episode };
};

const payloadOf = (paymentId: string, invoiceId: string, input: RefundInput): RequestPayload => ({
  payment_id: paymentId.toLowerCase(),
  invoice_id: invoiceId.toLowerCase(),
  amount: Number(input.amount).toFixed(3),
  reason: input.reason.trim(),
  refund_kind: input.refund_kind ?? 'credit_due',
});

/** Submit an exact request for an episode payment refund. Standalone invoices return null to retain their existing flow. */
export const submitEpisodeRefund = async (
  paymentId: string, input: RefundInput & { idempotency_key?: string }, actor: Actor, meta: RequestMeta,
) => {
  const initial = await paymentRepo.findPayment(paymentId, actor.organization_id);
  if (!initial) throw notFound('billing.payment_not_found');
  if (initial.kind !== 'payment') throw conflict('billing.payment_not_refundable');
  const payload = payloadOf(paymentId, initial.invoice_id, input);
  const entitlements = await entitlementService.resolve(actor.organization_id);
  const done = await invoiceRepo.transaction(async (tx) => {
    const { invoice, episode } = await episodeForInvoice(tx, initial.invoice_id, actor.organization_id, true);
    if (!episode) return null;
    if (!(await lockActiveEpisodeMember(tx, actor.organization_id, actor.id))) throw forbidden('errors.account_inactive');
    await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
    const grants = await financialGrantsInBranch(tx, actor.id, actor.organization_id, invoice.branch_id, entitlements);
    if (!requestGrants(grants)) throw forbidden();
    if (!input.idempotency_key || input.idempotency_key.trim().length < 8) throw conflict('errors.idempotency_key_required');
    if (!worksIn(invoice.branch_id)) throw notFound('billing.invoice_not_found');
    if (episode.status === 'closed') throw conflict('errors.care_episode_closed');
    if (episode.responsible_provider_id !== actor.id && episode.responsible_receptionist_id !== actor.id) throw forbidden('errors.care_episode_not_responsible');
    const existing = await tx.careFinancialRequest.findFirst({
      where: { organization_id: actor.organization_id, episode_id: episode.id, idempotency_key: input.idempotency_key.trim() },
    });
    if (existing) {
      if (existing.request_type !== 'refund' || existing.requester_id !== actor.id || existing.payload_hash !== financialRequests.payloadHash(payload)) {
        throw conflict('errors.idempotency_conflict');
      }
      return { request: existing, invoice, replay: true };
    }
    const locked = await invoiceRepo.lock(tx, initial.invoice_id, actor.organization_id);
    if (!locked || locked.id !== invoice.id) throw notFound('billing.invoice_not_found');
    const currentPayment = await paymentContext(tx, paymentId, actor.organization_id);
    if (!currentPayment || currentPayment.invoice_id !== invoice.id) throw notFound('billing.payment_not_found');
    const request = await financialRequests.create(tx, {
      organization_id: actor.organization_id,
      branch_id: invoice.branch_id,
      episode_id: episode.id,
      invoice_id: invoice.id,
      request_type: 'refund',
      payload: payload as unknown as Prisma.InputJsonValue,
      requester_id: actor.id,
      requester_grants: grants as unknown as Prisma.InputJsonValue,
      expected_episode_revision: episode.revision,
      idempotency_key: input.idempotency_key.trim(),
      reason: payload.reason,
    });
    await audit.recordWithin(tx, {
      organization_id: actor.organization_id, user_id: actor.id, branch_id: invoice.branch_id,
      action: 'create', entity_type: 'care_episode', entity_id: episode.id,
      description: 'episode refund approval requested', changes: { request_id: { before: null, after: request.id }, payload_hash: { before: null, after: request.payload_hash } },
      ip_address: meta.ip_address, user_agent: meta.user_agent,
    });
    return { request, invoice, replay: false };
  });
  if (!done) return null;
  return {
    approval_request: {
      id: done.request.id,
      request_type: 'refund' as const,
      status: done.request.status,
      amount: payload.amount,
      expires_at: done.request.expires_at,
      replayed: done.replay,
    },
  };
};

export const listRefundRequests = async (actor: Actor, mine = false) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (!mine && (!holds(grants, 'care_episodes', 'financial_decide') || !holds(grants, 'payments', 'refund'))) throw forbidden();
  if (mine && !holds(grants, 'payments', 'refund')) throw forbidden();
  await invoiceRepo.transaction((tx) => tx.careFinancialRequest.updateMany({
    where: { organization_id: actor.organization_id, request_type: 'refund', status: 'pending', expires_at: { lte: new Date() } },
    data: { status: 'expired' },
  }));
  const branches = allowedBranchIds();
  return financialRequests.findRequests({
    where: {
      organization_id: actor.organization_id,
      request_type: 'refund',
      ...(mine ? { requester_id: actor.id } : { status: 'pending' }),
      ...(branches ? { branch_id: { in: [...branches] } } : {}),
    },
    include: {
      requester: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      invoice: { select: { invoice_number: true, patient: { select: { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } } },
    },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: 100,
  });
};

const requestForDecision = (tx: Prisma.TransactionClient, requestId: string, actor: Actor) => tx.careFinancialRequest.findFirst({
  where: { id: requestId, organization_id: actor.organization_id, request_type: 'refund' },
});

const assertRequesterStillEligible = async (tx: Prisma.TransactionClient, request: NonNullable<Awaited<ReturnType<typeof requestForDecision>>>, episode: NonNullable<Awaited<ReturnType<typeof episodeForInvoice>>['episode']>, entitlements: entitlementService.Entitlements) => {
  const grants = await financialGrantsInBranch(tx, request.requester_id, request.organization_id, request.branch_id, entitlements);
  const saved = Array.isArray(request.requester_grants) ? request.requester_grants as EffectiveGrant[] : [];
  if (!requestGrants(saved) || !requestGrants(grants) || !(await identity.hasActiveIdentity(request.requester_id, request.organization_id))) {
    throw conflict('errors.care_financial_request_stale');
  }
  if (episode.status === 'closed' || episode.revision !== request.expected_episode_revision ||
      (episode.responsible_provider_id !== request.requester_id && episode.responsible_receptionist_id !== request.requester_id)) {
    throw conflict('errors.care_financial_request_stale');
  }
};

export const approveRefundRequest = async (requestId: string, actor: Actor, decisionReason?: string | null) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (!holds(grants, 'care_episodes', 'financial_decide') || !holds(grants, 'payments', 'refund')) throw forbidden();
  const initial = await financialRequests.findRequest({
    where: { id: requestId, organization_id: actor.organization_id, request_type: 'refund' },
  });
  if (!initial || !worksIn(initial.branch_id)) throw notFound('errors.not_found');
  if (initial.requester_id === actor.id) throw forbidden('errors.care_financial_self_approval');
  const today = await invoiceService.organizationToday(actor.organization_id);
  const entitlements = await entitlementService.resolve(actor.organization_id);
  const done = await invoiceRepo.transaction(async (tx) => {
    const request = await requestForDecision(tx, requestId, actor);
    if (!request || request.invoice_id == null) throw notFound('errors.not_found');
    const { invoice, episode } = await episodeForInvoice(tx, request.invoice_id, actor.organization_id, true);
    if (!episode || episode.id !== request.episode_id) throw conflict('errors.care_financial_request_stale');
    const activeMembers = await lockActiveEpisodeMembers(tx, actor.organization_id, [actor.id, request.requester_id]);
    if (!activeMembers.includes(actor.id)) throw forbidden('errors.account_inactive');
    if (!activeMembers.includes(request.requester_id)) throw conflict('errors.care_financial_request_stale');
    await lockUserPermissionRoles(tx, actor.organization_id, request.requester_id);
    await assertEpisodeFinanceApproverIndependent(episode, actor, tx, invoice.branch_id, [['payments', 'refund'], ['care_episodes', 'financial_decide']]);
    if (!worksIn(invoice.branch_id) || invoice.branch_id !== request.branch_id) throw notFound('billing.invoice_not_found');
    if (request.requester_id === actor.id) throw forbidden('errors.care_financial_self_approval');
    if (request.status !== 'pending') throw conflict(request.status === 'expired' ? 'errors.care_financial_request_expired' : 'errors.care_financial_request_stale');
    if (request.expires_at <= new Date()) {
      await financialRequests.expirePending(tx, actor.organization_id, request.id);
      return { expired: true as const };
    }
    await assertRequesterStillEligible(tx, request, episode, entitlements);
    const payload = request.payload as unknown as RequestPayload;
    if (financialRequests.payloadHash(payload) !== request.payload_hash || payload.invoice_id !== invoice.id) {
      throw conflict('errors.care_financial_request_stale');
    }
    const locked = await invoiceRepo.lock(tx, invoice.id, actor.organization_id);
    if (!locked) throw notFound('billing.invoice_not_found');
    const original = await paymentRepo.findPayment(payload.payment_id, actor.organization_id, tx);
    if (!original || original.kind !== 'payment' || original.invoice_id !== invoice.id) throw conflict('billing.payment_not_refundable');
    if (!(await financialRequests.approveForExecution(tx, actor.organization_id, request.id, actor.id, decisionReason ?? null))) {
      throw conflict('errors.care_financial_request_stale');
    }
    const activity = await invoiceRepo.findPaymentActivityContext(tx, invoice.id, actor.organization_id);
    const result = await paymentService.refundWithin(tx, original, {
      amount: payload.amount,
      reason: payload.reason,
      refund_kind: payload.refund_kind as RefundInput['refund_kind'],
    }, actor, today, invoice.branch_id);
    if (!(await financialRequests.markExecuted(tx, actor.organization_id, request.id, result.created.id))) {
      throw conflict('errors.care_financial_request_stale');
    }
    await audit.recordWithin(tx, {
      organization_id: actor.organization_id, user_id: actor.id, branch_id: invoice.branch_id,
      action: 'update', entity_type: 'care_episode', entity_id: episode.id,
      description: 'episode refund approval executed', changes: {
        request_id: { before: null, after: request.id },
        status: { before: 'pending', after: 'executed' },
        execution_reference: { before: null, after: result.created.id },
      },
    });
    return { request, invoice, activity, ...result };
  });
  if ('expired' in done) throw conflict('errors.care_financial_request_expired');
  await invalidateDashboard(actor.organization_id, done.invoice.branch_id);
  const appointment = done.activity.encounter?.appointment ?? done.activity.appointment;
  await announceVisitActivity({
    kind: 'refund', organization_id: actor.organization_id, branch_id: done.invoice.branch_id,
    patient_id: done.created.patient_id, actor_id: actor.id,
    provider_id: done.activity.encounter?.provider_id ?? done.activity.treatment_plan?.provider_id ?? done.activity.appointment?.provider_id ?? null,
    appointment_id: appointment?.id, day: appointment ? isoDate(appointment.date) : undefined,
    event_key: `visit-activity:payment:${done.created.id}`,
  });
  return {
    ...paymentService.presentPayment(done.created),
    invoice: { id: done.invoice.id, status: done.settled.status, patient_balance: done.settled.patient_balance },
    approval_request: { id: done.request.id, status: 'executed' as const },
  };
};

export const closeRefundRequest = async (requestId: string, actor: Actor, status: 'rejected' | 'withdrawn', reason?: string | null) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (status === 'rejected') {
    if (!holds(grants, 'care_episodes', 'financial_decide') || !holds(grants, 'payments', 'refund')) throw forbidden();
  } else if (!holds(grants, 'payments', 'refund')) throw forbidden();
  const initial = await financialRequests.findRequest({
    where: { id: requestId, organization_id: actor.organization_id, request_type: 'refund' },
    select: { episode_id: true, requester_id: true, branch_id: true },
  });
  if (!initial) throw notFound('errors.not_found');
  if (!worksIn(initial.branch_id)) throw notFound('errors.not_found');
  if (status === 'rejected' && initial.requester_id === actor.id) throw forbidden('errors.care_financial_self_approval');
  if (status === 'withdrawn' && initial.requester_id !== actor.id) throw notFound('errors.not_found');
  const entitlements = await entitlementService.resolve(actor.organization_id);
  return invoiceRepo.transaction(async (tx) => {
    if (!(await lockCareEpisode(tx, initial.episode_id))) throw conflict('errors.stale_update');
    if (!(await lockActiveEpisodeMember(tx, actor.organization_id, actor.id))) throw forbidden('errors.account_inactive');
    const request = await requestForDecision(tx, requestId, actor);
    if (!request || request.episode_id !== initial.episode_id || request.status !== 'pending') throw conflict('errors.care_financial_request_stale');
    if (status === 'withdrawn') {
      await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
      const current = await financialGrantsInBranch(tx, actor.id, actor.organization_id, request.branch_id, entitlements);
      if (!requestGrants(current)) throw forbidden();
      const episode = await tx.careEpisode.findFirst({ where: { id: request.episode_id, organization_id: actor.organization_id } });
      if (!episode || request.requester_id !== actor.id || episode.revision !== request.expected_episode_revision ||
          episode.status === 'closed' || (episode.responsible_provider_id !== actor.id && episode.responsible_receptionist_id !== actor.id)) {
        throw conflict('errors.care_financial_request_stale');
      }
    }
    if (status === 'rejected') {
      if (request.invoice_id == null) throw conflict('errors.care_financial_request_stale');
      const { episode } = await episodeForInvoice(tx, request.invoice_id, actor.organization_id, true);
      if (!episode || episode.id !== request.episode_id) throw conflict('errors.care_financial_request_stale');
      await assertEpisodeFinanceApproverIndependent(episode, actor, tx, request.branch_id, [['payments', 'refund'], ['care_episodes', 'financial_decide']]);
    }
    if (!(await financialRequests.closePending(tx, actor.organization_id, request.id, status, actor.id, reason ?? null)).count) {
      throw conflict('errors.care_financial_request_stale');
    }
    await audit.recordWithin(tx, {
      organization_id: actor.organization_id, user_id: actor.id, branch_id: request.branch_id,
      action: 'update', entity_type: 'care_episode', entity_id: initial.episode_id,
      description: `episode refund request ${status}`,
      changes: { request_id: { before: null, after: request.id }, status: { before: 'pending', after: status }, reason: { before: null, after: reason ?? null } },
    });
    return { id: request.id, status };
  });
};
