import type { CareFinancialRequest, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import { effectivePermissions } from '../permission/permission.service';
import * as financialRequests from '../care-episode/care-financial-request.repository';
import { lockActiveEpisodeMember, lockCareEpisodeForEncounter, lockUserPermissionRoles } from '../care-episode/care-episode.lock';
import * as audit from '../audit/audit.service';
import * as invoiceRepository from './invoice.repository';
import type * as invoiceService from './invoice.service';

type Actor = invoiceService.Actor;
type EffectiveGrants = NonNullable<Awaited<ReturnType<typeof effectivePermissions>>>;
type WaiverPayload = { encounter_id: string; note: string };
const holds = (grants: EffectiveGrants, resource: string, action: string) => grants.some((grant) => grant.resource === resource && grant.action === action);
const savedHolds = (value: Prisma.JsonValue, resource: string, action: string) => Array.isArray(value) && value.some((grant) =>
  !!grant && typeof grant === 'object' && !Array.isArray(grant) && grant.resource === resource && grant.action === action);
const requireStrict = () => { if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive'); };
const team = (episode: { responsible_provider_id: string; responsible_receptionist_id: string | null }, id: string) =>
  episode.responsible_provider_id === id || episode.responsible_receptionist_id === id;
const parse = (row: CareFinancialRequest): WaiverPayload => {
  const value = row.payload;
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.encounter_id !== 'string' ||
      typeof value.note !== 'string' || financialRequests.payloadHash(value) !== row.payload_hash) throw conflict('billing.manual_credit_stale');
  return value as unknown as WaiverPayload;
};
const present = (row: CareFinancialRequest & { requester?: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null }) => ({
  id: row.id, episode_id: row.episode_id, encounter_id: row.invoice_id ? null : parse(row).encounter_id,
  request_type: row.request_type, status: row.status, payload: row.payload, reason: row.reason, requester_id: row.requester_id,
  requester: row.requester ? { first_name: row.requester.first_name, last_name: row.requester.last_name, first_name_ar: row.requester.first_name_ar, last_name_ar: row.requester.last_name_ar } : null,
  decided_by_id: row.decided_by_id, decision_reason: row.decision_reason, expires_at: row.expires_at,
  created_at: row.created_at, decided_at: row.decided_at, executed_at: row.executed_at,
});

export const submit = async (encounterId: string, idempotencyKey: string, note: string, actor: Actor) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (!holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_request')) throw forbidden('errors.care_episode_original_grant_required');
  const payload: WaiverPayload = { encounter_id: encounterId.toLowerCase(), note: note.trim() };
  const key = `visit-waiver:${idempotencyKey || randomUUID()}`;
  const result = await invoiceRepository.transaction(async (tx) => {
    const episodeId = await lockCareEpisodeForEncounter(tx, payload.encounter_id);
    if (!episodeId) throw conflict('errors.care_episode_assignment_required');
    const episode = await tx.careEpisode.findFirst({ where: { id: episodeId, organization_id: actor.organization_id } });
    const encounter = await invoiceRepository.findEncounter(payload.encounter_id, actor.organization_id, tx);
    if (!episode || !encounter || !worksIn(episode.branch_id) || episode.status === 'closed' || !team(episode, actor.id)) throw notFound('errors.encounter_not_found');
    const existing = await tx.careFinancialRequest.findFirst({ where: { organization_id: actor.organization_id, idempotency_key: key } });
    if (existing) {
      if (existing.request_type !== 'waiver' || existing.episode_id !== episode.id || existing.requester_id !== actor.id || existing.payload_hash !== financialRequests.payloadHash(payload)) throw conflict('errors.idempotency_conflict');
      return existing;
    }
    if ((await invoiceRepository.lockEncounterStatus(tx, encounter.id)) !== 'completed') throw conflict('invoice.encounter_not_completed');
    await invoiceRepository.lockPatientBilling(tx, encounter.patient_id);
    if ((await invoiceRepository.findVisitInvoices(encounter.id, tx)).length) throw conflict('invoice.visit_has_invoice');
    const request = await financialRequests.create(tx, { organization_id: actor.organization_id, branch_id: episode.branch_id, episode_id: episode.id,
      invoice_id: null, request_type: 'waiver', payload: payload as unknown as Prisma.InputJsonValue, requester_id: actor.id,
      requester_grants: grants as unknown as Prisma.InputJsonValue, expected_episode_revision: episode.revision,
      idempotency_key: key, reason: payload.note });
    await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: episode.branch_id, user_id: actor.id, action: 'create',
      entity_type: 'care_financial_request', entity_id: request.id, description: 'visit waiver requested',
      changes: { request_type: 'waiver', encounter_id: encounter.id, note: payload.note, payload_hash: request.payload_hash } });
    return request;
  });
  return present(result);
};

export const list = async (actor: Actor, mine: boolean, status?: CareFinancialRequest['status']) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  if (mine ? !holds(grants, 'care_episodes', 'financial_request') : !holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_decide')) throw forbidden();
  await invoiceRepository.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const branches = allowedBranchIds();
  const where: Prisma.CareFinancialRequestWhereInput = { organization_id: actor.organization_id, request_type: 'waiver',
    ...(branches == null ? {} : { branch_id: { in: [...branches] } }),
    ...(mine ? { requester_id: actor.id, ...(status ? { status } : {}) } : { status: status ?? 'pending' }) };
  const rows = await financialRequests.findRequests({ where,
    include: { requester: { select: { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100 });
  return rows.map(present);
};

export const decide = async (id: string, action: 'approve' | 'reject' | 'withdraw', actor: Actor, reason?: string) => {
  requireStrict();
  const grants = await effectivePermissions(actor.id) ?? [];
  const deciding = action !== 'withdraw';
  if (deciding ? !holds(grants, 'invoices', 'update') || !holds(grants, 'care_episodes', 'financial_decide') : !holds(grants, 'care_episodes', 'financial_request')) throw forbidden();
  const initial = await financialRequests.findRequest({ where: { id, organization_id: actor.organization_id, request_type: 'waiver' } });
  if (!initial || !worksIn(initial.branch_id)) throw notFound('errors.not_found');
  await financialRequests.expirePendingCommitted(actor.organization_id, id, 'waiver');
  const result = await invoiceRepository.transaction(async (tx) => {
    if (!(await lockCareEpisodeForEncounter(tx, parse(initial).encounter_id))) throw conflict('billing.manual_credit_stale');
    const row = await tx.careFinancialRequest.findFirst({ where: { id, organization_id: actor.organization_id, request_type: 'waiver' } });
    const episode = row ? await tx.careEpisode.findFirst({ where: { id: row.episode_id, organization_id: actor.organization_id } }) : null;
    if (!row || !episode || !worksIn(row.branch_id)) throw notFound('errors.not_found');
    if (!(await lockActiveEpisodeMember(tx, actor.organization_id, actor.id))) throw forbidden('errors.account_inactive');
    if (action !== 'withdraw') {
      await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
      const currentGrants = await effectivePermissions(actor.id) ?? [];
      if (!holds(currentGrants, 'invoices', 'update') || !holds(currentGrants, 'care_episodes', 'financial_decide')) throw forbidden();
    }
    if (action === 'withdraw') {
      if (row.requester_id !== actor.id || !team(episode, actor.id) || !(await financialRequests.closePending(tx, actor.organization_id, id, 'withdrawn', actor.id, reason ?? null)).count) throw conflict('billing.manual_credit_stale');
      await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id, action: 'update', entity_type: 'care_financial_request', entity_id: row.id, description: 'visit waiver request withdrawn', changes: { status: { before: 'pending', after: 'withdrawn' } } });
      return tx.careFinancialRequest.findFirstOrThrow({ where: { id, organization_id: actor.organization_id } });
    }
    if (row.requester_id === actor.id || team(episode, actor.id)) throw forbidden('billing.discount_independent_approval');
    if (action === 'reject') {
      await financialRequests.expirePending(tx, actor.organization_id, id);
      if (row.status !== 'pending' || !(await financialRequests.closePending(tx, actor.organization_id, id, 'rejected', actor.id, reason?.trim() || null)).count) throw conflict('billing.manual_credit_stale');
      await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id, action: 'update', entity_type: 'care_financial_request', entity_id: row.id, description: 'visit waiver request rejected', changes: { status: { before: 'pending', after: 'rejected' }, decision_reason: reason?.trim() || null } });
      return tx.careFinancialRequest.findFirstOrThrow({ where: { id, organization_id: actor.organization_id } });
    }
    const payload = parse(row);
    if (row.status !== 'pending' || row.expires_at <= new Date() || episode.status === 'closed' || episode.revision !== row.expected_episode_revision || !team(episode, row.requester_id)) throw conflict('billing.manual_credit_stale');
    const requesterActive = await lockActiveEpisodeMember(tx, actor.organization_id, row.requester_id);
    const requester = requesterActive
      ? await tx.user.findFirst({ where: { id: row.requester_id, organization_id: actor.organization_id, status: 'active' }, select: { id: true } })
      : null;
    await lockUserPermissionRoles(tx, actor.organization_id, row.requester_id);
    const requesterGrants = requester ? await effectivePermissions(requester.id) ?? [] : [];
    if (!requester || !savedHolds(row.requester_grants, 'invoices', 'update') || !savedHolds(row.requester_grants, 'care_episodes', 'financial_request') ||
        !holds(requesterGrants, 'invoices', 'update') || !holds(requesterGrants, 'care_episodes', 'financial_request')) throw conflict('errors.care_episode_original_grant_required');
    const encounter = await invoiceRepository.findEncounter(payload.encounter_id, actor.organization_id, tx);
    if (!encounter || (await invoiceRepository.lockEncounterStatus(tx, encounter.id)) !== 'completed') throw conflict('billing.manual_credit_stale');
    await invoiceRepository.lockPatientBilling(tx, encounter.patient_id);
    if ((await invoiceRepository.findVisitInvoices(encounter.id, tx)).length) throw conflict('invoice.visit_has_invoice');
    await financialRequests.expirePending(tx, actor.organization_id, id);
    if (!(await financialRequests.approveForExecution(tx, actor.organization_id, id, actor.id, reason?.trim() || null))) throw conflict('billing.manual_credit_stale');
    const execution = await invoiceRepository.setNoCharge(tx, encounter.id, { no_charge_reason: 'waived', no_charge_note: payload.note, no_charge_by: actor.id, no_charge_at: new Date() });
    if (!(await financialRequests.markExecuted(tx, actor.organization_id, id, encounter.id))) throw conflict('billing.manual_credit_stale');
    await audit.recordWithin(tx, { organization_id: actor.organization_id, branch_id: row.branch_id, user_id: actor.id, action: 'update', entity_type: 'care_financial_request', entity_id: row.id, description: 'visit waiver approved and executed', changes: { status: { before: 'pending', after: 'executed' }, encounter_id: encounter.id, no_charge_reason: 'waived', requester_id: row.requester_id } });
    return { request: await tx.careFinancialRequest.findFirstOrThrow({ where: { id, organization_id: actor.organization_id } }), execution };
  });
  return 'request' in result ? { ...present(result.request), waiver: result.execution } : present(result);
};
