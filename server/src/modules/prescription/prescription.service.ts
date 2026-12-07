import { randomInt } from 'crypto';
import { selectedAssets } from '../user/provider-assets.service';
import type { $Enums, Prisma } from '@prisma/client';
import { AppError, conflict, forbidden, notFound, validationError, type FieldFailure } from '../../shared/errors';
import { foldSearchText } from '../../shared/arabic';
import { addDays, dateInZone, daysBetween, isoDate, parseDate } from '../../shared/time';
import { courseEnd, dailyMg, defaultMgPerKg, doseFromWeight, dosedByWeight, isChild, mgPerDose, quantityFor, weightFresh } from '../../shared/dose';
import { evaluate, highKeys, unacknowledged, type RunningCourse, type SafetyItem, type Warning } from '../../shared/prescription-safety';
import { padSequence, yearlySequenceName } from '../../shared/sequence';
import * as auditService from '../audit/audit.service';
import { worksIn } from '../branch/branch.service';
import * as encounterService from '../encounter/encounter.service';
import * as intakeService from '../intake/intake.service';
import * as drugCatalogService from '../drug-catalog/drug-catalog.service';
import type { DrugRow } from '../drug-catalog/drug-catalog.repository';
import * as messageService from '../message/message.service';
import * as templateService from '../message-template/message-template.service';
import * as prescriptionSetService from '../prescription-set/prescription-set.service';
import type { SkippedLine } from '../prescription-set/prescription-set.service';
import * as repo from './prescription.repository';
import { assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';
import { lockCareEpisodeForEncounter } from '../care-episode/care-episode.lock';
import {
  ACK_REASON_MAX, CODE_ALPHABET, CODE_LENGTH, COURSE_LOOKBACK_DAYS, DEFAULT_SEND_CHANNEL, MAX_DIAGNOSES, MAX_ITEMS, NUMBER_PREFIX, NUMBER_WIDTH,
  PRESCRIPTION_ENTITY, PRESCRIPTION_TEMPLATE_TYPE, SEND_CHANNELS, SEQUENCE_BASE,
} from './prescription.constants';

/**
 * 053 (MVP v1.51 §28): prescriptions drafted and issued in a visit. The visit module never imports this one (one-way: this
 * module reads visits through the encounter service and registers its own hooks and timeline). Every rule of §28.2 lives here:
 * the window (RX2), who may write and issue (RX3), the lines and their snapshots (RX6), the diagnoses (RX5), issue with its
 * number, code and snapshots (RX7), immutability, cancel and *Correct* (RX8), the warnings and their acknowledgement (RX9–RX10)
 * and the outright refusals (RX11). The generic audit middleware records the plain writes and the sensitive read.
 * Phase 1b: a draft from a set (RX18) or a repeat (RX19), child dosing from the intake weight (RX14), the front desk's reach of
 * today's issued prescriptions (RX16), sending one to the patient through the message service (RX17), the allergy status and
 * pregnancy flag in the checks (RX21), and the patient's running courses for the *On course* chip (RX20).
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

/**
 * Phase 1b (RX14): what a draft line's child-dose hint computes with — the entry's strength and paediatric limits (`null` for a
 * typed line, an entry not loaded, or an issued prescription).
 */
const limitsOf = (entry: DrugRow | undefined) =>
  entry
    ? {
        strength_mg: num(entry.strength_mg),
        strength_per_ml: num(entry.strength_per_ml),
        paed_mg_per_kg_dose_min: num(entry.paed_mg_per_kg_dose_min),
        paed_mg_per_kg_dose_max: num(entry.paed_mg_per_kg_dose_max),
        paed_max_mg_per_kg_day: num(entry.paed_max_mg_per_kg_day),
        paed_max_single_mg: num(entry.paed_max_single_mg),
      }
    : null;

const toItem = (item: repo.PrescriptionRow['items'][number], catalog?: Map<string, DrugRow>) => ({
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
  limits: catalog && item.drug_catalog_item_id ? limitsOf(catalog.get(item.drug_catalog_item_id)) : null,
});

/** RX5: a draft shows the live links only; an issued prescription keeps its copies (a removed finding is marked). */
const diagnosesOf = (row: repo.PrescriptionRow) =>
  row.diagnoses
    .filter((d) => row.status !== 'draft' || d.diagnosis.deleted_at === null)
    .map((d) => ({ diagnosis_id: d.diagnosis_id, code: d.code, name: d.name, name_ar: d.name_ar, removed: d.diagnosis.deleted_at !== null }));

export const toPrescription = (row: repo.PrescriptionRow, extra: { warnings?: Warning[]; in_window?: boolean | null; catalog?: Map<string, DrugRow> } = {}) => ({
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
  /** Phase 1b (RX21): the allergy status at issue — the print says "None known" / "Not recorded" (`null` before 1b). */
  allergy_status_snapshot: row.allergy_status_snapshot,
  prescriber: nameOf(row.prescriber),
  prescriber_snapshot: row.prescriber_snapshot,
  print_language: row.print_language,
  notes: row.notes,
  safety_acknowledgements: row.safety_acknowledgements,
  /** §21 Prescriptions 2: an issued prescription of a visit cancelled later stays, marked. */
  visit_cancelled: row.encounter.status === 'cancelled',
  items: row.items.map((item) => toItem(item, row.status === 'draft' ? extra.catalog : undefined)),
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

/**
 * Phase 1b (RX14): how a child is dosed in this visit — the age, whether that is a child (under 12), the latest intake weight with
 * its day, how old it is and whether it is recent enough (30 days) to dose by.
 */
export interface Dosing {
  age_years: number | null;
  child: boolean;
  weight_kg: number | null;
  weight_on: string | null;
  weight_age_days: number | null;
  weight_fresh: boolean;
}

export const dosingOf = (dateOfBirth: Date | null, weight: { weight_kg: number; recorded_at: Date } | null, today: string, timeZone: string): Dosing => {
  const age = ageOn(dateOfBirth, today)?.years ?? null;
  const weightOn = weight ? dateInZone(weight.recorded_at, timeZone) : null;
  const ageDays = weightOn ? daysBetween(weightOn, today) : null;
  return { age_years: age, child: isChild(age), weight_kg: weight?.weight_kg ?? null, weight_on: weightOn, weight_age_days: ageDays, weight_fresh: weightFresh(ageDays) };
};

interface Context {
  timeZone: string;
  today: string;
  patient: repo.PatientRow;
  coverage: repo.CoverageRow | null;
  /** Each with its prescription's id, so a prescription is never checked against its own course. */
  courses: CourseOf[];
  catalog: Map<string, DrugRow>;
  /** Phase 1b (RX14): the age and the intake weight. */
  dosing: Dosing;
}

/** A running course with the prescription it belongs to. */
type CourseOf = RunningCourse & { prescription_id: string };

const coursesOf = async (patientId: string, organizationId: string, timeZone: string, today: string): Promise<CourseOf[]> => {
  const since = parseDate(addDays(today, -COURSE_LOOKBACK_DAYS));
  const rows = await repo.findIssuedSince(patientId, organizationId, since);
  return rows.flatMap((p) =>
    p.items.flatMap((item) => {
      const end = p.issued_at ? courseEnd(dateInZone(p.issued_at, timeZone), item.frequency, item.duration_days) : null;
      return end !== null && end >= today
        ? [{ prescription_id: p.id, number: p.number ?? '', generic_name: item.generic_name, safety_classes: item.safety_classes, ends_on: end }]
        : [];
    }),
  );
};

/** RX9: the patient's issued courses still running today (`issued_at` + the line's days ≥ today); RX20: the *On course* chip. */
export const runningCourses = async (patientId: string, organizationId: string, timeZone: string, today: string): Promise<RunningCourse[]> =>
  (await coursesOf(patientId, organizationId, timeZone, today)).map(({ prescription_id: _prescription, ...course }) => course);

const contextFor = async (patientId: string, organizationId: string, catalogIds: readonly string[], timeZone?: string): Promise<Context> => {
  const tz = timeZone ?? (await repo.findTimezone(organizationId));
  const today = dateInZone(new Date(), tz);
  const [patient, coverage, courses, catalog, weight] = await Promise.all([
    repo.findPatient(patientId, organizationId),
    repo.findCurrentCoverage(patientId, organizationId),
    coursesOf(patientId, organizationId, tz, today),
    drugCatalogService.findByIds(organizationId, catalogIds),
    intakeService.latestWeightForPatient(patientId),
  ]);
  if (!patient) throw notFound('errors.patient_not_found');
  return { timeZone: tz, today, patient, coverage, courses, catalog, dosing: dosingOf(patient.date_of_birth, weight, today, tz) };
};

const coverageExpired = (ctx: Context) =>
  ctx.coverage?.file_type === 'insurance' && !!ctx.coverage.card_expiry && isoDate(ctx.coverage.card_expiry) < ctx.today;

const safetyItemOf = (item: repo.PrescriptionRow['items'][number], catalog: Map<string, DrugRow>): SafetyItem => {
  const entry = item.drug_catalog_item_id ? catalog.get(item.drug_catalog_item_id) : undefined;
  const freeText = !item.drug_catalog_item_id;
  const strength = { strength_mg: num(entry?.strength_mg), strength_per_ml: num(entry?.strength_per_ml) };
  return {
    position: item.position,
    generic_name: item.generic_name,
    safety_classes: item.safety_classes,
    free_text: freeText,
    daily_mg: freeText ? null : dailyMg({ dose: Number(item.dose), dose_unit: item.dose_unit, frequency: item.frequency, ...strength }),
    // Phase 1b (RX14): one dose in mg and the entry's paediatric limits — the child's checks.
    single_mg: freeText ? null : mgPerDose({ dose: Number(item.dose), dose_unit: item.dose_unit, ...strength }),
    max_daily_mg_adult: num(entry?.max_daily_mg_adult),
    min_age_years: num(entry?.min_age_years),
    pregnancy: entry?.pregnancy ?? 'none',
    paed_mg_per_kg_dose_min: num(entry?.paed_mg_per_kg_dose_min),
    paed_mg_per_kg_dose_max: num(entry?.paed_mg_per_kg_dose_max),
    paed_max_mg_per_kg_day: num(entry?.paed_max_mg_per_kg_day),
    paed_max_single_mg: num(entry?.paed_max_single_mg),
  };
};

/** RX9: the warnings of one draft in its patient's context (phase 1b: the allergy status, the pregnancy flag, the weight). */
const warningsOf = (row: repo.PrescriptionRow, ctx: Context): Warning[] =>
  evaluate({
    allergies: ctx.patient.allergies,
    chronic_conditions: ctx.patient.chronic_conditions,
    current_medications: ctx.patient.current_medications,
    age_years: ctx.dosing.age_years,
    items: row.items.map((item) => safetyItemOf(item, ctx.catalog)),
    // A prescription is never a duplicate of its own course (two tabs issuing one draft: the second reads the first's issue).
    running_courses: ctx.courses.filter((c) => c.prescription_id !== row.id).map(({ prescription_id: _prescription, ...course }) => course),
    payment_route: row.payment_route,
    diagnosis_count: row.diagnoses.filter((d) => d.diagnosis.deleted_at === null).length,
    coverage_expired: coverageExpired(ctx),
    allergy_status: ctx.patient.allergy_status,
    pregnancy_status: ctx.patient.pregnancy_status,
    pregnancy_recorded_days: ctx.patient.pregnancy_status_on ? daysBetween(isoDate(ctx.patient.pregnancy_status_on), ctx.today) : null,
    weight_kg: ctx.dosing.weight_kg,
    weight_age_days: ctx.dosing.weight_age_days,
  });

const catalogIdsOf = (rows: readonly repo.PrescriptionRow[]) =>
  rows.flatMap((r) => (r.status === 'draft' ? r.items.flatMap((i) => (i.drug_catalog_item_id ? [i.drug_catalog_item_id] : [])) : []));

/** A draft with its warnings worked out (one context). */
const presentDraft = async (row: repo.PrescriptionRow, organizationId: string, inWindow: boolean | null = null) => {
  if (row.status !== 'draft') return toPrescription(row, { in_window: inWindow });
  const ctx = await contextFor(row.patient_id, organizationId, catalogIdsOf([row]));
  return toPrescription(row, { warnings: warningsOf(row, ctx), in_window: inWindow, catalog: ctx.catalog });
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
const authorizeEpisodeWrite = (encounterId: string, actor: Actor) => (tx: Prisma.TransactionClient) =>
  assertEncounterProviderResponsible(encounterId, actor, tx);

// ---- lines and diagnoses (RX5, RX6) -------------------------------------------------------------------------------------

/**
 * RX6: the lines of a draft from the request — a catalogue entry (active, not controlled; its name, form, strength, route and
 * classes copied, its defaults used for what the request leaves out) or a typed drug (name and form; never a controlled
 * entry's name, RX11). Every line needs a dose, a unit and a frequency; days unless `stat`; a reason with PRN. The quantity
 * defaults to `quantityFor`. Phase 1b (RX14): with `dosing` (a set or a repeat for a child weighed in the last 30 days), a
 * catalogue line with a mg/kg range is dosed by weight — its mg/kg (or the entry's starting one), mL rounded to 0.5, capped.
 */
const buildItems = async (inputs: unknown, organizationId: string, dosing: Dosing | null = null): Promise<repo.ItemData[]> => {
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

    let dose = typeof input.dose === 'number' ? input.dose : entry?.default_dose != null ? Number(entry.default_dose) : null;
    let doseUnit = (input.dose_unit as $Enums.DoseUnit | undefined) ?? entry?.dose_unit ?? null;
    const frequency = (input.frequency as $Enums.DoseFrequency | undefined) ?? entry?.default_frequency ?? null;
    let mgPerKg = typeof input.mg_per_kg === 'number' ? input.mg_per_kg : null;
    // RX14: a child's line from a set or a repeat is dosed again from today's weight.
    const childDose = entry && frequency && dosing ? childDoseOf(entry, frequency, mgPerKg, dosing) : null;
    if (childDose) {
      dose = childDose.dose;
      doseUnit = childDose.dose_unit;
      mgPerKg = childDose.mg_per_kg;
    }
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
    // A weight dose changes the volume: the quantity follows it (a quantity sent with the old dose is not kept).
    const quantity = typeof input.quantity === 'number' && !childDose ? input.quantity : (computed?.quantity ?? null);
    const quantityUnit = ((childDose ? undefined : (input.quantity_unit as $Enums.QuantityUnit | undefined)) ?? (quantity !== null ? (computed?.unit ?? 'other') : null));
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
      mg_per_kg: mgPerKg,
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
 * RX14: a child's dose of a catalogue entry with a mg/kg range — the line's mg/kg, else the entry's starting one; `null` for an
 * adult, without a weight of the last 30 days, or for an entry dosed otherwise (the warnings then say so).
 */
const childDoseOf = (entry: DrugRow, frequency: $Enums.DoseFrequency, mgPerKg: number | null, dosing: Dosing) => {
  const limits = {
    paed_mg_per_kg_dose_min: num(entry.paed_mg_per_kg_dose_min),
    paed_mg_per_kg_dose_max: num(entry.paed_mg_per_kg_dose_max),
    paed_max_mg_per_kg_day: num(entry.paed_max_mg_per_kg_day),
    paed_max_single_mg: num(entry.paed_max_single_mg),
  };
  if (!dosing.child || !dosing.weight_fresh || dosing.weight_kg === null || !dosedByWeight(limits)) return null;
  const perKg = mgPerKg ?? defaultMgPerKg(limits, frequency);
  if (perKg === null) return null;
  const dose = doseFromWeight({
    weight_kg: dosing.weight_kg, mg_per_kg: perKg, form: entry.form, strength_mg: num(entry.strength_mg), strength_per_ml: num(entry.strength_per_ml),
    max_single_mg: limits.paed_max_single_mg,
  });
  return dose ? { dose: dose.dose, dose_unit: dose.dose_unit as $Enums.DoseUnit, mg_per_kg: perKg } : null;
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
  // Phase 1b: one context always — the drafts' warnings, the child's dosing (RX14) and the running courses (RX20, the strip's chip).
  const ctx = await contextFor(visit.patient_id, actor.organization_id, catalogIdsOf(drafts), timeZone);
  return {
    prescriptions: rows.map((row) => toPrescription(row, { warnings: row.status === 'draft' ? warningsOf(row, ctx) : [], in_window: inWindow, catalog: ctx.catalog })),
    window_open: inWindow,
    issuer: { is_provider: !!user?.is_provider, has_license: !!user?.license_number?.trim() },
    letterhead,
    /** RX14: how a child is dosed in this visit (the editor's hint and *Record weight*). */
    dosing: ctx.dosing,
    /** RX20: the patient's courses still running — the visit strip's *On course* chip. */
    on_course: ctx.courses.map(({ number, generic_name, ends_on }) => ({ number, generic_name, ends_on })),
  };
};

/** `GET /patients/:id/prescriptions` — the patient's issued and cancelled prescriptions (clinic-wide, like the patient file). */
export const listForPatient = async (patientId: string, actor: Actor) => {
  const patient = await repo.findPatient(patientId, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return (await repo.listByPatient(patientId, actor.organization_id, 200)).map((row) => toPrescription(row));
};

/**
 * RX16: Prescriptions Print without Read (the Receptionist) reaches only an **issued** prescription of a visit dated today (the
 * organisation's day) in one of her branches — a draft, another day's or another branch's answers 404, never revealed.
 */
const assertPrintReach = (row: repo.PrescriptionRow, timeZone: string, now: Date = new Date()) => {
  if (row.status !== 'issued' || isoDate(row.encounter.encounter_date) !== dateInZone(now, timeZone) || !worksIn(row.branch_id)) {
    throw notFound('prescription.not_found');
  }
};

/**
 * `GET /prescriptions/:id` — a sensitive read (the audit middleware records it); with the print's letterhead. `full` = the caller
 * holds Prescriptions Read; without it (Print only, RX16) the reach is today's issued prescriptions of the member's branches.
 */
export const getOne = async (id: string, actor: Actor, full = true) => {
  const row = await loadPrescription(id, actor);
  if (!full) assertPrintReach(row, await repo.findTimezone(actor.organization_id));
  const [view, letterhead] = await Promise.all([presentDraft(row, actor.organization_id), letterheadOf(actor.organization_id, row.branch_id, row.patient_id)]);
  return { ...view, letterhead };
};

// ---- drafts (RX2–RX6) ---------------------------------------------------------------------------------------------------

/** A line of an earlier prescription as a request line (RX19: the catalogue entry by id — copied again — or the typed drug). */
const inputOfItem = (item: repo.PrescriptionRow['items'][number]): Record<string, unknown> => {
  const regimen = {
    dose: Number(item.dose), dose_unit: item.dose_unit, frequency: item.frequency, prn: item.prn, prn_reason: item.prn_reason, duration_days: item.duration_days,
    mg_per_kg: num(item.mg_per_kg), instructions_en: item.instructions_en, instructions_ar: item.instructions_ar, substitution_allowed: item.substitution_allowed,
    indication: item.indication,
  };
  return item.drug_catalog_item_id
    ? { drug_catalog_item_id: item.drug_catalog_item_id, ...regimen }
    : { generic_name: item.generic_name, generic_name_ar: item.generic_name_ar, form: item.form, strength: item.strength, route: item.route, ...regimen };
};

/**
 * RX19: the lines a repeat copies — an issued or cancelled prescription of the same patient (404 otherwise, 422 for another
 * patient's); a catalogue entry now deactivated, controlled or gone is skipped with a note (RX11 refuses it on a prescription).
 */
const linesOfRepeat = async (repeatOf: string, patientId: string, organizationId: string) => {
  const source = await repo.findById(repeatOf, organizationId);
  if (!source || source.status === 'draft') throw notFound('prescription.not_found');
  if (source.patient_id !== patientId) {
    throw new AppError(422, 'prescription.repeat_other_patient', [{ field: 'repeat_of', key: 'prescription.repeat_other_patient' }]);
  }
  const catalog = await drugCatalogService.findByIds(organizationId, source.items.flatMap((i) => (i.drug_catalog_item_id ? [i.drug_catalog_item_id] : [])));
  const inputs: Record<string, unknown>[] = [];
  const skipped: SkippedLine[] = [];
  for (const item of source.items) {
    const entry = item.drug_catalog_item_id ? catalog.get(item.drug_catalog_item_id) : undefined;
    const reason = !item.drug_catalog_item_id ? null : !entry ? 'missing' : entry.controlled ? 'controlled' : !entry.is_active ? 'inactive' : null;
    if (reason) skipped.push({ position: item.position, generic_name: item.generic_name, reason });
    else inputs.push(inputOfItem(item));
  }
  return { inputs, skipped };
};

/**
 * `POST /encounters/:id/prescriptions` — a new draft in a visit inside the window (RX4: several per visit): from the request's
 * lines, or (phase 1b) from a set (`set_id`, RX18) or an earlier prescription (`repeat_of`, RX19). A set's or a repeat's lines are
 * checked again and a child's doses recomputed from the intake weight (RX14); diagnoses are never copied (the visit's confirmed
 * primary ones are linked). The answer lists the lines that were skipped (`skipped`).
 */
export const createDraft = async (encounterId: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  refuseSupportSession(actor);
  const visit = await visitForWrite(encounterId, actor, scope);
  const timeZone = await repo.findTimezone(actor.organization_id);
  assertWindow(visit, timeZone);
  const patient = await repo.findPatient(visit.patient_id, actor.organization_id);
  assertActivePatient(patient);

  let inputs: unknown = body.items;
  let skipped: SkippedLine[] = [];
  let dosing: Dosing | null = null;
  if (typeof body.set_id === 'string' || typeof body.repeat_of === 'string') {
    const source =
      typeof body.set_id === 'string'
        ? await prescriptionSetService.itemsForDraft(body.set_id, actor)
        : await linesOfRepeat(body.repeat_of as string, visit.patient_id, actor.organization_id);
    inputs = source.inputs;
    skipped = source.skipped;
    const today = dateInZone(new Date(), timeZone);
    dosing = dosingOf(patient!.date_of_birth, await intakeService.latestWeightForPatient(visit.patient_id), today, timeZone);
  }

  const [items, diagnoses, coverage] = await Promise.all([
    buildItems(inputs, actor.organization_id, dosing),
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
    authorizeEpisodeWrite(visit.id, actor),
  );
  return { ...(await presentDraft(row, actor.organization_id, true)), skipped };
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
  const updated = await repo.updateDraft(
    id,
    actor.organization_id,
    new Date(body.expected_updated_at as string),
    data,
    items,
    diagnoses,
    row.encounter_id,
    authorizeEpisodeWrite(row.encounter_id, actor),
  );
  if (!updated) throw conflict('prescription.stale_update');
  return presentDraft(updated, actor.organization_id, true);
};

/** `DELETE /prescriptions/:id` — a draft is discarded (soft, RX8); an issued one is cancelled instead. */
export const discardDraft = async (id: string, actor: Actor, scope: Scope) => {
  refuseSupportSession(actor);
  const row = await loadPrescription(id, actor);
  if (row.status !== 'draft') throw conflict('prescription.not_draft');
  await visitForWrite(row.encounter_id, actor, scope);
  if (!(await repo.discard(id, actor.organization_id, row.encounter_id, authorizeEpisodeWrite(row.encounter_id, actor)))) throw conflict('prescription.not_draft');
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
  const live = { ...row, diagnoses: row.diagnoses.filter((d) => d.diagnosis.deleted_at === null) };
  const warnings = warningsOf(live, ctx);
  const acknowledged = Array.isArray(body.acknowledged) ? (body.acknowledged as string[]) : [];
  const missing = unacknowledged(warnings, acknowledged);
  if (missing.length > 0) {
    throw new AppError(409, 'prescription.warnings_unacknowledged', { code: 'warnings_unacknowledged', warnings, missing: missing.map((w) => w.key) });
  }

  const issuedAt = new Date();
  const age = ageOn(ctx.patient.date_of_birth, ctx.today);
  // RX7 / RX14: the weight of the last 30 days is copied with its day (the print shows it when the dose was weight-based).
  const recentWeight = ctx.dosing.weight_fresh && ctx.dosing.weight_kg !== null && ctx.dosing.weight_on ? { kg: ctx.dosing.weight_kg, on: ctx.dosing.weight_on } : null;
  const high = highKeys(warnings);
  const reason = text(body.ack_reason)?.slice(0, ACK_REASON_MAX) ?? null;
  const expected = typeof body.expected_updated_at === 'string' ? new Date(body.expected_updated_at) : null;
  const assets = await selectedAssets(actor, { use_signature: body.use_signature === true, use_stamp: body.use_stamp === true });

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
          weight_kg: recentWeight ? recentWeight.kg : null,
          weight_on: recentWeight ? parseDate(recentWeight.on) : null,
          allergies_snapshot: [...ctx.patient.allergies],
          allergy_status_snapshot: ctx.patient.allergy_status,
          coverage_snapshot: row.payment_route === 'insurance' ? (coverageSnapshotOf(ctx.coverage) ?? undefined) : undefined,
          prescriber_snapshot: {
            id: user.id,
            name: `${user.first_name} ${user.last_name}`.trim(),
            name_ar: user.first_name_ar ? `${user.first_name_ar} ${user.last_name_ar ?? ''}`.trim() : null,
            specialty: user.specialty ?? null,
            license_number: license,
            ...(assets && { assets }),
          },
          safety_acknowledgements: {
            shown: warnings as unknown as Prisma.InputJsonValue,
            acknowledged: acknowledged.filter((key) => high.includes(key)),
            reason,
          },
        },
        row.encounter_id,
        authorizeEpisodeWrite(row.encounter_id, actor),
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
  if (!(await repo.cancel(id, actor.organization_id, actor.id, reason, row.encounter_id, authorizeEpisodeWrite(row.encounter_id, actor)))) {
    throw conflict('prescription.not_issued');
  }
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
    authorizeEpisodeWrite(row.encounter_id, actor),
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

// ---- send to the patient (phase 1b, RX17) -------------------------------------------------------------------------------

/**
 * RX16–RX17: the prescription a send names and how — issued only (a draft or a cancelled one: 409 for a full reader; a print-only
 * reader's reach is RX16's, 404 otherwise), on the channel asked for (WhatsApp by default), with the clinic's default
 * `prescription` template of that channel in the prescription's language (else the other language; `null` when there is none).
 */
const sendTarget = async (id: string, body: Record<string, unknown>, actor: Actor, full: boolean) => {
  const row = await loadPrescription(id, actor);
  if (!full) assertPrintReach(row, await repo.findTimezone(actor.organization_id));
  else if (row.status !== 'issued') throw conflict('prescription.not_issued');
  const channel = SEND_CHANNELS.includes(body.channel as $Enums.MessageChannel) ? (body.channel as $Enums.MessageChannel) : DEFAULT_SEND_CHANNEL;
  const template = await templateService.findDefault(actor.organization_id, PRESCRIPTION_TEMPLATE_TYPE, channel, row.print_language === 'en' ? 'en' : 'ar');
  return { row, channel, template };
};

const composeOf = (row: repo.PrescriptionRow, channel: $Enums.MessageChannel, templateId: string | null): messageService.ComposeInput => ({
  patient_id: row.patient_id,
  channel,
  template_id: templateId,
  // Without a template the preview still answers the channels' states (the dialog offers another channel).
  ...(templateId ? {} : { body: '' }),
  related: { type: 'prescription', id: row.id },
});

/**
 * `POST /prescriptions/:id/send/preview` `{ channel? }` (Prescriptions Print + Messages Send) — the text as the patient will read
 * it, its recipient and every channel's state (consent, contact, set up), as the message preview answers; `template_missing` when
 * the clinic has no `prescription` template on that channel.
 */
export const sendPreview = async (id: string, body: Record<string, unknown>, actor: Actor, full: boolean) => {
  const { row, channel, template } = await sendTarget(id, body, actor, full);
  const preview = await messageService.preview(composeOf(row, channel, template?.id ?? null), actor);
  return { ...preview, template_missing: !template, prescription: { id: row.id, number: row.number } };
};

/**
 * `POST /prescriptions/:id/send` `{ channel? }` (Prescriptions Print + Messages Send) — RX17: through the §13 manual send (consent,
 * contact, channel, the clinic's limits; a `message` row related to the prescription, audited by the message service — where it
 * went, never its text). The lines are one line of text joined by " ؛ " (a WhatsApp template parameter holds no line break). Never
 * in a support session (RX22); 409 `prescription.no_template` without a template on the channel.
 */
export const send = async (id: string, body: Record<string, unknown>, actor: Actor, full: boolean, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  const { row, channel, template } = await sendTarget(id, body, actor, full);
  if (!template) throw new AppError(409, 'prescription.no_template', undefined, { channel });
  return messageService.send(composeOf(row, channel, template.id), actor, meta, new Date(), {
    beforeCreate: async (tx) => {
      await lockCareEpisodeForEncounter(tx, row.encounter_id);
      await assertEncounterProviderResponsible(row.encounter_id, actor, tx);
    },
  });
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
