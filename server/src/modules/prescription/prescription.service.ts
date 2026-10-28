import { randomInt } from 'crypto';
import type { $Enums, Prisma } from '@prisma/client';
import { AppError, conflict, forbidden, notFound, validationError, type FieldFailure } from '../../shared/errors';
import { foldSearchText } from '../../shared/arabic';
import { addDays, dateInZone, daysBetween, isoDate, parseDate } from '../../shared/time';
import { courseEnd, dailyMg, quantityFor } from '../../shared/dose';
import { evaluate, highKeys, unacknowledged, type RunningCourse, type SafetyItem, type Warning } from '../../shared/prescription-safety';
import { padSequence, yearlySequenceName } from '../../shared/sequence';
import * as auditService from '../audit/audit.service';
import * as encounterService from '../encounter/encounter.service';
import * as intakeService from '../intake/intake.service';
import * as drugCatalogService from '../drug-catalog/drug-catalog.service';
import type { DrugRow } from '../drug-catalog/drug-catalog.repository';
import * as repo from './prescription.repository';
import {
  ACK_REASON_MAX, CODE_ALPHABET, CODE_LENGTH, COURSE_LOOKBACK_DAYS, MAX_DIAGNOSES, MAX_ITEMS, NUMBER_PREFIX, NUMBER_WIDTH, PRESCRIPTION_ENTITY, SEQUENCE_BASE,
  WEIGHT_MAX_AGE_DAYS,
} from './prescription.constants';

/**
 * 053 (MVP v1.51 §28): prescriptions drafted and issued in a visit. The visit module never imports this one (one-way: this
 * module reads visits through the encounter service and registers its own hooks and timeline). Every rule of §28.2 lives here:
 * the window (RX2), who may write and issue (RX3), the lines and their snapshots (RX6), the diagnoses (RX5), issue with its
 * number, code and snapshots (RX7), immutability, cancel and *Correct* (RX8), the warnings and their acknowledgement (RX9–RX10)
 * and the outright refusals (RX11). The generic audit middleware records the plain writes and the sensitive read.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
  /** 028: a support session's id — prescriptions are never written in one (RX22). */
  sid?: string;
}

/** `own` = §20 qualifier (a): the visits the caller provides. */
export type Scope = 'all' | 'own';

/** How the caller reads visits (the visit list follows the visit's own read — the assistant reaches her branch's open visits). */
export interface VisitAccess {
  scope: Scope;
  widen: boolean;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

const NO_META: RequestMeta = { ip_address: null, user_agent: null };

type Decimal = Prisma.Decimal | null | undefined;
const num = (value: Decimal | number): number | null => (value === null || value === undefined ? null : Number(value));

const nameOf = (u: { id: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null } | null) =>
  u ? { id: u.id, name: `${u.first_name} ${u.last_name}`.trim(), name_ar: u.first_name_ar ? `${u.first_name_ar} ${u.last_name_ar ?? ''}`.trim() : null } : null;

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

const refuseSupportSession = (actor: Actor) => {
  if (actor.sid) throw new AppError(403, 'errors.support_session_read_only');
};

// ---- the window (RX2) ---------------------------------------------------------------------------------------------------

export interface VisitWindow {
  status: string;
  encounter_date: Date;
  end_time: Date | null;
}

/**
 * RX2 (D1): a visit In-progress (a reopened one counts), or Completed on the same local day — the day it was completed, in
 * the organisation's time zone — takes drafts, edits and issues; anything else is closed.
 */
export const windowOpen = (visit: VisitWindow, timeZone: string, now: Date = new Date()): boolean => {
  if (visit.status === 'in_progress') return true;
  if (visit.status !== 'completed') return false;
  const completedOn = visit.end_time ? dateInZone(visit.end_time, timeZone) : isoDate(visit.encounter_date);
  return completedOn === dateInZone(now, timeZone);
};

const assertWindow = (visit: VisitWindow, timeZone: string) => {
  if (!windowOpen(visit, timeZone)) throw conflict('prescription.visit_closed');
};

// ---- presenters ---------------------------------------------------------------------------------------------------------

const toItem = (item: repo.PrescriptionRow['items'][number]) => ({
  id: item.id,
  position: item.position,
  drug_catalog_item_id: item.drug_catalog_item_id,
  generic_name: item.generic_name,
  generic_name_ar: item.generic_name_ar,
  form: item.form,
  strength: item.strength,
  route: item.route,
  safety_classes: item.safety_classes,
  dose: Number(item.dose),
  dose_unit: item.dose_unit,
  frequency: item.frequency,
  prn: item.prn,
  prn_reason: item.prn_reason,
  duration_days: item.duration_days,
  quantity: num(item.quantity),
  quantity_unit: item.quantity_unit,
  mg_per_kg: num(item.mg_per_kg),
  instructions_en: item.instructions_en,
  instructions_ar: item.instructions_ar,
  substitution_allowed: item.substitution_allowed,
  indication: item.indication,
});

/** RX5: a draft shows the live links only; an issued prescription keeps its copies (a removed finding is marked). */
const diagnosesOf = (row: repo.PrescriptionRow) =>
  row.diagnoses
    .filter((d) => row.status !== 'draft' || d.diagnosis.deleted_at === null)
    .map((d) => ({ diagnosis_id: d.diagnosis_id, code: d.code, name: d.name, name_ar: d.name_ar, removed: d.diagnosis.deleted_at !== null }));

export const toPrescription = (row: repo.PrescriptionRow, extra: { warnings?: Warning[]; in_window?: boolean | null } = {}) => ({
  id: row.id,
  encounter_id: row.encounter_id,
  encounter_number: row.encounter.encounter_number,
  patient_id: row.patient_id,
  branch_id: row.branch_id,
  status: row.status,
  number: row.number,
  verification_code: row.verification_code,
  issued_at: row.issued_at,
  cancelled_at: row.cancelled_at,
  cancel_reason: row.cancel_reason,
  cancelled_by: nameOf(row.canceller),
  supersedes_id: row.supersedes_id,
  superseded_by_id: row.superseded_by && !row.superseded_by.deleted_at ? row.superseded_by.id : null,
  payment_route: row.payment_route,
  coverage_snapshot: row.coverage_snapshot,
  patient_age_months: row.patient_age_months,
  weight_kg: num(row.weight_kg),
  weight_on: row.weight_on ? isoDate(row.weight_on) : null,
  allergies_snapshot: row.allergies_snapshot,
  prescriber: nameOf(row.prescriber),
  prescriber_snapshot: row.prescriber_snapshot,
  print_language: row.print_language,
  notes: row.notes,
  safety_acknowledgements: row.safety_acknowledgements,
  /** §21 Prescriptions 2: an issued prescription of a visit cancelled later stays, marked. */
  visit_cancelled: row.encounter.status === 'cancelled',
  items: row.items.map(toItem),
  diagnoses: diagnosesOf(row),
  /** RX9: every draft answer carries the current warnings; issued and cancelled ones keep what was shown in `safety_acknowledgements`. */
  warnings: row.status === 'draft' ? (extra.warnings ?? []) : [],
  /** RX2: whether the visit takes drafts, edits, issues and corrections now (`null` when not worked out). */
  in_window: extra.in_window ?? null,
  created_by: row.created_by,
  created_at: row.created_at,
  updated_at: row.updated_at,
});
export type PrescriptionView = ReturnType<typeof toPrescription>;

// ---- the patient context of the checks (RX9) ----------------------------------------------------------------------------

/** Whole months and years between the date of birth and `today` (`YYYY-MM-DD`). */
export const ageOn = (dateOfBirth: Date | null, today: string): { years: number; months: number } | null => {
  if (!dateOfBirth) return null;
  const [by, bm, bd] = isoDate(dateOfBirth).split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const months = Math.max(0, (ty - by) * 12 + (tm - bm) - (td < bd ? 1 : 0));
  return { years: Math.floor(months / 12), months };
};

interface Context {
  timeZone: string;
  today: string;
  patient: repo.PatientRow;
  coverage: repo.CoverageRow | null;
  courses: RunningCourse[];
  catalog: Map<string, DrugRow>;
}

/** RX9: the patient's issued courses still running today (`issued_at` + the line's days ≥ today). */
const runningCourses = async (patientId: string, organizationId: string, timeZone: string, today: string): Promise<RunningCourse[]> => {
  const since = parseDate(addDays(today, -COURSE_LOOKBACK_DAYS));
  const rows = await repo.findIssuedSince(patientId, organizationId, since);
  return rows.flatMap((p) =>
    p.items.flatMap((item) => {
      const end = p.issued_at ? courseEnd(dateInZone(p.issued_at, timeZone), item.frequency, item.duration_days) : null;
      return end !== null && end >= today ? [{ number: p.number ?? '', generic_name: item.generic_name, safety_classes: item.safety_classes, ends_on: end }] : [];
    }),
  );
};

const contextFor = async (patientId: string, organizationId: string, catalogIds: readonly string[], timeZone?: string): Promise<Context> => {
  const tz = timeZone ?? (await repo.findTimezone(organizationId));
  const today = dateInZone(new Date(), tz);
  const [patient, coverage, courses, catalog] = await Promise.all([
    repo.findPatient(patientId, organizationId),
    repo.findCurrentCoverage(patientId, organizationId),
    runningCourses(patientId, organizationId, tz, today),
    drugCatalogService.findByIds(organizationId, catalogIds),
  ]);
  if (!patient) throw notFound('errors.patient_not_found');
  return { timeZone: tz, today, patient, coverage, courses, catalog };
};

const coverageExpired = (ctx: Context) =>
  ctx.coverage?.file_type === 'insurance' && !!ctx.coverage.card_expiry && isoDate(ctx.coverage.card_expiry) < ctx.today;

const safetyItemOf = (item: repo.PrescriptionRow['items'][number], catalog: Map<string, DrugRow>): SafetyItem => {
  const entry = item.drug_catalog_item_id ? catalog.get(item.drug_catalog_item_id) : undefined;
  const freeText = !item.drug_catalog_item_id;
  return {
    position: item.position,
    generic_name: item.generic_name,
    safety_classes: item.safety_classes,
    free_text: freeText,
    daily_mg: freeText
      ? null
      : dailyMg({
          dose: Number(item.dose), dose_unit: item.dose_unit, frequency: item.frequency,
          strength_mg: num(entry?.strength_mg), strength_per_ml: num(entry?.strength_per_ml),
        }),
    max_daily_mg_adult: num(entry?.max_daily_mg_adult),
    min_age_years: num(entry?.min_age_years),
    pregnancy: entry?.pregnancy ?? 'none',
  };
};

/** RX9: the warnings of one draft in its patient's context. */
const warningsOf = (row: repo.PrescriptionRow, ctx: Context): Warning[] =>
  evaluate({
    allergies: ctx.patient.allergies,
    chronic_conditions: ctx.patient.chronic_conditions,
    current_medications: ctx.patient.current_medications,
    age_years: ageOn(ctx.patient.date_of_birth, ctx.today)?.years ?? null,
    items: row.items.map((item) => safetyItemOf(item, ctx.catalog)),
    running_courses: ctx.courses,
    payment_route: row.payment_route,
    diagnosis_count: row.diagnoses.filter((d) => d.diagnosis.deleted_at === null).length,
    coverage_expired: coverageExpired(ctx),
  });

const catalogIdsOf = (rows: readonly repo.PrescriptionRow[]) =>
  rows.flatMap((r) => (r.status === 'draft' ? r.items.flatMap((i) => (i.drug_catalog_item_id ? [i.drug_catalog_item_id] : [])) : []));

/** A draft with its warnings worked out (one context). */
const presentDraft = async (row: repo.PrescriptionRow, organizationId: string, inWindow: boolean | null = null) => {
  if (row.status !== 'draft') return toPrescription(row, { in_window: inWindow });
  const ctx = await contextFor(row.patient_id, organizationId, catalogIdsOf([row]));
  return toPrescription(row, { warnings: warningsOf(row, ctx), in_window: inWindow });
};

// ---- guards -------------------------------------------------------------------------------------------------------------

const assertActivePatient = (patient: { status: string } | null) => {
  if (!patient) throw notFound('errors.patient_not_found');
  // RX11: never for an inactive or deceased patient (earlier prescriptions stay readable and printable).
  if (patient.status !== 'active') throw conflict('prescription.patient_inactive');
};

const loadPrescription = async (id: string, actor: Actor) => {
  const row = await repo.findById(id, actor.organization_id);
  if (!row) throw notFound('prescription.not_found');
  return row;
};

/** RX3 / §6 rule 35: the prescription's visit, reachable for a write by this caller (own visits for the Doctor, their branches). */
const visitForWrite = (encounterId: string, actor: Actor, scope: Scope) => encounterService.getEncounterForAction(encounterId, actor, scope);

// ---- lines and diagnoses (RX5, RX6) -------------------------------------------------------------------------------------

/**
 * RX6: the lines of a draft from the request — a catalogue entry (active, not controlled; its name, form, strength, route and
 * classes copied, its defaults used for what the request leaves out) or a typed drug (name and form; never a controlled
 * entry's name, RX11). Every line needs a dose, a unit and a frequency; days unless `stat`; a reason with PRN. The quantity
 * defaults to `quantityFor`.
 */
const buildItems = async (inputs: unknown, organizationId: string): Promise<repo.ItemData[]> => {
  const list = (Array.isArray(inputs) ? inputs : []) as Record<string, unknown>[];
  if (list.length > MAX_ITEMS) throw validationError([{ field: 'items', key: 'prescription.too_many_items', params: { max: MAX_ITEMS } }]);
  const ids = list.flatMap((i) => (typeof i.drug_catalog_item_id === 'string' && i.drug_catalog_item_id !== '' ? [i.drug_catalog_item_id] : []));
  const catalog = await drugCatalogService.findByIds(organizationId, ids);
  const controlled = list.length > ids.length ? await drugCatalogService.controlledFoldedNames(organizationId) : new Set<string>();
  const failures: FieldFailure[] = [];

  const items = list.map((input, index): repo.ItemData | null => {
    const at = (field: string) => `items[${index}].${field}`;
    const id = typeof input.drug_catalog_item_id === 'string' && input.drug_catalog_item_id !== '' ? input.drug_catalog_item_id : null;
    const entry = id ? catalog.get(id) : undefined;
    if (id && !entry) {
      failures.push({ field: at('drug_catalog_item_id'), key: 'drug_catalog.not_found' });
      return null;
    }
    if (entry?.controlled) {
      failures.push({ field: at('drug_catalog_item_id'), key: 'prescription.controlled_drug' });
      return null;
    }
    if (entry && !entry.is_active) {
      failures.push({ field: at('drug_catalog_item_id'), key: 'prescription.drug_inactive' });
      return null;
    }
    const genericName = entry ? entry.generic_name : text(input.generic_name);
    const form = (entry ? entry.form : (input.form as $Enums.DrugForm | undefined)) ?? null;
    if (!genericName) failures.push({ field: at('generic_name'), key: 'validation.required' });
    else if (!entry && controlled.has(foldSearchText(genericName))) failures.push({ field: at('generic_name'), key: 'prescription.controlled_drug' });
    if (!form) failures.push({ field: at('form'), key: 'validation.required' });

    const dose = typeof input.dose === 'number' ? input.dose : entry?.default_dose != null ? Number(entry.default_dose) : null;
    const doseUnit = (input.dose_unit as $Enums.DoseUnit | undefined) ?? entry?.dose_unit ?? null;
    const frequency = (input.frequency as $Enums.DoseFrequency | undefined) ?? entry?.default_frequency ?? null;
    const duration = 'duration_days' in input ? ((input.duration_days as number | null) ?? null) : (entry?.default_duration_days ?? null);
    const prn = input.prn === true;
    const prnReason = prn ? text(input.prn_reason) : null;
    if (dose === null) failures.push({ field: at('dose'), key: 'validation.required' });
    if (!doseUnit) failures.push({ field: at('dose_unit'), key: 'validation.required' });
    if (!frequency) failures.push({ field: at('frequency'), key: 'validation.required' });
    if (frequency && frequency !== 'stat' && duration === null) failures.push({ field: at('duration_days'), key: 'prescription.duration_required' });
    if (prn && !prnReason) failures.push({ field: at('prn_reason'), key: 'prescription.prn_reason_required' });
    if (!genericName || !form || dose === null || !doseUnit || !frequency) return null;

    const computed = quantityFor({ dose, dose_unit: doseUnit, frequency, duration_days: duration, form });
    const quantity = typeof input.quantity === 'number' ? input.quantity : (computed?.quantity ?? null);
    const quantityUnit = (input.quantity_unit as $Enums.QuantityUnit | undefined) ?? (quantity !== null ? (computed?.unit ?? 'other') : null);
    const instructions = (field: 'instructions_en' | 'instructions_ar', fallback: string | null | undefined) =>
      field in input ? text(input[field]) : (fallback ?? null);

    return {
      position: index + 1,
      drug_catalog_item_id: entry ? entry.id : null,
      generic_name: genericName,
      generic_name_ar: entry ? entry.generic_name_ar : text(input.generic_name_ar),
      form,
      strength: entry ? entry.strength : text(input.strength),
      route: entry ? entry.route : ((input.route as $Enums.DrugRoute | undefined) ?? 'oral'),
      safety_classes: entry ? [...entry.safety_classes] : [],
      dose,
      dose_unit: doseUnit,
      frequency,
      prn,
      prn_reason: prnReason,
      duration_days: duration,
      quantity,
      quantity_unit: quantityUnit,
      instructions_en: instructions('instructions_en', entry?.default_instructions_en),
      instructions_ar: instructions('instructions_ar', entry?.default_instructions_ar),
      substitution_allowed: input.substitution_allowed !== false,
      indication: text(input.indication),
    };
  });
  if (failures.length > 0) throw validationError(failures);
  return items as repo.ItemData[];
};

/**
 * RX5: the diagnoses a prescription names — diagnosis-kind findings of the same visit only (else 422). Without a list, the
 * visit's confirmed primary diagnoses are linked. The code and names are copied.
 */
const linkDiagnoses = async (encounterId: string, organizationId: string, requested: unknown): Promise<repo.DiagnosisLink[]> => {
  const findings = await repo.findVisitDiagnoses(encounterId, organizationId);
  const linkOf = (f: (typeof findings)[number]): repo.DiagnosisLink => ({ diagnosis_id: f.id, code: f.code, name: f.name, name_ar: f.name_ar });
  if (requested === undefined || requested === null) return findings.filter((f) => f.type === 'primary' && f.certainty === 'confirmed').map(linkOf);
  const ids = [...new Set(requested as string[])].slice(0, MAX_DIAGNOSES);
  const byId = new Map(findings.map((f) => [f.id, f]));
  const foreign = ids.filter((id) => !byId.has(id));
  if (foreign.length > 0) throw new AppError(422, 'prescription.diagnosis_not_in_visit', [{ field: 'diagnosis_ids', key: 'prescription.diagnosis_not_in_visit' }]);
  return ids.map((id) => linkOf(byId.get(id)!));
};

const languageOf = (value: unknown, patient: { preferred_language: string }): string =>
  value === 'en' || value === 'ar' ? value : patient.preferred_language === 'en' ? 'en' : 'ar';

// ---- reads --------------------------------------------------------------------------------------------------------------

/** RX15: the print's letterhead and patient box (the logo is read by any member from `/organizations/:id/logo`). */
export const letterheadOf = async (organizationId: string, branchId: string, patientId: string) => {
  const [clinic, branch, patient] = await repo.findLetterhead(organizationId, branchId, patientId);
  return {
    clinic: clinic
      ? {
          id: clinic.id, name: clinic.name, name_ar: clinic.name_ar, license_number: clinic.license_number, phone: clinic.phone,
          paper_size: clinic.prescription_paper_size, has_logo: !!clinic.logo,
        }
      : null,
    branch,
    patient: patient ? { ...patient, date_of_birth: patient.date_of_birth ? isoDate(patient.date_of_birth) : null } : null,
  };
};
export type Letterhead = Awaited<ReturnType<typeof letterheadOf>>;

/**
 * `GET /encounters/:id/prescriptions` — the visit must be readable by the caller (the visit list follows the visit's read);
 * every draft carries its warnings. With the window state and what the caller may do at issue (RX3: provider, licence).
 */
export const listForEncounter = async (encounterId: string, actor: Actor, access: VisitAccess) => {
  const visit = await encounterService.getEncounter(encounterId, actor, access.scope, access.widen);
  const timeZone = await repo.findTimezone(actor.organization_id);
  const [rows, user, letterhead] = await Promise.all([
    repo.listByEncounter(visit.id, actor.organization_id),
    repo.findUser(actor.id, actor.organization_id),
    letterheadOf(actor.organization_id, visit.branch_id, visit.patient_id),
  ]);
  const inWindow = windowOpen(visit, timeZone);
  const drafts = rows.filter((r) => r.status === 'draft');
  const ctx = drafts.length > 0 ? await contextFor(visit.patient_id, actor.organization_id, catalogIdsOf(drafts), timeZone) : null;
  return {
    prescriptions: rows.map((row) => toPrescription(row, { warnings: ctx && row.status === 'draft' ? warningsOf(row, ctx) : [], in_window: inWindow })),
    window_open: inWindow,
    issuer: { is_provider: !!user?.is_provider, has_license: !!user?.license_number?.trim() },
    letterhead,
  };
};

/** `GET /patients/:id/prescriptions` — the patient's issued and cancelled prescriptions (clinic-wide, like the patient file). */
export const listForPatient = async (patientId: string, actor: Actor) => {
  const patient = await repo.findPatient(patientId, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return (await repo.listByPatient(patientId, actor.organization_id, 200)).map((row) => toPrescription(row));
};

/** `GET /prescriptions/:id` — a sensitive read (the audit middleware records it); with the print's letterhead. */
export const getOne = async (id: string, actor: Actor) => {
  const row = await loadPrescription(id, actor);
  const [view, letterhead] = await Promise.all([presentDraft(row, actor.organization_id), letterheadOf(actor.organization_id, row.branch_id, row.patient_id)]);
  return { ...view, letterhead };
};

// ---- drafts (RX2–RX6) ---------------------------------------------------------------------------------------------------

/** `POST /encounters/:id/prescriptions` — a new draft in a visit inside the window (RX4: several per visit). */
export const createDraft = async (encounterId: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  refuseSupportSession(actor);
  const visit = await visitForWrite(encounterId, actor, scope);
  const timeZone = await repo.findTimezone(actor.organization_id);
  assertWindow(visit, timeZone);
  const patient = await repo.findPatient(visit.patient_id, actor.organization_id);
  assertActivePatient(patient);
  const [items, diagnoses, coverage] = await Promise.all([
    buildItems(body.items, actor.organization_id),
    linkDiagnoses(visit.id, actor.organization_id, body.diagnosis_ids),
    repo.findCurrentCoverage(visit.patient_id, actor.organization_id),
  ]);
  const row = await repo.createDraft(
    actor.organization_id,
    {
      branch_id: visit.branch_id,
      patient_id: visit.patient_id,
      encounter_id: visit.id,
      prescriber_id: actor.id,
      created_by: actor.id,
      // RX7: the route defaults from the patient's current coverage file type.
      payment_route: (body.payment_route as $Enums.PrescriptionPaymentRoute | undefined) ?? (coverage?.file_type === 'insurance' ? 'insurance' : 'cash'),
      print_language: languageOf(body.print_language, patient!),
      notes: text(body.notes),
    },
    items,
    diagnoses,
  );
  return presentDraft(row, actor.organization_id, true);
};

/** `PUT /prescriptions/:id` — a draft's edit at the version the editor saw (`expected_updated_at`; 409 `stale_update` otherwise). */
export const updateDraft = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  refuseSupportSession(actor);
  const row = await loadPrescription(id, actor);
  if (row.status !== 'draft') throw conflict('prescription.not_draft');
  const visit = await visitForWrite(row.encounter_id, actor, scope);
  assertWindow(visit, await repo.findTimezone(actor.organization_id));
  const items = 'items' in body ? await buildItems(body.items, actor.organization_id) : null;
  const diagnoses = 'diagnosis_ids' in body ? await linkDiagnoses(visit.id, actor.organization_id, body.diagnosis_ids ?? []) : null;
  const data: Prisma.PrescriptionUncheckedUpdateManyInput = {
    ...(body.payment_route !== undefined ? { payment_route: body.payment_route as $Enums.PrescriptionPaymentRoute } : {}),
    ...(body.print_language !== undefined ? { print_language: body.print_language === 'en' ? 'en' : 'ar' } : {}),
    ...('notes' in body ? { notes: text(body.notes) } : {}),
  };
  const updated = await repo.updateDraft(id, actor.organization_id, new Date(body.expected_updated_at as string), data, items, diagnoses);
  if (!updated) throw conflict('prescription.stale_update');
  return presentDraft(updated, actor.organization_id, true);
};

/** `DELETE /prescriptions/:id` — a draft is discarded (soft, RX8); an issued one is cancelled instead. */
export const discardDraft = async (id: string, actor: Actor, scope: Scope) => {
  refuseSupportSession(actor);
  const row = await loadPrescription(id, actor);
  if (row.status !== 'draft') throw conflict('prescription.not_draft');
  await visitForWrite(row.encounter_id, actor, scope);
  if (!(await repo.discard(id, actor.organization_id))) throw conflict('prescription.not_draft');
  return { id };
};

// ---- issue (RX3, RX7, RX10, RX11) ---------------------------------------------------------------------------------------

const verificationCode = (): string => Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

const isUniqueViolation = (err: unknown) => !!err && typeof err === 'object' && (err as { code?: string }).code === 'P2002';

const coverageSnapshotOf = (coverage: repo.CoverageRow | null) =>
  coverage && coverage.file_type === 'insurance'
    ? {
        insurer_id: coverage.insurance_company?.id ?? null,
        insurer_name: coverage.insurance_company?.name ?? null,
        insurer_name_ar: coverage.insurance_company?.name_ar ?? null,
        member_number: coverage.member_number,
        policy_number: coverage.policy_number,
        policy_name: coverage.policy_name,
        card_expiry: coverage.card_expiry ? isoDate(coverage.card_expiry) : null,
      }
    : null;

/**
 * `POST /prescriptions/:id/issue` `{ acknowledged[], ack_reason?, expected_updated_at? }` — the issuer is the signed-in provider
 * with a licence (RX3); the visit is inside the window (RX2); the patient active, a line at least, no deactivated or controlled
 * entry (RX11); every high warning acknowledged (RX10 — else 409 with the current list). Then the number, the code and the
 * snapshots (RX7), and what was shown, acknowledged and why (audited with the update).
 */
export const issue = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  refuseSupportSession(actor);
  const row = await loadPrescription(id, actor);
  if (row.status !== 'draft') throw conflict('prescription.not_draft');
  const visit = await visitForWrite(row.encounter_id, actor, scope);
  const timeZone = await repo.findTimezone(actor.organization_id);
  assertWindow(visit, timeZone);

  const user = await repo.findUser(actor.id, actor.organization_id);
  if (!user || !user.is_provider) throw forbidden('errors.providers_only');
  const license = user.license_number?.trim();
  if (!license) throw new AppError(403, 'prescription.license_required', { code: 'license_required' });

  const ctx = await contextFor(row.patient_id, actor.organization_id, row.items.flatMap((i) => (i.drug_catalog_item_id ? [i.drug_catalog_item_id] : [])), timeZone);
  assertActivePatient(ctx.patient);
  if (row.items.length === 0) throw new AppError(422, 'prescription.no_items', { code: 'no_items' });
  const unavailable = row.items.filter((i) => {
    const entry = i.drug_catalog_item_id ? ctx.catalog.get(i.drug_catalog_item_id) : undefined;
    return !!i.drug_catalog_item_id && (!entry || !entry.is_active || entry.controlled);
  });
  if (unavailable.length > 0) throw new AppError(409, 'prescription.drug_unavailable', { code: 'drug_unavailable', positions: unavailable.map((i) => i.position) });

  // RX5: a finding removed since it was linked leaves the draft before anything is checked or copied.
  await repo.dropRemovedDiagnoses(row.id, actor.organization_id);
  const live = { ...row, diagnoses: row.diagnoses.filter((d) => d.diagnosis.deleted_at === null) };
  const warnings = warningsOf(live, ctx);
  const acknowledged = Array.isArray(body.acknowledged) ? (body.acknowledged as string[]) : [];
  const missing = unacknowledged(warnings, acknowledged);
  if (missing.length > 0) {
    throw new AppError(409, 'prescription.warnings_unacknowledged', { code: 'warnings_unacknowledged', warnings, missing: missing.map((w) => w.key) });
  }

  const issuedAt = new Date();
  const age = ageOn(ctx.patient.date_of_birth, ctx.today);
  const weight = await intakeService.latestWeightForPatient(row.patient_id);
  const weightOn = weight ? dateInZone(weight.recorded_at, timeZone) : null;
  const recentWeight = weight && weightOn && daysBetween(weightOn, ctx.today) <= WEIGHT_MAX_AGE_DAYS ? weight : null;
  const high = highKeys(warnings);
  const reason = text(body.ack_reason)?.slice(0, ACK_REASON_MAX) ?? null;
  const expected = typeof body.expected_updated_at === 'string' ? new Date(body.expected_updated_at) : null;

  for (let attempt = 1; ; attempt += 1) {
    try {
      const issued = await repo.issue(
        row.id,
        actor.organization_id,
        expected,
        yearlySequenceName(SEQUENCE_BASE, issuedAt, timeZone),
        (value) => `${NUMBER_PREFIX}${dateInZone(issuedAt, timeZone).slice(0, 4)}-${padSequence(value, NUMBER_WIDTH)}`,
        {
          issued_at: issuedAt,
          verification_code: verificationCode(),
          prescriber_id: actor.id,
          patient_age_months: age?.months ?? null,
          weight_kg: recentWeight ? recentWeight.weight_kg : null,
          weight_on: recentWeight && weightOn ? parseDate(weightOn) : null,
          allergies_snapshot: [...ctx.patient.allergies],
          coverage_snapshot: row.payment_route === 'insurance' ? (coverageSnapshotOf(ctx.coverage) ?? undefined) : undefined,
          prescriber_snapshot: {
            id: user.id,
            name: `${user.first_name} ${user.last_name}`.trim(),
            name_ar: user.first_name_ar ? `${user.first_name_ar} ${user.last_name_ar ?? ''}`.trim() : null,
            specialty: user.specialty ?? null,
            license_number: license,
          },
          safety_acknowledgements: {
            shown: warnings as unknown as Prisma.InputJsonValue,
            acknowledged: acknowledged.filter((key) => high.includes(key)),
            reason,
          },
        },
      );
      if (!issued) throw conflict('prescription.stale_update');
      return toPrescription(issued, { in_window: true });
    } catch (err) {
      // A verification code already used by the organisation (one in 10^12): take another one.
      if (isUniqueViolation(err) && attempt < 3) continue;
      throw err;
    }
  }
};

// ---- cancel and correct (RX8) -------------------------------------------------------------------------------------------

/** `POST /prescriptions/:id/cancel` `{ reason }` — issued → cancelled; the number is never reused; a reprint says CANCELLED. */
export const cancel = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  refuseSupportSession(actor);
  const row = await loadPrescription(id, actor);
  if (row.status !== 'issued') throw conflict('prescription.not_issued');
  await visitForWrite(row.encounter_id, actor, scope);
  const reason = text(body.reason) ?? '';
  if (!(await repo.cancel(id, actor.organization_id, actor.id, reason))) throw conflict('prescription.not_issued');
  return toPrescription((await repo.findById(id, actor.organization_id))!);
};

/**
 * `POST /prescriptions/:id/correct` `{ reason }` — only inside the window (RX2): cancels the issued prescription and opens a
 * draft copy linked by `supersedes_id`, in one step (lines and live diagnoses copied; the issuer becomes its prescriber).
 */
export const correct = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  const row = await loadPrescription(id, actor);
  if (row.status !== 'issued') throw conflict('prescription.not_issued');
  const visit = await visitForWrite(row.encounter_id, actor, scope);
  assertWindow(visit, await repo.findTimezone(actor.organization_id));
  const items: repo.ItemData[] = row.items.map((i) => ({
    position: i.position,
    drug_catalog_item_id: i.drug_catalog_item_id,
    generic_name: i.generic_name,
    generic_name_ar: i.generic_name_ar,
    form: i.form,
    strength: i.strength,
    route: i.route,
    safety_classes: [...i.safety_classes],
    dose: i.dose,
    dose_unit: i.dose_unit,
    frequency: i.frequency,
    prn: i.prn,
    prn_reason: i.prn_reason,
    duration_days: i.duration_days,
    quantity: i.quantity,
    quantity_unit: i.quantity_unit,
    mg_per_kg: i.mg_per_kg,
    instructions_en: i.instructions_en,
    instructions_ar: i.instructions_ar,
    substitution_allowed: i.substitution_allowed,
    indication: i.indication,
  }));
  const diagnoses = row.diagnoses
    .filter((d) => d.diagnosis.deleted_at === null)
    .map((d) => ({ diagnosis_id: d.diagnosis_id, code: d.code, name: d.name, name_ar: d.name_ar }));
  const result = await repo.correct(
    id,
    actor.organization_id,
    actor.id,
    text(body.reason) ?? '',
    {
      branch_id: row.branch_id,
      patient_id: row.patient_id,
      encounter_id: row.encounter_id,
      prescriber_id: actor.id,
      created_by: actor.id,
      payment_route: row.payment_route,
      print_language: row.print_language,
      notes: row.notes,
    },
    items,
    diagnoses,
  );
  if (!result) throw conflict('prescription.not_issued');
  // The middleware records the cancel (an update of this prescription); the new draft is recorded here.
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'create',
    entity_type: PRESCRIPTION_ENTITY,
    entity_id: result.draft.id,
    description: `correct ${row.number ?? row.id}`,
    changes: { supersedes_id: { before: null, after: id }, status: { before: null, after: 'draft' }, items: { before: null, after: items.length } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return { cancelled: toPrescription(result.cancelled), draft: await presentDraft(result.draft, actor.organization_id, true) };
};

// ---- the visit was cancelled (§21 Prescriptions 2) ----------------------------------------------------------------------

/** A clinical hook: the visit's drafts are discarded (each recorded); its issued prescriptions stay, marked "visit cancelled". */
export const discardForCancelledVisit = async (ctx: { actor: { id: string; organization_id: string; branch_id: string }; encounter: { id: string } }) => {
  const ids = await repo.discardDraftsOfEncounter(ctx.encounter.id, ctx.actor.organization_id);
  for (const prescriptionId of ids) {
    await auditService.record({
      organization_id: ctx.actor.organization_id,
      branch_id: ctx.actor.branch_id,
      user_id: ctx.actor.id,
      action: 'delete',
      entity_type: PRESCRIPTION_ENTITY,
      entity_id: prescriptionId,
      description: `visit ${ctx.encounter.id} cancelled — draft discarded`,
      changes: { deleted_at: { before: null, after: new Date().toISOString() } },
    });
  }
};
