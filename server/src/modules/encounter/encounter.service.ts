import type { Prisma } from '@prisma/client';
import { AppError, badRequest, conflict, forbidden, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { parseDate } from '../../shared/time';
import { money, roundMoney } from '../../shared/money';
import * as repo from './encounter.repository';
import * as appointmentService from '../appointment/appointment.service';
import * as permissionService from '../permission/permission.service';
import { invalidatePatient } from '../patient/patient.service';
import { runBeforeProcedureSave, runEncounterCancelled, runEncounterOpened, runProcedureSaved } from '../../shared/clinical-hooks';
import {
  DIAGNOSIS_FIELDS, ENCOUNTER_CREATE_FIELDS, ENCOUNTER_TRANSITIONS, ENCOUNTER_UPDATE_FIELDS, OPENABLE_APPOINTMENT_STATUSES,
  PROCEDURE_CREATE_FIELDS, PROCEDURE_UPDATE_FIELDS, type EncounterStatus,
} from './encounter.constants';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

/** `own` = spec §20 qualifier (a): doctors/assistants only see and edit their own encounters. */
export type Scope = 'all' | 'own';

type EncounterDetailRow = NonNullable<Awaited<ReturnType<typeof repo.findById>>>;

const toNumber = (value: Prisma.Decimal | number | string): number => Number(value);

// ---- serialization ------------------------------------------------------------------------------

const serializePatient = (p: EncounterDetailRow['patient']) => ({
  id: p.id,
  patient_number: p.patient_number,
  first_name: p.first_name,
  last_name: p.last_name,
  date_of_birth: p.date_of_birth,
  gender: p.gender,
  phone: p.phone,
  alerts: {
    allergies: p.allergies?.length ? p.allergies.join(', ') : null,
    chronic_conditions: p.chronic_conditions?.length ? p.chronic_conditions.join(', ') : null,
    current_medications: p.current_medications?.length ? p.current_medications.join(', ') : null,
    no_show_flag: (p.no_show_count ?? 0) >= 3,
  },
});

const serializeProcedure = (
  proc: EncounterDetailRow['procedures'][number] & {
    tooth_procedure?: { id: string; kind: string; material: string | null; shade: string | null; notes: string | null } | null;
  },
) => {
  const { tooth_procedure, ...rest } = proc;
  return {
    ...rest,
    unit_price: money(toNumber(proc.unit_price)),
    discount: money(toNumber(proc.discount)),
    total_price: money(toNumber(proc.total_price)),
    dental: tooth_procedure
      ? {
          tooth_procedure_id: tooth_procedure.id,
          kind: tooth_procedure.kind,
          material: tooth_procedure.material,
          shade: tooth_procedure.shade,
          notes: tooth_procedure.notes,
        }
      : null,
  };
};

export const serializeDetail = (row: EncounterDetailRow) => ({
  ...row,
  patient: serializePatient(row.patient),
  procedures: row.procedures.map(serializeProcedure),
});

export const serializeListItem = (row: Awaited<ReturnType<typeof repo.findMany>>[number]) => {
  const { _count, ...rest } = row as typeof row & { _count: { diagnoses: number; procedures: number } };
  return { ...rest, counts: { diagnoses: _count.diagnoses, procedures: _count.procedures } };
};

// ---- guards ---------------------------------------------------------------------------------------

/** Research R3: providers only, checked before any permission-shaped work. */
export const assertProvider = async (actor: Actor) => {
  const user = await repo.findProvider(actor.id, actor.organization_id);
  if (!user || !user.is_provider) throw forbidden('errors.providers_only');
};

const assertEditable = (encounter: { status: EncounterStatus }) => {
  if (encounter.status !== 'in_progress') throw conflict('errors.encounter_not_editable');
};

const assertTransition = (from: EncounterStatus, to: EncounterStatus) => {
  if (!ENCOUNTER_TRANSITIONS[from].includes(to)) throw new AppError(409, 'errors.invalid_encounter_transition', undefined, { from, to });
};

const scoped = (filters: repo.ListFilters, scope: Scope, actor: Actor): repo.ListFilters =>
  scope === 'own' ? { ...filters, provider_id: actor.id } : filters;

/** Own scope on a single record answers 404, never 403 — research R4. */
export const getEncounter = async (id: string, actor: Actor, scope: Scope) => {
  const row = await repo.findById(id, actor.organization_id);
  if (!row || (scope === 'own' && row.provider_id !== actor.id)) throw notFound('errors.encounter_not_found');
  return row;
};

/** The appointment module owns its own `own` scope; resolve it here so a foreign appointment 404s. */
const appointmentScopeOf = async (actor: Actor): Promise<appointmentService.Scope> => {
  const perms = await permissionService.effectivePermissions(actor.id);
  const grant = perms?.find((p) => p.resource === 'appointments' && p.action === 'read');
  return grant?.scope === 'own' ? 'own' : 'all';
};

const todayUtc = () => parseDate(new Date().toISOString().slice(0, 10));

// ---- create -------------------------------------------------------------------------------------

export const createEncounter = async (body: Record<string, unknown>, actor: Actor) => {
  await assertProvider(actor);
  const data = pick(body, ENCOUNTER_CREATE_FIELDS) as Record<string, unknown>;
  const appointment_id = data.appointment_id as string | undefined;
  const bodyPatientId = data.patient_id as string | undefined;
  if (!appointment_id && !bodyPatientId) throw validationError([{ field: 'patient_id', key: 'validation.required' }]);

  let branch_id: string;
  let patient_id: string;
  let provider_id: string;
  let chief_complaint = (data.chief_complaint as string | undefined) ?? null;

  if (appointment_id) {
    const scope = await appointmentScopeOf(actor);
    const appointment = await appointmentService.getAppointment(appointment_id, actor, scope);
    if (!OPENABLE_APPOINTMENT_STATUSES.includes(appointment.status as (typeof OPENABLE_APPOINTMENT_STATUSES)[number])) {
      throw conflict('errors.appointment_not_ready');
    }
    if (bodyPatientId && bodyPatientId !== appointment.patient_id) throw badRequest('errors.appointment_patient_mismatch');

    const existing = await repo.findActiveByAppointment(appointment_id);
    if (existing) throw new AppError(409, 'errors.encounter_exists', { encounter_id: existing.id });

    branch_id = appointment.branch_id;
    patient_id = appointment.patient_id;
    provider_id = appointment.provider_id;
    chief_complaint = chief_complaint ?? appointment.chief_complaint ?? null;
  } else {
    patient_id = bodyPatientId as string;
    branch_id = actor.branch_id;
    provider_id = actor.id;
  }

  const patient = await repo.findPatient(patient_id, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  if (patient.status !== 'active') throw conflict('errors.patient_inactive');

  const encounter_number = await repo.nextEncounterNumber(actor.organization_id);
  const created = await repo.create({
    branch_id,
    appointment_id: appointment_id ?? null,
    patient_id,
    provider_id,
    encounter_number,
    encounter_date: todayUtc(),
    chief_complaint,
    clinical_notes: (data.clinical_notes as string | undefined) ?? null,
    examination_notes: (data.examination_notes as string | undefined) ?? null,
    created_by: actor.id,
  });

  if (appointment_id) await appointmentService.applyEncounterTransition(appointment_id, 'in_progress', actor);

  await invalidatePatient(patient_id, branch_id);

  await runEncounterOpened({
    actor,
    encounter: { id: created.id, patient_id: created.patient_id, branch_id: created.branch_id, status: created.status, encounter_date: created.encounter_date },
  });

  return serializeDetail(created);
};

// ---- read ---------------------------------------------------------------------------------------

export interface ListQuery {
  patient_id?: string;
  provider_id?: string;
  status?: EncounterStatus;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

export const listEncounters = async (q: ListQuery, actor: Actor, scope: Scope) => {
  const filters = scoped(
    {
      branch_id: actor.branch_id,
      organization_id: actor.organization_id,
      patient_id: q.patient_id,
      provider_id: q.provider_id,
      status: q.status,
      from: q.from ? parseDate(q.from) : undefined,
      to: q.to ? parseDate(q.to) : undefined,
    },
    scope,
    actor
  );
  const skip = q.skip ?? 0;
  const take = q.take ?? 20;
  const [items, total] = await Promise.all([repo.findMany(filters, skip, take), repo.count(filters)]);
  return { items: items.map(serializeListItem), total, skip, take };
};

export const getEncounterDetail = async (id: string, actor: Actor, scope: Scope) => serializeDetail(await getEncounter(id, actor, scope));

// ---- update / lifecycle --------------------------------------------------------------------------

export const updateEncounter = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getEncounter(id, actor, scope);
  assertEditable(existing);
  const data = pick(body, ENCOUNTER_UPDATE_FIELDS) as Record<string, unknown>;

  if (data.provider_id) {
    const target = await repo.findProvider(data.provider_id as string, actor.organization_id);
    if (!target || !target.is_provider) throw validationError([{ field: 'provider_id', key: 'errors.providers_only' }]);
  }

  const update: Prisma.EncounterUncheckedUpdateInput = {
    ...(data.chief_complaint !== undefined ? { chief_complaint: data.chief_complaint as string | null } : {}),
    ...(data.clinical_notes !== undefined ? { clinical_notes: data.clinical_notes as string | null } : {}),
    ...(data.examination_notes !== undefined ? { examination_notes: data.examination_notes as string | null } : {}),
    ...(data.follow_up_needed !== undefined ? { follow_up_needed: data.follow_up_needed as boolean } : {}),
    ...(data.follow_up_date !== undefined ? { follow_up_date: data.follow_up_date ? parseDate(data.follow_up_date as string) : null } : {}),
    ...(data.follow_up_notes !== undefined ? { follow_up_notes: data.follow_up_notes as string | null } : {}),
    ...(data.provider_id !== undefined ? { provider_id: data.provider_id as string } : {}),
  };

  const updated = await repo.update(id, update);
  await invalidatePatient(existing.patient_id, existing.branch_id);
  return serializeDetail(updated);
};

const isEmptyEncounter = (row: EncounterDetailRow) =>
  !row.chief_complaint?.trim() && !row.clinical_notes?.trim() && !row.examination_notes?.trim() && row.diagnoses.length === 0 && row.procedures.length === 0;

export const completeEncounter = async (id: string, actor: Actor, scope: Scope) => {
  await assertProvider(actor);
  const existing = await getEncounter(id, actor, scope);
  assertTransition(existing.status, 'completed');
  if (isEmptyEncounter(existing)) throw badRequest('errors.encounter_empty');

  const updated = await repo.update(id, { status: 'completed', end_time: new Date() });
  await repo.setPatientLastVisit(existing.patient_id, existing.encounter_date);

  let warnings: string[] | undefined;
  if (existing.appointment_id) {
    const result = await appointmentService.applyEncounterTransition(existing.appointment_id, 'completed', actor);
    if (!result.applied) warnings = ['appointment_not_updated'];
  }

  await invalidatePatient(existing.patient_id, existing.branch_id);
  return { ...serializeDetail(updated), ...(warnings ? { warnings } : {}) };
};

export const cancelEncounter = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getEncounter(id, actor, scope);
  assertTransition(existing.status, 'cancelled');
  const reason = (body.reason as string | undefined)?.trim();
  if (!reason) throw validationError([{ field: 'reason', key: 'validation.required' }]);

  const updated = await repo.update(id, { status: 'cancelled', cancel_reason: reason });
  await invalidatePatient(existing.patient_id, existing.branch_id);

  await runEncounterCancelled({
    actor,
    encounter: { id: updated.id, patient_id: updated.patient_id, branch_id: updated.branch_id, status: updated.status, encounter_date: updated.encounter_date },
  });

  return serializeDetail(updated);
};

/** Reopen is a full-scope-only move — a doctor holding `own` scope only gets 403 (research R3/R5). */
export const reopenEncounter = async (id: string, actor: Actor, scope: Scope) => {
  if (scope !== 'all') throw forbidden('errors.forbidden');
  const existing = await getEncounter(id, actor, scope);
  assertTransition(existing.status, 'in_progress');

  const updated = await repo.update(id, { status: 'in_progress', end_time: null });
  if (existing.appointment_id) await appointmentService.applyEncounterTransition(existing.appointment_id, 'in_progress', actor);

  await invalidatePatient(existing.patient_id, existing.branch_id);
  return serializeDetail(updated);
};

// ---- diagnoses ------------------------------------------------------------------------------------

export const addDiagnosis = async (encounterId: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const encounter = await getEncounter(encounterId, actor, scope);
  assertEditable(encounter);
  const data = pick(body, DIAGNOSIS_FIELDS) as Record<string, unknown>;
  const created = await repo.createDiagnosis({
    encounter_id: encounterId,
    patient_id: encounter.patient_id,
    name: data.name as string,
    code: (data.code as string | undefined) ?? null,
    type: (data.type as never) ?? 'secondary',
    severity: (data.severity as never) ?? null,
    description: (data.description as string | undefined) ?? null,
    notes: (data.notes as string | undefined) ?? null,
  });
  await invalidatePatient(encounter.patient_id, encounter.branch_id);
  return created;
};

export const listDiagnoses = async (encounterId: string, actor: Actor, scope: Scope) => {
  const encounter = await getEncounter(encounterId, actor, scope);
  return repo.findDiagnosesByEncounter(encounter.id);
};

const loadDiagnosisEncounter = async (diagnosisId: string, actor: Actor, scope: Scope) => {
  const diagnosis = await repo.findDiagnosisById(diagnosisId);
  if (!diagnosis) throw notFound('errors.diagnosis_not_found');
  const encounter = await getEncounter(diagnosis.encounter_id, actor, scope);
  return { diagnosis, encounter };
};

export const updateDiagnosis = async (diagnosisId: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const { encounter } = await loadDiagnosisEncounter(diagnosisId, actor, scope);
  assertEditable(encounter);
  const data = pick(body, DIAGNOSIS_FIELDS) as Record<string, unknown>;
  const updated = await repo.updateDiagnosis(diagnosisId, data as Prisma.DiagnosisUncheckedUpdateInput);
  await invalidatePatient(encounter.patient_id, encounter.branch_id);
  return updated;
};

export const removeDiagnosis = async (diagnosisId: string, actor: Actor, scope: Scope) => {
  const { encounter } = await loadDiagnosisEncounter(diagnosisId, actor, scope);
  assertEditable(encounter);
  await repo.softDeleteDiagnosis(diagnosisId);
  await invalidatePatient(encounter.patient_id, encounter.branch_id);
  return { id: diagnosisId };
};

// ---- procedures -----------------------------------------------------------------------------------

const computeTotal = (unit_price: number, quantity: number, discount: number) => {
  const subtotal = unit_price * quantity;
  if (discount > subtotal) throw new AppError(400, 'errors.discount_exceeds_total');
  return roundMoney(subtotal - discount);
};

export const addProcedure = async (encounterId: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const encounter = await getEncounter(encounterId, actor, scope);
  assertEditable(encounter);
  const data = pick(body, PROCEDURE_CREATE_FIELDS) as Record<string, unknown>;

  let name = data.name as string | undefined;
  let unit_price = data.unit_price !== undefined ? Number(data.unit_price) : undefined;
  const service_id = data.service_id as string | undefined;

  if (service_id) {
    const service = await repo.findService(service_id, encounter.branch_id);
    if (!service) throw validationError([{ field: 'service_id', key: 'errors.service_not_found' }]);
    name = name ?? service.name;
    unit_price = unit_price ?? Number(service.price);
  }

  if (!name) throw validationError([{ field: 'name', key: 'validation.required' }]);
  if (unit_price === undefined) throw validationError([{ field: 'unit_price', key: 'validation.required' }]);

  const quantity = (data.quantity as number | undefined) ?? 1;
  const discount = data.discount !== undefined ? Number(data.discount) : 0;
  const total_price = computeTotal(unit_price, quantity, discount);

  const tooth_number = (data.tooth_number as number | undefined) ?? null;
  const tooth_surface = (data.tooth_surface as string[] | undefined) ?? [];
  const dental = (body.dental as Record<string, unknown> | undefined) ?? null;
  const planned_procedure_id = (data.planned_procedure_id as string | undefined) ?? null;
  const actorCtx = { id: actor.id, organization_id: actor.organization_id, branch_id: actor.branch_id };
  const encounterCtx = { id: encounter.id, patient_id: encounter.patient_id, branch_id: encounter.branch_id, status: encounter.status, encounter_date: encounter.encounter_date };

  const derived = await runBeforeProcedureSave({
    actor: actorCtx, encounter: encounterCtx, dental, tooth_number, tooth_surface, existingProcedure: null,
    planned_procedure_id, status: 'completed',
  });

  const created = await repo.createProcedure({
    encounter_id: encounterId,
    patient_id: encounter.patient_id,
    service_id: service_id ?? null,
    provider_id: encounter.provider_id,
    treatment_plan_id: derived.treatment_plan_id ?? null,
    planned_procedure_id,
    name,
    description: (data.description as string | undefined) ?? null,
    tooth_number,
    tooth_surface,
    quantity,
    unit_price,
    discount,
    total_price,
    notes: (data.notes as string | undefined) ?? null,
  });
  await invalidatePatient(encounter.patient_id, encounter.branch_id);

  await runProcedureSaved({
    actor: actorCtx,
    encounter: encounterCtx,
    procedure: {
      id: created.id,
      service_id: created.service_id,
      status: created.status,
      tooth_number: created.tooth_number,
      tooth_surface: created.tooth_surface,
      performed_at: created.performed_at,
      planned_procedure_id: created.planned_procedure_id,
      treatment_plan_id: created.treatment_plan_id,
    },
    previous: null,
    derived,
    dental,
  });

  return serializeProcedure(await refetchProcedure(created.id));
};

const refetchProcedure = async (id: string) => {
  const row = await repo.findProcedureDetail(id);
  if (!row) throw notFound('errors.procedure_not_found');
  return row;
};

export const listProcedures = async (encounterId: string, actor: Actor, scope: Scope) => {
  const encounter = await getEncounter(encounterId, actor, scope);
  return (await repo.findProceduresByEncounter(encounter.id)).map(serializeProcedure);
};

export const updateProcedure = async (procedureId: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await repo.findProcedureById(procedureId);
  if (!existing) throw notFound('errors.procedure_not_found');
  const encounter = await getEncounter(existing.encounter_id, actor, scope);

  const data = pick(body, PROCEDURE_UPDATE_FIELDS) as Record<string, unknown>;
  const isStatusOnly = Object.keys(data).length === 1 && data.status !== undefined;
  if (!isStatusOnly) assertEditable(encounter);

  if (data.provider_id) {
    const target = await repo.findProvider(data.provider_id as string, actor.organization_id);
    if (!target || !target.is_provider) throw validationError([{ field: 'provider_id', key: 'errors.providers_only' }]);
  }

  const quantity = data.quantity !== undefined ? Number(data.quantity) : Number(existing.quantity);
  const unit_price = data.unit_price !== undefined ? Number(data.unit_price) : Number(existing.unit_price);
  const discount = data.discount !== undefined ? Number(data.discount) : Number(existing.discount);
  const total_price = computeTotal(unit_price, quantity, discount);

  const update: Prisma.ProcedureUncheckedUpdateInput = {
    ...(data.service_id !== undefined ? { service_id: data.service_id as string | null } : {}),
    ...(data.name !== undefined ? { name: data.name as string } : {}),
    ...(data.description !== undefined ? { description: data.description as string | null } : {}),
    ...(data.tooth_number !== undefined ? { tooth_number: data.tooth_number as number | null } : {}),
    ...(data.tooth_surface !== undefined ? { tooth_surface: data.tooth_surface as string[] } : {}),
    ...(data.notes !== undefined ? { notes: data.notes as string | null } : {}),
    ...(data.status !== undefined ? { status: data.status as never } : {}),
    ...(data.provider_id !== undefined ? { provider_id: data.provider_id as string } : {}),
    quantity,
    unit_price,
    discount,
    total_price,
  };

  const tooth_number = data.tooth_number !== undefined ? (data.tooth_number as number | null) : (existing.tooth_number ?? null);
  const tooth_surface = data.tooth_surface !== undefined ? (data.tooth_surface as string[]) : existing.tooth_surface;
  const dental = (body.dental as Record<string, unknown> | undefined) ?? null;
  const planned_procedure_id = data.planned_procedure_id !== undefined ? (data.planned_procedure_id as string | null) : existing.planned_procedure_id;
  const resultingStatus = (data.status !== undefined ? (data.status as string) : existing.status) as 'completed' | 'cancelled';
  const actorCtx = { id: actor.id, organization_id: actor.organization_id, branch_id: actor.branch_id };
  const encounterCtx = { id: encounter.id, patient_id: encounter.patient_id, branch_id: encounter.branch_id, status: encounter.status, encounter_date: encounter.encounter_date };
  const previous = {
    id: existing.id,
    service_id: existing.service_id,
    status: existing.status,
    tooth_number: existing.tooth_number ?? null,
    tooth_surface: existing.tooth_surface,
    performed_at: existing.performed_at,
    planned_procedure_id: existing.planned_procedure_id,
    treatment_plan_id: existing.treatment_plan_id,
  };

  const derived = await runBeforeProcedureSave({
    actor: actorCtx,
    encounter: encounterCtx,
    dental,
    tooth_number,
    tooth_surface,
    existingProcedure: previous,
    planned_procedure_id,
    status: resultingStatus,
  });

  update.treatment_plan_id = derived.treatment_plan_id ?? null;
  update.planned_procedure_id = planned_procedure_id;

  const updated = await repo.updateProcedure(procedureId, update);
  await invalidatePatient(encounter.patient_id, encounter.branch_id);

  await runProcedureSaved({
    actor: actorCtx,
    encounter: encounterCtx,
    procedure: {
      id: updated.id,
      service_id: updated.service_id,
      status: updated.status,
      tooth_number: updated.tooth_number,
      tooth_surface: updated.tooth_surface,
      performed_at: updated.performed_at,
      planned_procedure_id: updated.planned_procedure_id,
      treatment_plan_id: updated.treatment_plan_id,
    },
    previous,
    derived,
    dental,
  });

  return serializeProcedure(await refetchProcedure(updated.id));
};
