import './encounter.arrival';
import { createHash } from 'node:crypto';
import { assertSessionPlan } from '../../shared/session-plan';
import type { $Enums, Prisma } from '@prisma/client';
import { AppError, badRequest, conflict, forbidden, notFound, validationError } from '../../shared/errors';
import { captureProcedureDelivery } from '../accounting/accounting.service';
import { pick } from '../../shared/validation';
import { assertCurrent, expectedVersion, staleWrite, requiredVersion } from '../../shared/version';
import { foldSearchText } from '../../shared/arabic';
import { TEETH, isValidToothNumber } from '../../shared/teeth';
import { FINDING_RULE_KEYS, findingRuleOf } from '../../shared/finding-rules';
import { isoDate, nowInZone, parseDate } from '../../shared/time';
import { money, roundMoney } from '../../shared/money';
import { arrivalCategoryFor } from '../../shared/visit-category';
import * as arrivals from './encounter.arrival.repository';
import { toEntry, decideByRule } from './encounter.arrival';
import * as repo from './encounter.repository';
import { announceVisitActivity, type ActivityKind } from '../../shared/visit-activity';
import * as appointmentService from '../appointment/appointment.service';
import { AUDIT_ENCOUNTER_CANCELLED, AUDIT_ENCOUNTER_COMPLETED, AUDIT_ENCOUNTER_STARTED } from '../appointment/appointment.constants';
import * as permissionService from '../permission/permission.service';
import * as auditService from '../audit/audit.service';
import * as clinicalCatalogService from '../clinical-catalog/clinical-catalog.service';
import { invalidatePatient } from '../patient/patient.service';
import { assertLinkable } from '../additional-cost/additional-cost.link';
import { walkInVisitPaymentDue } from '../../shared/checkin-payment';
import { invalidateAvailability } from '../../shared/cache';
import {
  runBeforeEncounterCancel, runBeforeProcedureSave, runEncounterCancelled, runGuardProcedureChange, runEncounterCompleted, runEncounterOpened, runFindingSuggestionSources, runProcedureRemoved, runProcedureSaved,
} from '../../shared/clinical-hooks';
import {
  DIAGNOSER_KINDS, DIAGNOSIS_FIELDS, DIAGNOSIS_SNAPSHOT_FIELDS, DIAGNOSIS_UPDATE_IMMUTABLE, ENCOUNTER_CREATE_FIELDS,
  ENCOUNTER_FOLLOW_UP_FIELDS, ENCOUNTER_TRANSITIONS, ENCOUNTER_UPDATE_FIELDS, LINKABLE_DIAGNOSIS_KINDS, MAX_EARLIER_DIAGNOSES, MAX_FINDING_TEETH,
  OPENABLE_APPOINTMENT_STATUSES, PROCEDURE_CREATE_FIELDS, PROCEDURE_UPDATE_FIELDS, type EncounterStatus, type FindingKind,
} from './encounter.constants';
import { providerWorksIn, worksIn } from '../branch/branch.service';
import { COVERED_TEETH_KINDS, normaliseCoveredTeeth } from '../../shared/dental-rules';
import { assertEncounterProviderResponsible, assertAppointmentProviderResponsible } from '../care-episode/care-episode.policy';
import { episodeAuthority } from '../care-episode/care-episode.repository';
import { lockCareEpisodeForEncounter } from '../care-episode/care-episode.lock';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { invalidatePendingForEncounter } from '../care-episode/care-episode.lifecycle';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
  /** Request grants, supplied by the controller for optional list projections. */
  permissions?: string[];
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
  // 021 (smoke walk 1): the patient strip names the patient in Arabic in the Arabic interface.
  first_name_ar: p.first_name_ar,
  last_name_ar: p.last_name_ar,
  date_of_birth: p.date_of_birth,
  gender: p.gender,
  phone: p.phone,
  alerts: {
    allergies: p.allergies?.length ? p.allergies.join(', ') : null,
    chronic_conditions: p.chronic_conditions?.length ? p.chronic_conditions.join(', ') : null,
    current_medications: p.current_medications?.length ? p.current_medications.join(', ') : null,
    medical_notes: p.medical_notes?.trim() ? p.medical_notes.trim() : null,
    no_show_flag: (p.no_show_count ?? 0) >= 3,
  },
});

const serializeProcedure = (
  proc: EncounterDetailRow['procedures'][number] & {
    tooth_procedure?: {
      id: string; kind: string; material: string | null; material_code: string | null; parapulpal_pin: boolean; covered_teeth: number[];
      shade: string | null; notes: string | null;
    } | null;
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
          // 021 US6 (MVP v1.16 §10 rule 15): the structured material, the pin and the teeth spanning work covers.
          material_code: tooth_procedure.material_code,
          parapulpal_pin: tooth_procedure.parapulpal_pin,
          covered_teeth: tooth_procedure.covered_teeth,
          shade: tooth_procedure.shade,
          notes: tooth_procedure.notes,
        }
      : null,
  };
};

/** 021 US6 (rule 19): a procedure write answers with the contradictions it went through with, when there are any. */
const withWarnings = <T extends object>(body: T, derived: { warnings?: string[] }) => (derived.warnings?.length ? { ...body, warnings: derived.warnings } : body);

export const serializeDetail = (row: EncounterDetailRow) => {
  // `_count` is read by the completion guard (`isEmptyEncounter`) off the row it already has, so closing a visit costs no extra query - but it is
  // not part of the response. #538 shipped it as `counts` for a screen that would pre-empt the refusal, and no screen reads it: the client learns
  // what it needs from the 400 field error and then asks for the reason. A field nobody consumes is an aggregate query on every detail read.
  const { _count: _guardCounts, ...rest } = row;
  void _guardCounts;
  return {
    ...rest,
    patient: serializePatient(row.patient),
    procedures: row.procedures.map(serializeProcedure),
  };
};

/** v1.63.15 (MVP §9 rule 32): the excerpt of the visit's notes shown beside it in a list, cut here and never longer than this. */
export const SUMMARY_EXCERPT_LENGTH = 200;

export const excerptOf = (clinical: string | null | undefined, examination: string | null | undefined): string | null => {
  const text = (clinical?.trim() ? clinical : examination ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const chars = Array.from(text);
  return chars.length <= SUMMARY_EXCERPT_LENGTH ? text : `${chars.slice(0, SUMMARY_EXCERPT_LENGTH).join('').trimEnd()}…`;
};

/**
 * A list row never carries the raw notes (rule 32). With a summary asked for it adds `summary: { excerpt, diagnoses }`: the diagnosis names in the
 * reader's language, and the excerpt only when `excerptFor(row)` says this reader may read the notes of that visit.
 */
export interface ListSummary {
  language: 'ar' | 'en';
  excerptFor: (row: { provider_id: string }) => boolean;
}

export interface ListItemSummary {
  excerpt: string | null;
  diagnoses: string[];
}

export const serializeListItem = (row: Awaited<ReturnType<typeof repo.findMany>>[number], summary?: ListSummary, restAvailability = false) => {
  const { _count, diagnoses, clinical_notes, examination_notes, ...rest } = row as typeof row & { _count: { diagnoses: number; procedures: number } };
  const base: typeof rest & { counts: { diagnoses: number; procedures: number }; summary?: ListItemSummary; rest_available?: boolean } = {
    ...rest,
    counts: { diagnoses: _count.diagnoses, procedures: _count.procedures },
    ...(restAvailability ? { rest_available: true } : {}),
  };
  if (!summary) return base;
  return {
    ...base,
    summary: {
      excerpt: summary.excerptFor(row) ? excerptOf(clinical_notes, examination_notes) : null,
      diagnoses: (diagnoses ?? []).map((d) => (summary.language === 'ar' && d.name_ar ? d.name_ar : d.name)),
    },
  };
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

/**
 * `widen` (017 research R3): the caller holds `encounters:record_findings` with scope `all` while their read
 * scope is `own` (an assistant) — they also see the in-progress visits of their branch.
 */
const scoped = (filters: repo.ListFilters, scope: Scope, actor: Actor, widen = false): repo.ListFilters => {
  if (scope !== 'own') return filters;
  return widen ? { ...filters, ownOrOpenFor: actor.id } : { ...filters, provider_id: actor.id };
};

/** Own scope on a single record answers 404, never 403 — research R4. */
export const getEncounter = async (id: string, actor: Actor, scope: Scope, widen = false) => {
  const row = await repo.findById(id, actor.organization_id);
  const openInBranch = widen && row?.status === 'in_progress' && row.branch_id === actor.branch_id;
  if (!row || (scope === 'own' && row.provider_id !== actor.id && !openInBranch)) throw notFound('errors.encounter_not_found');
  return row;
};

/**
 * 047 (MVP v1.45 §6 rule 35): a visit to write to. Reading a visit stays clinic-wide (the patient file); writing to one of a
 * branch the member does not work in reads as "not one of yours" (404).
 */
export const getEncounterForAction = async (id: string, actor: Actor, scope: Scope, widen = false) => {
  const encounter = await getEncounter(id, actor, scope, widen);
  if (!worksIn(encounter.branch_id)) throw notFound('errors.encounter_not_found');
  await assertEncounterProviderResponsible(id, actor);
  return encounter;
};

/** The appointment module owns its own `own` scope; resolve it here so a foreign appointment 404s. */
const appointmentScopeOf = async (actor: Actor): Promise<appointmentService.Scope> => {
  const perms = await permissionService.effectivePermissions(actor.id);
  const grant = perms?.find((p) => p.resource === 'appointments' && p.action === 'read');
  return grant?.scope === 'own' ? 'own' : 'all';
};

/**
 * MVP v1.16 §5 defaults, for an organisation row that cannot be read (never expected); 051: services need no diagnosis; 052: no
 * limit on free follow-ups.
 */
export const DEFAULT_CATEGORY_SETTINGS: { timezone: string; follow_up_window_days: number; services_need_diagnosis: boolean; services_need_record: boolean; free_follow_ups: number | null } = {
  timezone: 'UTC',
  follow_up_window_days: 14,
  services_need_diagnosis: false,
  services_need_record: false,
  free_follow_ups: null,
};

export const categorySettings = async (organization_id: string) =>
  (await repo.findCategorySettings(organization_id)) ?? DEFAULT_CATEGORY_SETTINGS;

/**
 * The date of a visit starting now: the organisation's local day (§5 time zone), as its walk-in appointment and its
 * category use. 025 (spec I37): it was the UTC day, so a visit opened between 00:00 and 03:00 in Riyadh was dated the
 * day before and counted on the wrong day by the reports (and in `last_visit_date`).
 */
const visitDay = async (organization_id: string) => parseDate(nowInZone((await categorySettings(organization_id)).timezone).date);

/**
 * 021 research R35 (MVP v1.16 §9 rule 23): how the category of a visit starting now is worked out — the rule for the
 * organisation's today, from the patient's visits with the provider read in the creating transaction. 052 (v1.50): with the
 * clinic's free follow-up allowance.
 */
const categoryOfNewVisit = async (organization_id: string, provider_id: string, patient_id: string, appointment_id: string | null): Promise<repo.CategoryOf> => {
  const settings = await categorySettings(organization_id);
  const day = nowInZone(settings.timezone).date;
  // 054 (MVP v1.54 §9 rule 23): only for a visit whose arrival fixed nothing (older data, a tool without the arrival seam) — the
  // rule over the patient's arrivals up to now.
  return async (tx) =>
    arrivalCategoryFor({
      provider_id,
      day,
      windowDays: settings.follow_up_window_days,
      freeFollowUps: settings.free_follow_ups,
      entries: (await arrivals.findArrivalHistory({ organization_id, patient_ids: [patient_id], provider_ids: [provider_id], until: day }, tx)).map(toEntry),
      excludeId: appointment_id,
    }).category;
};

// ---- create -------------------------------------------------------------------------------------

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
  impersonator_id?: string | null;
  support_session_id?: string | null;
}

const NO_META: RequestMeta = { ip_address: null, user_agent: null };

export const createEncounter = async (body: Record<string, unknown>, actor: Actor, meta: RequestMeta = NO_META) => {
  await assertProvider(actor);
  const data = pick(body, ENCOUNTER_CREATE_FIELDS) as Record<string, unknown>;
  const appointment_id = data.appointment_id as string | undefined;
  const bodyPatientId = data.patient_id as string | undefined;
  if (!appointment_id && !bodyPatientId) throw validationError([{ field: 'patient_id', key: 'validation.required' }]);

  let branch_id: string;
  let patient_id: string;
  let provider_id: string;
  let chief_complaint = (data.chief_complaint as string | undefined) ?? null;
  // 054 (MVP v1.54 FR-003): the category fixed at the appointment's arrival — the visit copies it (null = the legacy rule).
  let fixedCategory: repo.FixedCategory = null;
  // 056 (MVP v1.56 §9): the open treatment plan this visit is a session of - copied from its appointment, or named for a doctor's walk-in.
  let treatmentPlanId: string | null = null;

  if (appointment_id) {
    const scope = await appointmentScopeOf(actor);
    const appointment = await appointmentService.getAppointment(appointment_id, actor, scope);
    await assertAppointmentProviderResponsible(appointment_id, actor);
    // 047 (MVP v1.45 §6 rule 35): a visit starts only from an appointment of the member's branches.
    if (!worksIn(appointment.branch_id)) throw notFound('errors.appointment_not_found');
    if (!OPENABLE_APPOINTMENT_STATUSES.includes(appointment.status as (typeof OPENABLE_APPOINTMENT_STATUSES)[number])) {
      // 039 (MVP v1.35 §8 rule 22; #721): an appointment waiting at the desk for payment is *not* "not checked in" - the
      // patient is here and has arrived. Saying so sent a reader looking for a check-in that had already happened, so the
      // refusal names the two ways forward instead: `POST /appointments/:id/admit-unpaid` with a required reason of 3-300
      // characters, or taking the payment, which admits the patient by itself (admitAfterPayment). Every other status keeps
      // the original message, because for those it is true.
      if (appointment.status === 'awaiting_payment') throw conflict('errors.appointment_awaiting_payment');
      throw conflict('errors.appointment_not_ready');
    }
    if (bodyPatientId && bodyPatientId !== appointment.patient_id) throw badRequest('errors.appointment_patient_mismatch');

    const existing = await repo.findActiveByAppointment(appointment_id);
    if (existing) throw new AppError(409, 'errors.encounter_exists', { encounter_id: existing.id });

    branch_id = appointment.branch_id;
    patient_id = appointment.patient_id;
    provider_id = appointment.provider_id;
    chief_complaint = chief_complaint ?? appointment.chief_complaint ?? null;
    fixedCategory = (appointment as { visit_category?: repo.FixedCategory }).visit_category ?? null;
    treatmentPlanId = (appointment as { treatment_plan_id?: string | null }).treatment_plan_id ?? null;
  } else {
    patient_id = bodyPatientId as string;
    branch_id = actor.branch_id;
    provider_id = actor.id;
  }

  const patient = await repo.findPatient(patient_id, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  if (patient.status !== 'active') throw conflict('errors.patient_inactive');
  // Owner 2026-10-23 (MVP v1.37 §8 rule 22): while the clinic collects the consultation first, a walk-in goes through the desk
  // (`POST /appointments/walk-in`) — the doctor starts the visit from its appointment once it is paid or let in.
  if (!appointment_id && (await walkInVisitPaymentDue({ patient_id, provider_id, actor }))) {
    throw new AppError(409, 'encounter.walk_in_payment_required', [{ field: 'patient_id', key: 'encounter.walk_in_payment_required' }]);
  }

  const encounter_number = await repo.nextEncounterNumber(actor.organization_id);
  const encounterData = {
    branch_id,
    patient_id,
    provider_id,
    encounter_number,
    encounter_date: await visitDay(actor.organization_id),
    chief_complaint,
    clinical_notes: (data.clinical_notes as string | undefined) ?? null,
    examination_notes: (data.examination_notes as string | undefined) ?? null,
    created_by: actor.id,
  };

  // 021 research R35 (MVP v1.16 §9 rule 23): the category is fixed on the visit as it is created, never recomputed.
  const categoryOf = await categoryOfNewVisit(actor.organization_id, provider_id, patient_id, appointment_id ?? null);
  let created: EncounterDetailRow;
  let warnings: string[] = [];
  if (appointment_id) {
    created = await repo.create(
      { ...encounterData, appointment_id, treatment_plan_id: treatmentPlanId },
      actor.organization_id,
      categoryOf,
      fixedCategory,
      (tx) => assertAppointmentProviderResponsible(appointment_id, actor, tx),
    );
    const started = await appointmentService.applyEncounterTransition(appointment_id, 'in_progress', actor);
    await appointmentService.afterEncounterTransition(started, actor, `${AUDIT_ENCOUNTER_STARTED}:${created.encounter_number}`, meta);
  } else {
    // 021 research R8 (MVP v1.16 §9 rule 1): a walk-in visit gets its appointment in the same transaction.
    const type = body.appointment_type as appointmentService.WalkInInput['type'];
    const walkInPlan = typeof body.treatment_plan_id === 'string' ? (await assertSessionPlan(body.treatment_plan_id, patient_id, actor.organization_id)).id : null;
    const { encounter, linked } = await repo.createWithAppointment({ ...encounterData, treatment_plan_id: walkInPlan }, actor.organization_id, categoryOf, (tx) =>
      appointmentService.createWalkInForEncounter(tx, { branch_id, patient_id, provider_id, type, treatment_plan_id: walkInPlan }, actor)
    );
    created = encounter;
    warnings = linked.warnings;
    await appointmentService.afterWalkIn(linked, actor, encounter_number, meta);
  }

  await invalidatePatient(patient_id, branch_id);

  await runEncounterOpened({
    actor,
    encounter: { id: created.id, patient_id: created.patient_id, branch_id: created.branch_id, status: created.status, encounter_date: created.encounter_date },
  });

  await announceVisit(created, actor, 'visit_started');
  return { ...serializeDetail(created), ...(warnings.length ? { warnings } : {}) };
};

const announceVisit = (visit: EncounterDetailRow, actor: Actor, kind: ActivityKind) =>
  announceVisitActivity({
    kind, organization_id: actor.organization_id, branch_id: visit.branch_id, patient_id: visit.patient_id,
    provider_id: visit.provider_id, actor_id: actor.id, appointment_id: visit.appointment_id,
    day: isoDate(visit.appointment?.date ?? visit.encounter_date),
  });

// ---- read ---------------------------------------------------------------------------------------

export interface ListQuery {
  patient_id?: string;
  provider_id?: string;
  status?: EncounterStatus;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
  /** v1.63.15 (rule 32): add the short summary to each row. */
  summary?: boolean;
}

/** Who is asking, for the summary: the reader's language, and whether a support session (a read-only token reads no notes) is the one reading. */
export interface ListReader {
  language: 'ar' | 'en';
  supportSession?: boolean;
}

export const listEncounters = async (q: ListQuery, actor: Actor, scope: Scope, widen = false, reader: ListReader = { language: 'en' }) => {
  const filters = scoped(
    {
      // 047 (MVP v1.45 §6 rule 35): the active branch's visits; one patient's visits from every branch (the patient file).
      branch_id: q.patient_id ? undefined : actor.branch_id,
      organization_id: actor.organization_id,
      patient_id: q.patient_id,
      provider_id: q.provider_id,
      status: q.status,
      from: q.from ? parseDate(q.from) : undefined,
      to: q.to ? parseDate(q.to) : undefined,
    },
    scope,
    actor,
    widen
  );
  const skip = q.skip ?? 0;
  const take = q.take ?? 20;
  const withSummary = q.summary === true;
  // This flag means the action is available, not that a recommendation already exists. Keep it permission-gated
  // and avoid a per-row document lookup so history remains fast across all pages.
  const restAvailability = !reader.supportSession && actor.permissions?.includes('visit_documents:read') === true;
  const [items, total] = await Promise.all([repo.findMany(filters, skip, take, withSummary), repo.count(filters)]);
  // the notes' excerpt: the Owner and Admin (Encounters Read `all`) and a visit's own provider - never an assistant (own scope, widened), never a support session
  const summary: ListSummary | undefined = withSummary
    ? { language: reader.language, excerptFor: (row) => !reader.supportSession && (scope === 'all' || row.provider_id === actor.id) }
    : undefined;
  return { items: items.map((row) => serializeListItem(row, summary, restAvailability)), total, skip, take };
};

/**
 * 051 (MVP v1.49 §9 rule 26): the visit with whether its clinic requires a diagnosis on every new service and — for an open
 * visit — the patient's diagnoses of their other visits a service may name, within the reader's Encounters Read scope (own:
 * the reader's visits; an assistant reading an open branch visit gets none — she records no services). Doctors hold no
 * Organization Read, so the setting rides on the visit.
 */
export const getEncounterDetail = async (id: string, actor: Actor, scope: Scope, widen = false) => {
  const row = await getEncounter(id, actor, scope, widen);
  const episode = CARE_EPISODE_POLICY_MODE === 'strict' ? await episodeAuthority('encounter_id', id, actor.organization_id) : null;
  const settings = await categorySettings(actor.organization_id);
  const earlier =
    row.status !== 'in_progress' || (scope === 'own' && widen)
      ? []
      : await repo.findEarlierDiagnoses(
          row.patient_id, actor.organization_id, row.id, LINKABLE_DIAGNOSIS_KINDS, scope === 'own' ? actor.id : undefined, MAX_EARLIER_DIAGNOSES
        );
  return {
    ...serializeDetail(row),
    ...(CARE_EPISODE_POLICY_MODE === 'strict' && {
      episode_can_edit: episode?.responsible_provider_id === actor.id && episode.status !== 'closed' &&
        worksIn(row.branch_id) && actor.permissions?.includes('encounters:update') === true,
    }),
    services_need_diagnosis: settings.services_need_diagnosis,
    // v1.63.10 (rule 31): the setting and, while it is on, what the visit still lacks before a service may be added.
    services_need_record: settings.services_need_record,
    missing_for_services: settings.services_need_record ? missingForServices(row) : [],
    earlier_diagnoses: earlier.map(({ encounter, ...diagnosis }) => ({
      ...diagnosis,
      encounter_id: encounter.id,
      encounter_number: encounter.encounter_number,
      encounter_date: encounter.encounter_date,
    })),
  };
};

// ---- update / lifecycle --------------------------------------------------------------------------

export const updateEncounter = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getEncounterForAction(id, actor, scope);
  assertEditable(existing);
  // Audit CLN-04: notes written on a visit another tab has since changed are refused (409), not silently overwritten.
  const expected = requiredVersion(body);
  assertCurrent(existing.updated_at, expected);
  const data = pick(body, ENCOUNTER_UPDATE_FIELDS) as Record<string, unknown>;
  if (CARE_EPISODE_POLICY_MODE === 'strict' && data.provider_id !== undefined && data.provider_id !== existing.provider_id) {
    throw conflict('errors.care_episode_transfer_required');
  }

  if (data.provider_id) {
    const target = await repo.findProvider(data.provider_id as string, actor.organization_id);
    if (!target || !target.is_provider) throw validationError([{ field: 'provider_id', key: 'errors.providers_only' }]);
    // 2026-11-13 (owner): a visit moves only to a provider who works in the visit's branch.
    if (!(await providerWorksIn(target.id, actor.organization_id, existing.branch_id))) throw validationError([{ field: 'provider_id', key: 'errors.provider_not_in_branch' }]);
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

  const authorize = (tx: Prisma.TransactionClient) => assertEncounterProviderResponsible(id, actor, tx);
  const updated = expected ? await repo.updateIfCurrent(id, expected, update, authorize) : await repo.update(id, update, authorize);
  if (!updated) throw staleWrite();
  await invalidatePatient(existing.patient_id, existing.branch_id);
  return serializeDetail(updated);
};

/**
 * 021 research R11 (MVP v1.16 §9 rule 20): the follow-up stays editable on an in-progress and on a completed visit —
 * the one write that skips `assertEditable` for a completed visit, and nothing else is reopened. A cancelled visit
 * refuses it. Audited by the encounters registry entry (an update of the visit with the changed fields).
 */
export const updateFollowUp = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getEncounterForAction(id, actor, scope);
  if (existing.status === 'cancelled') throw conflict('encounter.cancelled');
  const expected = requiredVersion(body);
  assertCurrent(existing.updated_at, expected);
  const data = pick(body, ENCOUNTER_FOLLOW_UP_FIELDS) as Record<string, unknown>;

  const update: Prisma.EncounterUncheckedUpdateInput = {
    ...(data.follow_up_needed !== undefined ? { follow_up_needed: data.follow_up_needed as boolean } : {}),
    ...(data.follow_up_date !== undefined ? { follow_up_date: data.follow_up_date ? parseDate(data.follow_up_date as string) : null } : {}),
    ...(data.follow_up_notes !== undefined ? { follow_up_notes: (data.follow_up_notes as string | null) || null } : {}),
  };

  const authorize = (tx: Prisma.TransactionClient) => assertEncounterProviderResponsible(id, actor, tx);
  const updated = expected ? await repo.updateIfCurrent(id, expected, update, authorize) : await repo.update(id, update, authorize);
  if (!updated) throw staleWrite();
  await invalidatePatient(existing.patient_id, existing.branch_id);
  return serializeDetail(updated);
};

/**
 * 021 research R35 (MVP v1.16 §9 rule 24, FR-125): *Treatment finished* on an in-progress or completed visit. Setting
 * it records who and when; clearing it removes both. A closed case ends the provider's follow-up window (rule 23).
 * Encounters Update with its scope (own: the provider's visits, 404 otherwise); a cancelled visit refuses it. Audited
 * by the encounters registry entry (an update of the visit with the changed fields).
 */
export const setCaseClosed = async (id: string, closed: boolean, expected: Date | null, actor: Actor, scope: Scope) => {
  const existing = await getEncounterForAction(id, actor, scope);
  if (existing.status === 'cancelled') throw conflict('encounter.cancelled');
  if (existing.case_closed === closed) return serializeDetail(existing);
  // Audit CLN-04 / T127: *Treatment finished* is a clinical decision on the visit - a second person deciding it from a read that has
  // since changed is refused (409), not silently written over the first decision.
  assertCurrent(existing.updated_at, expected);

  const data = closed
    ? { case_closed: true, case_closed_at: new Date(), case_closed_by: actor.id }
    : { case_closed: false, case_closed_at: null, case_closed_by: null };
  const authorize = (tx: Prisma.TransactionClient) => assertEncounterProviderResponsible(id, actor, tx);
  // CLN-04 (`shared/version.ts`): a caller that names no version is accepted, as before - an older client or a script must not be locked
  // out of a clinical write. The conflict is refused between writers that name the version they read.
  const updated = expected ? await repo.updateIfCurrent(id, expected, data, authorize) : await repo.update(id, data, authorize);
  if (!updated) throw staleWrite();
  await invalidatePatient(existing.patient_id, existing.branch_id);
  return serializeDetail(updated);
};

/**
 * 056 (MVP v1.56 §9, FR-002): `PUT /encounters/:id/treatment-plan` - link an In-progress visit to an open plan of its patient, or unlink it.
 * Unlinking is refused while the visit has procedures of that plan. Encounters Update with its scope; audited as an update of the visit.
 */
export const setTreatmentPlan = async (id: string, planId: string | null, expected: Date | null, actor: Actor, scope: Scope) => {
  const existing = await getEncounterForAction(id, actor, scope);
  assertEditable(existing);
  if (planId === existing.treatment_plan_id) return serializeDetail(existing);
  // Audit CLN-04 / T127: the link is a write on the visit like its notes - two people linking different plans from one read decide once.
  assertCurrent(existing.updated_at, expected);
  if (planId === null) {
    if (existing.treatment_plan_id && (await repo.countPlanProcedures(id, existing.treatment_plan_id)) > 0) throw conflict('encounter.plan_has_procedures');
  } else {
    await assertSessionPlan(planId, existing.patient_id, actor.organization_id);
  }
  const authorize = (tx: Prisma.TransactionClient) => assertEncounterProviderResponsible(id, actor, tx);
  // CLN-04, as above: no version named = accepted as before; the refusal is for writers that name one.
  const updated = expected
    ? await repo.updateIfCurrent(id, expected, { treatment_plan_id: planId }, authorize)
    : await repo.update(id, { treatment_plan_id: planId }, authorize);
  if (!updated) throw staleWrite();
  await invalidatePatient(existing.patient_id, existing.branch_id);
  return serializeDetail(updated);
};

/**
 * Owner review 2026-10-31 (MVP v1.56 §9 rule 23): `PUT /encounters/:id/classification` - the doctor decides what a *pending
 * classification* visit is: a session of an open plan of the patient (`as: treatment_session`, no consultation fee, never anchors
 * or uses a follow-up) or a consultation (`as: consultation` - the 054 rules decide new consultation or follow-up under the
 * arrivals lock, dated by the arrival day; a fee goes on the visit bill). Encounters Update with its scope; audited as an update
 * of the visit (its category and plan). A visit that is no longer pending answers 409.
 */
export const classifyVisit = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getEncounterForAction(id, actor, scope);
  assertEditable(existing);
  if (existing.visit_category !== 'pending_classification') throw conflict('encounter.not_pending_classification');
  const as = body.as as 'treatment_session' | 'consultation';
  const planId = as === 'treatment_session' ? (await assertSessionPlan(body.treatment_plan_id as string, existing.patient_id, actor.organization_id)).id : null;
  await arrivals.inTransaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, id);
    await assertEncounterProviderResponsible(id, actor, tx);
    await arrivals.lockArrivals(tx, actor.organization_id, existing.patient_id, existing.provider_id);
    // Re-read under the lock: two classifications at once decide once.
    const fresh = await arrivals.findVisitForClassification(tx, id);
    if (!fresh || fresh.visit_category !== 'pending_classification') throw conflict('encounter.not_pending_classification');
    if (planId) {
      await arrivals.clearRecordsOf(tx, fresh.appointment_id ?? '');
      await arrivals.applyClassification(tx, id, fresh.appointment_id, { visit_category: 'treatment_session', treatment_plan_id: planId });
      return;
    }
    const day = (fresh.appointment?.date ?? fresh.encounter_date).toISOString().slice(0, 10);
    const decision = await decideByRule(tx, { organization_id: actor.organization_id, appointment: { id: fresh.appointment_id ?? fresh.id, patient_id: fresh.patient_id, provider_id: fresh.provider_id }, day });
    await arrivals.applyClassification(tx, id, fresh.appointment_id, { visit_category: decision.stamp.visit_category });
    if (fresh.appointment_id) await decision.record(tx, fresh.appointment_id);
  });
  await invalidatePatient(existing.patient_id, existing.branch_id);
  // The appointment read carries the session label - a classification changes it.
  await invalidateAvailability(actor.organization_id, existing.branch_id);
  const updated = await repo.findById(id, actor.organization_id);
  return serializeDetail(updated as EncounterDetailRow);
};

/**
 * #538 (owner rule): a visit where the doctor recorded nothing. The five fields the guard has always read, plus the two signals a
 * doctor's work leaves elsewhere: a prescription and chart work. Everything the desk can do before anyone sees the patient (an
 * attached document, the intake, the vitals, a plan session link, a booked follow-up) stays outside this list on purpose.
 */
const isEmptyEncounter = (row: EncounterDetailRow) =>
  !row.chief_complaint?.trim() && !row.clinical_notes?.trim() && !row.examination_notes?.trim() && row.diagnoses.length === 0 && row.procedures.length === 0 &&
  row._count.prescriptions === 0 && row._count.tooth_conditions === 0 && row._count.procedures === 0;

/**
 * #538 (owner rule, 2026-12-23): an empty visit closes - it still bills its consultation and still counts as a visit, because the
 * patient paid for the consultation anyway - but only with a stated reason. The completion itself is untouched: the billing draft,
 * `last_visit_date`, the visit counts and the appointment all move exactly as they did before, so the money path has no change here.
 */
export const completeEncounter = async (id: string, body: Record<string, unknown> | undefined, actor: Actor, scope: Scope, meta: RequestMeta = NO_META) => {
  await assertProvider(actor);
  const existing = await getEncounterForAction(id, actor, scope);
  assertTransition(existing.status, 'completed');
  // Owner review 2026-10-31: a visit still pending classification is not completed - the doctor decides first.
  if (existing.visit_category === 'pending_classification') throw conflict('encounter.classification_pending');
  const empty = isEmptyEncounter(existing);
  // Express 5 leaves `req.body` undefined when a request carries no body at all, and this body is optional: a completion with
  // nothing to say about why sends none.
  const named = body?.reason;
  const reason = typeof named === 'string' ? named.trim() : '';
  // No reason: the refusal names the field, so the client asks and retries with one (the same key it always answered with).
  if (empty && !reason) throw validationError([{ field: 'reason', key: 'errors.encounter_empty' }]);
  // Audit T2-4's shape, as reopen: a stated reason is 3-300 characters (the validator checks it first; this is the service's own).
  if (reason && (reason.length < 3 || reason.length > 300)) throw validationError([{ field: 'reason', key: 'validation.required' }]);

  // Audit CLN-04: from the status read above only - a second tab completing, cancelling or reopening it at once loses (409).
  const updated = await repo.updateFromStatus(
    id, existing.status,
    {
      status: 'completed',
      end_time: new Date(),
      // The marker is only ever set on a visit that was empty, and a visit completed with work recorded clears it: a visit reopened
      // after an empty close keeps its reason (see reopen), but once someone records work and completes it again, it is not an empty
      // close any more.
      ...(empty
        ? { closed_empty_reason: reason, closed_empty_by: actor.id, closed_empty_at: new Date() }
        : { closed_empty_reason: null, closed_empty_by: null, closed_empty_at: null }),
    },
    (tx) => invalidatePendingForEncounter(tx, id),
    (tx) => assertEncounterProviderResponsible(id, actor, tx),
  );
  if (!updated) throw staleWrite();
  await repo.setPatientLastVisit(existing.patient_id, existing.encounter_date);

  let warnings: string[] | undefined;
  if (existing.appointment_id) {
    const result = await appointmentService.applyEncounterTransition(existing.appointment_id, 'completed', actor);
    if (!result.applied) warnings = ['appointment_not_updated'];
    await appointmentService.afterEncounterTransition(result, actor, `${AUDIT_ENCOUNTER_COMPLETED}:${existing.encounter_number}`, meta);
  }

  // 022 research R4: billing (and any later module) reacts after the completion is saved; it never blocks it.
  const extra = await runEncounterCompleted({
    actor,
    encounter: { id: updated.id, patient_id: updated.patient_id, branch_id: updated.branch_id, status: updated.status, encounter_date: updated.encounter_date },
  });

  await invalidatePatient(existing.patient_id, existing.branch_id);
  await announceVisit(updated, actor, 'visit_completed');
  return { ...serializeDetail(updated), ...extra, ...(warnings ? { warnings } : {}) };
};

export const cancelEncounter = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope, meta: RequestMeta = NO_META) => {
  const existing = await getEncounterForAction(id, actor, scope);
  assertTransition(existing.status, 'cancelled');
  const reason = (body.reason as string | undefined)?.trim();
  if (!reason) throw validationError([{ field: 'reason', key: 'validation.required' }]);

  // 021 research R7 (MVP v1.16 §8 rule 15): its in-progress appointment returns to checked-in in the same transaction.
  // 052 (MVP v1.50 §12 rule 19): billing may refuse first, in that transaction — a visit whose invoice is issued and not fully
  // credited is not cancelled (the refusal rolls the cancel back).
  const appointmentId = existing.appointment_id;
  // Audit CLN-04: cancelled from the status read above only - a tab that completed or cancelled it first wins (this one answers 409).
  const { updated, alongside: moved } = await repo.updateAlongside(id, { status: 'cancelled', cancel_reason: reason }, async (tx) => {
    await runBeforeEncounterCancel({
      actor,
      encounter: { id: existing.id, patient_id: existing.patient_id, branch_id: existing.branch_id, status: existing.status, encounter_date: existing.encounter_date },
      tx,
    });
    // 046 (§9 rule 25): a reopened visit's appointment stayed Completed — it returns to Checked-in with the cancel.
    const moved = appointmentId
      ? appointmentService.applyEncounterTransition(appointmentId, 'checked_in', actor, tx, { fromCompleted: existing.reopened_at !== null })
      : null;
    await invalidatePendingForEncounter(tx, id);
    return moved;
  }, existing.status, (tx) => assertEncounterProviderResponsible(id, actor, tx)).catch((err: unknown) => {
    throw err instanceof repo.StaleStatus ? staleWrite() : err;
  });
  if (moved) await appointmentService.afterEncounterTransition(moved, actor, `${AUDIT_ENCOUNTER_CANCELLED}:${existing.encounter_number}`, meta);
  await invalidatePatient(existing.patient_id, existing.branch_id);

  await runEncounterCancelled({
    actor,
    encounter: { id: updated.id, patient_id: updated.patient_id, branch_id: updated.branch_id, status: updated.status, encounter_date: updated.encounter_date },
  });

  await announceVisit(updated, actor, 'visit_cancelled');
  return serializeDetail(updated);
};

/**
 * 059 (MVP §9 rule 25): a full-scope holder (Owner/Admin) reopens any completed visit; a doctor holding `own` scope reopens
 * their own, at any time — another doctor's visit answers 404 through `getEncounterForAction`, as every own-scope read. 046 (MVP v1.44 §9 rule 25;
 * audit CLN-12): only the visit moves — its appointment stays Completed (§8: terminal) — and the latest reopen is recorded
 * (`reopened_at`, `reopened_by`): the visit is shown *Edited after completion*.
 */
export const reopenEncounter = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getEncounterForAction(id, actor, scope);
  assertTransition(existing.status, 'in_progress');
  // Audit T2-4 (D21, MVP v1.61.1 §9 rule 9): a completed visit is reopened for a stated reason (3-300 characters), kept with the visit and shown in the timeline.
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 300) throw validationError([{ field: 'reason', key: 'validation.required' }]);

  const updated = await repo.updateFromStatus(
    id, existing.status, { status: 'in_progress', end_time: null, reopened_at: new Date(), reopened_by: actor.id, reopen_reason: reason },
    undefined,
    (tx) => assertEncounterProviderResponsible(id, actor, tx),
  );
  if (!updated) throw staleWrite();

  await invalidatePatient(existing.patient_id, existing.branch_id);
  await announceVisit(updated, actor, 'visit_reopened');
  return serializeDetail(updated);
};

// ---- findings (diagnoses, symptoms, signs, chronic conditions — spec §9 v1.10) ----------------------

/** 017 research R3: what the caller may do with findings, resolved once per request from their grants. */
export interface FindingAccess {
  /** Locates the encounter: `own` = the caller's visits (plus open branch visits when `widen`). */
  scope: Scope;
  widen: boolean;
  /** `encounters:update` is held — diagnoses and chronic conditions need it; symptoms and signs need only record-findings. */
  canDiagnose: boolean;
}

const FINDING_DEFAULTS: FindingAccess = { scope: 'all', widen: false, canDiagnose: true };

/** Spec §9 rule 14 / §20 note (d): per-kind permission. */
const assertKindAllowed = (kind: FindingKind, access: FindingAccess) => {
  if (DIAGNOSER_KINDS.includes(kind) && !access.canDiagnose) throw forbidden('errors.finding_kind_forbidden');
};

const dedupeTeeth = (value: unknown): number[] => {
  const teeth = Array.isArray(value) ? [...new Set(value.map(Number))] : [];
  if (teeth.length > MAX_FINDING_TEETH || !teeth.every(isValidToothNumber)) {
    throw validationError([{ field: 'tooth_numbers', key: 'validation.invalid_value' }]);
  }
  return teeth;
};

/**
 * 021 US7 (MVP v1.16 §9 Diagnosis `laterality`, FR-048): a side goes with a finding without teeth only. Checked on the
 * finding as it will be stored; the refusal names the field this write set (the side, or the teeth that meet a kept side).
 */
const assertLaterality = (laterality: unknown, teeth: readonly number[], field: 'laterality' | 'tooth_numbers') => {
  if (laterality != null && teeth.length > 0) {
    throw new AppError(422, 'diagnosis.laterality_with_teeth', [{ field, key: 'diagnosis.laterality_with_teeth' }]);
  }
};

/** Spec §9 rule 13: the entry the patient's list gains — `name / name_ar`, or the single name. */
const chronicEntry = (name: string, name_ar: string | null) => (name_ar ? `${name} / ${name_ar}` : name);

/** Case-, spacing- and slash-spacing-insensitive comparison of chronic-condition strings. */
const chronicKey = (s: string) => foldSearchText(s).replace(/\s*\/\s*/g, '/');

/**
 * 079 #146 (T127, section 6.4): `idempotencyKey` is the `Idempotency-Key` of the request - a retry after a lost answer replays the finding
 * it recorded instead of recording it twice. No key: a plain create, as before.
 */
export const addDiagnosis = async (encounterId: string, body: Record<string, unknown>, actor: Actor, access: FindingAccess = FINDING_DEFAULTS, idempotencyKey?: string | null) => {
  const encounter = await getEncounterForAction(encounterId, actor, access.scope, access.widen);
  const data = pick(body, DIAGNOSIS_FIELDS) as Record<string, unknown>;
  const kind = (data.kind as FindingKind | undefined) ?? 'diagnosis';
  assertKindAllowed(kind, access);
  assertEditable(encounter);

  let name = data.name as string | undefined;
  let name_ar = (data.name_ar as string | undefined) ?? null;
  let code = (data.code as string | undefined) ?? null;
  const catalog_item_id = (data.catalog_item_id as string | undefined) ?? null;
  if (catalog_item_id) {
    // The server copies the catalogue entry: whatever name or code was sent is ignored (SC-006 snapshot).
    const item = await clinicalCatalogService.findActiveForOrg(catalog_item_id, actor.organization_id);
    if (item.kind !== kind) throw badRequest('errors.catalog_item_kind_mismatch');
    name = item.name;
    name_ar = item.name_ar;
    code = item.code;
  }
  if (kind !== 'diagnosis' && (data.type != null || data.certainty != null)) {
    throw badRequest(data.certainty != null ? 'errors.certainty_diagnosis_only' : 'errors.type_diagnosis_only');
  }

  const row: Prisma.DiagnosisUncheckedCreateInput = {
    organization_id: actor.organization_id,
    encounter_id: encounterId,
    patient_id: encounter.patient_id,
    // Audit C4-18: who recorded it (an assistant's symptoms and signs are not the visit provider's).
    recorded_by: actor.id,
    kind,
    catalog_item_id,
    name: name as string,
    name_ar,
    code,
    type: kind === 'diagnosis' ? ((data.type as never) ?? 'secondary') : null,
    certainty: kind === 'diagnosis' ? ((data.certainty as never) ?? 'confirmed') : null,
    severity: (data.severity as never) ?? null,
    tooth_numbers: dedupeTeeth(data.tooth_numbers ?? []),
    laterality: (data.laterality as never) ?? null,
    description: (data.description as string | undefined) ?? null,
    notes: (data.notes as string | undefined) ?? null,
  };
  assertLaterality(row.laterality, row.tooth_numbers as number[], 'laterality');

  if (kind !== 'chronic_condition') {
    const saved = await repo.createDiagnosis(
      row,
      (tx) => assertEncounterProviderResponsible(encounter.id, actor, tx),
      idempotencyKey ? { key: idempotencyKey, hash: findingRequestHash(encounterId, row) } : undefined,
    );
    // A replay is not a save: the finding was recorded once, on the first call.
    if (!saved.replayed) await invalidatePatient(encounter.patient_id, encounter.branch_id);
    return { diagnosis: saved.diagnosis, replayed: saved.replayed };
  }

  // Spec §9 rule 13 / research R4: the finding and the patient's chronic-conditions list change together.
  const entry = chronicEntry(row.name, row.name_ar ?? null);
  const known = new Set([row.name, row.name_ar, entry].filter((s): s is string => !!s).map(chronicKey));
  const result = await repo.createChronicFinding(
    row,
    (existing) => (existing.some((c) => known.has(chronicKey(c))) ? null : entry),
    (tx) => assertEncounterProviderResponsible(encounter.id, actor, tx),
    idempotencyKey ? { key: idempotencyKey, hash: findingRequestHash(encounterId, row) } : undefined,
  );
  if (result.changed) {
    void auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'patient',
      entity_id: encounter.patient_id,
      description: `finding:${result.created.id}`,
      changes: { chronic_conditions: { before: result.before, after: result.after } },
    });
  }
  if (!result.replayed) await invalidatePatient(encounter.patient_id, encounter.branch_id);
  return { diagnosis: result.created, replayed: result.replayed };
};

export const listDiagnoses = async (encounterId: string, actor: Actor, scope: Scope, widen = false) => {
  const encounter = await getEncounter(encounterId, actor, scope, widen);
  return repo.findDiagnosesByEncounter(encounter.id);
};

const loadDiagnosisEncounter = async (diagnosisId: string, actor: Actor, access: FindingAccess) => {
  const diagnosis = await repo.findDiagnosisById(diagnosisId);
  if (!diagnosis) throw notFound('errors.diagnosis_not_found');
  const encounter = await getEncounterForAction(diagnosis.encounter_id, actor, access.scope, access.widen);
  return { diagnosis, encounter };
};

export const updateDiagnosis = async (diagnosisId: string, body: Record<string, unknown>, actor: Actor, access: FindingAccess = FINDING_DEFAULTS) => {
  const { diagnosis, encounter } = await loadDiagnosisEncounter(diagnosisId, actor, access);
  assertKindAllowed(diagnosis.kind, access);
  assertEditable(encounter);
  const data = pick(body, DIAGNOSIS_FIELDS) as Record<string, unknown>;

  if (DIAGNOSIS_UPDATE_IMMUTABLE.some((f) => f in data)) throw badRequest('errors.finding_kind_immutable');
  if (diagnosis.catalog_item_id && DIAGNOSIS_SNAPSHOT_FIELDS.some((f) => f in data)) throw badRequest('errors.finding_snapshot_locked');
  if (diagnosis.kind !== 'diagnosis') {
    if (data.certainty != null) throw badRequest('errors.certainty_diagnosis_only');
    if (data.type != null) throw badRequest('errors.type_diagnosis_only');
    delete data.type;
    delete data.certainty;
  } else if (data.type === null) {
    delete data.type; // a diagnosis always has a role; a null would only blank it
  }
  if ('tooth_numbers' in data) data.tooth_numbers = dedupeTeeth(data.tooth_numbers ?? []);
  const laterality = 'laterality' in data ? (data.laterality ?? null) : diagnosis.laterality;
  if ('laterality' in data) data.laterality = laterality;
  assertLaterality(laterality, (data.tooth_numbers as number[] | undefined) ?? diagnosis.tooth_numbers, data.laterality != null ? 'laterality' : 'tooth_numbers');

  // Audit CLN-04: a finding edited from an older read is refused (409).
  const expected = expectedVersion(body);
  assertCurrent(diagnosis.updated_at, expected);
  const updated = await repo.updateDiagnosis(
    diagnosisId, encounter.id, expected ?? undefined, data as Prisma.DiagnosisUncheckedUpdateInput,
    (tx) => assertEncounterProviderResponsible(encounter.id, actor, tx),
  );
  if (!updated) throw staleWrite();
  await invalidatePatient(encounter.patient_id, encounter.branch_id);
  return updated;
};

export const removeDiagnosis = async (diagnosisId: string, actor: Actor, access: FindingAccess = FINDING_DEFAULTS) => {
  const { diagnosis, encounter } = await loadDiagnosisEncounter(diagnosisId, actor, access);
  assertKindAllowed(diagnosis.kind, access);
  assertEditable(encounter);
  // 051 (MVP v1.49 §9 rule 26, §21 Encounter 5): a diagnosis a live service names stays — cancel those services first.
  const linked = await repo.findLiveProceduresLinkedTo(diagnosisId);
  if (linked.length > 0) {
    const services = linked.map((p) => p.name);
    throw new AppError(409, 'errors.diagnosis_linked_to_service', { services }, { services: services.join(', ') });
  }
  await repo.softDeleteDiagnosis(diagnosisId, encounter.id, (tx) => assertEncounterProviderResponsible(encounter.id, actor, tx));
  await invalidatePatient(encounter.patient_id, encounter.branch_id);
  return { id: diagnosisId };
};

// ---- chart-derived suggestions (021 research R12, MVP v1.16 §9 rule 22) ---------------------------------------------

export const DISMISSAL_ENTITY_TYPE = 'finding_suggestion_dismissal';

export interface FindingSuggestionView {
  rule_key: string;
  tooth_number: number;
  catalog_item: { id: string; code: string; name: string; name_ar: string; kind: FindingKind };
}

/** Chart order of a stored tooth number (permanent before primary, then the tooth's §10 order). */
const chartOrderOf = (n: number) => {
  const info = TEETH.get(n);
  return info ? (info.dentition === 'permanent' ? 0 : 100) + info.order : 1000 + n;
};

const suggestionKey = (ruleKey: string, toothNumber: number) => `${ruleKey}|${toothNumber}`;

/**
 * `GET /encounters/:id/finding-suggestions` (Encounters Read + Dental Chart Read; the encounter is located like its
 * findings). An in-progress visit only: the chart's sources name a rule, a tooth and a code; each code resolves to the
 * organisation's active catalogue entry, and a suggestion is left out when its entry is inactive or absent, when the
 * visit already has a finding with that code on that tooth, or when it was dismissed for this visit. Nothing is written.
 */
export const listFindingSuggestions = async (encounterId: string, actor: Actor, scope: Scope, widen = false): Promise<FindingSuggestionView[]> => {
  const encounter = await getEncounter(encounterId, actor, scope, widen);
  if (encounter.status !== 'in_progress') return [];
  const suggestions = await runFindingSuggestionSources({
    organization_id: actor.organization_id,
    encounter: { id: encounter.id, patient_id: encounter.patient_id, branch_id: encounter.branch_id, status: encounter.status },
  });
  if (suggestions.length === 0) return [];

  const [items, dismissals] = await Promise.all([
    clinicalCatalogService.findActiveByCodes(actor.organization_id, [...new Set(suggestions.map((s) => s.code))]),
    repo.findDismissals(encounter.id),
  ]);
  const recorded = new Set(encounter.diagnoses.flatMap((f) => (f.code ? f.tooth_numbers.map((n) => suggestionKey(f.code!.toUpperCase(), n)) : [])));
  const dismissed = new Set(dismissals.map((d) => suggestionKey(d.rule_key, d.tooth_number)));

  return suggestions
    .flatMap((s): FindingSuggestionView[] => {
      const item = items.get(s.code);
      if (!item || recorded.has(suggestionKey(s.code.toUpperCase(), s.tooth_number)) || dismissed.has(suggestionKey(s.rule_key, s.tooth_number))) return [];
      return [{ rule_key: s.rule_key, tooth_number: s.tooth_number, catalog_item: { id: item.id, code: s.code, name: item.name, name_ar: item.name_ar, kind: item.kind } }];
    })
    .sort((a, b) => chartOrderOf(a.tooth_number) - chartOrderOf(b.tooth_number) || FINDING_RULE_KEYS.indexOf(a.rule_key) - FINDING_RULE_KEYS.indexOf(b.rule_key));
};

/**
 * `POST /encounters/:id/finding-suggestions/dismiss` — `{ rule_key, tooth_number }` is not offered again on this visit.
 * Needs the grant that writes the finding kind the rule suggests (§9 rule 14 — every rule of the table names a diagnosis,
 * so Encounters Update); an open visit only (409 otherwise). Idempotent: an existing dismissal is answered as it is
 * (`created: false`) and recorded once — the first one is audited as a `create`, by this service (the path is deeper than
 * the audit middleware reads).
 */
export const dismissFindingSuggestion = async (
  encounterId: string,
  body: { rule_key: string; tooth_number: number },
  actor: Actor,
  access: FindingAccess = FINDING_DEFAULTS,
  meta: RequestMeta = NO_META,
) => {
  const encounter = await getEncounterForAction(encounterId, actor, access.scope, access.widen);
  const rule = findingRuleOf(body.rule_key);
  if (!rule) throw validationError([{ field: 'rule_key', key: 'validation.invalid_value' }]);
  assertKindAllowed(rule.kind, access);
  assertEditable(encounter);

  const { row, created } = await repo.dismissOnce(
    { encounter_id: encounter.id, rule_key: rule.key, tooth_number: Number(body.tooth_number) },
    actor.id,
    async (tx) => {
      await assertEncounterProviderResponsible(encounter.id, actor, tx);
      const current = await tx.encounter.findFirst({ where: { id: encounter.id, organization_id: actor.organization_id }, select: { status: true } });
      if (!current) throw notFound('errors.encounter_not_found');
      assertEditable(current);
    },
  );
  if (created) {
    void auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'create',
      entity_type: DISMISSAL_ENTITY_TYPE,
      entity_id: row.id,
      description: auditService.describe('create', DISMISSAL_ENTITY_TYPE, row.id),
      changes: {
        encounter_id: { before: null, after: row.encounter_id },
        rule_key: { before: null, after: row.rule_key },
        tooth_number: { before: null, after: row.tooth_number },
      },
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
  }
  return { dismissal: row, created };
};

// ---- procedures -----------------------------------------------------------------------------------

const computeTotal =(unit_price: number, quantity: number, discount: number) => {
  const subtotal = unit_price * quantity;
  if (discount > subtotal) throw new AppError(400, 'errors.discount_exceeds_total');
  return roundMoney(subtotal - discount);
};

type ProcedureEncounter = Pick<EncounterDetailRow, 'id' | 'patient_id'>;

/**
 * 051 (MVP v1.49 §9 rule 26): the diagnosis a service may name — a live finding of kind diagnosis of the visit's patient, from
 * a visit that is not cancelled (this one or another), and for an own-scope caller from this visit or one of theirs. Anything
 * else — another patient, another kind, a removed finding, another organisation's id — is the same field refusal.
 */
const assertDiagnosisLink = async (diagnosisId: string, encounter: ProcedureEncounter, actor: Actor, scope: Scope) => {
  const diagnosis = await repo.findLinkableDiagnosis(diagnosisId, actor.organization_id);
  const valid =
    !!diagnosis &&
    LINKABLE_DIAGNOSIS_KINDS.includes(diagnosis.kind) &&
    diagnosis.patient_id === encounter.patient_id &&
    diagnosis.encounter.status !== 'cancelled' &&
    (scope !== 'own' || diagnosis.encounter_id === encounter.id || diagnosis.encounter.provider_id === actor.id);
  if (!valid) throw validationError([{ field: 'diagnosis_id', key: 'errors.diagnosis_link_invalid' }]);
};

/**
 * v1.63.10 (MVP §9 rule 31): what a visit still lacks before a service may be added when the clinic requires the consultation record - a chief complaint that is not blank, at
 * least one live sign or symptom finding and at least one live diagnosis finding (a chronic condition is history and does not count). Empty = complete. The one function the
 * write and the visit read both use.
 */
export const missingForServices = (visit: { chief_complaint: string | null; diagnoses: { kind: string }[] }): Array<'complaint' | 'signs_symptoms' | 'diagnosis'> => {
  const missing: Array<'complaint' | 'signs_symptoms' | 'diagnosis'> = [];
  if (!(visit.chief_complaint ?? '').trim()) missing.push('complaint');
  if (!visit.diagnoses.some((d) => d.kind === 'symptom' || d.kind === 'sign')) missing.push('signs_symptoms');
  if (!visit.diagnoses.some((d) => d.kind === 'diagnosis')) missing.push('diagnosis');
  return missing;
};

const RECORD_FIELDS = { complaint: 'chief_complaint', signs_symptoms: 'signs_symptoms', diagnosis: 'diagnosis' } as const;

/**
 * 079 #146: what the key was first used for. Stable across a retry of the same form (same fields, same values) and different the moment one
 * of them changes, which is what turns a reused key into a 409 instead of the wrong line on the bill.
 */
/**
 * 079 #146: what the key was first used for, for a finding. Built from the row the write will store, so a retry of the same form hashes the
 * same and a changed field does not.
 */
const findingRequestHash = (encounterId: string, row: Prisma.DiagnosisUncheckedCreateInput): string =>
  createHash('sha256')
    .update(JSON.stringify([encounterId, row.kind, row.name, row.name_ar ?? null, row.code ?? null, row.catalog_item_id ?? null,
      row.type ?? null, row.certainty ?? null, row.severity ?? null, row.tooth_numbers ?? [], row.laterality ?? null,
      row.description ?? null, row.notes ?? null]))
    .digest('hex');

const procedureRequestHash = (encounterId: string, data: Record<string, unknown>): string =>
  createHash('sha256')
    .update(JSON.stringify([encounterId, PROCEDURE_CREATE_FIELDS.map((field) => [field, data[field] ?? null])]))
    .digest('hex');

/** One field failure per missing part, each with its own words (`errors.record_missing_*`); nothing is saved. */
const procedureRecordIncomplete = (missing: ReturnType<typeof missingForServices>) =>
  validationError(missing.map((part) => ({ field: RECORD_FIELDS[part], key: `errors.record_missing_${part}` })));

const procedureDiagnosisRequired = () => validationError([{ field: 'diagnosis_id', key: 'errors.procedure_diagnosis_required' }]);

/** Work spanning several teeth (§10 rule 15 `covered_teeth` kinds) keeps a free quantity. */
const isSpanningKind = (kind: string | null | undefined) => !!kind && (COVERED_TEETH_KINDS as readonly string[]).includes(kind);

const quantityPerToothError = () => validationError([{ field: 'quantity', key: 'errors.quantity_per_tooth' }]);

/**
 * 079 #146 (T127): `idempotencyKey` is the `Idempotency-Key` of the request. A retry after a lost answer - the line was recorded but the
 * answer never arrived - carries the same key and replays the line instead of billing the work twice; a key reused for a different
 * request is refused. No key: a plain create, as before.
 */
export const addProcedure = async (encounterId: string, body: Record<string, unknown>, actor: Actor, scope: Scope, idempotencyKey?: string | null) => {
  const encounter = await getEncounterForAction(encounterId, actor, scope);
  assertEditable(encounter);
  const data = pick(body, PROCEDURE_CREATE_FIELDS) as Record<string, unknown>;

  let name = data.name as string | undefined;
  let unit_price = data.unit_price !== undefined ? Number(data.unit_price) : undefined;
  const service_id = data.service_id as string | undefined;

  if (service_id) {
    const service = await repo.findService(service_id, encounter.branch_id);
    if (!service) throw validationError([{ field: 'service_id', key: 'errors.service_not_found' }]);
    name = name ?? service.name;
    unit_price = unit_price ?? Number(service.default_price);
  }

  if (!name) throw validationError([{ field: 'name', key: 'validation.required' }]);
  if (unit_price === undefined) throw validationError([{ field: 'unit_price', key: 'validation.required' }]);

  const quantity = (data.quantity as number | undefined) ?? 1;
  const discount = data.discount !== undefined ? Number(data.discount) : 0;

  const tooth_number = (data.tooth_number as number | undefined) ?? null;
  const tooth_surface = (data.tooth_surface as string[] | undefined) ?? [];
  const dental = (body.dental as Record<string, unknown> | undefined) ?? null;
  const planned_procedure_id = (data.planned_procedure_id as string | undefined) ?? null;

  // 051 (MVP v1.49 §9 rule 27): one procedure per tooth — a toothed service of a kind that does not span teeth is quantity 1.
  if (tooth_number !== null && quantity > 1 && !isSpanningKind(dental?.kind as string | undefined)) throw quantityPerToothError();
  const total_price = computeTotal(unit_price, quantity, discount);

  // v1.63.10 (MVP §9 rule 31): with the clinic's setting on, no service before the consultation is recorded - read as the visit stands now, before the diagnosis link is asked for.
  if ((await categorySettings(actor.organization_id)).services_need_record) {
    const missing = missingForServices(encounter);
    if (missing.length > 0) throw procedureRecordIncomplete(missing);
  }
  // 051 (rule 26): the diagnosis the service treats — checked when sent, required when the clinic says so.
  const diagnosis_id = (data.diagnosis_id as string | null | undefined) ?? null;
  if (diagnosis_id) await assertDiagnosisLink(diagnosis_id, encounter, actor, scope);
  else if ((await categorySettings(actor.organization_id)).services_need_diagnosis) throw procedureDiagnosisRequired();
  // 058 (US4): the additional cost this work belongs to must still be pending, be this patient's and be one unit of work.
  const additional_cost_request_id = (data.additional_cost_request_id as string | null | undefined) ?? null;
  if (additional_cost_request_id) await assertLinkable(additional_cost_request_id, { patient_id: encounter.patient_id, quantity });
  const actorCtx = { id: actor.id, organization_id: actor.organization_id, branch_id: actor.branch_id };
  const encounterCtx = { id: encounter.id, patient_id: encounter.patient_id, branch_id: encounter.branch_id, status: encounter.status, encounter_date: encounter.encounter_date };

  const derived = await runBeforeProcedureSave({
    actor: actorCtx, encounter: encounterCtx, dental, tooth_number, tooth_surface, existingProcedure: null, service_id: service_id ?? null,
    planned_procedure_id, status: 'completed',
  });

  const saved = await repo.createProcedure({
    organization_id: actor.organization_id,
    encounter_id: encounterId,
    patient_id: encounter.patient_id,
    service_id: service_id ?? null,
    provider_id: encounter.provider_id,
    treatment_plan_id: derived.treatment_plan_id ?? null,
    planned_procedure_id,
    diagnosis_id,
    additional_cost_request_id,
    name,
    description: (data.description as string | undefined) ?? null,
    tooth_number,
    tooth_surface,
    covered_teeth: tooth_number === null ? [] : normaliseCoveredTeeth((dental?.covered_teeth as number[] | undefined) ?? []),
    quantity,
    unit_price,
    discount,
    total_price,
    notes: (data.notes as string | undefined) ?? null,
  },
  (tx) => assertEncounterProviderResponsible(encounter.id, actor, tx),
  (tx, procedure) => captureProcedureDelivery(tx, procedure, null, encounter.branch_id),
  idempotencyKey ? { key: idempotencyKey, hash: procedureRequestHash(encounterId, data) } : undefined,
);
  // A replay is not a save: the line, its delivery capture and its events happened once, on the first call.
  if (saved.replayed) return { procedure: withWarnings(serializeProcedure(await refetchProcedure(saved.procedure.id)), derived), replayed: true };
  const created = saved.procedure;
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

  return { procedure: withWarnings(serializeProcedure(await refetchProcedure(created.id)), derived), replayed: false };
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

/**
 * v1.63.8 (spec §12 rule 44): which of the locked fields a procedure edit changes - the service and its name (the invoice line's description), tooth, surfaces, quantity,
 * price, discount, the plan link and the additional-cost link (they decide which line is the procedure's and what is billable) - and any change of status (a cancel, or a
 * cancelled procedure revived).
 */
const lockedChanges = (
  existing: {
    name: string;
    service_id: string | null;
    tooth_number: number | null;
    tooth_surface: string[];
    quantity: { toString(): string };
    unit_price: { toString(): string };
    discount: { toString(): string };
    status: string;
    planned_procedure_id: string | null;
    additional_cost_request_id: string | null;
  },
  data: Record<string, unknown>,
  after: { quantity: number; unit_price: number; discount: number },
  resultingStatus: string
): string[] => {
  const out: string[] = [];
  const sameSurfaces = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');
  if (data.service_id !== undefined && data.service_id !== existing.service_id) out.push('service');
  if (data.name !== undefined && data.name !== existing.name) out.push('name');
  if (data.tooth_number !== undefined && data.tooth_number !== (existing.tooth_number ?? null)) out.push('tooth');
  if (data.tooth_surface !== undefined && !sameSurfaces(data.tooth_surface as string[], existing.tooth_surface)) out.push('surfaces');
  if (data.quantity !== undefined && after.quantity !== Number(existing.quantity)) out.push('quantity');
  if (data.unit_price !== undefined && after.unit_price !== Number(existing.unit_price)) out.push('price');
  if (data.discount !== undefined && after.discount !== Number(existing.discount)) out.push('discount');
  if (data.planned_procedure_id !== undefined && data.planned_procedure_id !== existing.planned_procedure_id) out.push('plan_link');
  if (data.additional_cost_request_id !== undefined && data.additional_cost_request_id !== existing.additional_cost_request_id) out.push('additional_cost');
  if (resultingStatus !== existing.status) out.push(resultingStatus === 'cancelled' ? 'cancel' : 'revive');
  return out;
};

export const removeProcedure = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope, meta: RequestMeta) => {
  const row = await repo.findProcedureById(id);
  if (!row) throw notFound('errors.procedure_not_found');
  const encounter = await getEncounterForAction(row.encounter_id, actor, scope);
  assertEditable(encounter);
  const expected = expectedVersion(body);
  assertCurrent(row.updated_at, expected);
  const removed = await repo.removeProcedure(id, encounter.id, expected ?? row.updated_at, async (tx, previous) => {
    const visitActor = { ...actor, branch_id: encounter.branch_id };
    await runProcedureRemoved({ tx, actor: visitActor, procedure: previous, changes: ['remove'] });
    await captureProcedureDelivery(tx, { ...previous, status: 'cancelled' }, previous, encounter.branch_id);
    await auditService.recordWithin(tx, {
      ...meta,
      organization_id: actor.organization_id,
      branch_id: encounter.branch_id,
      user_id: actor.id,
      action: 'delete',
      entity_type: 'procedure',
      entity_id: id,
      description: auditService.describe('delete', 'procedure', id),
      changes: auditService.removal(previous),
    });
  }, (tx) => assertEncounterProviderResponsible(encounter.id, actor, tx));
  if (!removed) throw staleWrite();
  await invalidatePatient(encounter.patient_id, encounter.branch_id);
  return { id, encounter_id: encounter.id };
};

export const updateProcedure = async (procedureId: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await repo.findProcedureById(procedureId);
  if (!existing) throw notFound('errors.procedure_not_found');
  const encounter = await getEncounterForAction(existing.encounter_id, actor, scope);

  const data = pick(body, PROCEDURE_UPDATE_FIELDS) as Record<string, unknown>;
  if (body.execution_progress !== undefined) {
    if (Object.keys(data).length || body.dental !== undefined) throw badRequest('errors.execution_progress_only');
    if (encounter.provider_id !== actor.id) throw forbidden();
    if (encounter.status === 'cancelled' || existing.status === 'cancelled') throw staleWrite();
    const expected = expectedVersion(body);
    assertCurrent(existing.updated_at, expected);
    const updated = await repo.setProcedureExecutionProgress(
      procedureId, encounter.id, actor.id, expected ?? existing.updated_at,
      body.execution_progress as $Enums.ProcedureExecutionProgress,
      (tx) => assertEncounterProviderResponsible(encounter.id, actor, tx),
    );
    if (!updated) throw staleWrite();
    await invalidatePatient(encounter.patient_id, encounter.branch_id);
    return serializeProcedure(updated);
  }
  const isStatusOnly = Object.keys(data).length === 1 && data.status !== undefined;
  // Audit C4-14: a status change is an edit too - a completed or cancelled visit is reopened first (spec §9 rule 9, §21 Encounter 2).
  assertEditable(encounter);

  if (data.provider_id) {
    const target = await repo.findProvider(data.provider_id as string, actor.organization_id);
    if (!target || !target.is_provider) throw validationError([{ field: 'provider_id', key: 'errors.providers_only' }]);
  }

  const quantity = data.quantity !== undefined ? Number(data.quantity) : Number(existing.quantity);
  const unit_price = data.unit_price !== undefined ? Number(data.unit_price) : Number(existing.unit_price);
  const discount = data.discount !== undefined ? Number(data.discount) : Number(existing.discount);

  // 051 (MVP v1.49 §9 rule 27): an edit may not raise a toothed procedure above 1 nor put a tooth on one above 1; rows
  // recorded before v1.49 keep what they have. Spanning work keeps a free quantity (its kind sent, else the stored one).
  const nextTooth = data.tooth_number !== undefined ? (data.tooth_number as number | null) : existing.tooth_number;
  const raised = data.quantity !== undefined && quantity > Number(existing.quantity);
  const toothSet = data.tooth_number != null && existing.tooth_number == null;
  if (nextTooth != null && quantity > 1 && (raised || toothSet)) {
    const sentKind = (body.dental as { kind?: string } | undefined)?.kind;
    const kind = sentKind ?? (await repo.findProcedureDetail(existing.id))?.tooth_procedure?.kind;
    if (!isSpanningKind(kind)) throw quantityPerToothError();
  }
  const total_price = computeTotal(unit_price, quantity, discount);

  // 058: a new link to an additional-cost request is checked (a link kept as it is is not checked again - the request may have been decided since).
  if (!isStatusOnly && data.additional_cost_request_id !== undefined && data.additional_cost_request_id !== existing.additional_cost_request_id) {
    if (data.additional_cost_request_id) await assertLinkable(data.additional_cost_request_id as string, { patient_id: encounter.patient_id, procedure_id: existing.id, quantity });
  } else if (!isStatusOnly && existing.additional_cost_request_id && data.quantity !== undefined && quantity !== 1) {
    await assertLinkable(existing.additional_cost_request_id, { patient_id: encounter.patient_id, procedure_id: existing.id, quantity });
  }

  // 051 (rule 26): a new link is checked; with the clinic's setting on an edit may change the link but not clear it. A
  // status-only cancel is free, and a link kept as it is is not checked again (its visit may since have been cancelled).
  if (!isStatusOnly && data.diagnosis_id !== undefined && data.diagnosis_id !== existing.diagnosis_id) {
    if (data.diagnosis_id) await assertDiagnosisLink(data.diagnosis_id as string, encounter, actor, scope);
    else if ((await categorySettings(actor.organization_id)).services_need_diagnosis) throw procedureDiagnosisRequired();
  }

  const update: Prisma.ProcedureUncheckedUpdateInput = {
    ...(data.service_id !== undefined ? { service_id: data.service_id as string | null } : {}),
    ...(data.name !== undefined ? { name: data.name as string } : {}),
    ...(data.description !== undefined ? { description: data.description as string | null } : {}),
    ...(data.tooth_number !== undefined ? { tooth_number: data.tooth_number as number | null } : {}),
    ...(data.tooth_surface !== undefined ? { tooth_surface: data.tooth_surface as string[] } : {}),
    ...(data.notes !== undefined ? { notes: data.notes as string | null } : {}),
    ...(data.status !== undefined ? { status: data.status as never } : {}),
    ...(data.provider_id !== undefined ? { provider_id: data.provider_id as string } : {}),
    ...(data.diagnosis_id !== undefined ? { diagnosis_id: data.diagnosis_id as string | null } : {}),
    ...(data.additional_cost_request_id !== undefined ? { additional_cost_request_id: data.additional_cost_request_id as string | null } : {}),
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
    service_id: data.service_id !== undefined ? (data.service_id as string | null) : existing.service_id,
    planned_procedure_id,
    status: resultingStatus,
  });

  update.treatment_plan_id = derived.treatment_plan_id ?? null;
  update.planned_procedure_id = planned_procedure_id;
  if (dental && tooth_number !== null) {
    update.covered_teeth = normaliseCoveredTeeth((dental.covered_teeth as number[] | undefined) ?? []);
  }

  const expected = expectedVersion(body);
  assertCurrent(existing.updated_at, expected);
  // v1.63.8 (spec §12 rule 44): a change to a locked field, or a cancel, is written in one transaction with billing's guard, which locks the procedure's invoices first and
  // refuses the change while the procedure is billed. A save that touches none of them is written as before.
  const changes = lockedChanges(existing, data, { quantity, unit_price, discount }, resultingStatus);
  if (!changes.includes('tooth') && Array.isArray(update.covered_teeth) &&
      update.covered_teeth.join(',') !== existing.covered_teeth.join(',')) changes.push('tooth');
  const updated = await repo.updateProcedureGuarded(
    procedureId, encounter.id, expected ?? null, update, changes.length
      ? (tx) => runGuardProcedureChange({ tx, actor: actorCtx, procedure: { id: existing.id, planned_procedure_id: existing.planned_procedure_id, status: existing.status }, changes })
      : undefined,
    (tx) => assertEncounterProviderResponsible(encounter.id, actor, tx),
    (tx, previousRow, updatedRow) => captureProcedureDelivery(tx, updatedRow, previousRow, encounter.branch_id),
  );
  if (!updated) throw staleWrite();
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

  return withWarnings(serializeProcedure(await refetchProcedure(updated.id)), derived);
};

/**
 * v1.63.8 (spec §12 rule 44 (b)): the cancel half of a whole-line return, in the three steps the billing approval needs around its own transaction: `prepare` runs the
 * procedure's `beforeProcedureSave` checks and derivations (dental chart, plan link) before the transaction opens, `cancelWithin` writes the status inside it, and `finish`
 * runs the `onProcedureSaved` reactions right after the commit - the same checks and reactions as a cancel through `updateProcedure`, without its reopen-the-visit rule (a
 * return is a billing correction and does not reopen a closed visit).
 */
export interface PreparedProcedureCancel {
  procedureId: string;
  patient_id: string;
  branch_id: string;
  actorCtx: { id: string; organization_id: string; branch_id: string };
  encounterCtx: { id: string; patient_id: string; branch_id: string; status: string; encounter_date: Date };
  previous: Parameters<typeof runProcedureSaved>[0]['previous'];
  sourceBefore: NonNullable<Awaited<ReturnType<typeof repo.findProcedureById>>>;
  derived: Awaited<ReturnType<typeof runBeforeProcedureSave>>;
  update: Prisma.ProcedureUncheckedUpdateInput;
}

export const prepareProcedureCancel = async (procedureId: string, actor: Actor): Promise<PreparedProcedureCancel> => {
  const existing = await repo.findProcedureById(procedureId);
  if (!existing) throw notFound('errors.procedure_not_found');
  const encounter = await repo.findById(existing.encounter_id, actor.organization_id);
  if (!encounter || !worksIn(encounter.branch_id)) throw notFound('errors.encounter_not_found');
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
    dental: null,
    tooth_number: existing.tooth_number ?? null,
    tooth_surface: existing.tooth_surface,
    existingProcedure: previous,
    service_id: existing.service_id,
    planned_procedure_id: existing.planned_procedure_id,
    status: 'cancelled',
  });
  const update: Prisma.ProcedureUncheckedUpdateInput = { status: 'cancelled', treatment_plan_id: derived.treatment_plan_id ?? null, planned_procedure_id: existing.planned_procedure_id };
  return { procedureId, patient_id: encounter.patient_id, branch_id: encounter.branch_id, actorCtx, encounterCtx, previous,
    sourceBefore: existing, derived, update };
};

/** Step 2: the status write, inside the caller's transaction. */
export const cancelPreparedWithin = async (tx: Prisma.TransactionClient, prepared: PreparedProcedureCancel) => {
  const updated = await repo.cancelProcedureWithin(tx, prepared.procedureId, prepared.update);
  await captureProcedureDelivery(tx, updated, prepared.sourceBefore, prepared.branch_id);
  return updated;
};

/** Step 3: after the commit - the chart and plan-item reactions (best-effort, logged on failure and corrected by the next save, as for any cancel). */
export const finishPreparedCancel = async (prepared: PreparedProcedureCancel, updated: NonNullable<Awaited<ReturnType<typeof cancelPreparedWithin>>>): Promise<void> => {
  await invalidatePatient(prepared.patient_id, prepared.branch_id);
  await runProcedureSaved({
    actor: prepared.actorCtx,
    encounter: prepared.encounterCtx,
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
    previous: prepared.previous,
    derived: prepared.derived,
    dental: null,
  });
};
