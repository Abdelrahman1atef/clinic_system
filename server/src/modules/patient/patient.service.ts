import type { $Enums, Prisma } from '@prisma/client';
import crypto from 'crypto';
import { AppError, notFound, validationError } from '../../shared/errors';
import { imageUrl, readImage, removeImage, storeImage } from '../../shared/images';
import * as limitService from '../limit/limit.service';
import { pick } from '../../shared/validation';
import * as rules from './patient.rules';
import { organizationToday } from './patient.coverage.service';
import { invalidateDashboard, invalidatePrefix, remember, patientProfileKey, patientPrefix, patientSearchPrefix, patientSearchKey } from '../../shared/cache';
import { canonicalPhone, MIN_PHONE_SEARCH_DIGITS, phoneSearchNeedle } from '../../shared/phone';
import * as patientRepository from './patient.repository';
import * as branchService from '../branch/branch.service';
import { nextSequence } from '../../shared/sequence';
import { assertCurrent, expectedVersion, staleWrite } from '../../shared/version';
import { isoDate, parseDate } from '../../shared/time';
import { loadTimeline, registerTimelineSource, timelineTypes, type TimelinePage, type TimelineViewer } from './patient.timeline';
import { buildSummary, type SummaryViewer } from './patient.summary';
import { buildToothHistory, toothHistoryKinds, type ToothHistoryViewer } from './patient.tooth-history';
import {
  BLOOD_TYPE_TO_ENUM, BLOOD_TYPE_TO_LITERAL, BloodTypeLiteral, PATIENT_CREATE_FIELDS, PATIENT_UPDATABLE_FIELDS, TOOTH_HISTORY_KINDS, type PatientStatusFilter,
} from './patient.constants';

type PatientRecord = { blood_type: $Enums.BloodType | null; no_show_count?: number } & Record<string, unknown>;

/** Spec §21 appointment edge case 4: three or more no-shows flag the patient for the front desk. */
const NO_SHOW_FLAG_THRESHOLD = 3;
const MINOR_AGE = 18;
const PROFILE_TTL = 300;
const SEARCH_TTL = 120;
const NUMBER_WIDTH = 5;

/** API ⇄ DB mapping for blood types: the API speaks spec literals ("O-"), Prisma speaks identifiers ("O_NEG"). */
const toDb = (data: Record<string, unknown>) => {
  if (typeof data.blood_type === 'string') {
    data.blood_type = BLOOD_TYPE_TO_ENUM[data.blood_type as BloodTypeLiteral];
  }
  return data;
};

/** API shape: spec blood-type literals, the no-show flag, and never the matching-only `phone_normalized`
 * (013 B008-1 — it must not reach responses or audit diffs), nor its 021 siblings for the secondary and
 * WhatsApp numbers (MVP v1.16 §7 rule 14). */
export const serialize = <T extends PatientRecord>({
  phone_normalized: _matchingOnly,
  phone_secondary_normalized: _secondaryMatchingOnly,
  whatsapp_normalized: _whatsappMatchingOnly,
  // Tester note 2026-11-05: `tags_lower` is the database's lower-cased copy of `tags` for the list's case-insensitive filter - not an API field.
  tags_lower: _tagsFilterOnly,
  ...patient
}: T) => ({
  ...patient,
  blood_type: patient.blood_type ? BLOOD_TYPE_TO_LITERAL[patient.blood_type as $Enums.BloodType] : patient.blood_type,
  no_show_flag: typeof patient.no_show_count === 'number' && patient.no_show_count >= NO_SHOW_FLAG_THRESHOLD,
  // 021 US18 (MVP v1.16 §7 rule 12): `photo_key` stays (the audit diff of a replacement shows it); this is where it is read.
  photo_url: patientPhotoUrl(patient as { id?: unknown; photo_key?: unknown }),
  // 021 US21 (§7 rule 14): the search result's age, worked out from the date of birth, never stored.
  age: patient.date_of_birth instanceof Date ? ageOn(patient.date_of_birth) : null,
  // 026 (D21, FR-048a): no date of birth or no gender — shown as *Incomplete* everywhere the patient appears.
  details_incomplete: detailsIncomplete(patient),
});

/** 026 (D21, FR-048a): no date of birth or no gender — reused by the appointment serialiser's patient select. */
export const detailsIncomplete = (patient: { date_of_birth?: unknown; gender?: unknown }) => !patient.date_of_birth || !patient.gender;

/** 021 US18: where a patient's photo is read (Patients Read), or `null` without one. */
export const patientPhotoUrl = (patient: { id?: unknown; photo_key?: unknown }) =>
  typeof patient.id === 'string' && typeof patient.photo_key === 'string' ? imageUrl(`/patients/${patient.id}/photo`, patient.photo_key) : null;

/**
 * 021 US18 (FR-115; MVP v1.16 §7): the nationality is a code of the ISO 3166-1 list (the validator upper-cases it); an
 * empty one is no nationality. Anything else is refused with 422 on its field.
 */
const checkNationality = (data: { nationality?: unknown }) => {
  if (data.nationality === '') data.nationality = null;
  if (data.nationality === undefined || data.nationality === null) return;
  // 026 (R31): the ISO 3166-1 check itself lives in patient.rules.ts, shared with the patient-import row checker.
  const failure = rules.checkNationality(data.nationality);
  if (failure) throw new AppError(422, failure.key, [{ field: 'nationality', key: failure.key }]);
};

/**
 * Called by every patient write and by appointment writes (spec §7 "invalidate cache on any patient update").
 * 026 (R17, FR-014): every cached key starts with the organisation; `organization_id` is resolved from
 * `branch_id` when the caller does not already have it at hand.
 */
export const invalidatePatient = async (id: string, branch_id: string, organization_id?: string) => {
  const org = organization_id ?? (await patientRepository.findOrganizationOfBranch(branch_id))?.organization_id;
  if (!org) return; // the branch no longer exists — nothing cached under it either
  await Promise.all([
    invalidatePrefix(patientPrefix(org, id)),
    invalidatePrefix(patientSearchPrefix(org, branch_id)),
    // 047: the clinic-wide searches too.
    invalidatePrefix(patientSearchPrefix(org, ALL_BRANCHES)),
    // 025 (research R7, FR-032): patient and encounter writes of a branch also clear its dashboard figures.
    invalidateDashboard(org, branch_id),
  ]);
};

// ---- numbering (spec §7 rule 1) ----------------------------------------------------------------

const nextPatientNumber = async (branch_id: string) => {
  const branch = await patientRepository.findOrganizationOfBranch(branch_id);
  if (!branch) throw notFound('errors.branch_not_found');
  const value = await nextSequence(branch.organization_id, 'patients');
  return `${branch.organization.patient_number_prefix}${String(value).padStart(NUMBER_WIDTH, '0')}`;
};

// ---- duplicates (spec §7 rule 3) ---------------------------------------------------------------

/** The dialling country of a branch (MVP v1.5 §7 rule 3) — null when the branch is unknown. */
const countryOfBranch = async (branch_id: string | undefined) =>
  branch_id ? ((await patientRepository.findOrganizationOfBranch(branch_id))?.country ?? null) : null;

/**
 * Spec §7 rule 3 (v1.5): look-alikes by first + last name and the *canonical* phone, organisation-wide.
 * `branch_id` supplies the dialling code for a number typed without one (the registering user's branch).
 */
export interface DuplicateInput {
  phone: string;
  first_name: string;
  last_name: string;
  branch_id?: string;
  national_id?: string | null;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  date_of_birth?: string | Date | null;
}

/** Why a file was offered: `phone_name` (the phone and the name), `national_id`, or `name_ar_dob` (the Arabic name and the date of birth). */
export type DuplicateReason = 'phone_name' | 'national_id' | 'name_ar_dob';

export const findDuplicates = async (organization_id: string, input: DuplicateInput, excludeId?: string) => {
  const canonical = canonicalPhone(input.phone, await countryOfBranch(input.branch_id));
  const phones = [...new Set([input.phone.trim(), ...(canonical ? [canonical] : [])])];
  const nationalId = input.national_id?.trim() || null;
  const nameAr = { first: input.first_name_ar?.trim() || null, last: input.last_name_ar?.trim() || null };
  const dob = input.date_of_birth ? (input.date_of_birth instanceof Date ? input.date_of_birth : parseDate(String(input.date_of_birth).slice(0, 10))) : null;
  const rows = await patientRepository.findDuplicates(
    organization_id,
    { canonical, phones, first_name: input.first_name.trim(), last_name: input.last_name.trim(), national_id: nationalId, first_name_ar: nameAr.first, last_name_ar: nameAr.last, date_of_birth: dob },
    excludeId
  );
  const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  return rows.map(({ phone_normalized, national_id, first_name_ar, last_name_ar, ...row }) => {
    const matched_on: DuplicateReason[] = [];
    if (same(row.first_name, input.first_name) && same(row.last_name, input.last_name) && (phones.includes(row.phone) || (!!canonical && phone_normalized === canonical))) matched_on.push('phone_name');
    if (nationalId && same(national_id, nationalId)) matched_on.push('national_id');
    if (nameAr.first && nameAr.last && dob && same(first_name_ar, nameAr.first) && same(last_name_ar, nameAr.last)) matched_on.push('name_ar_dob');
    return { ...row, matched_on };
  });
};

// ---- rules -------------------------------------------------------------------------------------

const ageOn = (dob: Date, now = new Date()) => {
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age -= 1;
  return age;
};

/** Spec §21 patient edge case 5: a minor must have an emergency contact. */
const assertEmergencyContactForMinor = (data: Record<string, unknown>, existing?: { emergency_contact_name: string | null; emergency_contact_phone: string | null; date_of_birth: Date | null }) => {
  // A field present in the request (even null — "clear it") wins over the stored value (013 B008-2).
  const valueOf = <T>(field: string, stored: T | undefined) => (field in data ? (data[field] as T) : stored);
  const dobRaw = valueOf<Date | string | null>('date_of_birth', existing?.date_of_birth);
  if (!dobRaw) return;
  const dob = dobRaw instanceof Date ? dobRaw : new Date(dobRaw as string);
  if (Number.isNaN(dob.getTime()) || ageOn(dob) >= MINOR_AGE) return;
  const name = valueOf<string | null>('emergency_contact_name', existing?.emergency_contact_name);
  const phone = valueOf<string | null>('emergency_contact_phone', existing?.emergency_contact_phone);
  const failures = [];
  if (!name) failures.push({ field: 'emergency_contact_name', key: 'errors.minor_emergency_contact' });
  if (!phone) failures.push({ field: 'emergency_contact_phone', key: 'errors.minor_emergency_contact' });
  if (failures.length) throw validationError(failures);
};

/**
 * 048 (MVP v1.46 §7 `date_of_birth` row, §21 Patient 6): a date of birth sent with the write is never after the clinic's
 * today — its own calendar day in the organisation's time zone, so today's date is accepted at any hour (the validator
 * only bounds it coarsely). 400 `validation.future_date` on the field, as the validator answers.
 */
const assertBirthDateNotAfterToday = async (data: Record<string, unknown>, organization_id: string, now: Date) => {
  if (data.date_of_birth === undefined || data.date_of_birth === null) return;
  const failure = rules.checkDateOfBirth(data.date_of_birth, 'date_of_birth', false, await organizationToday(organization_id, now));
  if (failure) throw validationError([{ field: 'date_of_birth', key: failure.key }]);
};

/** What the allergy-status and pregnancy rules read of a stored patient (`null` on registration). */
interface StoredClinicalFlags {
  allergies: string[];
  allergy_status: $Enums.AllergyStatus;
  gender: $Enums.Gender | null;
  pregnancy_status: $Enums.PregnancyStatus | null;
  pregnancy_status_on: Date | null;
  pregnancy_due_on: Date | null;
}

const dayOf = (value: unknown): string | null => (value instanceof Date ? isoDate(value) : typeof value === 'string' && value !== '' ? value.slice(0, 10) : null);

/**
 * 053 phase 1b (MVP v1.51 §7, §28 RX21): the allergy status follows the list — `listed` whenever allergies exist (*No known
 * allergies* sent with allergies: 422), `none_known` only when asked for with an empty list, `unknown` otherwise (clearing the
 * list returns to it). The pregnancy flag is for female patients only, recorded on the clinic's today unless a day is given
 * (never after today), with a due date for *Pregnant* only; clearing the flag clears its dates, and a patient whose gender
 * changes away from female loses it. Writes the reconciled columns into `data`.
 */
const applyClinicalFlags = async (data: Record<string, unknown>, existing: StoredClinicalFlags | null, organization_id: string, now: Date) => {
  const allergiesSent = 'allergies' in data;
  const statusSent = 'allergy_status' in data;
  if (!existing || allergiesSent || statusSent) {
    const allergies = ((allergiesSent ? data.allergies : existing?.allergies) as string[] | null | undefined) ?? [];
    // A `null` status (the form's *No known allergies* unticked) is "not asked" again — `unknown`, or `listed` with allergies.
    const requested = statusSent ? ((data.allergy_status as rules.AllergyStatusValue | null) ?? 'unknown') : undefined;
    const status = rules.resolveAllergyStatus(allergies, requested, existing?.allergy_status);
    if (status === null) {
      throw new AppError(422, 'patient.allergies_none_known_conflict', [{ field: 'allergy_status', key: 'patient.allergies_none_known_conflict' }]);
    }
    data.allergy_status = status;
  }

  const gender = ('gender' in data ? (data.gender as string | null) : existing?.gender) ?? null;
  const pregnancySent = 'pregnancy_status' in data || 'pregnancy_status_on' in data || 'pregnancy_due_on' in data;
  const clear = () => {
    data.pregnancy_status = null;
    data.pregnancy_status_on = null;
    data.pregnancy_due_on = null;
  };
  if (!pregnancySent) {
    if (existing?.pregnancy_status && gender !== 'female') clear();
    return;
  }
  const status = (('pregnancy_status' in data ? data.pregnancy_status : existing?.pregnancy_status) as rules.PregnancyStatusValue | null | undefined) ?? null;
  if (status === null) {
    clear();
    return;
  }
  const today = await organizationToday(organization_id, now);
  // The same flag kept: its dates stay unless new ones are sent; a new flag starts today without a due date.
  const sameFlag = existing?.pregnancy_status === status;
  const on = 'pregnancy_status_on' in data ? dayOf(data.pregnancy_status_on) : sameFlag ? dayOf(existing?.pregnancy_status_on) : null;
  const sentDue = 'pregnancy_due_on' in data ? dayOf(data.pregnancy_due_on) : undefined;
  const due = sentDue !== undefined ? sentDue : sameFlag && status === 'pregnant' ? dayOf(existing?.pregnancy_due_on) : null;
  const failure = rules.checkPregnancy(gender, { status, on, due }, today);
  // A day after today is a field error (400, as the date of birth); the other rules are refusals of the request (422).
  if (failure) throw failure.key === 'validation.future_date' ? validationError([failure]) : new AppError(422, failure.key, [failure]);
  data.pregnancy_status = status;
  data.pregnancy_status_on = parseDate(on ?? today);
  data.pregnancy_due_on = due ? parseDate(due) : null;
};

// ---- CRUD --------------------------------------------------------------------------------------

export const createPatient = async (body: Record<string, unknown>, created_by: string, organization_id: string, now = new Date()) => {
  const data = toDb(pick(body, PATIENT_CREATE_FIELDS)) as Prisma.PatientUncheckedCreateInput;
  checkNationality(data);
  const branch = await patientRepository.findOrganizationOfBranch(data.branch_id);
  if (!branch || branch.organization_id !== organization_id) throw validationError([{ field: 'branch_id', key: 'errors.branch_not_found' }]);
  await assertBirthDateNotAfterToday(data as Record<string, unknown>, organization_id, now);
  assertEmergencyContactForMinor(data as Record<string, unknown>);
  await applyClinicalFlags(data as Record<string, unknown>, null, organization_id, now);
  const patient_number = await nextPatientNumber(data.branch_id);
  const phone_normalized = canonicalPhone(data.phone, branch.country);
  // 021 US21 (§7 rule 14, R36): the secondary and WhatsApp numbers get their own canonical forms, like `phone`'s.
  const phone_secondary_normalized = typeof data.phone_secondary === 'string' ? canonicalPhone(data.phone_secondary, branch.country) : null;
  const whatsapp_normalized = typeof data.whatsapp_number === 'string' ? canonicalPhone(data.whatsapp_number, branch.country) : null;
  const created = await patientRepository.create({ ...data, phone_normalized, phone_secondary_normalized, whatsapp_normalized, patient_number, created_by });
  // Spec §7 rule 3 / §21 case 1: warn about look-alikes, never block.
  const possible_duplicates = await findDuplicates(
    organization_id,
    {
      phone: created.phone, first_name: created.first_name, last_name: created.last_name, branch_id: created.branch_id,
      national_id: created.national_id, first_name_ar: created.first_name_ar, last_name_ar: created.last_name_ar, date_of_birth: created.date_of_birth,
    },
    created.id
  );
  await invalidatePatient(created.id, created.branch_id, organization_id);
  return { ...serialize(created), possible_duplicates };
};

/**
 * 047 (MVP v1.45 §6 rule 35): the patient file is clinic-wide — the list and the searches cover every branch unless the client
 * names one (any branch of the clinic, never another organisation's: 404); branch access does not narrow them.
 */
const patientBranch = async (requested: string | undefined, actor: branchService.BranchActor): Promise<string | null> => {
  if (!requested) return null;
  await branchService.getBranch(requested, actor.organization_id);
  return requested;
};

/** The cache key part of a clinic-wide search. */
const ALL_BRANCHES = 'all';

/** `requested` = the client's `branch_id` filter: the whole clinic by default (047), never another organisation's (404). */
export const listPatients = async (actor: branchService.BranchActor, requested: string | undefined, skip = 0, take = 20) => {
  const branch_id = await patientBranch(requested, actor);
  return (await patientRepository.findMany(branch_id, actor.organization_id, skip, take)).map(serialize);
};

/** 026 (R17): every cache key carries the organisation (no `'any'` fallback); 027: the organisation is required. */
export const getPatientById = async (id: string, organization_id: string) => {
  const load = async () => {
    const patient = await patientRepository.findById(id, organization_id);
    if (!patient) throw notFound('errors.patient_not_found');
    return serialize(patient);
  };
  return remember(patientProfileKey(organization_id, id), PROFILE_TTL, load);
};

export const updatePatient = async (id: string, body: Record<string, unknown>, organization_id: string, now = new Date()) => {
  const existing = await patientRepository.findById(id, organization_id);
  if (!existing) throw notFound('errors.patient_not_found');
  // Audit C4-27: two staff adding different allergies at once - the second save, made on the older file, is refused (409) instead of overwriting.
  const expected = expectedVersion(body);
  assertCurrent(existing.updated_at, expected);
  const data = toDb(pick(body, PATIENT_UPDATABLE_FIELDS)) as Prisma.PatientUncheckedUpdateInput;
  checkNationality(data);
  await assertBirthDateNotAfterToday(data as Record<string, unknown>, organization_id, now);
  assertEmergencyContactForMinor(data as Record<string, unknown>, existing);
  await applyClinicalFlags(data as Record<string, unknown>, existing, organization_id, now);
  if (typeof data.phone === 'string' || typeof data.phone_secondary === 'string' || typeof data.whatsapp_number === 'string') {
    const country = await countryOfBranch(existing.branch_id);
    if (typeof data.phone === 'string') data.phone_normalized = canonicalPhone(data.phone, country);
    if (typeof data.phone_secondary === 'string') data.phone_secondary_normalized = canonicalPhone(data.phone_secondary, country);
    if (typeof data.whatsapp_number === 'string') data.whatsapp_normalized = canonicalPhone(data.whatsapp_number, country);
  }
  // 013 B008-2: `null` clears the field and its canonical twin.
  if (data.phone_secondary === null) data.phone_secondary_normalized = null;
  if (data.whatsapp_number === null) data.whatsapp_normalized = null;
  const updated = expected ? await patientRepository.updateIfCurrent(id, expected, data) : await patientRepository.update(id, data);
  if (!updated) throw staleWrite();
  await invalidatePatient(id, existing.branch_id, organization_id);
  return serialize(updated);
};

/** Spec §7 rule 4 / §21 case 4: always a soft delete — records are retained. */
export const deletePatient = async (id: string, organization_id: string) => {
  const existing = await patientRepository.findById(id, organization_id);
  if (!existing) throw notFound('errors.patient_not_found');
  const removed = await patientRepository.softDelete(id);
  await invalidatePatient(id, existing.branch_id, organization_id);
  return serialize(removed);
};

/** The canonical-phone needle for a free-text query, in the searching branch's country (013 B008-1). */
const needleFor = async (branch_id: string, query: string | undefined) =>
  query && query.replace(/\D/g, '').length >= MIN_PHONE_SEARCH_DIGITS ? phoneSearchNeedle(query, await countryOfBranch(branch_id)) : null;

export const searchPatients = async (actor: branchService.BranchActor, requested: string | undefined, query: string) => {
  const branch_id = await patientBranch(requested, actor);
  const digest = crypto.createHash('sha1').update(`q:${query.toLowerCase()}`).digest('hex').slice(0, 16);
  // A phone number is read in the country of the branch searched, else of the member's active branch.
  return remember(patientSearchKey(actor.organization_id, branch_id ?? ALL_BRANCHES, digest), SEARCH_TTL, async () =>
    (await patientRepository.search(branch_id, actor.organization_id, query, await needleFor(branch_id ?? actor.branch_id, query))).map(serialize),
  );
};

export interface AdvancedSearchInput {
  q?: string;
  tags?: string[];
  gender?: $Enums.Gender;
  status?: PatientStatusFilter;
  city?: string;
  referral_source?: $Enums.ReferralSource;
  min_age?: number;
  max_age?: number;
  // 021 US21 (§7 rule 14, R36):
  nationality?: string;
  file_type?: $Enums.FileType;
  insurance_company_id?: string;
  /** `YYYY-MM-DD`. */
  last_visit_from?: string;
  last_visit_to?: string;
  skip?: number;
  take?: number;
}

const dobBounds = (min_age?: number, max_age?: number) => {
  const today = new Date();
  const bounds: { born_after?: Date; born_before?: Date } = {};
  if (max_age !== undefined) bounds.born_after = new Date(Date.UTC(today.getUTCFullYear() - max_age - 1, today.getUTCMonth(), today.getUTCDate() + 1));
  if (min_age !== undefined) bounds.born_before = new Date(Date.UTC(today.getUTCFullYear() - min_age, today.getUTCMonth(), today.getUTCDate()));
  return bounds;
};

/** POST /patients/search — filters + pagination, cached 2 minutes per branch and filter set. */
export const advancedSearch = async (actor: branchService.BranchActor, requested: string | undefined, input: AdvancedSearchInput) => {
  const branch_id = await patientBranch(requested, actor);
  const skip = input.skip ?? 0;
  const take = input.take ?? 20;
  const filters = {
    branch_id, organization_id: actor.organization_id, q: input.q, tags: input.tags, gender: input.gender, status: input.status, city: input.city, referral_source: input.referral_source,
    nationality: input.nationality, file_type: input.file_type, insurance_company_id: input.insurance_company_id,
    last_visit_from: input.last_visit_from ? new Date(`${input.last_visit_from}T00:00:00.000Z`) : undefined,
    last_visit_to: input.last_visit_to ? new Date(`${input.last_visit_to}T00:00:00.000Z`) : undefined,
    ...dobBounds(input.min_age, input.max_age),
  };
  const digest = crypto.createHash('sha1').update(JSON.stringify({ ...filters, skip, take })).digest('hex').slice(0, 16);
  return remember(patientSearchKey(actor.organization_id, branch_id ?? ALL_BRANCHES, digest), SEARCH_TTL, async () => {
    const { items, total } = await patientRepository.advancedSearch({ ...filters, phone_needle: await needleFor(branch_id ?? actor.branch_id, input.q) }, skip, take);
    return { items: items.map(serialize), total, skip, take };
  });
};

// ---- sub-resources -----------------------------------------------------------------------------

const assertPatient = async (id: string, organization_id: string) => {
  const patient = await patientRepository.findById(id, organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return patient;
};

export const patientAppointments = async (id: string, organization_id: string, skip = 0, take = 20) => {
  await assertPatient(id, organization_id);
  const [items, total] = await patientRepository.findAppointments(id, skip, take);
  return { items, total, skip, take };
};

/**
 * MVP v1.16 §7 rule 11 (021 research R5): one page of the unified timeline — `types` filter, `before` cursor,
 * `limit` 1–100 — with `next_cursor` (null on the last page) and the types this caller may filter by.
 */
export const patientTimeline = async (
  id: string,
  organization_id: string,
  page: TimelinePage,
  types?: string[],
  permissions?: Set<string>,
  viewer?: TimelineViewer
) => {
  await assertPatient(id, organization_id);
  const { items, next_cursor } = await loadTimeline(id, organization_id, page, types, permissions, viewer);
  return { items, next_cursor, types: timelineTypes(permissions) };
};

/**
 * MVP v1.16 §7 rule 8 (021 research R4): the hub's header and Overview in one read. The patient record is this
 * module's own part; every other part comes from a source registered by the module that owns it, left out when
 * the caller may not read it. Not cached — the parts depend on the caller's grants.
 */
export const patientSummary = async (id: string, organization_id: string, viewer: SummaryViewer) => {
  const patient = await patientRepository.findRecord(id, organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return { patient: serialize(patient), ...(await buildSummary(id, organization_id, viewer)) };
};

/**
 * MVP v1.16 §7 rule 10 (021 research R6): everything recorded about one tooth — and its primary / permanent
 * counterpart — newest first, from the sources the clinical modules register; kinds the caller may not read are left
 * out, and `kinds` lists those they may filter by. An ordinary read (not audited).
 */
export const patientToothHistory = async (
  id: string,
  organization_id: string,
  toothNumber: number,
  viewer: ToothHistoryViewer,
  kinds?: readonly string[]
) => {
  await assertPatient(id, organization_id);
  const readable = toothHistoryKinds(viewer.permissions);
  return {
    tooth_number: toothNumber,
    kinds: TOOTH_HISTORY_KINDS.filter((kind) => readable.includes(kind)),
    entries: await buildToothHistory(id, organization_id, toothNumber, viewer, kinds),
  };
};

// ---- timeline sources owned by this module ------------------------------------------------------

registerTimelineSource({
  type: 'appointment',
  // v1.29 (audit 2026-10-19, AUD-20): appointment items on the hub are for Appointments readers only.
  permission: 'appointments:read',
  load: async (patientId, _organizationId, _viewer, page) => {
    const rows = await patientRepository.findAppointmentsForTimeline(patientId, page);
    return rows.map((a) => ({
      id: a.id,
      type: 'appointment',
      date: `${a.date.toISOString().slice(0, 10)}T${a.start_time}:00.000Z`,
      title_key: 'timeline.appointment',
      title_params: { number: a.appointment_number, time: a.start_time, type: a.type },
      status: a.status,
      description: a.chief_complaint ?? a.cancellation_reason ?? null,
      actor: { id: a.provider.id, name: `${a.provider.first_name} ${a.provider.last_name}` },
      ref: { entity_type: 'appointment', id: a.id },
    }));
  },
});

registerTimelineSource({
  type: 'audit',
  load: async (patientId, _organizationId, _viewer, page) => {
    const rows = await patientRepository.findAuditTrail(patientId, page);
    return rows.map((e) => ({
      id: e.id,
      type: 'audit',
      date: e.created_at.toISOString(),
      title_key: `timeline.audit_${e.action}`,
      status: e.action,
      description: e.changes ? Object.keys(e.changes as Record<string, unknown>).join(', ') : null,
      actor: e.user ? { id: e.user.id, name: `${e.user.first_name} ${e.user.last_name}` } : null,
      ref: { entity_type: 'audit_log', id: e.id },
    }));
  },
});

// ---- 021 US18 patient photo (MVP v1.16 §7 rule 12) --------------------------------------------------------------

/**
 * Replaces the patient's photo (Patients Update). The new file is written first and its key saved; only then is the
 * previous file removed — a refused or failed upload leaves the previous photo in place (§21 edge case 8). The photo is
 * not a document: it never appears in the documents list. The audit middleware records the update (`photo_key`).
 */
export const uploadPhoto = async (id: string, file: { buffer: Buffer }, organization_id: string) => {
  const existing = await patientRepository.findRecord(id, organization_id);
  if (!existing) throw notFound('errors.patient_not_found');
  const bytes = file.buffer.length;
  // 028 (P36): the photo's bytes count against the plan's storage (a replacement only adds the difference).
  return limitService.guard(organization_id, [{ kind: 'storage_bytes', add: bytes - (existing.photo_bytes ?? 0) }], async () => {
    const key = await storeImage({ organizationId: organization_id, kind: 'photo', ownerId: id, file });
    let updated: Awaited<ReturnType<typeof patientRepository.update>>;
    try {
      updated = await patientRepository.update(id, { photo_key: key, photo_bytes: bytes });
    } catch (error) {
      await removeImage(key);
      throw error;
    }
    if (existing.photo_key !== key) await removeImage(existing.photo_key);
    await invalidatePatient(id, existing.branch_id, organization_id);
    return serialize(updated);
  });
};

/** The patient's photo (Patients Read); 404 while there is none (cards show initials). */
export const openPhoto = async (id: string, organization_id: string) => {
  const patient = await patientRepository.findRecord(id, organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  const image = await readImage(patient.photo_key, organization_id);
  if (!image) throw notFound('patient.photo_missing');
  return image;
};
