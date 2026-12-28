import { AppError, badRequest, conflict, notFound, validationError } from '../../shared/errors';
import { DECIDUOUS_TEETH, PERMANENT_TEETH, TEETH, dedupeSurfaces, surfacesFor } from '../../shared/teeth';
import {
  conditionFailures, conditionWarnings, normaliseCoveredTeeth, normaliseSurfaceDetails, pruneSurfaceDetails, refusedCoveredTeeth, rowToothOf, toothFailures, toothWarnings,
  workFailures, workWarnings, type ConditionDetailInput, type RuleFailure, type SurfaceDetails, type ToothState,
} from '../../shared/dental-rules';
import {
  ADULT_AGE_THRESHOLD, BULK_REFUSED_DETAIL_FIELDS, CONDITION_BULK_FIELDS, CONDITION_CREATE_FIELDS, CONDITION_DETAIL_FIELDS, CONDITION_TRANSITIONS,
  CONDITION_UPDATE_FIELDS, MOBILITY_CLEARED, STATUS_BY_KIND, TOOTH_UPDATE_FIELDS,
  type DentalChartType, type DentalProcedureKind, type ToothConditionStatus, type ToothStatus,
} from './dental.constants';
import { pick } from '../../shared/validation';
import { assertCurrent, expectedVersion, staleWrite, requiredVersion } from '../../shared/version';
import type { Prisma } from '@prisma/client';
import { personRef } from '../../shared/person';
import {
  runToothReadingSources, type BeforeProcedureSaveContext, type ProcedureSavedContext, type ToothReading,
} from '../../shared/clinical-hooks';
import * as repo from './dental.repository';
import * as auditService from '../audit/audit.service';
import * as permissionService from '../permission/permission.service';
import { loadPlannedWork, type PlannedToothItem } from '../../shared/planned-work';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

type EpisodeWriteAuthorization = (tx: Prisma.TransactionClient) => Promise<void>;

const episodeWriteContext = async (encounterId: unknown, patientId: string, actor: Actor) => {
  if (typeof encounterId !== 'string' || encounterId === '') {
    if (CARE_EPISODE_POLICY_MODE === 'strict') throw conflict('errors.care_episode_assignment_required');
    return { encounterId: null as string | null, authorize: undefined as EpisodeWriteAuthorization | undefined };
  }
  const encounter = await repo.findEncounterForLink(encounterId, patientId);
  if (!encounter || encounter.status !== 'in_progress') throw badRequest('errors.encounter_not_linkable');
  return {
    encounterId: encounter.id,
    authorize: (tx: Prisma.TransactionClient) => assertEncounterProviderResponsible(encounter.id, actor, tx),
  };
};

/** Spec §10 rule 2: adult iff age ≥ 12 on the creation date, or no date_of_birth recorded. */
export const defaultChartType = (date_of_birth: Date | null, today: Date): DentalChartType => {
  if (!date_of_birth) return 'adult';
  let age = today.getFullYear() - date_of_birth.getFullYear();
  const monthDiff = today.getMonth() - date_of_birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < date_of_birth.getDate())) age -= 1;
  return age >= ADULT_AGE_THRESHOLD ? 'adult' : 'child';
};

export const assertPatientWritable = (patient: { status: string }) => {
  if (patient.status !== 'active') throw conflict('errors.patient_inactive');
};

export interface EnsureChartOptions {
  source: 'http' | 'hook';
  reason: string;
  chart_type?: DentalChartType;
}

/** Research R11: the manual HTTP path is audited by the middleware alone; the hook path records its
 * own single entry here (only when it actually created the chart), so each creation yields exactly
 * one audit entry either way. */
export const ensureChart = async (patient_id: string, actor: Actor, opts: EnsureChartOptions) => {
  const patient = await repo.findPatient(patient_id, actor.organization_id);
  const chart_type = opts.chart_type ?? defaultChartType(patient?.date_of_birth ?? null, new Date());
  const { created, chart } = await repo.createChartIfAbsent({ patient_id, chart_type });

  if (opts.source === 'hook' && created) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'create',
      entity_type: 'dental_chart',
      entity_id: chart.id,
      description: opts.reason,
    });
  }

  return { created, chart };
};

export const serializeChart = (chart: Awaited<ReturnType<typeof repo.findChartByPatient>> & { _counts?: { teeth: number; active_conditions: number } }) => ({
  id: chart!.id,
  patient_id: chart!.patient_id,
  chart_type: chart!.chart_type,
  notes: chart!.notes,
  last_updated_at: chart!.last_updated_at,
  created_at: chart!.created_at,
});

type MobilityFields = {
  status: string;
  mobility: number | null;
  mobility_recorded_at: Date | null;
  mobility_recorder?: Parameters<typeof personRef>[0] | null;
};

/**
 * 021 US7 (MVP v1.16 §10 rule 17, research R15): the mobility the chart shows — the newer of its own value (with who
 * recorded it) and the reading of the last completed perio exam (with the exam); none on a missing tooth. On a tie
 * the chart's value stands.
 */
export const latestMobility = (tooth: MobilityFields, reading?: ToothReading | null) => {
  if (tooth.status === 'missing') return null;
  const chart = tooth.mobility != null && tooth.mobility_recorded_at
    ? { value: tooth.mobility, source: 'chart' as const, at: tooth.mobility_recorded_at, by: tooth.mobility_recorder ? personRef(tooth.mobility_recorder) : null }
    : null;
  const perio = reading?.mobility != null
    ? { value: reading.mobility, source: 'perio' as const, at: reading.at, exam_id: reading.source_id, exam_date: reading.day ?? null }
    : null;
  if (!chart || !perio) return chart ?? perio;
  return perio.at.getTime() > chart.at.getTime() ? perio : chart;
};

/** The readings registered sources hold for the patient's teeth (today: mobility of the last completed perio exam), by
 * tooth — only for a viewer who may read them (Perio Chart Read), as the planned layer needs Treatment Plans Read. */
const readingsByTooth = async (patient_id: string, organization_id: string, canReadPerio: boolean): Promise<Map<number, ToothReading>> => {
  if (!canReadPerio) return new Map();
  const byTooth = new Map<number, ToothReading>();
  for (const reading of await runToothReadingSources({ organization_id, patient_id })) {
    if (reading.mobility == null) continue;
    const kept = byTooth.get(reading.tooth_number);
    if (!kept || reading.at.getTime() > kept.at.getTime()) byTooth.set(reading.tooth_number, reading);
  }
  return byTooth;
};

export const serializeTooth = (tooth: Awaited<ReturnType<typeof repo.listTeeth>>[number], reading?: ToothReading | null) => {
  const info = TEETH.get(tooth.tooth_number);
  const { mobility_recorder: _recorder, ...record } = tooth;
  return {
    ...record,
    dentition: info?.dentition ?? null,
    type: info?.type ?? null,
    universal_label: info?.universal_label ?? String(tooth.tooth_number),
    fdi: info?.fdi ?? tooth.tooth_number,
    valid_surfaces: surfacesFor(tooth.tooth_number),
    procedure_count: tooth.procedures.length,
    mobility_latest: latestMobility(tooth, reading),
  };
};

export const serializeToothProcedure = (row: Awaited<ReturnType<typeof repo.listToothProcedures>>[number]) => ({
  id: row.id,
  kind: row.kind,
  surfaces: row.surfaces,
  material: row.material,
  material_code: row.material_code,
  parapulpal_pin: row.parapulpal_pin,
  covered_teeth: row.covered_teeth,
  shade: row.shade,
  notes: row.notes,
  performed_at: row.performed_at,
  procedure: row.procedure,
});

/** Spec §10: upper right → upper left → lower left → lower right, permanent before deciduous. */
const orderKey = (tooth_number: number): [number, number] => {
  const info = TEETH.get(tooth_number);
  if (!info) return [1, tooth_number];
  return [info.dentition === 'permanent' ? 0 : 1, info.order];
};

const sortTeeth = <T extends { tooth_number: number }>(teeth: T[]): T[] =>
  [...teeth].sort((a, b) => {
    const [da, oa] = orderKey(a.tooth_number);
    const [db, ob] = orderKey(b.tooth_number);
    return da - db || oa - ob;
  });

/**
 * 019 (spec §10 P1): status of every tooth stored on the patient's chart, by tooth number. Empty when the
 * patient has no chart — the chart is never created here. Lets the perio module read the chart without
 * touching dental tables.
 */
export const toothStatusesByNumber = async (patient_id: string): Promise<Map<number, ToothStatus>> => {
  const teeth = await repo.listToothStatuses(patient_id);
  return new Map(teeth.map((t) => [t.tooth_number, t.status as ToothStatus]));
};

// ---- endpoints --------------------------------------------------------------------------------------

export const getChartByPatient = async (patient_id: string, actor: Actor) => {
  const patient = await repo.findPatient(patient_id, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  const chart = await repo.findChartByPatient(patient_id);
  if (!chart) throw notFound('errors.dental_chart_not_found');
  const teeth = await repo.listTeeth(chart.id);
  const active_conditions = teeth.reduce((sum, t) => sum + t.conditions.filter((c) => c.status === 'active').length, 0);
  return { ...serializeChart(chart), counts: { teeth: teeth.length, active_conditions } };
};

export const createChart = async (patient_id: string, body: Record<string, unknown>, actor: Actor) => {
  const patient = await repo.findPatient(patient_id, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  assertPatientWritable(patient);
  const context = await episodeWriteContext(body.encounter_id, patient_id, actor);
  const existing = await repo.findChartByPatient(patient_id);
  if (existing) throw new AppError(409, 'errors.dental_chart_exists', { dental_chart_id: existing.id });

  const chart_type = body.chart_type as DentalChartType | undefined;
  const dateOfBirth = patient.date_of_birth ?? null;
  const { chart } = await repo.createChartIfAbsent({
    patient_id,
    chart_type: chart_type ?? defaultChartType(dateOfBirth, new Date()),
    encounter_id: context.encounterId,
    authorize: context.authorize,
  });
  return serializeChart(chart);
};

/** 011 US5 (T052, research R12) — groups a caller's open planned tooth items by `tooth_number` (the
 * `tooth_number` key itself is internal to `loadPlannedWork` and never leaves this function). */
const plannedByTooth = (items: PlannedToothItem[]): Map<number, Omit<PlannedToothItem, 'tooth_number'>[]> => {
  const byTooth = new Map<number, Omit<PlannedToothItem, 'tooth_number'>[]>();
  for (const { tooth_number, ...rest } of items) {
    const list = byTooth.get(tooth_number) ?? [];
    list.push(rest);
    byTooth.set(tooth_number, list);
  }
  return byTooth;
};

export const listTeethForChart = async (chart_id: string, actor: Actor) => {
  const chart = await repo.findChartById(chart_id, actor.organization_id);
  if (!chart) throw notFound('errors.dental_chart_not_found');
  const teeth = sortTeeth(await repo.listTeeth(chart_id));

  const perms = await permissionService.effectivePermissions(actor.id);
  const holds = (resource: string, action: string) => !!perms?.some((p) => p.resource === resource && p.action === action);
  const readings = await readingsByTooth(chart.patient_id, actor.organization_id, holds('perio_chart', 'read'));
  const serialize = (tooth: (typeof teeth)[number]) => serializeTooth(tooth, readings.get(tooth.tooth_number));
  if (!holds('treatment_plans', 'read')) return teeth.map(serialize);

  const planned = plannedByTooth(await loadPlannedWork(chart.patient_id, actor.organization_id));
  return teeth.map((tooth) => {
    const serialized = serialize(tooth);
    const items = planned.get(tooth.tooth_number);
    return items ? { ...serialized, planned: items } : serialized;
  });
};

export const updateChartSettings = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const chart = await repo.findChartById(id, actor.organization_id);
  if (!chart) throw notFound('errors.dental_chart_not_found');
  // The chart's notes and type are the one clinical surface where a second save silently destroys the first: the write replaces them outright.
  const expected = requiredVersion(body);
  // The chart's version column is `last_updated_at` - it is the row's `@updatedAt`, and it is already in the payload, so a client can send back
  // exactly the value the guard checks.
  assertCurrent(chart.last_updated_at, expected);
  const context = await episodeWriteContext(body.encounter_id, chart.patient_id, actor);
  const data = pick(body, ['notes', 'chart_type']);
  const chartData: Prisma.DentalChartUncheckedUpdateInput = {
    ...(data.notes !== undefined ? { notes: data.notes as string | null } : {}),
    ...(data.chart_type !== undefined ? { chart_type: data.chart_type as DentalChartType } : {}),
  };
  const missingTeeth = data.chart_type !== undefined && data.chart_type !== chart.chart_type
    ? (data.chart_type === 'adult' ? PERMANENT_TEETH : DECIDUOUS_TEETH).map((t) => t.number)
    : [];
  const updated = await repo.updateChartWithContext(id, chartData, missingTeeth, context.encounterId, context.authorize, expected);
  // Lost the race between the read above and the write: the check is repeated in the write itself, so this is the answer that decides.
  if (!updated) throw staleWrite();

  return serializeChart(updated);
};

const loadToothScoped = async (id: string, actor: Actor) => {
  const tooth = await repo.findToothScoped(id, actor.organization_id);
  if (!tooth) throw notFound('errors.tooth_not_found');
  return tooth;
};

/** 021 US7 (rule 17): the chart mobility a write stores — a value with when and by whom; null clears all three. */
const mobilityWrite = (value: number | null, actor: Actor) =>
  value === null ? MOBILITY_CLEARED : { mobility: value, mobility_recorded_at: new Date(), mobility_recorded_by: actor.id };

export const updateToothStatus = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const tooth = await loadToothScoped(id, actor);
  assertPatientWritable(tooth.dental_chart.patient);
  const context = await episodeWriteContext(body.encounter_id, tooth.dental_chart.patient.id, actor);
  // Audit CLN-04: a status or note written from an older read of the tooth is refused (409) instead of overwriting another user's. Lenient for now:
  // the tooth write is called from several flows (bulk status, condition saves) whose bodies are built server-side, and requiring the version there
  // would refuse the flow rather than protect it. The chart above is where the requirement holds; the tooth follows when those flows carry it.
  const expected = expectedVersion(body);
  assertCurrent(tooth.updated_at, expected);
  const data = pick(body, [...TOOTH_UPDATE_FIELDS]);
  const given = (field: string) => data[field] !== undefined;

  // 021 US6 (MVP v1.16 §10, §21 chart depth edge case 9): a socket or closed gap belongs to a missing tooth — checked
  // against the status after this write — and any status change clears it unless the same write sets it again.
  // US7 (rule 17): mobility 0–3, never on a missing tooth (checked the same way); a tooth set missing loses its value.
  const status = (data.status as string | undefined) ?? tooth.status;
  const statusChanges = given('status') && data.status !== tooth.status;
  const failures = toothFailures({
    status,
    missing_detail: (data.missing_detail as string | null | undefined) ?? null,
    mobility: (data.mobility as number | null | undefined) ?? null,
  });
  if (failures.length > 0) throw refusal(failures);
  const missingDetail = given('missing_detail') ? (data.missing_detail as string | null) : statusChanges ? null : undefined;
  const mobility = given('mobility')
    ? mobilityWrite(data.mobility as number | null, actor)
    : statusChanges && status === 'missing' && tooth.mobility != null ? MOBILITY_CLEARED : {};

  // Rule 18: the orthodontic markers, audited like the status (the audit middleware diffs this write).
  const patch: Prisma.ToothRecordUncheckedUpdateInput = {
    ...(given('status') ? { status: data.status as never } : {}),
    ...(given('notes') ? { notes: data.notes as string | null } : {}),
    ...(missingDetail !== undefined ? { missing_detail: missingDetail as never } : {}),
    ...mobility,
    ...(given('ortho_appliance') ? { ortho_appliance: (data.ortho_appliance ?? null) as never } : {}),
    ...(given('ortho_drift') ? { ortho_drift: (data.ortho_drift ?? null) as never } : {}),
    ...(given('ortho_vertical') ? { ortho_vertical: (data.ortho_vertical ?? null) as never } : {}),
    ...(given('ortho_rotated') ? { ortho_rotated: data.ortho_rotated === true } : {}),
  };
  const updated = expected
    ? await repo.updateToothIfCurrentInEpisode(id, expected, patch, context.encounterId, context.authorize)
    : await repo.updateToothWithRecorderInEpisode(id, patch, context.encounterId, context.authorize);
  if (!updated) throw staleWrite();
  await repo.touchChart(tooth.dental_chart_id);

  const perms = await permissionService.effectivePermissions(actor.id);
  const canReadPerio = !!perms?.some((p) => p.resource === 'perio_chart' && p.action === 'read');
  const reading = (await readingsByTooth(tooth.dental_chart.patient_id, actor.organization_id, canReadPerio)).get(updated.tooth_number);
  const { mobility_recorder: _recorder, ...record } = updated;
  const info = TEETH.get(updated.tooth_number);
  return {
    ...record,
    universal_label: info?.universal_label ?? String(updated.tooth_number),
    fdi: info?.fdi ?? updated.tooth_number,
    mobility_latest: latestMobility(updated, reading),
    // Rule 19: a write that records the contradiction says so (mobility 3 on an implant) — a note on the tooth does not.
    warnings: given('mobility') || statusChanges ? toothWarnings(updated) : [],
  };
};

// ---- 021 condition detail (MVP v1.16 §10 rules 14, 16, 19) ------------------------------------------------------

/** The chart's rule refusals answer 422, field by field. The envelope names the first reason - never the bare
 * `errors.validation_error`, which told a reader nothing - and `error` carries every refusal, each with its own key and
 * the tooth it applies to, so a form can show all of them under one field instead of the first alone. */
function refusal(failures: RuleFailure[]) {
  return new AppError(422, failures[0].key, failures, failures[0].params);
}

/** The two refusals that are about the covered set itself rather than one tooth: the set a span was given, and the implant
 *  it has none of. Naming a tooth for either would name one the rule does not object to. */
const SPAN_SET_KEYS = new Set(['dental.covered_teeth_invalid', 'dental.span_needs_implant']);

/** Each refusal names the tooth it is about - the tooth the work sits on, or the covered tooth that refuses the kind - so a
 *  reader is told which tooth, not only that something is wrong. */
const withTooth = (
  failures: RuleFailure[],
  tooth_number: number,
  kind: string,
  covered: readonly number[],
  coveredStates: readonly ToothState[],
): RuleFailure[] => {
  const offenders = refusedCoveredTeeth(kind, covered, coveredStates);
  return failures.map((failure) => {
    if (failure.field === 'dental.covered_teeth' && SPAN_SET_KEYS.has(failure.key)) return failure;
    if (failure.field === 'dental.covered_teeth') return { ...failure, tooth_number: offenders[0] ?? tooth_number };
    return { ...failure, tooth_number };
  });
};

const uniqueFailures = (failures: RuleFailure[]) => [...new Map(failures.map((f) => [`${f.field}|${f.key}`, f])).values()];

/** The detail fields of a write, with their defaults when absent. */
const detailInputOf = (condition: string, surfaces: readonly string[], data: Record<string, unknown>): ConditionDetailInput => ({
  condition,
  surfaces,
  detail: (data.detail as string | null | undefined) ?? null,
  lesion_type: (data.lesion_type as string | null | undefined) ?? null,
  surface_details: data.surface_details ?? null,
  secondary: (data.secondary as boolean | null | undefined) ?? false,
  under_crown: (data.under_crown as boolean | null | undefined) ?? false,
});

/** Rule 19: the work kinds on each of these tooth records, for the contradiction warnings. */
const workKindsByTooth = async (toothIds: readonly string[]) => {
  const byTooth = new Map<string, string[]>();
  for (const row of await repo.findWorkKindsOfTeeth(toothIds)) byTooth.set(row.tooth_record_id, [...(byTooth.get(row.tooth_record_id) ?? []), row.kind]);
  return byTooth;
};

const warningsFor = async (condition: string, tooth: { id: string; status: string }) =>
  conditionWarnings(condition, { status: tooth.status, work_kinds: (await workKindsByTooth([tooth.id])).get(tooth.id) ?? [] });

export const addCondition = async (toothId: string, body: Record<string, unknown>, actor: Actor) => {
  const tooth = await loadToothScoped(toothId, actor);
  assertPatientWritable(tooth.dental_chart.patient);
  const data = pick(body, [...CONDITION_CREATE_FIELDS]);

  const validSurfaces = new Set(surfacesFor(tooth.tooth_number));
  const surfaces = [...new Set((data.surfaces as string[] | undefined) ?? [])];
  if (surfaces.some((s) => !validSurfaces.has(s as never))) throw badRequest('errors.surface_not_on_tooth');

  const detail = detailInputOf(data.condition as string, surfaces, data);
  const failures = conditionFailures(detail, tooth);
  if (failures.length > 0) throw refusal(failures);

  let encounter_id: string | null = null;
  if (CARE_EPISODE_POLICY_MODE === 'strict' && !data.encounter_id) throw conflict('errors.care_episode_assignment_required');
  if (data.encounter_id) {
    const encounter = await repo.findEncounterForLink(data.encounter_id as string, tooth.dental_chart.patient_id);
    if (!encounter || encounter.status !== 'in_progress') throw badRequest('errors.encounter_not_linkable');
    encounter_id = encounter.id;
  }

  const authorize = encounter_id ? (tx: Prisma.TransactionClient) => assertEncounterProviderResponsible(encounter_id!, actor, tx) : undefined;
  const created = await repo.createCondition({
    tooth_record_id: toothId,
    encounter_id,
    recorded_by: actor.id,
    condition: data.condition as never,
    severity: data.severity as never,
    surfaces,
    description: (data.description as string | undefined) ?? null,
    detail: detail.detail as never,
    lesion_type: detail.lesion_type as never,
    surface_details: normaliseSurfaceDetails(detail.surface_details),
    secondary: detail.secondary === true,
    under_crown: detail.under_crown === true,
  }, authorize);
  await repo.touchChart(tooth.dental_chart_id);
  return { ...created, warnings: await warningsFor(created.condition, tooth) };
};

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** Spec §10 rule 9 (v1.2, research R22): one whole-tooth condition on several teeth of the chart,
 * all-or-nothing. The audit middleware does not match this four-segment path, so each created
 * condition is recorded here — exactly one entry per condition. */
export const addConditionsBulk = async (chartId: string, body: Record<string, unknown>, actor: Actor, meta: RequestMeta) => {
  const chart = await repo.findChartWithPatient(chartId, actor.organization_id);
  if (!chart) throw notFound('errors.dental_chart_not_found');
  assertPatientWritable(chart.patient);
  const data = pick(body, [...CONDITION_BULK_FIELDS]);

  const ids = [...new Set(data.tooth_ids as string[])];
  const teeth = await repo.findTeethInChart(ids, chart.id);
  if (teeth.length !== ids.length) throw notFound('errors.tooth_not_found');

  // 021: whole-tooth on every tooth — a `detail` only, checked against the type and each tooth (rules 14, 16).
  const surfaceBound = BULK_REFUSED_DETAIL_FIELDS.filter((field) => body[field] != null && body[field] !== false);
  if (surfaceBound.length > 0) throw refusal(surfaceBound.map((field) => ({ field, key: 'dental.bulk_detail_only' })));
  const condition = data.condition as string;
  const detail = detailInputOf(condition, [], { detail: data.detail });
  const failures = uniqueFailures(teeth.flatMap((tooth) => conditionFailures(detail, tooth)));
  if (failures.length > 0) throw refusal(failures);

  let encounter_id: string | null = null;
  if (CARE_EPISODE_POLICY_MODE === 'strict' && !data.encounter_id) throw conflict('errors.care_episode_assignment_required');
  if (data.encounter_id) {
    const encounter = await repo.findEncounterForLink(data.encounter_id as string, chart.patient_id);
    if (!encounter || encounter.status !== 'in_progress') throw badRequest('errors.encounter_not_linkable');
    encounter_id = encounter.id;
  }

  const created = await repo.createConditionsBulk(
    sortTeeth(teeth).map((tooth) => ({
      tooth_record_id: tooth.id,
      encounter_id,
      recorded_by: actor.id,
      condition: data.condition as never,
      severity: data.severity as never,
      surfaces: [],
      description: (data.description as string | undefined) ?? null,
      detail: detail.detail as never,
    })),
    encounter_id,
    encounter_id ? (tx: Prisma.TransactionClient) => assertEncounterProviderResponsible(encounter_id!, actor, tx) : undefined,
  );
  await repo.touchChart(chart.id);

  for (const condition of created) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'create',
      entity_type: 'tooth_condition',
      entity_id: condition.id,
      description: `bulk:${chart.id}`,
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
  }

  const order = new Map(sortTeeth(teeth).map((tooth, i) => [tooth.id, i]));
  const items = [...created].sort((a, b) => (order.get(a.tooth_record_id) ?? 0) - (order.get(b.tooth_record_id) ?? 0));
  const kinds = await workKindsByTooth(teeth.map((tooth) => tooth.id));
  const warnings = [...new Set(teeth.flatMap((tooth) => conditionWarnings(condition, { status: tooth.status, work_kinds: kinds.get(tooth.id) ?? [] })))];
  return { items, warnings };
};

/** 021 US6: a status change clears the missing-tooth detail; US7: a tooth set missing loses its chart mobility — the audit
 * entry records what was there. */
const clearedByStatus = (tooth: { missing_detail: string | null; mobility: number | null }, status: string): Record<string, { before: unknown; after: unknown }> => ({
  ...(tooth.missing_detail ? { missing_detail: { before: tooth.missing_detail, after: null } } : {}),
  ...(status === 'missing' && tooth.mobility != null ? { mobility: { before: tooth.mobility, after: null } } : {}),
});

/** 015 R12 (S010-2b): one status for several teeth of the chart, all-or-nothing. Teeth already at that
 * status are left alone (`unchanged`); one audit entry per changed tooth — the middleware does not match
 * this five-segment path. */
export const setStatusBulk = async (chartId: string, body: Record<string, unknown>, actor: Actor, meta: RequestMeta) => {
  const chart = await repo.findChartWithPatient(chartId, actor.organization_id);
  if (!chart) throw notFound('errors.dental_chart_not_found');
  assertPatientWritable(chart.patient);
  const context = await episodeWriteContext(body.encounter_id, chart.patient.id, actor);
  const status = body.status as ToothStatus;

  const ids = [...new Set(body.tooth_ids as string[])];
  const teeth = await repo.findTeethStatusInChart(ids, chart.id);
  if (teeth.length !== ids.length) throw notFound('errors.tooth_not_found');

  const changing = teeth.filter((t) => t.status !== status);
  let updated: Awaited<ReturnType<typeof repo.updateTeethStatusTx>> = [];
  if (changing.length > 0) {
    updated = await repo.updateTeethStatusTx(changing.map((t) => t.id), status, context.encounterId, context.authorize);
    await repo.touchChart(chart.id);
    for (const tooth of changing) {
      await auditService.record({
        organization_id: actor.organization_id,
        branch_id: actor.branch_id,
        user_id: actor.id,
        action: 'update',
        entity_type: 'tooth_record',
        entity_id: tooth.id,
        changes: { status: { before: tooth.status, after: status }, ...clearedByStatus(tooth, status) },
        description: `bulk:${chart.id}`,
        ip_address: meta.ip_address,
        user_agent: meta.user_agent,
      });
    }
  }

  const withLabels = sortTeeth(updated).map((tooth) => {
    const info = TEETH.get(tooth.tooth_number);
    return { ...tooth, universal_label: info?.universal_label ?? String(tooth.tooth_number), fdi: info?.fdi ?? tooth.tooth_number };
  });
  return { updated: withLabels, unchanged: teeth.length - changing.length };
};

export const updateConditionStatus = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const condition = await repo.findConditionScoped(id, actor.organization_id);
  if (!condition) throw notFound('errors.tooth_condition_not_found');
  assertPatientWritable(condition.tooth_record.dental_chart.patient);
  if (CARE_EPISODE_POLICY_MODE === 'strict' && !condition.encounter_id) throw conflict('errors.care_episode_assignment_required');
  const data = pick(body, [...CONDITION_UPDATE_FIELDS]);

  if (data.surfaces !== undefined) {
    const validSurfaces = new Set(surfacesFor(condition.tooth_record.tooth_number));
    const surfaces = [...new Set(data.surfaces as string[])];
    if (surfaces.some((s) => !validSurfaces.has(s as never))) throw badRequest('errors.surface_not_on_tooth');
    data.surfaces = surfaces;
  }

  // 021 (rule 14, FR-036): the detail is checked as it will be stored — the body over what the condition holds — and
  // only the fields the body touches can be refused, so a condition recorded before 021 edits as before. New surfaces
  // drop the values of the surfaces the condition no longer covers.
  const given = (field: string) => data[field] !== undefined;
  let surface_details: SurfaceDetails | null | undefined;
  if (CONDITION_DETAIL_FIELDS.some(given) || given('surfaces')) {
    const surfaces = (data.surfaces as string[] | undefined) ?? condition.surfaces;
    const merged = detailInputOf(condition.condition, surfaces, {
      detail: given('detail') ? data.detail : condition.detail,
      lesion_type: given('lesion_type') ? data.lesion_type : condition.lesion_type,
      surface_details: given('surface_details') ? data.surface_details : pruneSurfaceDetails(condition.surface_details, surfaces),
      secondary: given('secondary') ? data.secondary : condition.secondary,
      under_crown: given('under_crown') ? data.under_crown : condition.under_crown,
    });
    const failures = conditionFailures(merged, condition.tooth_record).filter((f) => given(f.field.split('.')[0]));
    if (failures.length > 0) throw refusal(failures);
    const next = normaliseSurfaceDetails(merged.surface_details);
    if (given('surface_details') || JSON.stringify(next) !== JSON.stringify(normaliseSurfaceDetails(condition.surface_details))) surface_details = next;
  }

  if (data.status !== undefined && data.status !== condition.status) {
    const allowed = CONDITION_TRANSITIONS[condition.status as ToothConditionStatus];
    if (!allowed.includes(data.status as ToothConditionStatus)) {
      throw new AppError(409, 'errors.invalid_transition', { from: condition.status, to: data.status });
    }
  }

  const enteringTreated = data.status === 'treated' && condition.status !== 'treated';
  const leavingTreated = condition.status === 'treated' && data.status !== undefined && data.status !== 'treated';

  const authorize = condition.encounter_id ? (tx: Prisma.TransactionClient) => assertEncounterProviderResponsible(condition.encounter_id!, actor, tx) : undefined;
  const updated = await repo.updateCondition(id, {
    ...(data.surfaces !== undefined ? { surfaces: data.surfaces as string[] } : {}),
    ...(data.severity !== undefined ? { severity: data.severity as never } : {}),
    ...(data.description !== undefined ? { description: data.description as string | null } : {}),
    ...(data.status !== undefined ? { status: data.status as never } : {}),
    ...(given('detail') ? { detail: (data.detail ?? null) as never } : {}),
    ...(given('lesion_type') ? { lesion_type: (data.lesion_type ?? null) as never } : {}),
    ...(surface_details !== undefined ? { surface_details } : {}),
    ...(given('secondary') ? { secondary: data.secondary === true } : {}),
    ...(given('under_crown') ? { under_crown: data.under_crown === true } : {}),
    ...(enteringTreated ? { resolved_at: new Date() } : {}),
    ...(leavingTreated ? { resolved_at: null } : {}),
  }, condition.encounter_id, authorize);
  await repo.touchChart(condition.tooth_record.dental_chart_id);
  return { ...updated, warnings: await warningsFor(updated.condition, condition.tooth_record) };
};

export const listToothProcedureHistory = async (toothId: string, actor: Actor) => {
  const tooth = await loadToothScoped(toothId, actor);
  const rows = await repo.listToothProcedures(tooth.id);
  return rows.map(serializeToothProcedure);
};

// ---- clinical hooks (research R6/R7/R8) --------------------------------------------------------------

/**
 * The kind the work will be stored with — the order `reconcileProcedure` uses: chosen kind → the entry's stored kind →
 * the planned item's kind → the service's kind → other. (The treatment-plan hook derives the planned kind after this
 * module's hook, so it is read here from the item itself.)
 */
const workKindOf = async (
  ctx: Pick<BeforeProcedureSaveContext, 'dental' | 'planned_procedure_id' | 'service_id'>,
  existing: { kind: DentalProcedureKind } | null,
): Promise<DentalProcedureKind> =>
  (ctx.dental?.kind as DentalProcedureKind | undefined) ??
  existing?.kind ??
  (ctx.planned_procedure_id ? (await repo.findPlannedKind(ctx.planned_procedure_id))?.dental_kind : null) ??
  (ctx.service_id ? (await repo.findServiceKind(ctx.service_id))?.dental_kind : null) ??
  'other';

/** The covered teeth a write stores: as given in `dental`, else (no `dental` object) the stored ones. */
const coveredTeethOf = (dental: Record<string, unknown> | null | undefined, kept: { covered_teeth: number[] } | null) =>
  normaliseCoveredTeeth(dental ? ((dental.covered_teeth as number[] | null | undefined) ?? []) : (kept?.covered_teeth ?? []));

/**
 * 021 US6 (MVP v1.16 §10 rules 15 and 19, data-model A.2/A.3): the work a procedure records on the chart — its material,
 * the parapulpal pin, the covered teeth and kind × tooth state. Refusals are 422 per field; the contradictions rule 19
 * lets through come back as warnings. The tooth's state is checked only when the work *lands* (new, moved, re-kinded or
 * re-spanned — as rule 8 applies), so re-saving an extraction on the tooth it left missing is never refused; a write
 * that cancels the procedure, or one without a `dental` object that changes nothing on the chart, is not checked.
 */
const checkWork = async (ctx: BeforeProcedureSaveContext): Promise<string[]> => {
  const { tooth_number, dental, encounter, existingProcedure, status } = ctx;
  if (tooth_number == null || status === 'cancelled') return [];

  const existing = existingProcedure ? await repo.findToothProcedureByProcedure(existingProcedure.id) : null;
  const live = existing && existing.deleted_at === null ? existing : null;
  const kept = dental ? null : live;
  const kind = await workKindOf(ctx, existing);
  const covered = coveredTeethOf(dental, kept);
  const input = {
    kind,
    tooth_number,
    material_code: dental ? ((dental.material_code as string | null | undefined) ?? null) : (kept?.material_code ?? null),
    parapulpal_pin: dental ? dental.parapulpal_pin === true : (kept?.parapulpal_pin ?? false),
    covered_teeth: covered,
  };

  const chart = await repo.findChartByPatient(encounter.patient_id);
  const rowNumber = rowToothOf(kind, tooth_number, covered);
  const records = chart ? await repo.findToothStates(chart.id, [...new Set([tooth_number, rowNumber, ...covered])]) : [];
  const recordOf = (n: number) => records.find((r) => r.tooth_number === n);
  const stateOf = (n: number): ToothState => {
    const record = recordOf(n);
    return { status: record?.status ?? 'present', open_conditions: record?.conditions.map((c) => c.condition) ?? [] };
  };

  const landed =
    !live || live.kind !== kind || live.tooth_record_id !== recordOf(rowNumber)?.id || live.covered_teeth.join(',') !== covered.join(',');
  if (!landed && !dental) return [];

  const coveredStates = covered.map(stateOf);
  const failures = workFailures(input, stateOf(tooth_number), coveredStates);
  const stateRefusals = new Set(['dental.kind_not_allowed_on_state', 'dental.span_needs_implant']);
  const refused = landed ? failures : failures.filter((f) => !stateRefusals.has(f.key));
  if (refused.length > 0) throw refusal(withTooth(refused, tooth_number, kind, covered, coveredStates));
  return landed ? workWarnings(kind, stateOf(tooth_number), covered.map((n) => stateOf(n).status)) : [];
};

/** Before-hook: throws propagate and abort the procedure write — nothing has been persisted yet. Returns the rule 19
 * warnings of the work (021 US6). */
export const validateBeforeProcedureSave = async (ctx: BeforeProcedureSaveContext): Promise<string[]> => {
  const { tooth_number, tooth_surface, dental, encounter, actor } = ctx;

  if (tooth_number != null) {
    const valid = new Set(surfacesFor(tooth_number));
    if (tooth_surface.some((s) => !valid.has(s as never))) throw badRequest('errors.surface_not_on_tooth');
  }

  const warnings = await checkWork(ctx);

  const resolves = (dental?.resolves_condition_ids as string[] | undefined) ?? [];
  if (resolves.length === 0) return warnings;

  const patient = await repo.findPatient(encounter.patient_id, actor.organization_id);
  if (patient && patient.status !== 'active') throw conflict('errors.patient_inactive');

  if (tooth_number == null) throw validationError([{ field: 'dental.resolves_condition_ids', key: 'errors.condition_not_resolvable' }]);
  const chart = await repo.findChartByPatient(encounter.patient_id);
  const tooth = chart ? await repo.findToothByChartAndNumber(chart.id, tooth_number) : null;
  if (!tooth) throw validationError([{ field: 'dental.resolves_condition_ids', key: 'errors.condition_not_resolvable' }]);

  const found = await repo.findConditionsForResolve(resolves, tooth.id);
  if (found.length !== resolves.length) throw validationError([{ field: 'dental.resolves_condition_ids', key: 'errors.condition_not_resolvable' }]);
  return warnings;
};

/** Spec §10 rule 8 (v1.2, research R28): an extraction leaves the tooth missing, an implant leaves it an
 * implant — applied only when the entry *lands* (new, restored, moved or re-kinded), so re-saving an old
 * extraction never undoes the dentist's manual correction; never reverted, never applied when cancelled. */
const applyStatusRule = async ({
  actor, procedure, tooth, existing, kind,
}: {
  actor: ProcedureSavedContext['actor'];
  procedure: ProcedureSavedContext['procedure'];
  tooth: { id: string; status: ToothStatus; missing_detail: string | null; mobility: number | null };
  existing: Awaited<ReturnType<typeof repo.findToothProcedureByProcedure>>;
  kind: DentalProcedureKind;
}) => {
  const target = STATUS_BY_KIND[kind];
  if (!target || procedure.status === 'cancelled' || tooth.status === target) return;
  const landed = !existing || existing.deleted_at !== null || existing.tooth_record_id !== tooth.id || existing.kind !== kind;
  if (!landed) return;

  // 021 US6: like any status change, the rule clears the missing-tooth detail; US7: an extracted tooth loses its mobility.
  await repo.updateTooth(tooth.id, { status: target, missing_detail: null, ...(target === 'missing' ? MOBILITY_CLEARED : {}) });
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'tooth_record',
    entity_id: tooth.id,
    description: `procedure:${procedure.id}`,
    changes: { status: { before: tooth.status, after: target }, ...clearedByStatus(tooth, target) },
  });
};

/** After-hook: runs against the already-committed procedure; reconciles the tooth_procedures row
 * idempotently by `procedure_id` (research R6). Never throws — errors are logged by the runner. */
export const reconcileProcedure = async (ctx: ProcedureSavedContext) => {
  const { actor, encounter, procedure, dental } = ctx;

  if (procedure.tooth_number == null) {
    await repo.softRemoveToothProcedure(procedure.id);
    return;
  }

  const { chart } = await ensureChart(encounter.patient_id, actor, { source: 'hook', reason: `procedure:${procedure.id}` });
  const existing = await repo.findToothProcedureByProcedure(procedure.id);

  // Research R27 / 011 FR-018: chosen kind → the entry's stored kind → the planned item's kind
  // (ctx.derived.planned_kind, 011 research R2) → the service's kind → other.
  const kind =
    (dental?.kind as DentalProcedureKind | undefined) ??
    existing?.kind ??
    (ctx.derived?.planned_kind as DentalProcedureKind | undefined) ??
    (procedure.service_id ? (await repo.findServiceKind(procedure.service_id))?.dental_kind : null) ??
    'other';
  // A write without a `dental` object (e.g. a status-only cancel) keeps the stored dental fields.
  const keepDental = !dental && existing;

  // 021 US6 (MVP v1.16 §10 rule 15): spanning work sits on the lowest tooth it covers; the rest stays on the procedure's tooth.
  const covered = coveredTeethOf(dental, keepDental ? existing : null);
  const tooth = await repo.ensureToothRecord(chart.id, rowToothOf(kind, procedure.tooth_number, covered));

  const row = await repo.upsertToothProcedure(procedure.id, tooth.id, {
    kind,
    surfaces: dedupeSurfaces(procedure.tooth_surface),
    material: keepDental ? existing.material : ((dental?.material as string | undefined) ?? null),
    material_code: keepDental ? existing.material_code : (((dental?.material_code as string | null | undefined) ?? null) as never),
    parapulpal_pin: keepDental ? existing.parapulpal_pin : dental?.parapulpal_pin === true,
    covered_teeth: covered,
    shade: keepDental ? existing.shade : ((dental?.shade as string | undefined) ?? null),
    notes: keepDental ? existing.notes : ((dental?.notes as string | undefined) ?? null),
    performed_at: procedure.performed_at,
  });

  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: existing ? 'update' : 'create',
    entity_type: 'tooth_procedure',
    entity_id: row.id,
    description: `procedure:${procedure.id}`,
  });

  await applyStatusRule({ actor, procedure, tooth, existing, kind });

  const resolves = (dental?.resolves_condition_ids as string[] | undefined) ?? [];
  // The resolved conditions are on the procedure's tooth (checked before the save) — not always the row's.
  const treated = resolves.length > 0 && tooth.tooth_number !== procedure.tooth_number ? await repo.findToothByChartAndNumber(chart.id, procedure.tooth_number) : tooth;
  if (resolves.length > 0 && treated) {
    const found = await repo.findConditionsForResolve(resolves, treated.id);
    if (found.length > 0) {
      const now = new Date();
      await repo.resolveConditions(found.map((c) => c.id), now);
      for (const condition of found) {
        await auditService.record({
          organization_id: actor.organization_id,
          branch_id: actor.branch_id,
          user_id: actor.id,
          action: 'update',
          entity_type: 'tooth_condition',
          entity_id: condition.id,
          description: `procedure:${procedure.id}`,
          // 021 US2: the tooth history reads a condition's status changes from its trail.
          changes: {
            status: { before: condition.status, after: 'treated' },
            resolved_at: { before: condition.resolved_at?.toISOString() ?? null, after: now.toISOString() },
          },
        });
      }
    }
  }

  await repo.touchChart(chart.id);
};
