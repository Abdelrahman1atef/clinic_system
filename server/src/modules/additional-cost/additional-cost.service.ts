/**
 * 058 (MVP v1.58 §11 rules 23-26, §20): the additional-cost workflow - request (doctor, with the medical reason), consent (recorded by
 * the doctor, the front desk or the Owner; names the recorder and the consenter apart), financial decision (Owner / Accountant, or a
 * role granted `additional_costs:approve`), withdrawal and expiry. Every transition is a compare-and-set (a stale state is 409), runs in
 * its own transaction with the approval's billing effect, and is self-audited with the actor (AU-001). The three events stay separate:
 * the recorder of a consent is never the consenter.
 */
import { conflict, forbidden, notFound, validationError } from '../../shared/errors';
import { amount, toUnits, fromUnits } from '../../shared/currency-context';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import * as auditService from '../audit/audit.service';
import * as branchService from '../branch/branch.service';
import * as notificationService from '../notification/notification.service';
import * as permissionService from '../permission/permission.service';
import { invalidatePatient } from '../patient/patient.service';
import { recompute } from '../treatment-plan/treatment-plan.repository';
import * as repo from './additional-cost.repository';
import { applyApproval } from './additional-cost.effect';
import { lockCareEpisodeByParent } from '../care-episode/care-episode.lock';
import {
  ENTITY_TYPE, EXPIRY_DAYS, OPEN_PLAN_STATUSES, PENDING_STATUSES, approvalsUrl, noticeKey, planUrl, NOTICE_KEYS,
  type AdditionalCostStatus, type NoticeKind,
} from './additional-cost.constants';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}
export type Scope = 'own' | 'all';
export interface Meta {
  ip_address?: string | null;
  user_agent?: string | null;
}

const DAY_MS = 86_400_000;

const nameOf = (u: { id: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null) =>
  u ? { id: u.id, name: `${u.first_name} ${u.last_name}`, name_ar: u.first_name_ar && u.last_name_ar ? `${u.first_name_ar} ${u.last_name_ar}` : null } : null;

/** The shape every read and answer carries: the three events side by side, each with who and when. */
export const present = (row: repo.RequestRow) => ({
  id: row.id,
  treatment_plan_id: row.treatment_plan_id,
  encounter_id: row.encounter_id,
  kind: row.kind,
  service: row.service,
  tooth_number: row.tooth_number,
  description: row.description,
  clinical_reason: row.clinical_reason,
  proposed_amount: amount(row.proposed_amount),
  currency: row.currency,
  status: row.status,
  requested_by: nameOf(row.requester),
  requested_at: row.requested_at,
  expires_at: row.expires_at,
  consent: row.consent_outcome
    ? {
        outcome: row.consent_outcome,
        given_by: row.consent_given_by,
        giver_name: row.consent_giver_name,
        method: row.consent_method,
        document: row.consent_document,
        recorded_by: nameOf(row.consent_recorder),
        recorded_at: row.consent_recorded_at,
      }
    : null,
  financial: row.financial_decision
    ? { decision: row.financial_decision, note: row.financial_note, decided_by: nameOf(row.decider), decided_at: row.decided_at }
    : null,
  withdrawn: row.withdrawn_at ? { by: nameOf(row.withdrawer), at: row.withdrawn_at } : null,
  planned_procedure_id: row.planned_procedure_id,
  plan_agreement_id: row.plan_agreement_id,
  plan: {
    id: row.treatment_plan.id,
    plan_number: row.treatment_plan.plan_number,
    title: row.treatment_plan.title,
    status: row.treatment_plan.status,
    patient: { id: row.treatment_plan.patient.id, name: `${row.treatment_plan.patient.first_name} ${row.treatment_plan.patient.last_name}`, name_ar: row.treatment_plan.patient.first_name_ar && row.treatment_plan.patient.last_name_ar ? `${row.treatment_plan.patient.first_name_ar} ${row.treatment_plan.patient.last_name_ar}` : null, patient_number: row.treatment_plan.patient.patient_number },
  },
});

const stale = () => conflict('additional_cost.stale_state');

const episodeForWrite = async (tx: repo.Tx, encounterId: string | null, organizationId: string) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict' || !encounterId) return null;
  const id = await lockCareEpisodeByParent(tx, { type: 'encounter', id: encounterId }, organizationId);
  if (!id) throw conflict('errors.care_episode_assignment_required');
  const episode = await tx.careEpisode.findUnique({ where: { id } });
  if (!episode || episode.status === 'closed') throw conflict('errors.care_episode_closed');
  return episode;
};

const assertTeamMember = (episode: NonNullable<Awaited<ReturnType<typeof episodeForWrite>>>, actorId: string) => {
  if (episode.responsible_provider_id !== actorId && episode.responsible_receptionist_id !== actorId) {
    throw forbidden('errors.care_episode_not_responsible');
  }
};

const audit = (actor: { id: string | null; organization_id: string; branch_id?: string | null }, meta: Meta, id: string, action: 'create' | 'update', description: string, changes?: Record<string, unknown>) =>
  void auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id ?? null,
    user_id: actor.id,
    action,
    entity_type: ENTITY_TYPE,
    entity_id: id,
    description,
    changes: changes as never,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/** A request in the actor's organisation and branches, or 404; `own` scope (the doctor) is the plan's provider only (403 otherwise). */
const loadFor = async (id: string, actor: Actor, scope: Scope, tx?: repo.Tx): Promise<repo.RequestRow> => {
  const row = await repo.findById(id, tx);
  if (!row || row.organization_id !== actor.organization_id || !branchService.worksIn(row.treatment_plan.branch_id)) throw notFound('additional_cost.not_found');
  if (scope === 'own' && row.treatment_plan.provider_id !== actor.id) throw forbidden();
  return row;
};

/** Tells the right people in their own language (a failed bell never fails the transition). */
const notify = async (row: repo.RequestRow, kind: NoticeKind, to: readonly string[]) => {
  try {
    if (to.length === 0) return;
    const patient = { name: `${row.treatment_plan.patient.first_name} ${row.treatment_plan.patient.last_name}`, name_ar: row.treatment_plan.patient.first_name_ar && row.treatment_plan.patient.last_name_ar ? `${row.treatment_plan.patient.first_name_ar} ${row.treatment_plan.patient.last_name_ar}` : null };
    const doctor = nameOf(row.requester)!;
    await notificationService.createForUsers(to, {
      organization_id: row.organization_id,
      type: 'alert',
      ...NOTICE_KEYS[kind],
      params: { patient, user: { name: doctor.name, name_ar: doctor.name_ar }, amount: amount(row.proposed_amount), currency: row.currency },
      action_url: kind === 'consent_agreed' ? approvalsUrl() : planUrl(row.treatment_plan_id),
      event_key: noticeKey(row.id, kind),
    });
  } catch {
    /* the bell is a convenience */
  }
};

// ---- reads --------------------------------------------------------------------------------------------------------------

/** `GET /treatment-plans/:id/additional-costs` (Additional Costs Read). */
export const listForPlan = async (plan_id: string, actor: Actor) => {
  const plan = await repo.findPlan(plan_id, actor.organization_id);
  if (!plan || !branchService.worksIn(plan.branch_id)) throw notFound('errors.treatment_plan_not_found');
  return (await repo.findByPlan(plan_id)).map(present);
};

/** `GET /additional-costs?status=&patient_id=`: the queue - by default what waits (consent for the desk, approval for finance), oldest first. */
export const queue = async (q: { status?: AdditionalCostStatus; patient_id?: string; skip?: number; take?: number }, actor: Actor, can: { consent: boolean; approve: boolean; own: boolean }) => {
  const skip = q.skip ?? 0;
  const take = q.take ?? 50;
  const statuses: AdditionalCostStatus[] = q.status
    ? [q.status]
    : [...(can.consent ? (['pending_patient_consent'] as const) : []), ...(can.approve ? (['pending_financial_approval'] as const) : [])];
  // A doctor holds the consent right on their own plans only - their queue is those plans' requests.
  const filters: repo.QueueFilters = { branch_ids: branchService.allowedBranchIds(), statuses, ...(q.patient_id ? { patient_id: q.patient_id } : {}), ...(can.own && !can.approve ? { provider_id: actor.id } : {}) };
  const [rows, total] = await Promise.all([repo.findQueue(filters, skip, take), repo.countQueue(filters)]);
  return { items: rows.map(present), total, skip, take };
};

// ---- the doctor asks ----------------------------------------------------------------------------------------------

export interface RequestInput {
  kind: 'extra_session' | 'extra_procedure' | 'other';
  service_id?: string | null;
  encounter_id?: string | null;
  tooth_number?: number | null;
  description?: string | null;
  clinical_reason: string;
  proposed_amount: number | string;
}

/** `POST /treatment-plans/:id/additional-costs`: only an accepted or in-progress plan, and a doctor only on their own plans. */
export const requestCost = async (plan_id: string, input: RequestInput, actor: Actor, scope: Scope, meta: Meta = {}) => {
  const plan = await repo.findPlan(plan_id, actor.organization_id);
  if (!plan || !branchService.worksIn(plan.branch_id)) throw notFound('errors.treatment_plan_not_found');
  if (scope === 'own' && plan.provider_id !== actor.id) throw forbidden();
  if (!(OPEN_PLAN_STATUSES as readonly string[]).includes(plan.status)) throw conflict('additional_cost.plan_not_open');
  if (input.service_id && !(await repo.findService(input.service_id, plan.branch_id))) throw validationError([{ field: 'service_id', key: 'errors.service_not_found' }]);
  if (input.encounter_id) {
    const visit = await repo.findEncounter(input.encounter_id);
    if (!visit || visit.patient_id !== plan.patient_id || visit.branch_id !== plan.branch_id) throw validationError([{ field: 'encounter_id', key: 'additional_cost.encounter_invalid' }]);
  }
  const currency = await repo.findOrganizationCurrency(actor.organization_id);
  const created = await repo.transaction(async (tx) => {
    const episode = await episodeForWrite(tx, input.encounter_id ?? null, actor.organization_id);
    if (episode && episode.responsible_provider_id !== actor.id) throw forbidden('errors.care_episode_not_responsible');
    return repo.create({
      treatment_plan_id: plan.id,
      encounter_id: input.encounter_id ?? null,
      expected_episode_revision: episode?.revision ?? null,
      kind: input.kind,
      service_id: input.service_id ?? null,
      tooth_number: input.tooth_number ?? null,
      description: input.description?.trim() || null,
      clinical_reason: input.clinical_reason.trim(),
      proposed_amount: fromUnits(toUnits(input.proposed_amount)),
      currency,
      requested_by: actor.id,
    }, tx);
  });
  audit(actor, meta, created.id, 'create', `create ${ENTITY_TYPE} ${created.id} requested for plan ${plan.id}`, { status: { before: null, after: created.status }, proposed_amount: { before: null, after: created.proposed_amount.toString() } });
  return present((await repo.findById(created.id))!);
};

// ---- the patient's consent ----------------------------------------------------------------------------------------

export interface ConsentInput {
  outcome: 'agreed' | 'declined';
  given_by: 'patient' | 'guardian';
  giver_name?: string | null;
  method: 'in_person' | 'phone' | 'signed_document';
  document_id?: string | null;
}

/**
 * `POST /additional-costs/:id/consent`. The record names who recorded it (the actor, now) and who consented (the patient or a named
 * guardian) as separate facts. Agreed -> waits for finance, expiring in 30 days; declined -> rejected, no finance step.
 */
export const recordConsent = async (id: string, input: ConsentInput, actor: Actor, scope: Scope, meta: Meta = {}) => {
  const row = await loadFor(id, actor, scope);
  if (row.status !== 'pending_patient_consent') throw stale();
  if (input.document_id && !(await repo.findConsentDocument(input.document_id, row.treatment_plan.patient.id))) {
    throw validationError([{ field: 'document_id', key: 'additional_cost.document_invalid' }]);
  }
  const now = new Date();
  const agreed = input.outcome === 'agreed';
  const to: AdditionalCostStatus = agreed ? 'pending_financial_approval' : 'rejected';
  const won = await repo.transaction(async (tx) => {
    const episode = await episodeForWrite(tx, row.encounter_id, actor.organization_id);
    if (episode) {
      if (episode.revision !== row.expected_episode_revision) throw stale();
      assertTeamMember(episode, actor.id);
    }
    return repo.transition(tx, id, ['pending_patient_consent'], {
      status: to,
      consent_outcome: input.outcome,
      consent_given_by: input.given_by,
      consent_giver_name: input.given_by === 'guardian' ? input.giver_name?.trim() ?? null : null,
      consent_method: input.method,
      consent_document_id: input.document_id ?? null,
      consent_recorded_by: actor.id,
      consent_recorded_at: now,
      expires_at: agreed ? new Date(now.getTime() + EXPIRY_DAYS * DAY_MS) : null,
    });
  });
  if (!won) throw stale();
  const after = (await repo.findById(id))!;
  audit(actor, meta, id, 'update', `update ${ENTITY_TYPE} ${id} patient consent ${input.outcome} (${input.given_by}, ${input.method}) recorded by user ${actor.id}`, {
    status: { before: row.status, after: to },
    consent_given_by: { before: null, after: input.given_by },
    consent_recorded_by: { before: null, after: actor.id },
  });
  if (agreed) await notify(after, 'consent_agreed', (await permissionService.holdersOf(actor.organization_id, 'additional_costs', 'approve')).map((h) => h.id));
  else await notify(after, 'consent_declined', [after.requested_by]);
  return present(after);
};

// ---- finance decides ----------------------------------------------------------------------------------------------

export interface DecisionInput {
  decision: 'approved' | 'rejected';
  note?: string | null;
}

/**
 * `POST /additional-costs/:id/decision`: only after the consent (409 otherwise, so finance without consent is impossible) and only once - the
 * transition is a compare-and-set, and an approval's planned item / agreement version is written in the same transaction under the plan
 * lock, so a double click or a retry never creates a second one (SC-005).
 */
export const decide = async (id: string, input: DecisionInput, actor: Actor, meta: Meta = {}) => {
  const row = await loadFor(id, actor, 'all');
  if (row.status !== 'pending_financial_approval') throw stale();
  const now = new Date();
  if (row.expires_at && row.expires_at.getTime() <= now.getTime()) throw conflict('additional_cost.expired');
  const approved = input.decision === 'approved';
  if (approved && row.requested_by === actor.id) throw forbidden('errors.care_financial_self_approval');
  const to: AdditionalCostStatus = approved ? 'approved' : 'rejected';
  const episodeRef = CARE_EPISODE_POLICY_MODE === 'strict' && row.encounter_id
    ? await repo.findEpisodeForEncounter(row.encounter_id, actor.organization_id)
    : null;
  if (CARE_EPISODE_POLICY_MODE === 'strict' && row.encounter_id && !episodeRef) throw stale();

  const result = await repo.withPlanLock(row.treatment_plan_id, async (tx) => {
    if (episodeRef) {
      const episode = await tx.careEpisode.findUnique({ where: { id: episodeRef.id } });
      if (!episode || episode.status === 'closed' || episode.revision !== row.expected_episode_revision) throw stale();
      if (actor.id === episode.responsible_provider_id || actor.id === episode.responsible_receptionist_id) {
        throw forbidden('errors.care_financial_team_approval_not_allowed');
      }
      if (approved) {
        const requester = await tx.user.findFirst({ where: { id: row.requested_by, organization_id: actor.organization_id, status: 'active' }, select: { id: true } });
        const grants = requester ? await permissionService.effectivePermissions(requester.id) : null;
        if (episode.responsible_provider_id !== row.requested_by || !requester ||
            !grants?.some((grant) => grant.resource === 'additional_costs' && grant.action === 'request')) throw stale();
      }
    }
    const plan = await repo.findPlanForEffect(tx, row.treatment_plan_id);
    if (approved && !(OPEN_PLAN_STATUSES as readonly string[]).includes(plan.status)) throw conflict('additional_cost.plan_not_open');
    const won = await repo.transition(tx, id, ['pending_financial_approval'], {
      status: to,
      financial_decision: input.decision,
      financial_note: input.note?.trim() || null,
      decided_by: actor.id,
      decided_at: now,
    });
    if (!won) throw stale();
    if (!approved) return null;
    const effect = await applyApproval(
      tx,
      { id, treatment_plan_id: row.treatment_plan_id, proposed_amount: row.proposed_amount, currency: row.currency, description: row.description, kind: row.kind, service_id: row.service_id, tooth_number: row.tooth_number },
      actor.id
    );
    await tx.additionalCostRequest.update({ where: { id }, data: { planned_procedure_id: effect.planned_procedure_id, plan_agreement_id: effect.plan_agreement_id } });
    if (effect.planned_procedure_id) await recompute(tx, row.treatment_plan_id, {});
    return effect;
  }, episodeRef?.id);

  const after = (await repo.findById(id))!;
  audit(actor, meta, id, 'update', `update ${ENTITY_TYPE} ${id} financial decision ${input.decision}${result?.planned_procedure_id ? ` - planned item ${result.planned_procedure_id}` : ''}${result?.plan_agreement_id ? ` - agreement ${result.plan_agreement_id}` : ''}`, {
    status: { before: row.status, after: to },
    decided_by: { before: null, after: actor.id },
  });
  if (result) await invalidatePatient(row.treatment_plan.patient.id, row.treatment_plan.branch_id);
  await notify(after, approved ? 'approved' : 'rejected', [after.requested_by]);
  return present(after);
};

// ---- withdrawal and expiry ----------------------------------------------------------------------------------------

/** `POST /additional-costs/:id/withdraw`: the requester or an Owner, while the request is still pending; withdrawn is final. */
export const withdraw = async (id: string, actor: Actor, meta: Meta = {}) => {
  const row = await loadFor(id, actor, 'all');
  const strictLinked = CARE_EPISODE_POLICY_MODE === 'strict' && row.encounter_id !== null;
  if (strictLinked) {
    // A linked request belongs to the visit team. Serialize withdrawal with takeover/handover so
    // an old requester cannot mutate a request after responsibility has changed.
    if (row.requested_by !== actor.id) throw forbidden('additional_cost.withdraw_not_allowed');
  } else if (row.requested_by !== actor.id && !(await permissionService.rolesOfUser(actor.id)).includes('owner')) {
    throw forbidden('additional_cost.withdraw_not_allowed');
  }
  if (!(PENDING_STATUSES as readonly string[]).includes(row.status)) throw stale();
  const won = await repo.transaction(async (tx) => {
    if (strictLinked) {
      const episode = await episodeForWrite(tx, row.encounter_id, actor.organization_id);
      if (!episode || episode.revision !== row.expected_episode_revision) throw stale();
      assertTeamMember(episode, actor.id);
      const grants = await permissionService.effectivePermissions(actor.id);
      if (!grants?.some((grant) => grant.resource === 'additional_costs' && grant.action === 'request')) {
        throw forbidden('errors.care_episode_original_grant_required');
      }
    }
    return repo.transition(tx, id, PENDING_STATUSES, { status: 'withdrawn', withdrawn_by: actor.id, withdrawn_at: new Date() });
  });
  if (!won) throw stale();
  audit(actor, meta, id, 'update', `update ${ENTITY_TYPE} ${id} withdrawn`, { status: { before: row.status, after: 'withdrawn' }, withdrawn_by: { before: null, after: actor.id } });
  return present((await repo.findById(id))!);
};

/** The daily step moves one request past its 30 days to `expired` (a compare-and-set - a request decided meanwhile is left alone) and tells the requester. */
export const expire = async (id: string, now: Date): Promise<boolean> => {
  const row = await repo.findById(id);
  if (!row || row.status !== 'pending_financial_approval' || !row.expires_at || row.expires_at.getTime() > now.getTime()) return false;
  const won = await repo.transaction((tx) => repo.transition(tx, id, ['pending_financial_approval'], { status: 'expired' }));
  if (!won) return false;
  audit({ id: null, organization_id: row.organization_id, branch_id: row.treatment_plan.branch_id }, {}, id, 'update', `update ${ENTITY_TYPE} ${id} expired after ${EXPIRY_DAYS} days without a financial decision`, { status: { before: row.status, after: 'expired' } });
  await notify((await repo.findById(id))!, 'expired', [row.requested_by]);
  return true;
};
