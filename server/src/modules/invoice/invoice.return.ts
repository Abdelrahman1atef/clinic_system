import { AppError, conflict, forbidden, notFound } from '../../shared/errors';
import type { GuardProcedureChangeContext } from '../../shared/clinical-hooks';
import { fromUnits, toUnits } from '../../shared/currency-context';
import * as auditService from '../audit/audit.service';
import * as branchService from '../branch/branch.service';
import * as encounterService from '../encounter/encounter.service';
import * as notificationService from '../notification/notification.service';
import * as permissionService from '../permission/permission.service';
import * as credit from './invoice.credit';
import * as invoiceService from './invoice.service';
import * as repo from './invoice.repository';
import * as rrepo from './invoice.return.repository';
import * as settlement from './invoice.settlement';
import * as settlementRepo from './invoice.settlement.repository';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { lockActiveEpisodeMember, lockCareEpisodeForEncounter, lockUserPermissionRoles } from '../care-episode/care-episode.lock';
import { assertEpisodeFinanceApproverIndependent, assertFinancialActorGrants } from '../care-episode/care-episode.policy';
import { assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';
import * as financialRequests from '../care-episode/care-financial-request.repository';
import * as identityRepository from '../identity/identity.repository';

/**
 * v1.63.8 (MVP §12 rule 44): a billed service is locked, and the way out is a return request. A procedure is *billed* while it is on a line of an issued invoice that still has
 * something to credit and whose invoice is not fully credited. The guard runs inside every procedure save that changes a locked field or cancels (the invoices are locked
 * first, the lock `issue` takes); a request names the line and a holder of Invoices Update approves it - the credit note, the request's decision and, for the whole line, the
 * procedure's cancel are one transaction.
 */
const BILLED_STATUSES = ['issued', 'partially_paid', 'overdue', 'paid', 'refunded'];

const fieldError = (field: string, key: string) => new AppError(422, key, [{ field, key }]);

/** Scope of Invoices Request return (§20 (a)): `own` = the visits the user provides. */
export type RequestScope = 'all' | 'own';

type Actor = invoiceService.Actor;
type Meta = invoiceService.RequestMeta;

// ---- what is billed ------------------------------------------------------------------------------------------------------

/**
 * The billed lines of a procedure under the locks of their invoices: on an issued invoice that is not fully credited, with a line that charged something and has not been
 * credited in full (rule 44). Empty = the procedure is free to edit.
 */
const billedLinesOf = async (tx: repo.Tx, organization_id: string, procedure: { id: string; planned_procedure_id: string | null }, lock = true) => {
  const lines = lock ? await rrepo.lockLinesOfProcedure(tx, organization_id, procedure) : await rrepo.findLinesOfProcedure(tx, organization_id, procedure);
  const billed: Array<rrepo.LockedLine & { item: repo.InvoiceItemRow; figures: ReturnType<typeof credit.lineFigures> }> = [];
  for (const line of lines) {
    if (!BILLED_STATUSES.includes(line.invoice_status) || line.invoice_fully_credited) continue;
    const invoice = await repo.findPlain(tx, line.invoice_id);
    const items = await repo.findItems(tx, line.invoice_id);
    const item = items.find((i) => i.id === line.item_id);
    if (!item) continue;
    const figures = credit.lineFigures(invoice, items, item, await repo.findCreditNotes(line.invoice_id, tx));
    if (figures.billed) billed.push({ ...line, item, figures });
  }
  return billed;
};

/** The guard behind `registerClinicalHooks`: a locked field or a cancel on a billed procedure is refused (409 `procedure.billed_locked`). */
export const guardProcedureChange = async (ctx: GuardProcedureChangeContext): Promise<void> => {
  const first = (await billedLinesOf(ctx.tx, ctx.actor.organization_id, ctx.procedure))[0];
  if (first) {
    throw new AppError(409, 'procedure.billed_locked', { code: 'billed_locked', invoice_id: first.invoice_id, invoice_number: first.invoice_number, changes: ctx.changes }, { number: first.invoice_number ?? '' });
  }
  // A cancelled procedure with a line on an issued invoice - credited in full by a return - is not revived: the invoice has it, and corrected work is a new procedure (rule 44 (c)).
  if (ctx.changes.includes('revive')) {
    const issued = (await rrepo.findLinesOfProcedure(ctx.tx, ctx.actor.organization_id, ctx.procedure)).find((l) => BILLED_STATUSES.includes(l.invoice_status));
    if (issued) throw new AppError(409, 'procedure.credited_no_revive', { code: 'credited_no_revive', invoice_id: issued.invoice_id, invoice_number: issued.invoice_number }, { number: issued.invoice_number ?? '' });
  }
};

export const reconcileProcedureRemoval = async ({ tx, actor, procedure }: GuardProcedureChangeContext) => {
  const lines = await rrepo.lockLinesOfProcedure(tx, actor.organization_id, procedure, true);
  const issued = lines.find((line) => line.invoice_number || BILLED_STATUSES.includes(line.invoice_status));
  if (issued) {
    throw new AppError(409, 'procedure.billed_locked', {
      code: 'billed_locked', invoice_id: issued.invoice_id, invoice_number: issued.invoice_number, changes: ['remove'],
    }, { number: issued.invoice_number ?? '' });
  }
  const drafts = new Map<string, string[]>();
  for (const line of lines) {
    if (line.invoice_status !== 'draft' || line.procedure_id !== procedure.id) continue;
    const items = drafts.get(line.invoice_id) ?? [];
    items.push(line.item_id);
    drafts.set(line.invoice_id, items);
  }
  for (const [id, items] of drafts) await invoiceService.removeDraftProcedureLines(tx, id, items);
};

// ---- presentation --------------------------------------------------------------------------------------------------------

type UserName = { id: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
const nameOf = (u: UserName) =>
  u ? { id: u.id, name: `${u.first_name} ${u.last_name}`, name_ar: u.first_name_ar && u.last_name_ar ? `${u.first_name_ar} ${u.last_name_ar}` : null } : null;

export const present = (row: rrepo.RequestRow) => ({
  id: row.id,
  status: row.status,
  kind: row.kind,
  reason: row.reason,
  patient_amount: row.patient_amount === null ? null : invoiceService.moneyString(row.patient_amount),
  insurer_amount: row.insurer_amount === null ? null : invoiceService.moneyString(row.insurer_amount),
  created_at: row.created_at,
  expires_at: row.expires_at,
  decided_at: row.decided_at,
  decision_reason: row.decision_reason,
  invoice: {
    id: row.invoice.id,
    invoice_number: row.invoice.invoice_number,
    patient: {
      id: row.invoice.patient.id,
      patient_number: row.invoice.patient.patient_number,
      name: `${row.invoice.patient.first_name} ${row.invoice.patient.last_name}`,
      name_ar: row.invoice.patient.first_name_ar && row.invoice.patient.last_name_ar ? `${row.invoice.patient.first_name_ar} ${row.invoice.patient.last_name_ar}` : null,
    },
  },
  line: { id: row.invoice_item.id, description: row.invoice_item.description },
  procedure: { id: row.procedure.id, name: row.procedure.name, status: row.procedure.status, tooth_number: row.procedure.tooth_number, encounter_id: row.procedure.encounter_id },
  requested_by: nameOf(row.requester),
  decided_by: nameOf(row.decider),
  credit_note: row.credit_note ? { id: row.credit_note.id, credit_number: row.credit_note.credit_number } : null,
  care_financial_request: row.care_financial_request ? {
    id: row.care_financial_request.id, status: row.care_financial_request.status,
    payload: row.care_financial_request.payload, expires_at: row.care_financial_request.expires_at,
  } : null,
});

// ---- audit and bell ------------------------------------------------------------------------------------------------------

type Event = 'requested' | 'approved' | 'declined' | 'withdrawn' | 'expired' | 'invalidated';

const recordEvent = (row: rrepo.RequestRow, event: Event, actor: Actor, meta: Meta, extra: Record<string, unknown> = {}) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: row.invoice.branch_id,
    user_id: actor.id,
    action: event === 'requested' ? 'create' : 'update',
    entity_type: 'procedure_return_request',
    entity_id: row.id,
    description: `procedure_return.${event}:${row.invoice.invoice_number ?? row.invoice.id}`,
    changes: { status: { before: event === 'requested' ? null : 'requested', after: event === 'requested' ? 'requested' : event }, procedure_id: { before: null, after: row.procedure_id }, ...extra } as never,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

const NOTICE_KEYS = {
  requested: { title_key: 'notification.procedure_return_requested.title', body_key: 'notification.procedure_return_requested.body' },
  approved: { title_key: 'notification.procedure_return_approved.title', body_key: 'notification.procedure_return_approved.body' },
  declined: { title_key: 'notification.procedure_return_declined.title', body_key: 'notification.procedure_return_declined.body' },
} as const;

/** Tells the right people in their own language (a failed bell never fails the transition). */
const notify = async (row: rrepo.RequestRow, kind: keyof typeof NOTICE_KEYS, to: readonly string[], by: { name: string; name_ar: string | null }) => {
  try {
    if (to.length === 0) return;
    const patient = { name: `${row.invoice.patient.first_name} ${row.invoice.patient.last_name}`, name_ar: row.invoice.patient.first_name_ar && row.invoice.patient.last_name_ar ? `${row.invoice.patient.first_name_ar} ${row.invoice.patient.last_name_ar}` : null };
    await notificationService.createForUsers(to, {
      organization_id: row.organization_id,
      type: 'alert',
      ...NOTICE_KEYS[kind],
      params: { patient, user: by, service: row.procedure.name, number: row.invoice.invoice_number ?? '' },
      action_url: kind === 'requested' ? '/billing/returns' : `/encounters/${row.procedure.encounter_id}`,
      event_key: `procedure-return:${row.id}:${kind}`,
    });
  } catch {
    /* the bell is a convenience */
  }
};

const byOf = (row: rrepo.RequestRow, who: 'requester' | 'decider') => nameOf(who === 'requester' ? row.requester : row.decider) ?? { id: '', name: '', name_ar: null };

// ---- the request ---------------------------------------------------------------------------------------------------------

export interface RequestInput {
  reason: string;
  kind: 'whole' | 'part';
  patient_amount?: string | number | null;
  insurer_amount?: string | number | null;
}

/** `POST /procedures/:procedureId/return-requests` (Invoices Request return). */
export const requestReturn = async (procedureId: string, input: RequestInput, actor: Actor, scope: RequestScope, meta: Meta) => {
  const procedure = await rrepo.findProcedure(procedureId, actor.organization_id);
  if (!procedure || !branchService.worksIn(procedure.encounter.branch_id)) throw notFound('errors.procedure_not_found');
  if (scope === 'own' && procedure.encounter.provider_id !== actor.id) throw forbidden();

  const created = await repo.transaction(async (tx) => {
    let expectedEpisodeRevision: number | null = null;
    let expectedEpisodeId: string | null = null;
    if (CARE_EPISODE_POLICY_MODE === 'strict') {
      const episodeId = await lockCareEpisodeForEncounter(tx, procedure.encounter.id);
      if (!episodeId) throw conflict('errors.care_episode_assignment_required');
      expectedEpisodeId = episodeId;
      await assertEncounterProviderResponsible(procedure.encounter.id, { id: actor.id, organization_id: actor.organization_id }, tx);
      const currentGrants = await permissionService.effectivePermissions(actor.id) ?? [];
      if (!currentGrants.some((grant) => grant.resource === 'invoices' && grant.action === 'request_return') ||
          !currentGrants.some((grant) => grant.resource === 'encounters' && grant.action === 'update') ||
          !currentGrants.some((grant) => grant.resource === 'care_episodes' && grant.action === 'financial_request')) {
        throw forbidden();
      }
      const episodes = await tx.$queryRaw<{ revision: number }[]>`SELECT revision FROM care_episodes WHERE id = ${episodeId}::uuid`;
      expectedEpisodeRevision = episodes[0]?.revision ?? null;
      if (expectedEpisodeRevision === null) throw conflict('errors.care_episode_assignment_required');
    }
    const line = (await billedLinesOf(tx, actor.organization_id, procedure))[0];
    if (!line) throw conflict('billing.return_nothing_billed');
    if (await rrepo.findOpenOfProcedure(tx, procedure.id)) throw conflict('billing.return_already_open');
    let patient: number | null = null;
    let insurer: number | null = null;
    if (input.kind === 'part') {
      patient = input.patient_amount ? toUnits(input.patient_amount) : 0;
      insurer = input.insurer_amount ? toUnits(input.insurer_amount) : 0;
      if (patient <= 0 && insurer <= 0) throw fieldError('patient_amount', 'validation.required');
      if (patient > line.figures.remainingPatient) throw fieldError('patient_amount', 'billing.credit_exceeds_line');
      if (insurer > line.figures.remainingInsurer) throw fieldError('insurer_amount', 'billing.credit_exceeds_line');
    }
    const request = await rrepo.createRequest(tx, {
      organization_id: actor.organization_id,
      invoice_id: line.invoice_id,
      invoice_item_id: line.item_id,
      procedure_id: procedure.id,
      kind: input.kind,
      patient_amount: patient === null || patient <= 0 ? null : fromUnits(patient),
      insurer_amount: insurer === null || insurer <= 0 ? null : fromUnits(insurer),
      reason: input.reason,
      requested_by: actor.id,
      expected_episode_revision: expectedEpisodeRevision,
    });
    if (expectedEpisodeId && expectedEpisodeRevision !== null) {
      const grants = await permissionService.effectivePermissions(actor.id) ?? [];
      const financial = await financialRequests.create(tx, {
        organization_id: actor.organization_id,
        branch_id: procedure.encounter.branch_id,
        episode_id: expectedEpisodeId,
        invoice_id: line.invoice_id,
        request_type: 'procedure_return',
        payload: {
          legacy_request_id: request.id, procedure_id: procedure.id, invoice_id: line.invoice_id,
          invoice_item_id: line.item_id, kind: input.kind,
          patient_amount: request.patient_amount?.toString() ?? null,
          insurer_amount: request.insurer_amount?.toString() ?? null, reason: input.reason,
          disposition: { kind: 'retain' },
        },
        requester_id: actor.id,
        requester_grants: grants as unknown as import('@prisma/client').Prisma.InputJsonValue,
        expected_episode_revision: expectedEpisodeRevision,
        idempotency_key: `procedure-return:${request.id}`,
        reason: input.reason,
      });
      await tx.procedureReturnRequest.update({ where: { id: request.id }, data: {
        care_financial_request_id: financial.id, expires_at: financial.expires_at,
      } });
      return (await rrepo.findRequest(request.id, actor.organization_id, tx))!;
    }
    return request;
  });
  await recordEvent(created, 'requested', actor, meta, { kind: { before: null, after: created.kind }, reason: { before: null, after: created.reason } });
  // "In the branch" (rule 44 (f)): the approvers who work in the invoice's branch - assigned to it, or with access to every branch.
  const members = new Set(await branchService.branchMemberIds(created.invoice.branch_id));
  const everywhere = new Set((await permissionService.holdersOf(actor.organization_id, 'branches', 'access_all')).map((h) => h.id));
  const approvers = (await permissionService.holdersOf(actor.organization_id, 'invoices', 'update')).map((h) => h.id).filter((id) => id !== actor.id && (members.has(id) || everywhere.has(id)));
  await notify(created, 'requested', approvers, byOf(created, 'requester'));
  return present(created);
};

// ---- reads ---------------------------------------------------------------------------------------------------------------

export interface ListQuery {
  status?: 'requested' | 'approved' | 'declined' | 'withdrawn' | 'expired' | 'invalidated';
  procedure_id?: string;
  skip?: number;
  take?: number;
  with_total?: boolean;
}

/** 065: the approver’s branches scope the query before pagination and counting. */
export const list = async (q: ListQuery, actor: Actor, can: { approve: boolean }) => {
  await rrepo.expireRequests(actor.organization_id);
  await repo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const branches = branchService.allowedBranchIds();
  const filters = {
    organization_id: actor.organization_id,
    status: q.status ?? (can.approve ? 'requested' : undefined),
    procedure_id: q.procedure_id,
    ...(can.approve ? {} : { requested_by: actor.id }),
    branch_ids: branches ? [...branches] : undefined,
    skip: q.skip ?? 0,
    take: Math.min(q.take ?? 50, 200),
  };
  if (!q.with_total) return (await rrepo.findRequests(filters)).map(present);
  const result = await rrepo.findRequestsWithTotal(filters);
  return { items: result.items.map(present), total: result.total };
};

/** The open request of each of these procedures, for a visit's service rows (the visit billing answer). */
export const openRequestsOf = async (organization_id: string, procedure_ids: string[]) => {
  const rows = await rrepo.findOpenRequestsOfProcedures(organization_id, procedure_ids);
  return new Map(rows.map((r) => [r.procedure_id, present(r)]));
};

// ---- the visit's service rows --------------------------------------------------------------------------------------------

/**
 * `GET /encounters/:encounterId/billing` with, on each procedure's row, whether the procedure is billed (locked) and the open return request on it: `locked`,
 * `locked_invoice` ({ id, invoice_number } of the invoice that holds it) and `return_request`. Billing's own answer stays where it is; this adds what rule 44 needs.
 */
export const visitBillingWithReturns = async (encounterId: string, actor: Actor, scope: invoiceService.Scope) => {
  const base = await invoiceService.visitBilling(encounterId, actor, scope);
  const procedures = await rrepo.findProceduresOfEncounter(encounterId, actor.organization_id);
  const requests = await openRequestsOf(actor.organization_id, procedures.map((p) => p.id));
  const billed = await repo.transaction(async (tx) => {
    const found = new Map<string, { id: string; invoice_number: string | null }>();
    for (const p of procedures) {
      const first = (await billedLinesOf(tx, actor.organization_id, p, false))[0];
      if (first) found.set(p.id, { id: first.invoice_id, invoice_number: first.invoice_number });
    }
    return found;
  });
  const rows = Object.fromEntries(
    Object.entries(base.rows).map(([id, row]) => [id, { ...row, locked: billed.has(id), locked_invoice: billed.get(id) ?? null, return_request: requests.get(id) ?? null }])
  );
  return { ...base, rows };
};

// ---- decisions -----------------------------------------------------------------------------------------------------------

const loadOpen = async (id: string, actor: Actor): Promise<rrepo.RequestRow> => {
  const row = await rrepo.findRequest(id, actor.organization_id);
  if (!row || !branchService.worksIn(row.invoice.branch_id)) throw notFound('billing.return_not_found');
  if (row.status !== 'requested') throw conflict('billing.return_not_open');
  return row;
};

export interface ApproveInput {
  patient_amount?: string | number | null;
  insurer_amount?: string | number | null;
  note?: string | null;
  disposition?: settlement.Disposition;
}

/**
 * `POST /return-requests/:id/approve` (Invoices Update): one transaction - the certificate gate and the credit note (rule 20), the request set to `approved` and, for the whole
 * line, the procedure cancelled. A whole-line request approved with stated amounts, or a part request, issues a part note and leaves the procedure billed.
 */
export const approve = async (id: string, input: ApproveInput, actor: Actor, meta: Meta, key?: string) => {
  await rrepo.expireRequests(actor.organization_id);
  await repo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  if (CARE_EPISODE_POLICY_MODE === 'strict' && input.disposition !== undefined) throw conflict('billing.return_payload_immutable');
  const options = input.disposition ? settlement.normalizeDisposition(input.disposition) : null;
  if (options && !key) throw new AppError(422, 'validation.required');
  if (options) await settlement.requireGrants(actor, settlement.movementGrants(options));
  const request = options ? await rrepo.findRequest(id, actor.organization_id) : await loadOpen(id, actor);
  if (!request || !branchService.worksIn(request.invoice.branch_id)) throw notFound('billing.return_not_found');
  if (CARE_EPISODE_POLICY_MODE === 'strict') {
    if (request.requested_by === actor.id) throw forbidden('billing.return_independent_approval');
    if (request.expected_episode_revision === null) throw conflict('billing.return_not_open');
    const requesterGrants = (await permissionService.effectivePermissions(request.requested_by)) ?? [];
    if (!requesterGrants.some((grant) => grant.resource === 'invoices' && grant.action === 'request_return') ||
        !requesterGrants.some((grant) => grant.resource === 'encounters' && grant.action === 'update') ||
        !requesterGrants.some((grant) => grant.resource === 'care_episodes' && grant.action === 'financial_request')) {
      throw conflict('billing.return_not_open');
    }
    if (request.kind === 'whole' && (input.patient_amount != null || input.insurer_amount != null)) throw conflict('billing.return_payload_immutable');
    if (request.kind === 'part' && (
      (input.patient_amount != null && toUnits(input.patient_amount) !== toUnits(request.patient_amount?.toString() ?? 0)) ||
      (input.insurer_amount != null && toUnits(input.insurer_amount) !== toUnits(request.insurer_amount?.toString() ?? 0))
    )) throw conflict('billing.return_payload_immutable');
  }
  const stated = Boolean(input.patient_amount) || Boolean(input.insurer_amount);
  const wholeLine = request.kind === 'whole' && !stated;
  let patientAmount: string | number | null = null;
  let insurerAmount: string | number | null = null;
  if (!wholeLine) {
    // never more than was asked; the approver may approve a part of a whole-line request or less of a part request
    patientAmount = stated ? (input.patient_amount ?? null) : request.patient_amount ? request.patient_amount.toString() : null;
    insurerAmount = stated ? (input.insurer_amount ?? null) : request.insurer_amount ? request.insurer_amount.toString() : null;
    if (request.kind === 'part') {
      if (patientAmount && toUnits(patientAmount) > toUnits(request.patient_amount?.toString() ?? 0)) throw fieldError('patient_amount', 'billing.return_exceeds_request');
      if (insurerAmount && toUnits(insurerAmount) > toUnits(request.insurer_amount?.toString() ?? 0)) throw fieldError('insurer_amount', 'billing.return_exceeds_request');
    }
  }
  const today = await invoiceService.organizationToday(actor.organization_id);
  // the procedure's checks and derivations run before the transaction opens, exactly as for a cancel through its own save; nothing is written yet
  const cancelling = wholeLine && request.procedure.status !== 'cancelled';
  const prepared = cancelling ? await encounterService.prepareProcedureCancel(request.procedure_id, actor) : null;
  const hash = settlement.fingerprint({ id, patientAmount, insurerAmount, note: input.note ?? null, options });

  const done = await repo.transaction(async (tx) => {
    if (CARE_EPISODE_POLICY_MODE === 'strict') {
      const episodeId = await lockCareEpisodeForEncounter(tx, request.procedure.encounter_id);
      if (!episodeId) throw conflict('billing.return_not_open');
      const episodes = await tx.$queryRaw<{ revision: number; responsible_provider_id: string; responsible_receptionist_id: string | null; status: string }[]>`
        SELECT revision, responsible_provider_id, responsible_receptionist_id, status::text AS status
        FROM care_episodes WHERE id = ${episodeId}::uuid`;
      const episode = episodes[0];
      if (!episode || episode.revision !== request.expected_episode_revision || episode.responsible_provider_id !== request.requested_by || episode.status === 'closed') {
        throw conflict('billing.return_not_open');
      }
      await assertEpisodeFinanceApproverIndependent(episode, actor, tx, request.invoice.branch_id, [['invoices', 'update'], ['care_episodes', 'financial_decide']]);
      if (!request.care_financial_request_id) throw conflict('billing.return_not_open');
      await financialRequests.expirePending(tx, actor.organization_id, request.care_financial_request_id);
      const financial = await tx.careFinancialRequest.findFirst({ where: { id: request.care_financial_request_id, organization_id: actor.organization_id } });
      const payload = financial?.payload;
      const requesterActive = await lockActiveEpisodeMember(tx, actor.organization_id, request.requested_by);
      const requester = requesterActive ? await tx.user.findFirst({
        where: { id: request.requested_by, organization_id: actor.organization_id, status: 'active' }, select: { id: true },
      }) : null;
      await lockUserPermissionRoles(tx, actor.organization_id, request.requested_by);
      const requesterGrants = requester ? (await permissionService.effectivePermissions(requester.id)) ?? [] : [];
      const savedRequesterGrants = Array.isArray(financial?.requester_grants)
        ? financial.requester_grants as Array<{ resource: string; action: string }>
        : [];
      const requiredRequesterGrants = [
        { resource: 'invoices', action: 'request_return' },
        { resource: 'encounters', action: 'update' },
        { resource: 'care_episodes', action: 'financial_request' },
      ];
      const requesterStillAuthorized = requiredRequesterGrants.every(({ resource, action }) =>
        savedRequesterGrants.some((grant) => grant.resource === resource && grant.action === action) &&
        requesterGrants.some((grant) => grant.resource === resource && grant.action === action));
      if (!requester || !requesterStillAuthorized || !(await identityRepository.hasActiveIdentity(requester.id, actor.organization_id))) {
        throw conflict('billing.return_not_open');
      }
      if (!financial || financial.request_type !== 'procedure_return' || financial.episode_id !== episodeId ||
          financial.expected_episode_revision !== request.expected_episode_revision || financial.requester_id !== request.requested_by ||
          financial.invoice_id !== request.invoice_id || financial.payload_hash !== financialRequests.payloadHash(payload) ||
          !payload || typeof payload !== 'object' || Array.isArray(payload) || payload.legacy_request_id !== request.id ||
          payload.procedure_id !== request.procedure_id || payload.invoice_item_id !== request.invoice_item_id ||
          payload.kind !== request.kind || payload.reason !== request.reason ||
          financialRequests.payloadHash(payload.disposition) !== financialRequests.payloadHash({ kind: 'retain' }) ||
          payload.patient_amount !== (request.patient_amount?.toString() ?? null) ||
          payload.insurer_amount !== (request.insurer_amount?.toString() ?? null)) {
        throw conflict('billing.return_not_open');
      }
      if (financial.status !== 'pending' || !(await financialRequests.approveForExecution(tx, actor.organization_id, financial.id, actor.id, input.note ?? null))) {
        throw conflict('billing.return_not_open');
      }
    }
    if (key && options) await settlement.lockConfirmation(tx, actor, key);
    const invoices = options ? await settlement.lockInvoices(tx, request.invoice_id, options, actor) : null;
    if (key && options) {
      const replay = await settlement.replayOf(tx, actor, key, hash);
      if (replay) return { replay };
    }
    const line = (await billedLinesOf(tx, actor.organization_id,
      { id: request.procedure_id, planned_procedure_id: request.procedure.planned_procedure_id }, !invoices))
      .find((l) => l.item_id === request.invoice_item_id && l.invoice_id === request.invoice_id);
    const locked = await rrepo.lockRequest(tx, id, actor.organization_id);
    if (!locked[0] || locked[0].status !== 'requested') throw conflict('billing.return_not_open');
    if (!line) throw conflict('billing.return_nothing_billed');
    const noteInput: credit.CreditNoteInput = wholeLine
      ? { reason: request.reason, procedure_id: request.procedure_id, invoice_item_id: line.item_id, whole_line: true, except_request_id: request.id }
      : { reason: request.reason, invoice_item_id: line.item_id, whole_line: false, patient_amount: patientAmount, insurer_amount: insurerAmount, except_request_id: request.id };
    const entry = options && key ? await settlementRepo.createSettlement(tx, {
      organization_id: actor.organization_id, invoice_id: line.invoice_id, branch_id: request.invoice.branch_id,
      actor_id: actor.id, idempotency_key: key, request_hash: hash, disposition: options,
      source: 'procedure_return', reason: request.reason, return_request_id: request.id,
    }) : null;
    const credited = await credit.writeCreditNoteIn(tx, line.invoice_id, { ...noteInput, settlement_id: entry?.id }, actor, today);
    const movement = entry && invoices && options ? await settlement.useCredit(tx, invoices, entry, options, actor, today) : null;
    const decided = await rrepo.decideRequest(tx, id, { status: 'approved', decided_by: actor.id, decided_at: new Date(), decision_reason: input.note ?? null, credit_note_id: credited.created.id });
    if (!decided) throw conflict('billing.return_not_open');
    if (CARE_EPISODE_POLICY_MODE === 'strict' && request.care_financial_request_id &&
        !(await financialRequests.markExecuted(tx, actor.organization_id, request.care_financial_request_id, credited.created.id))) {
      throw conflict('billing.return_not_open');
    }
    const cancelled = prepared ? await encounterService.cancelPreparedWithin(tx, prepared) : null;
    const updated = await rrepo.findRequest(id, actor.organization_id, tx);
    if (!updated) throw conflict('billing.return_not_open');
    const after = await repo.findPlain(tx, line.invoice_id);
    const result = {
      request: present(updated),
      credit_note: credit.creditResultData(line.invoice_id, { ...credited, after }),
      ...(movement ? { settlement: movement } : {}),
    };
    if (entry && movement) {
      // Prisma JSON stores wire dates; the normal response also serializes these Date values to ISO strings.
      await settlementRepo.finishSettlement(tx, actor.organization_id, entry.id, {
        ...result, request: { ...result.request, created_at: result.request.created_at.toISOString(),
          decided_at: result.request.decided_at?.toISOString() ?? null },
        credit_note: { ...result.credit_note, created_at: result.credit_note.created_at.toISOString(), einvoice_phase1: null },
      }, invoiceService.moneyString(credited.created.patient_amount));
    }
    await credit.issueCreditNoteIn(tx, credited, actor);
    return { credited, cancelled, updated, result, invoices, entry };
  });

  if ('replay' in done) return done.replay;
  // after the commit: the chart and plan-item reactions of the cancel (best-effort, as for any cancel), the dashboard cache, the audit entry and the bell
  if (prepared && done.cancelled) await encounterService.finishPreparedCancel(prepared, done.cancelled);
  if (done.invoices && done.entry) await settlement.finishConfirmation(done.invoices, actor, done.entry.id, meta);
  else await credit.presentCreditResult(actor.organization_id, request.invoice_id, done.credited);
  const after = done.updated;
  await recordEvent(after, 'approved', actor, meta, {
    credit_note: { before: null, after: done.credited.created.credit_number },
    whole_line: { before: null, after: wholeLine },
    ...(input.note ? { note: { before: null, after: input.note } } : {}),
  });
  await notify(after, 'approved', [after.requested_by], byOf(after, 'decider'));
  return done.result;
};

/** `POST /return-requests/:id/decline` (Invoices Update): with a reason; nothing else changes. */
export const decline = async (id: string, input: { reason: string }, actor: Actor, meta: Meta) => {
  await rrepo.expireRequests(actor.organization_id);
  await repo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const request = await loadOpen(id, actor);
  const decided = await repo.transaction(async (tx) => {
    if (CARE_EPISODE_POLICY_MODE === 'strict' && request.care_financial_request_id) {
      const episodeId = await lockCareEpisodeForEncounter(tx, request.procedure.encounter_id);
      if (!episodeId) throw conflict('billing.return_not_open');
      const episodes = await tx.$queryRaw<{ revision: number; responsible_provider_id: string; responsible_receptionist_id: string | null; status: string }[]>`
        SELECT revision, responsible_provider_id, responsible_receptionist_id, status::text AS status
        FROM care_episodes WHERE id = ${episodeId}::uuid`;
      const episode = episodes[0];
      if (!episode || episode.revision !== request.expected_episode_revision || episode.responsible_provider_id !== request.requested_by || episode.status === 'closed') {
        throw conflict('billing.return_not_open');
      }
      await assertEpisodeFinanceApproverIndependent(episode, actor, tx, request.invoice.branch_id, [['invoices', 'update'], ['care_episodes', 'financial_decide']]);
    }
    if (request.care_financial_request_id) {
      const closed = await financialRequests.closePending(tx, actor.organization_id, request.care_financial_request_id, 'rejected', actor.id, input.reason);
      if (!closed.count) throw conflict('billing.return_not_open');
    }
    const locked = await rrepo.lockRequest(tx, id, actor.organization_id);
    if (!locked[0] || locked[0].status !== 'requested') throw conflict('billing.return_not_open');
    return rrepo.decideRequest(tx, id, { status: 'declined', decided_by: actor.id, decided_at: new Date(), decision_reason: input.reason });
  });
  if (!decided) throw conflict('billing.return_not_open');
  const after = (await rrepo.findRequest(id, actor.organization_id)) as rrepo.RequestRow;
  await recordEvent(after, 'declined', actor, meta, { decision_reason: { before: null, after: input.reason } });
  await notify(after, 'declined', [after.requested_by], byOf(after, 'decider'));
  return present(after);
};

/** `POST /return-requests/:id/withdraw` (Invoices Request return): the requester, or an Owner. */
export const withdraw = async (id: string, actor: Actor, meta: Meta) => {
  await rrepo.expireRequests(actor.organization_id);
  await repo.transaction((tx) => financialRequests.expireAll(tx, actor.organization_id));
  const request = await loadOpen(id, actor);
  if (request.requested_by !== actor.id && (request.care_financial_request_id || CARE_EPISODE_POLICY_MODE === 'strict' || !(await permissionService.rolesOfUser(actor.id)).includes('owner'))) throw forbidden();
  const decided = await repo.transaction(async (tx) => {
    if (request.care_financial_request_id) {
      const episodeId = await lockCareEpisodeForEncounter(tx, request.procedure.encounter_id);
      if (!episodeId) throw conflict('billing.return_not_open');
      const episode = await tx.careEpisode.findFirst({ where: {
        id: episodeId, organization_id: actor.organization_id, branch_id: request.invoice.branch_id,
        responsible_provider_id: actor.id, revision: request.expected_episode_revision ?? -1, status: { not: 'closed' },
      } });
      if (!episode) throw conflict('billing.return_not_open');
      await assertFinancialActorGrants(tx, actor, request.invoice.branch_id, [
        ['invoices', 'request_return'], ['encounters', 'update'], ['care_episodes', 'financial_request'],
      ]);
      const closed = await financialRequests.closePending(tx, actor.organization_id, request.care_financial_request_id, 'withdrawn', actor.id);
      if (!closed.count) throw conflict('billing.return_not_open');
    }
    const locked = await rrepo.lockRequest(tx, id, actor.organization_id);
    if (!locked[0] || locked[0].status !== 'requested') throw conflict('billing.return_not_open');
    return rrepo.decideRequest(tx, id, { status: 'withdrawn', decided_by: actor.id, decided_at: new Date() });
  });
  if (!decided) throw conflict('billing.return_not_open');
  const after = (await rrepo.findRequest(id, actor.organization_id)) as rrepo.RequestRow;
  await recordEvent(after, 'withdrawn', actor, meta);
  return present(after);
};

