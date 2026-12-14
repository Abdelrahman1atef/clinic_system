import type { Prisma } from '@prisma/client';
import { AppError, badRequest, conflict } from '../../shared/errors';
import { INTAKE_FIELD_NAMES, bmi, isEmptyIntake, type GlucoseTiming, type IntakeFieldName } from '../../shared/intake';
import { nowInZone } from '../../shared/time';
import { assertCurrent, expectedVersion, staleWrite } from '../../shared/version';
import * as appointmentService from '../appointment/appointment.service';
import * as auditService from '../audit/audit.service';
import * as encounterService from '../encounter/encounter.service';
import * as repo from './intake.repository';
import { INTAKE_ENTITY_TYPE, canSaveInVisit, canSaveOnAppointment } from './intake.constants';
import { assertAppointmentTeamResponsible, assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';

/**
 * Spec §9 `VisitIntake` (v1.15, rules 17–18) — the vital signs and body measures recorded on the appointment or in
 * the visit. One record per appointment and per visit, resolved at read time (020 research R2): nothing is written
 * when a visit starts. This module imports the appointment and encounter services; they never import it (R3).
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

/** `own` = spec §20 qualifier (a): the parent's provider must be the caller. */
export type Scope = 'all' | 'own';

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

const NO_META: RequestMeta = { ip_address: null, user_agent: null };

// ---- serialization ------------------------------------------------------------------------------------------

const numberOrNull = (value: { toString(): string } | number | null): number | null => (value === null ? null : Number(value));

const nameOf = (user: { id: string; first_name: string; last_name: string }) => ({ id: user.id, name: `${user.first_name} ${user.last_name}` });

/** data-model *Response shapes* `Intake`: intake fields only, with the computed body-mass index. */
export const toIntake = (row: repo.IntakeRow) => {
  const weight = numberOrNull(row.weight);
  const height = numberOrNull(row.height);
  return {
    id: row.id,
    appointment_id: row.appointment_id,
    encounter_id: row.encounter_id,
    systolic: row.systolic,
    diastolic: row.diastolic,
    pulse: row.pulse,
    respiratory_rate: row.respiratory_rate,
    temperature: numberOrNull(row.temperature),
    oxygen_saturation: row.oxygen_saturation,
    blood_glucose: row.blood_glucose,
    glucose_timing: row.glucose_timing,
    weight,
    height,
    notes: row.notes,
    bmi: bmi(weight, height),
    recorded_by: nameOf(row.recorder),
    updated_by: row.updater ? nameOf(row.updater) : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
};

export type Intake = ReturnType<typeof toIntake>;

export interface SaveResult {
  intake: Intake;
  /** True for the first save (201), false when an existing intake was replaced (200). */
  created: boolean;
}

// ---- the values of one save ---------------------------------------------------------------------------------

type IntakeData = Record<IntakeFieldName, number | null> & { glucose_timing: GlucoseTiming | null; notes: string | null };

const TRACKED = [...INTAKE_FIELD_NAMES, 'glucose_timing', 'notes'] as const;

/**
 * The body is the whole intake (research R5): an omitted field or `null` clears the value. The blood-sugar mark is
 * `random` when a value is present and no mark was sent, and is dropped when there is no value.
 */
const dataOf = (body: Record<string, unknown>): IntakeData => {
  const data = {} as IntakeData;
  for (const field of INTAKE_FIELD_NAMES) data[field] = typeof body[field] === 'number' ? (body[field] as number) : null;
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  data.notes = notes === '' ? null : notes;
  data.glucose_timing = data.blood_glucose === null ? null : ((body.glucose_timing as GlucoseTiming | null | undefined) ?? 'random');
  return data;
};

const storedOf = (row: repo.IntakeRow): IntakeData => ({
  systolic: row.systolic,
  diastolic: row.diastolic,
  pulse: row.pulse,
  respiratory_rate: row.respiratory_rate,
  temperature: numberOrNull(row.temperature),
  oxygen_saturation: row.oxygen_saturation,
  blood_glucose: row.blood_glucose,
  glucose_timing: row.glucose_timing,
  weight: numberOrNull(row.weight),
  height: numberOrNull(row.height),
  notes: row.notes,
});

type Changes = Record<string, { before: unknown; after: unknown }>;

/** Per-field before / after of what a save changes (FR-005); a first save lists the recorded values. */
const changesBetween = (before: IntakeData | null, after: IntakeData): Changes => {
  const changes: Changes = {};
  for (const key of TRACKED) {
    const previous = before ? before[key] : null;
    if (previous !== after[key]) changes[key] = { before: previous, after: after[key] };
  }
  return changes;
};

// ---- audit (research R6) ------------------------------------------------------------------------------------

const audit = (action: 'create' | 'update' | 'read', intakeId: string, actor: Actor, meta: RequestMeta, changes: Changes | null) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action,
    entity_type: INTAKE_ENTITY_TYPE,
    entity_id: intakeId,
    description: auditService.describe(action, INTAKE_ENTITY_TYPE, intakeId),
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

// ---- saving -------------------------------------------------------------------------------------------------

interface Parent {
  branch_id: string;
  patient_id: string;
  appointment_id: string | null;
  /** Set by a save from a visit: the row is stamped with that visit. */
  encounter_id: string | null;
}

const assertActivePatient = async (patientId: string) => {
  const patient = await repo.findPatientStatus(patientId);
  if (!patient || patient.status !== 'active') throw new AppError(409, 'errors.patient_inactive');
};

/** Creates the parent's row on the first save, replaces it in place afterwards (rule 17: never a second row). */
const persist = async (
  tx: Prisma.TransactionClient,
  parent: Parent,
  find: (tx: Prisma.TransactionClient) => Promise<repo.IntakeRow | null>,
  data: IntakeData,
  actor: Actor,
  meta: RequestMeta,
  /** Audit CLN-04: the version of the row the writer read (`expected_updated_at`); none = no check. */
  expected: Date | null = null
): Promise<SaveResult> => {
  let existing = await find(tx);
  if (!existing) {
    const created = await repo.create({ ...parent, ...data, recorded_by: actor.id }, tx);
    if (created) {
      await audit('create', created.id, actor, meta, changesBetween(null, data));
      return { intake: toIntake(created), created: true };
    }
    // Another request recorded the first intake a moment earlier: replace that one.
    existing = await find(tx);
    if (!existing) throw conflict();
  }

  // A save made on a row another user has since replaced is refused (409), not silently overwritten.
  assertCurrent(existing.updated_at, expected);
  const changes = changesBetween(storedOf(existing), data);
  const valuesChanged = Object.keys(changes).length > 0;
  const relinked = parent.encounter_id !== null && existing.encounter_id !== parent.encounter_id;
  if (!valuesChanged && !relinked) return { intake: toIntake(existing), created: false };

  const patch = {
    ...(valuesChanged ? { ...data, updated_by: actor.id } : {}),
    ...(relinked ? { encounter_id: parent.encounter_id } : {}),
  };
  const updated = expected ? await repo.updateIfCurrent(existing.id, expected, patch, tx) : await repo.update(existing.id, patch, tx);
  if (!updated) throw staleWrite();
  if (relinked) changes.encounter_id = { before: existing.encounter_id, after: parent.encounter_id };
  await audit('update', updated.id, actor, meta, changes);
  return { intake: toIntake(updated), created: false };
};

// ---- lookups for other modules (research R11): no access check, callers check -----------------------------

/** The intake an appointment carries, or `null`. */
export const forAppointment = async (appointmentId: string): Promise<Intake | null> => {
  const row = await repo.findByAppointment(appointmentId);
  return row ? toIntake(row) : null;
};

/** 021 research R10: the appointments among these that carry an intake (the Today board's flag) — one query. */
export const appointmentIdsWithIntake = async (appointmentIds: readonly string[]): Promise<Set<string>> =>
  new Set(await repo.findAppointmentIdsWithIntake(appointmentIds));

/** The patient's most recent intake, or `null`. */
export const latestForPatient = async (patientId: string): Promise<Intake | null> => {
  const row = await repo.latestForPatient(patientId);
  return row ? toIntake(row) : null;
};

/**
 * 053 (MVP v1.51 §28 RX7, RX14): the patient's latest weight in kg and when it was recorded, or `null` — the prescription
 * module copies it at issue (one-way import: intake never imports prescriptions).
 */
export const latestWeightForPatient = async (patientId: string): Promise<{ weight_kg: number; recorded_at: Date } | null> => {
  const row = await repo.latestWeightForPatient(patientId);
  return row && row.weight !== null ? { weight_kg: Number(row.weight), recorded_at: row.updated_at } : null;
};

// ---- appointment routes -------------------------------------------------------------------------------------

/** GET /appointments/:id/intake — a returned intake is recorded as a `read` of `visit_intake` (research R6). */
export const getForAppointment = async (appointmentId: string, actor: Actor, scope: Scope, meta: RequestMeta = NO_META): Promise<Intake | null> => {
  const appointment = await appointmentService.getAppointment(appointmentId, actor, scope);
  const row = await repo.findByAppointment(appointment.id);
  if (!row) return null;
  await audit('read', row.id, actor, meta, null);
  return toIntake(row);
};

/** PUT /appointments/:id/intake — record or replace (rule 18: today's appointment at the desk, or an in-progress one). */
export const saveForAppointment = async (
  appointmentId: string,
  body: Record<string, unknown>,
  actor: Actor,
  scope: Scope,
  meta: RequestMeta = NO_META
): Promise<SaveResult> => {
  const appointment = await appointmentService.getAppointment(appointmentId, actor, scope);
  const data = dataOf(body);
  if (isEmptyIntake(data)) throw badRequest('errors.intake_empty');

  const today = nowInZone(await repo.findBranchTimezone(appointment.branch_id)).date;
  if (!canSaveOnAppointment(appointment, today)) throw conflict('errors.intake_not_editable');
  await assertActivePatient(appointment.patient_id);

  return repo.withEpisodeWriteLock({ type: 'appointment', id: appointment.id }, actor.organization_id, async (tx) => {
    await assertAppointmentTeamResponsible(appointment.id, actor, tx);
    return persist(
      tx,
      { branch_id: appointment.branch_id, patient_id: appointment.patient_id, appointment_id: appointment.id, encounter_id: null },
      (client) => repo.findByAppointment(appointment.id, client),
      data,
      actor,
      meta,
      expectedVersion(body),
    );
  });
};

// ---- visit routes -------------------------------------------------------------------------------------------

/** What locates a visit's row (research R2). */
type VisitRef = { id: string; appointment_id: string | null };

/** A visit with an appointment reads and writes the appointment's row; a visit without one has its own. */
const findForEncounter = (encounter: VisitRef, client?: Prisma.TransactionClient) =>
  encounter.appointment_id ? repo.findByAppointment(encounter.appointment_id, client) : repo.findByEncounter(encounter.id, client);

/**
 * The intake of a visit, or `null` — resolved at read time (research R2), so a visit started from an appointment
 * shows that appointment's intake with nothing written in between. No access check: callers check (research R11).
 */
export const forEncounter = async (encounter: VisitRef): Promise<Intake | null> => {
  const row = await findForEncounter(encounter);
  return row ? toIntake(row) : null;
};

/**
 * Research R4: how the caller reaches visits. `widen` — their Encounters Read is own-records-only while their
 * *Record intake* is unrestricted (the Assistant): they also reach the in-progress visits of their branch.
 */
export interface VisitAccess {
  scope: Scope;
  widen: boolean;
}

/** GET /encounters/:id/intake — the audit middleware records it as a sensitive read of the visit (research R6). */
export const getForEncounter = async (encounterId: string, actor: Actor, access: VisitAccess): Promise<Intake | null> =>
  forEncounter(await encounterService.getEncounter(encounterId, actor, access.scope, access.widen));

/** PUT /encounters/:id/intake — record or replace on an in-progress visit; the row is stamped with the visit. */
export const saveForEncounter = async (
  encounterId: string,
  body: Record<string, unknown>,
  actor: Actor,
  access: VisitAccess,
  meta: RequestMeta = NO_META
): Promise<SaveResult> => {
  const encounter = await encounterService.getEncounterForAction(encounterId, actor, access.scope, access.widen);
  const data = dataOf(body);
  if (isEmptyIntake(data)) throw badRequest('errors.intake_empty');

  if (!canSaveInVisit(encounter)) throw conflict('errors.intake_not_editable');
  await assertActivePatient(encounter.patient_id);

  return repo.withEpisodeWriteLock({ type: 'encounter', id: encounter.id }, actor.organization_id, async (tx) => {
    await assertEncounterProviderResponsible(encounter.id, actor, tx);
    return persist(
      tx,
      { branch_id: encounter.branch_id, patient_id: encounter.patient_id, appointment_id: encounter.appointment_id, encounter_id: encounter.id },
      (client) => findForEncounter(encounter, client),
      data,
      actor,
      meta,
      expectedVersion(body),
    );
  });
};
