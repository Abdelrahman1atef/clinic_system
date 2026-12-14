import type { CareFinancialRequest, Prisma } from '@prisma/client';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { money } from '../../shared/money';
import { financialGrantsInBranch } from '../care-episode/care-episode.policy';
import * as entitlementService from '../entitlement/entitlement.service';
import { effectivePermissions } from '../permission/permission.service';
import * as financialRequests from '../care-episode/care-financial-request.repository';
import { lockActiveEpisodeMembers, lockCareEpisode, lockUserPermissionRoles } from '../care-episode/care-episode.lock';
import * as audit from '../audit/audit.service';
import * as invoiceRepo from '../invoice/invoice.repository';
import * as invoiceService from '../invoice/invoice.service';
import * as insurerService from './insurer-payment.service';
import { worksIn } from '../branch/branch.service';
import { invalidateDashboard } from '../../shared/cache';

type Actor = invoiceService.Actor;
type Grant = { resource: string; action: string };
type Payload = { invoice_id: string; adjudication: insurerService.InsurerDenialInput };
type Action = 'approve' | 'reject' | 'withdraw';

const holds = (grants: Grant[], resource: string, action: string) => grants.some((grant) => grant.resource === resource && grant.action === action);
const requestGrants = (grants: Grant[]) => holds(grants, 'invoices', 'update') && holds(grants, 'care_episodes', 'financial_request');
const decisionGrants = (grants: Grant[]) => holds(grants, 'invoices', 'update') && holds(grants, 'care_episodes', 'financial_decide');
const requireStrict = () => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
};
const fail = () => conflict('billing.financial_request_stale');
const team = (episode: { responsible_provider_id: string; responsible_receptionist_id: string | null }, userId: string) =>
  episode.responsible_provider_id === userId || episode.responsible_receptionist_id === userId;
const parsePayload = (row: CareFinancialRequest): Payload => {
  const value = row.payload;
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.invoice_id !== 'string' ||
      !value.adjudication || typeof value.adjudication !== 'object' || Array.isArray(value.adjudication) ||
      financialRequests.payloadHash(value) !== row.payload_hash) throw fail();
  return value as unknown as Payload;
};
const present = (row: CareFinancialRequest & {
  requester?: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
}) => ({
  id: row.id, invoice_id: row.invoice_id, episode_id: row.episode_id, request_type: row.request_type, status: row.status,
  payload: row.payload, reason: row.reason, requester_id: row.requester_id,
  requester: row.requester ? { first_name: row.requester.first_name, last_name: row.requester.last_name,
    first_name_ar: row.requester.first_name_ar, last_name_ar: row.requester.last_name_ar } : null,
  decided_by_id: row.decided_by_id, decision_reason: row.decision_reason, expires_at: row.expires_at,
  created_at: row.created_at, decided_at: row.decided_at, executed_at: row.executed_at, execution_reference: row.execution_reference,
});

const episodeForInvoice = async (tx: Prisma.TransactionClient, invoiceId: string, organizationId: string, lock: boolean) => {
  const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, organization_id: organizationId }, select: {
    id: true, branch_id: true, encounter_id: true, appointment_id: true,
    treatment_plan: { select: { encounter_id: true } },
  } });
  if (!invoice) throw notFound('billing.invoice_not_found');
  const encounterId = invoice.encounter_id ?? invoice.treatment_plan?.encounter_id ?? null;
  const parents = [
    ...(encounterId ? [{ encounter_id: encounterId }] : []),
    ...(invoice.appointment_id ? [{ appointment_id: invoice.appointment_id }] : []),
  ];
  if (!parents.length) return { invoice, episode: null };
  let matches = await tx.careEpisode.findMany({ where: { organization_id: organizationId, OR: parents } });
  if (matches.length !== 1) throw conflict('errors.care_episode_assignment_required');
  if (lock && !(await lockCareEpisode(tx, matches[0].id))) throw conflict('errors.stale_update');
  if (lock) matches = await tx.careEpisode.findMany({ where: { organization_id: organizationId, id: matches[0].id } });
  if (matches.length !== 1) throw conflict('errors.stale_update');
  return { invoice, episode: matches[0] };
};

/** Submit an exact payer disposition for an episode-linked invoice. */
export const submit = async (invoiceId: string, input: { adjudication: insurerService.InsurerDenialInput; reason: string; idempotency_key: string }, actor: Actor) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (!requestGrants(grants)) throw forbidden();
  const idempotencyKey = `insurer-adjudication:${input.idempotency_key.trim()}`;
  const normalized: insurerService.InsurerDenialInput = {
    ...input.adjudication,
    amount: money(input.adjudication.amount).toString(),
    ...(input.adjudication.resolves_adjudication_id ? { resolves_adjudication_id: input.adjudication.resolves_adjudication_id.toLowerCase() } : {}),
    ...(input.adjudication.invoice_item_id ? { invoice_item_id: input.adjudication.invoice_item_id.toLowerCase() } : {}),
  };
  const payload: Payload = { invoice_id: invoiceId.toLowerCase(), adjudication: normalized };
  const hash = financialRequests.payloadHash(payload);
  const previous = await financialRequests.findRequest({ where: { organization_id: actor.organization_id, requester_id: actor.id,
    request_type: 'insurer_adjudication', idempotency_key: idempotencyKey } });
  if (previous) {
    if (!worksIn(previous.branch_id)) throw notFound('errors.not_found');
    if (previous.payload_hash !== hash || previous.reason !== input.reason.trim()) throw conflict('errors.idempotency_conflict');
    return present(previous);
  }
  const entitlements = await entitlementService.resolve(actor.organization_id);
  const result = await invoiceRepo.transaction(async (tx) => {
    const { invoice, episode: snapshot } = await episodeForInvoice(tx, invoiceId, actor.organization_id, false);
    if (!snapshot || snapshot.status === 'closed' || !team(snapshot, actor.id) || !worksIn(invoice.branch_id)) {
      throw conflict('errors.care_episode_not_responsible');
    }
    if (!(await lockCareEpisode(tx, snapshot.id))) throw conflict('errors.stale_update');
    const episode = await tx.careEpisode.findFirst({ where: { id: snapshot.id, organization_id: actor.organization_id } });
    if (!episode || episode.revision !== snapshot.revision || episode.status === 'closed' || !team(episode, actor.id)) throw fail();
    if (!(await lockActiveEpisodeMembers(tx, actor.organization_id, [actor.id])).includes(actor.id)) throw forbidden('errors.account_inactive');
    await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
    const currentGrants = await financialGrantsInBranch(tx, actor.id, actor.organization_id, episode.branch_id, entitlements);
    if (!requestGrants(currentGrants)) throw forbidden();
    const currentInvoice = await tx.invoice.findFirst({ where: { id: invoice.id, organization_id: actor.organization_id }, select: { id: true, branch_id: true } });
    if (!currentInvoice || currentInvoice.branch_id !== episode.branch_id) throw fail();
    const existing = await tx.careFinancialRequest.findFirst({ where: { organization_id: actor.organization_id, episode_id: episode.id, idempotency_key: idempotencyKey } });
    if (existing) {
      if (existing.request_type !== 'insurer_adjudication' || existing.requester_id !== actor.id || existing.payload_hash !== hash || existing.reason !== input.reason.trim()) {
        throw conflict('errors.idempotency_conflict');
      }
      return existing;
    }
    const row = await financialRequests.create(tx, { organization_id: actor.organization_id, branch_id: episode.branch_id,
      episode_id: episode.id, invoice_id: invoice.id, request_type: 'insurer_adjudication',
      payload: payload as unknown as Prisma.InputJsonValue, requester_id: actor.id,
      requester_grants: currentGrants as unknown as Prisma.InputJsonValue, expected_episode_revision: episode.revision,
      idempotency_key: idempotencyKey, reason: input.reason.trim() });
    await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: episode.branch_id, user_id: actor.id,
      action: 'create', entity_type: 'care_episode', entity_id: episode.id, description: 'insurer adjudication approval requested',
      changes: { request_id: { before: null, after: row.id }, payload_hash: { before: null, after: row.payload_hash } } });
    return row;
  });
  return present(result);
};

export const list = async (actor: Actor, mine: boolean, status: CareFinancialRequest['status'] = 'pending') => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (mine ? !requestGrants(grants) : !decisionGrants(grants)) throw forbidden();
  const rows = await financialRequests.findRequests({ where: { organization_id: actor.organization_id, request_type: 'insurer_adjudication',
    ...(mine ? { requester_id: actor.id } : {}), ...(status === 'pending' ? { status } : { status }) },
    include: { requester: { select: { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100 });
  return rows.filter((row) => worksIn(row.branch_id)).map(present);
};

/** Independent decision and local ledger effect commit atomically with the exact request. */
export const decide = async (id: string, actor: Actor, action: Action, reason?: string) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (action === 'withdraw' ? !requestGrants(grants) : !decisionGrants(grants)) throw forbidden();
  const initial = await financialRequests.findRequest({ where: { id, organization_id: actor.organization_id, request_type: 'insurer_adjudication' } });
  if (!initial) throw notFound('errors.not_found');
  if (!worksIn(initial.branch_id)) throw notFound('errors.not_found');
  await financialRequests.expirePendingCommitted(actor.organization_id, id, 'insurer_adjudication');
  const today = await invoiceService.organizationToday(actor.organization_id);
  const entitlements = await entitlementService.resolve(actor.organization_id);
  const result = await invoiceRepo.transaction(async (tx) => {
    const row = await tx.careFinancialRequest.findFirst({ where: { id, organization_id: actor.organization_id, request_type: 'insurer_adjudication' } });
    if (!row) throw notFound('errors.not_found');
    const { invoice, episode } = await episodeForInvoice(tx, row.invoice_id!, actor.organization_id, true);
    if (!episode || episode.id !== row.episode_id || episode.branch_id !== row.branch_id) throw fail();
    const requesterNeeded = action === 'approve' || action === 'withdraw';
    const active = await lockActiveEpisodeMembers(tx, actor.organization_id, requesterNeeded ? [actor.id, row.requester_id] : [actor.id]);
    if (!active.includes(actor.id)) throw forbidden('errors.account_inactive');
    if (action === 'approve' && !active.includes(row.requester_id)) throw conflict('errors.care_episode_original_grant_required');
    await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
    const currentGrants = await financialGrantsInBranch(tx, actor.id, actor.organization_id, episode.branch_id, entitlements);
    if (action === 'withdraw' ? !requestGrants(currentGrants) : action === 'approve' || action === 'reject' ? !decisionGrants(currentGrants) : true) throw forbidden();
    if (row.status !== 'pending') throw conflict(row.status === 'expired' ? 'errors.care_financial_request_expired' : 'errors.care_financial_request_stale');
    if (row.expires_at <= new Date()) {
      await financialRequests.expirePending(tx, actor.organization_id, row.id, 'insurer_adjudication');
      return { row: await tx.careFinancialRequest.findFirstOrThrow({ where: { id: row.id } }), branchId: null as string | null };
    }
    if (action === 'withdraw') {
      if (row.requester_id !== actor.id || !team(episode, actor.id) || !(await financialRequests.closePending(tx, actor.organization_id, id, 'withdrawn', actor.id, reason ?? null)).count) throw fail();
      await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id,
        action: 'update', entity_type: 'care_episode', entity_id: episode.id, description: 'insurer adjudication request withdrawn',
        changes: { request_id: { before: id, after: 'withdrawn' } } });
      return { row: await tx.careFinancialRequest.findFirstOrThrow({ where: { id: row.id } }), branchId: null as string | null };
    }
    if (row.requester_id === actor.id || team(episode, actor.id)) throw forbidden('errors.care_financial_team_approval_not_allowed');
    if (action === 'reject') {
      if (!(await financialRequests.closePending(tx, actor.organization_id, id, 'rejected', actor.id, reason?.trim() || null)).count) throw fail();
      await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id,
        action: 'update', entity_type: 'care_episode', entity_id: episode.id, description: 'insurer adjudication request rejected',
        changes: { request_id: { before: id, after: 'rejected' }, decision_reason: { before: null, after: reason?.trim() || null } } });
      return { row: await tx.careFinancialRequest.findFirstOrThrow({ where: { id: row.id } }), branchId: null as string | null };
    }
    if (episode.revision !== row.expected_episode_revision || episode.status === 'closed' || !team(episode, row.requester_id)) throw fail();
    await lockUserPermissionRoles(tx, actor.organization_id, row.requester_id);
    const requesterGrants = await financialGrantsInBranch(tx, row.requester_id, actor.organization_id, episode.branch_id, entitlements);
    if (!requestGrants(requesterGrants) || !Array.isArray(row.requester_grants) ||
        !row.requester_grants.some((grant) => !!grant && typeof grant === 'object' && !Array.isArray(grant) && grant.resource === 'invoices' && grant.action === 'update') ||
        !row.requester_grants.some((grant) => !!grant && typeof grant === 'object' && !Array.isArray(grant) && grant.resource === 'care_episodes' && grant.action === 'financial_request')) {
      throw conflict('errors.care_episode_original_grant_required');
    }
    if (!currentGrants.some((grant) => grant.resource === 'invoices' && grant.action === 'update') ||
        !currentGrants.some((grant) => grant.resource === 'care_episodes' && grant.action === 'financial_decide')) throw forbidden();
    const payload = parsePayload(row);
    if (payload.invoice_id !== invoice.id || financialRequests.payloadHash(payload) !== row.payload_hash) throw fail();
    if (!(await financialRequests.approveForExecution(tx, actor.organization_id, row.id, actor.id, reason?.trim() || null))) throw fail();
    const executed = await insurerService.adjudicateInsurerDenialWithin(tx, invoice.id, payload.adjudication, actor,
      `care-financial-request:${row.id}`, today);
    if (!(await financialRequests.markExecuted(tx, actor.organization_id, row.id, executed.adjudication.id))) throw fail();
    await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id,
      action: 'update', entity_type: 'care_episode', entity_id: episode.id, description: 'insurer adjudication request approved and executed',
      changes: { request_id: { before: id, after: 'executed' }, adjudication_id: { before: null, after: executed.adjudication.id } } });
    return { row: await tx.careFinancialRequest.findFirstOrThrow({ where: { id: row.id } }), branchId: invoice.branch_id };
  });
  if (result.branchId) await invalidateDashboard(actor.organization_id, result.branchId);
  return present(result.row);
};
