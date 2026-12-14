import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { AppError, conflict, forbidden, notFound } from '../../shared/errors';
import { invalidateDashboard } from '../../shared/cache';
import { fromUnits, toUnits } from '../../shared/currency-context';
import { parseDate } from '../../shared/time';
import { worksIn } from '../branch/branch.service';
import * as audit from '../audit/audit.service';
import { effectivePermissions } from '../permission/permission.service';
import { findPayment, sumRefunded } from '../payment/payment.repository';
import { refundWithin } from '../payment/payment.service';
import * as credit from './invoice.credit';
import * as invoice from './invoice.service';
import * as repo from './invoice.repository';
import * as settlements from './invoice.settlement.repository';
import { capturePatientCreditApplication } from '../accounting/accounting.service';
import { CREDITABLE_STATUSES } from './invoice.constants';
import { notifyDiscount } from './invoice.discount-notice';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { lockCareEpisode } from '../care-episode/care-episode.lock';
import { lockCareEpisodes } from '../care-episode/care-episode.lock';
import { assertEpisodeTeamResponsible } from '../care-episode/care-episode.policy';
import * as careEpisodeRepository from '../care-episode/care-episode.repository';
import * as financialRequests from '../care-episode/care-financial-request.repository';

type Amount = string | number;
export type Disposition =
  | { kind: 'retain' }
  | { kind: 'refund'; allocations: { payment_id: string; amount: Amount }[] }
  | { kind: 'apply'; invoice_id: string; amount: Amount };

type Discount = { kind: 'post_payment_discount'; reason: string; amount?: Amount; percentage?: Amount };
export type Input = {
  source: Discount | { kind: 'existing_credit'; reason?: string };
  disposition: Disposition;
};

type Actor = invoice.Actor;
type Meta = invoice.RequestMeta;
type Permission = [resource: string, action: string];
type Settlement = Awaited<ReturnType<typeof settlements.createSettlement>>;
type Payment = Awaited<ReturnType<typeof refundWithin>>['created'];

export const requireGrants = async (actor: Actor, grants: Permission[]) => {
  const effective = await effectivePermissions(actor.id);
  if (!effective || !grants.every(([resource, action]) => effective.some((grant) => grant.resource === resource && grant.action === action))) {
    throw forbidden();
  }
  return effective;
};

export const movementGrants = (disposition: Disposition): Permission[] => {
  if (disposition.kind === 'refund') return [['payments', 'refund']];
  if (disposition.kind === 'apply') return [['payments', 'create'], ['invoices', 'update']];
  return [];
};

const moneyString = (value: Amount) => fromUnits(toUnits(value));

/** Keep only validated fields and normalise money before fingerprinting a confirmation. */
export const normalizeDisposition = (disposition: Disposition) => {
  if (disposition.kind === 'apply') {
    return { kind: disposition.kind, invoice_id: disposition.invoice_id.toLowerCase(), amount: moneyString(disposition.amount) };
  }
  if (disposition.kind === 'refund') {
    const allocations = disposition.allocations.map((item) => ({
      payment_id: item.payment_id.toLowerCase(), amount: moneyString(item.amount),
    })).sort((left, right) => left.payment_id.localeCompare(right.payment_id));
    if (new Set(allocations.map((item) => item.payment_id)).size !== allocations.length) {
      throw new AppError(422, 'billing.settlement_duplicate_payment');
    }
    return { kind: disposition.kind, allocations };
  }
  return { kind: 'retain' as const };
};

const normalizeSource = (source: Input['source']): Input['source'] => {
  if (source.kind === 'existing_credit') return { kind: source.kind, reason: source.reason };
  return source.amount != null
    ? { kind: source.kind, reason: source.reason, amount: moneyString(source.amount) }
    : { kind: source.kind, reason: source.reason, percentage: Number(source.percentage).toFixed(3) };
};

export const lockInvoices = async (tx: repo.Tx, sourceId: string, disposition: Disposition, actor: Actor) => {
  const targetId = disposition.kind === 'apply' ? disposition.invoice_id : null;
  if (targetId === sourceId) throw conflict('billing.settlement_same_invoice');

  const ids = targetId ? [sourceId, targetId].sort() : [sourceId];
  for (const id of ids) {
    const locked = await repo.lock(tx, id, actor.organization_id);
    if (!locked || !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
  }
  const source = await repo.findPlain(tx, sourceId);
  const target = targetId ? await repo.findPlain(tx, targetId) : null;
  // Currency cannot change once the clinic has issued billing records. Both rows are scoped to this same clinic.
  if (target && (target.patient_id !== source.patient_id || target.branch_id !== source.branch_id)) throw notFound('billing.invoice_not_found');
  return { source, target };
};

/** In strict mode episode-linked financial requests serialize with clinical responsibility changes. */
export const lockInvoiceEpisode = async (tx: repo.Tx, invoiceId: string, actor: Pick<Actor, 'id' | 'organization_id'>) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') return null;
  const rows = await tx.$queryRaw<{ id: string; revision: number; status: string; responsible_provider_id: string; responsible_receptionist_id: string | null }[]>`
    SELECT ce.id, ce.revision, ce.status::text AS status, ce.responsible_provider_id, ce.responsible_receptionist_id
    FROM invoices i JOIN care_episodes ce ON ce.encounter_id = i.encounter_id OR ce.appointment_id = i.appointment_id
    WHERE i.organization_id = ${actor.organization_id}::uuid AND i.id = ${invoiceId}::uuid
    LIMIT 1`;
  const episode = rows[0];
  if (!episode) return null;
  if (!(await lockCareEpisode(tx, episode.id))) throw conflict('errors.care_episode_assignment_required');
  const locked = await tx.$queryRaw<typeof rows>`SELECT id, revision, status::text AS status, responsible_provider_id, responsible_receptionist_id FROM care_episodes WHERE id = ${episode.id}::uuid`;
  const current = locked[0];
  if (!current) throw conflict('errors.care_episode_assignment_required');
  if (current.status === 'closed') throw conflict('errors.care_episode_closed');
  if (current.responsible_provider_id !== actor.id && current.responsible_receptionist_id !== actor.id) {
    throw forbidden('errors.care_episode_not_responsible');
  }
  return current;
};

type LockedInvoices = Awaited<ReturnType<typeof lockInvoices>>;
const validInvoice = (source: LockedInvoices['source']) => {
  if (!CREDITABLE_STATUSES.includes(source.status)) throw conflict('billing.credit_not_allowed');
};

/** Rule 49 (b): a discount after payment needs money received on the invoice, as receipts or applied credit. */
export const assertPaid = async (tx: repo.Tx, source: LockedInvoices['source']) => {
  const [, applied] = await settlements.findAppliedCredit(tx, source.organization_id, source.id);
  if (toUnits(source.patient_paid.toString()) + toUnits(applied._sum.amount?.toString() ?? '0') <= 0) {
    throw conflict('billing.credit_not_allowed');
  }
};

export const fingerprint = (value: object) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const lockConfirmation = (tx: repo.Tx, actor: Actor, key: string) =>
  settlements.lockKey(tx, JSON.stringify(['invoice_settlement', actor.organization_id, actor.id, key]));

export const replayOf = async (tx: repo.Tx, actor: Actor, key: string, hash: string) => {
  const previous = await settlements.findSettlement(tx, actor.organization_id, actor.id, key);
  if (!previous) return null;
  if (previous.request_hash !== hash || previous.result === null) throw conflict('billing.settlement_key_conflict');
  return previous.result;
};

const balanceOf = (row: { id: string; status: string; patient_balance: { toString(): string } }) => ({
  id: row.id,
  status: row.status,
  patient_balance: moneyString(row.patient_balance.toString()),
});

/**
 * The checks of a refund or an application against `available` credit, without writing anything: run before the movement
 * itself, and when a discount waits for approval so that a request that could never be carried out is refused at once.
 */
export const checkMovement = async (tx: repo.Tx, invoices: LockedInvoices, disposition: Disposition, available: number, actor: Actor) => {
  const originals: { original: NonNullable<Awaited<ReturnType<typeof findPayment>>>; allocation: { payment_id: string; amount: Amount } }[] = [];
  if (disposition.kind === 'refund') {
    let total = 0;
    for (const allocation of disposition.allocations) {
      const original = await findPayment(allocation.payment_id, actor.organization_id, tx);
      if (!original || original.invoice_id !== invoices.source.id) throw notFound('billing.payment_not_found');
      if (original.kind !== 'payment' || original.status !== 'completed') throw conflict('billing.payment_not_refundable');
      const amount = toUnits(allocation.amount);
      if (amount > toUnits(original.amount.toString()) - toUnits(await sumRefunded(tx, original.id))) {
        throw new AppError(422, 'billing.refund_exceeds', [{ field: 'disposition.allocations', key: 'billing.refund_exceeds' }]);
      }
      total += amount;
      originals.push({ original, allocation });
    }
    if (total > available) throw conflict('billing.settlement_credit_unavailable');
  }
  if (disposition.kind === 'apply' && invoices.target) {
    validInvoice(invoices.target);
    const amount = toUnits(disposition.amount);
    if (amount > available || amount > toUnits(invoices.target.patient_balance.toString())) {
      throw conflict('billing.settlement_credit_unavailable');
    }
  }
  return originals;
};

/** All movements, before the credit note takes the e-invoicing unit lock. */
export const useCredit = async (
  tx: repo.Tx, invoices: LockedInvoices, settlement: Settlement, disposition: Disposition, actor: Actor, today: string,
) => {
  const source = await repo.findPlain(tx, invoices.source.id);
  const available = Math.max(0, -toUnits(source.patient_balance.toString()));
  const refunds: Pick<Payment, 'id' | 'payment_number' | 'refund_of_payment_id' | 'payment_method'>[] = [];
  // `retain` moves nothing: the credit stays on the invoice.
  let amount = 0;
  let applicationId: string | null = null;
  const target = invoices.target ? await repo.findPlain(tx, invoices.target.id) : null;
  const originals = await checkMovement(tx, { source, target }, disposition, available, actor);
  if (disposition.kind === 'refund') {
    for (const { original, allocation } of originals) {
      amount += toUnits(allocation.amount);
      const { created } = await refundWithin(tx, original, {
        amount: allocation.amount, reason: settlement.reason ?? 'patient_credit',
      }, actor, today, source.branch_id, settlement.id);
      refunds.push({
        id: created.id, payment_number: created.payment_number,
        refund_of_payment_id: created.refund_of_payment_id, payment_method: created.payment_method,
      });
    }
  }
  if (disposition.kind === 'apply' && target) {
    amount = toUnits(disposition.amount);
    const application = await settlements.createApplication(tx, {
      organization_id: actor.organization_id,
      source_invoice_id: source.id,
      target_invoice_id: target.id,
      source_branch_id: source.branch_id,
      target_branch_id: target.branch_id,
      settlement_id: settlement.id,
      actor_id: actor.id,
      amount: fromUnits(amount),
      applied_date: parseDate(today),
    });
    await capturePatientCreditApplication(tx, application);
    applicationId = application.id;
    await invoice.settle(tx, source.id);
    await invoice.settle(tx, target.id);
  }
  return {
    id: settlement.id,
    amount: fromUnits(amount),
    source_invoice: balanceOf(await repo.findPlain(tx, source.id)),
    target_invoice: target ? balanceOf(await repo.findPlain(tx, target.id)) : null,
    application_id: applicationId,
    refunds,
  };
};

export const discountFigures = async (tx: repo.Tx, source: LockedInvoices['source'], input: Discount) => {
  const items = await repo.findItems(tx, source.id);
  const { patientShares, discountedShare, patientTax } = credit.chargedOf(source, items);
  const patientTotal = toUnits(source.patient_total.toString());
  // A credit note's patient amount carries its tax (rule 43); the cap and a percentage work on the share before tax (rule 49 (b)).
  const netOf = (gross: number) => gross - credit.scale(gross, patientTax, patientTotal);
  const grossOf = (net: number) => net + credit.scale(net, patientTax, discountedShare);
  const prior = await settlements.issuedDiscount(tx, source.organization_id, source.id);
  const previous = toUnits(prior._sum.patient_amount?.toString() ?? '0') - toUnits(prior._sum.patient_tax?.toString() ?? '0');
  const fractionOf = (basis: number, percentage: Amount) =>
    Number((BigInt(basis) * BigInt(Math.round(Number(percentage) * 1000)) + 50_000n) / 100_000n);
  const amount = input.amount != null ? toUnits(input.amount) : grossOf(fractionOf(patientShares, input.percentage ?? 0));
  const settings = await repo.findOrganizationBilling(source.organization_id, tx);
  if (amount <= 0 || amount > patientTotal - toUnits(source.credit_patient.toString())) {
    throw new AppError(422, 'billing.credit_exceeds');
  }
  const cap = settings?.max_discount_pct;
  const cumulative = patientShares - discountedShare + previous + netOf(amount);
  return { amount: fromUnits(amount), overCap: cap != null && cumulative > fractionOf(patientShares, cap.toString()) };
};

export const issueDiscount = async (
  tx: repo.Tx, invoices: LockedInvoices, settlement: Settlement, disposition: Disposition,
  amount: string, actor: Actor, today: string, markApproved?: () => Promise<void>,
) => {
  const written = await credit.writeCreditNoteIn(tx, invoices.source.id, {
    reason: settlement.reason ?? '', patient_amount: amount, settlement_id: settlement.id,
  }, actor, today);
  const movement = await useCredit(tx, invoices, settlement, disposition, actor, today);
  const result = {
    ...movement,
    credit_note: { id: written.created.id, credit_number: written.created.credit_number, patient_amount: amount },
  };
  await markApproved?.();
  await settlements.finishSettlement(tx, actor.organization_id, settlement.id, result, amount);
  await credit.issueCreditNoteIn(tx, written, actor);
  return result;
};

type AuditEvent = 'settlement' | 'discount_requested' | 'discount_approved' | 'discount_declined' | 'discount_withdrawn' | 'patient_credit_application_approved';

export const auditConfirmation = async (actor: Actor, invoiceId: string, branchId: string, id: string, meta: Meta, event: AuditEvent = 'settlement') => {
  await audit.record({
    organization_id: actor.organization_id, user_id: actor.id, branch_id: branchId,
    action: 'update', entity_type: 'invoice', entity_id: invoiceId,
    description: `invoice.${event}`, changes: { settlement_id: { before: null, after: id } },
    ip_address: meta.ip_address, user_agent: meta.user_agent,
  });
};

export const finishConfirmation = async (invoices: LockedInvoices, actor: Actor, id: string, meta: Meta, event?: AuditEvent) => {
  await invalidateDashboard(actor.organization_id, invoices.source.branch_id);
  if (invoices.target) {
    await invalidateDashboard(actor.organization_id, invoices.target.branch_id);
    await invoice.admitIfPaid(invoices.target.id, actor, meta);
  }
  await auditConfirmation(actor, invoices.source.id, invoices.source.branch_id, id, meta, event);
};

export const confirm = async (id: string, key: string, input: Input, actor: Actor, meta: Meta) => {
  const invoiceId = id.toLowerCase();
  const disposition = normalizeDisposition(input.disposition);
  // Keeping credit that is already kept is not a settlement.
  if (input.source.kind === 'existing_credit' && disposition.kind === 'retain') {
    throw new AppError(422, 'validation.invalid_value', [{ field: 'disposition.kind', key: 'validation.invalid_value' }]);
  }
  const source = input.source.kind === 'existing_credit' && disposition.kind !== 'refund'
    ? { kind: 'existing_credit' as const, reason: input.source.reason?.trim() }
    : normalizeSource(input.source);
  const grants: Permission[] = source.kind === 'post_payment_discount' ? [['invoices', 'discount']] : [['invoices', 'update']];
  const effective = await requireGrants(actor, [...grants, ...movementGrants(disposition)]);
  const canIssue = effective.some((grant) => grant.resource === 'invoices' && grant.action === 'update');
  const hash = fingerprint({ invoiceId, source, disposition });
  const today = await invoice.organizationToday(actor.organization_id);
  const done = await repo.transaction(async (tx) => {
    const isCreditApplication = CARE_EPISODE_POLICY_MODE === 'strict' && source.kind === 'existing_credit' && disposition.kind === 'apply';
    const episodeContexts = isCreditApplication && disposition.kind === 'apply'
      ? await settlements.episodeContextsForInvoices(tx, actor.organization_id, [invoiceId, disposition.invoice_id]) : [];
    const sourceContexts = episodeContexts.filter((context) => context.invoice_id === invoiceId);
    const targetContexts = disposition.kind === 'apply'
      ? episodeContexts.filter((context) => context.invoice_id === disposition.invoice_id) : [];
    if (sourceContexts.length > 1 || targetContexts.length > 1) throw conflict('billing.financial_approval_required');
    const sourceContext = sourceContexts[0] ?? null;
    const targetContext = targetContexts[0] ?? null;
    let relatedEpisode: Awaited<ReturnType<typeof careEpisodeRepository.episodeAuthorityById>> | null = null;
    let episode: Awaited<ReturnType<typeof lockInvoiceEpisode>> = null;
    if (isCreditApplication && sourceContext && targetContext && sourceContext.episode_id !== targetContext.episode_id) {
      if (sourceContext.status === 'closed' || targetContext.status === 'closed') throw conflict('errors.care_episode_closed');
      await lockCareEpisodes(tx, [sourceContext.episode_id, targetContext.episode_id]);
      episode = await careEpisodeRepository.episodeAuthorityById(sourceContext.episode_id, actor.organization_id, tx);
      relatedEpisode = await careEpisodeRepository.episodeAuthorityById(targetContext.episode_id, actor.organization_id, tx);
      if (!episode || !relatedEpisode || episode.revision !== sourceContext.revision || relatedEpisode.revision !== targetContext.revision) {
        throw conflict('billing.financial_approval_required');
      }
      await assertEpisodeTeamResponsible(episode.id, actor, tx);
      if (episode.status === 'closed' || relatedEpisode.status === 'closed') throw conflict('errors.care_episode_closed');
      await requireGrants(actor, [['care_episodes', 'financial_request']]);
    } else {
      if (isCreditApplication && (sourceContext == null) !== (targetContext == null)) throw conflict('billing.financial_approval_required');
      episode = CARE_EPISODE_POLICY_MODE === 'strict' ? await lockInvoiceEpisode(tx, invoiceId, actor) : null;
    }
    if (episode && source.kind === 'post_payment_discount') await requireGrants(actor, [['care_episodes', 'financial_request']]);
    await lockConfirmation(tx, actor, key);
    const invoices = await lockInvoices(tx, invoiceId, disposition, actor);
    if (isCreditApplication && sourceContext && targetContext) {
      const currentContexts = await settlements.episodeContextsForInvoices(tx, actor.organization_id, [invoiceId, invoices.target!.id]);
      const currentSource = currentContexts.filter((context) => context.invoice_id === invoiceId);
      const currentTarget = currentContexts.filter((context) => context.invoice_id === invoices.target!.id);
      if (currentSource.length !== 1 || currentTarget.length !== 1 || currentSource[0].episode_id !== sourceContext.episode_id ||
          currentTarget[0].episode_id !== targetContext.episode_id || currentSource[0].revision !== sourceContext.revision ||
          currentTarget[0].revision !== targetContext.revision) throw conflict('billing.financial_approval_required');
    }
    const replay = await replayOf(tx, actor, key, hash);
    if (replay) {
      if (!canIssue && typeof replay === 'object' && 'credit_note' in replay) throw forbidden();
      return { result: replay };
    }
    validInvoice(invoices.source);
    if (source.kind === 'existing_credit' && toUnits(invoices.source.patient_balance.toString()) >= 0) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    if (source.kind === 'post_payment_discount') await assertPaid(tx, invoices.source);
    const settlement = await settlements.createSettlement(tx, {
      organization_id: actor.organization_id,
      invoice_id: invoiceId,
      branch_id: invoices.source.branch_id,
      actor_id: actor.id,
      idempotency_key: key,
      request_hash: hash,
      source: source.kind,
      disposition,
      reason: source.reason ?? null,
    });
    if (source.kind === 'existing_credit') {
      if (relatedEpisode && disposition.kind === 'apply') {
        const available = Math.max(0, -toUnits(invoices.source.patient_balance.toString()));
        await checkMovement(tx, invoices, disposition, available, actor);
        const result = { id: settlement.id, amount: fromUnits(toUnits(disposition.amount)), status: 'pending' as const };
        const financial = await financialRequests.create(tx, {
          organization_id: actor.organization_id,
          branch_id: invoices.source.branch_id,
          episode_id: episode!.id,
          target_episode_id: relatedEpisode.id,
          target_episode_revision: relatedEpisode.revision,
          invoice_id: invoiceId,
          request_type: 'patient_credit_application',
          payload: {
            settlement_id: settlement.id,
            source_invoice_id: invoiceId,
            target_invoice_id: invoices.target!.id,
            amount: fromUnits(toUnits(disposition.amount)),
            reason: source.reason ?? '',
          },
          requester_id: actor.id,
          requester_grants: effective as unknown as Prisma.InputJsonValue,
          expected_episode_revision: episode!.revision,
          idempotency_key: `patient-credit:${key}`,
          reason: source.reason?.trim() || 'Apply retained patient credit across care episodes',
        });
        await settlements.finishSettlement(tx, actor.organization_id, settlement.id, result, result.amount);
        await audit.recordWithin(tx, {
          organization_id: actor.organization_id, branch_id: invoices.source.branch_id, user_id: actor.id,
          action: 'create', entity_type: 'care_financial_request', entity_id: financial.id,
          description: 'cross-episode patient credit application requested',
          changes: { request_type: 'patient_credit_application', source_invoice_id: invoiceId, target_invoice_id: invoices.target!.id,
            amount: result.amount, source_episode_id: episode!.id, target_episode_id: relatedEpisode.id },
        });
        return { result: { ...result, care_financial_request: { id: financial.id, status: financial.status, target_authorization_required: true } }, pendingCreditApplication: financial };
      }
      const result = await useCredit(tx, invoices, settlement, disposition, actor, today);
      await settlements.finishSettlement(tx, actor.organization_id, settlement.id, result, result.amount);
      return { result, invoices, settlement };
    }
    const { amount, overCap } = await discountFigures(tx, invoices.source, source);
    // Above the ceiling, or asked by someone who may not issue the note: a second user decides (rule 49 (b)). What the
    // request would do with the new credit is checked now, so that an approval can carry it out.
    if (overCap || !canIssue || (CARE_EPISODE_POLICY_MODE === 'strict' && episode != null && source.kind === 'post_payment_discount')) {
      const credit = Math.max(0, toUnits(amount) - toUnits(invoices.source.patient_balance.toString()));
      await checkMovement(tx, invoices, disposition, credit, actor);
      const pending = await settlements.createDiscountRequest(tx, {
        organization_id: actor.organization_id,
        branch_id: invoices.source.branch_id,
        invoice_id: invoiceId,
        settlement_id: settlement.id,
        requested_by: actor.id,
        expected_episode_revision: episode?.revision ?? null,
        discount_type: source.amount != null ? 'fixed' : 'percentage',
        discount_value: source.amount ?? source.percentage ?? 0,
        patient_amount: amount,
        reason: source.reason,
      });
      if (episode) {
        const financial = await financialRequests.create(tx, {
          organization_id: actor.organization_id,
          branch_id: invoices.source.branch_id,
          episode_id: episode.id,
          invoice_id: invoiceId,
          request_type: 'discount',
          payload: {
            legacy_request_id: pending.id, settlement_id: settlement.id, invoice_id: invoiceId,
            discount_type: source.amount != null ? 'fixed' : 'percentage',
            discount_value: String(source.amount ?? source.percentage ?? 0),
            patient_amount: amount, reason: source.reason, disposition,
          },
          requester_id: actor.id,
          requester_grants: effective as unknown as Prisma.InputJsonValue,
          expected_episode_revision: episode.revision,
          idempotency_key: `discount:${pending.id}`,
          reason: source.reason,
        });
        await tx.invoiceDiscountRequest.update({ where: { id: pending.id }, data: {
          care_financial_request_id: financial.id, expires_at: financial.expires_at,
        } });
      }
      const result = { id: settlement.id, discount_request: { id: pending.id, status: pending.status } };
      await settlements.finishSettlement(tx, actor.organization_id, settlement.id, result, amount);
      return { result, pending };
    }
    const result = await issueDiscount(tx, invoices, settlement, disposition, amount, actor, today);
    return { result, invoices, settlement };
  });
  if (done.pending) {
    await auditConfirmation(actor, invoiceId, done.pending.branch_id, done.pending.settlement_id, meta, 'discount_requested');
    await notifyDiscount(done.pending, 'requested');
  }
  if (done.invoices && done.settlement) await finishConfirmation(done.invoices, actor, done.settlement.id, meta);
  return done.result;
};
