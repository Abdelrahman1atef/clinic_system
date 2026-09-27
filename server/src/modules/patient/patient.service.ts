import type { $Enums, Prisma } from '@prisma/client';
import crypto from 'crypto';
import { notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { invalidatePrefix, remember } from '../../shared/cache';
import * as patientRepository from './patient.repository';
import { nextSequence } from '../../shared/sequence';
import { loadTimeline, registerTimelineSource, timelineTypes } from './patient.timeline';
import {
  BLOOD_TYPE_TO_ENUM, BLOOD_TYPE_TO_LITERAL, BloodTypeLiteral, PATIENT_CREATE_FIELDS, PATIENT_UPDATABLE_FIELDS,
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

export const serialize = <T extends PatientRecord>(patient: T) => ({
  ...patient,
  blood_type: patient.blood_type ? BLOOD_TYPE_TO_LITERAL[patient.blood_type] : patient.blood_type,
  no_show_flag: typeof patient.no_show_count === 'number' && patient.no_show_count >= NO_SHOW_FLAG_THRESHOLD,
});

const cacheKey = {
  profile: (id: string, organization_id?: string) => `patient:${id}:profile:${organization_id ?? 'any'}`,
  search: (branch_id: string, digest: string) => `patients:${branch_id}:search:${digest}`,
};

/** Called by every patient write and by appointment writes (spec §7 "invalidate cache on any patient update"). */
export const invalidatePatient = async (id: string, branch_id?: string) => {
  await invalidatePrefix(`patient:${id}:`);
  if (branch_id) await invalidatePrefix(`patients:${branch_id}:`);
};

// ---- numbering (spec §7 rule 1) ----------------------------------------------------------------

const nextPatientNumber = async (branch_id: string) => {
  const branch = await patientRepository.findOrganizationOfBranch(branch_id);
  if (!branch) throw notFound('errors.branch_not_found');
  const value = await nextSequence(branch.organization_id, 'patients');
  return `${branch.organization.patient_number_prefix}${String(value).padStart(NUMBER_WIDTH, '0')}`;
};

// ---- duplicates (spec §7 rule 3) ---------------------------------------------------------------

/** Digits only (keeps a leading +) so "0501234567" and "+966 50 123 4567" style variants compare. */
export const normalisePhone = (phone: string) => {
  const digits = phone.replace(/[^\d+]/g, '');
  return digits.startsWith('+') ? `+${digits.slice(1).replace(/\+/g, '')}` : digits;
};

export const findDuplicates = async (organization_id: string, input: { phone: string; first_name: string; last_name: string }, excludeId?: string) => {
  const phones = [...new Set([input.phone.trim(), normalisePhone(input.phone)])];
  return patientRepository.findDuplicates(organization_id, phones, input.first_name.trim(), input.last_name.trim(), excludeId);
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
  const dobRaw = data.date_of_birth ?? existing?.date_of_birth;
  if (!dobRaw) return;
  const dob = dobRaw instanceof Date ? dobRaw : new Date(dobRaw as string);
  if (Number.isNaN(dob.getTime()) || ageOn(dob) >= MINOR_AGE) return;
  const name = (data.emergency_contact_name as string | undefined) ?? existing?.emergency_contact_name;
  const phone = (data.emergency_contact_phone as string | undefined) ?? existing?.emergency_contact_phone;
  const failures = [];
  if (!name) failures.push({ field: 'emergency_contact_name', key: 'errors.minor_emergency_contact' });
  if (!phone) failures.push({ field: 'emergency_contact_phone', key: 'errors.minor_emergency_contact' });
  if (failures.length) throw validationError(failures);
};

// ---- CRUD --------------------------------------------------------------------------------------

export const createPatient = async (body: Record<string, unknown>, created_by: string, organization_id: string) => {
  const data = toDb(pick(body, PATIENT_CREATE_FIELDS)) as Prisma.PatientUncheckedCreateInput;
  const branch = await patientRepository.findOrganizationOfBranch(data.branch_id);
  if (!branch || branch.organization_id !== organization_id) throw validationError([{ field: 'branch_id', key: 'errors.branch_not_found' }]);
  assertEmergencyContactForMinor(data as Record<string, unknown>);
  const patient_number = await nextPatientNumber(data.branch_id);
  const created = await patientRepository.create({ ...data, patient_number, created_by });
  // Spec §7 rule 3 / §21 case 1: warn about look-alikes, never block.
  const possible_duplicates = await findDuplicates(organization_id, { phone: created.phone, first_name: created.first_name, last_name: created.last_name }, created.id);
  await invalidatePatient(created.id, created.branch_id);
  return { ...serialize(created), possible_duplicates };
};

export const listPatients = async (branch_id: string, skip = 0, take = 20) =>
  (await patientRepository.findMany(branch_id, skip, take)).map(serialize);

export const getPatientById = async (id: string, organization_id?: string) =>
  remember(cacheKey.profile(id, organization_id), PROFILE_TTL, async () => {
    const patient = await patientRepository.findById(id, organization_id);
    if (!patient) throw notFound('errors.patient_not_found');
    return serialize(patient);
  });

export const updatePatient = async (id: string, body: Record<string, unknown>, organization_id?: string) => {
  const existing = await patientRepository.findById(id, organization_id);
  if (!existing) throw notFound('errors.patient_not_found');
  const data = toDb(pick(body, PATIENT_UPDATABLE_FIELDS)) as Prisma.PatientUncheckedUpdateInput;
  assertEmergencyContactForMinor(data as Record<string, unknown>, existing);
  const updated = await patientRepository.update(id, data);
  await invalidatePatient(id, existing.branch_id);
  return serialize(updated);
};

/** Spec §7 rule 4 / §21 case 4: always a soft delete — records are retained. */
export const deletePatient = async (id: string, organization_id?: string) => {
  const existing = await patientRepository.findById(id, organization_id);
  if (!existing) throw notFound('errors.patient_not_found');
  const removed = await patientRepository.softDelete(id);
  await invalidatePatient(id, existing.branch_id);
  return serialize(removed);
};

export const searchPatients = async (branch_id: string, query: string) => {
  const digest = crypto.createHash('sha1').update(`q:${query.toLowerCase()}`).digest('hex').slice(0, 16);
  return remember(cacheKey.search(branch_id, digest), SEARCH_TTL, async () => (await patientRepository.search(branch_id, query)).map(serialize));
};

export interface AdvancedSearchInput {
  q?: string;
  tags?: string[];
  gender?: $Enums.Gender;
  status?: $Enums.PatientStatus;
  city?: string;
  referral_source?: $Enums.ReferralSource;
  min_age?: number;
  max_age?: number;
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
export const advancedSearch = async (branch_id: string, input: AdvancedSearchInput) => {
  const skip = input.skip ?? 0;
  const take = input.take ?? 20;
  const filters = { branch_id, q: input.q, tags: input.tags, gender: input.gender, status: input.status, city: input.city, referral_source: input.referral_source, ...dobBounds(input.min_age, input.max_age) };
  const digest = crypto.createHash('sha1').update(JSON.stringify({ ...filters, skip, take })).digest('hex').slice(0, 16);
  return remember(cacheKey.search(branch_id, digest), SEARCH_TTL, async () => {
    const { items, total } = await patientRepository.advancedSearch(filters, skip, take);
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

/** Spec §7 "Financial Summary" — the structure ships now, billing (016) fills the numbers. */
export const patientBalance = async (id: string, organization_id: string) => {
  await assertPatient(id, organization_id);
  return { total_billed: 0, total_paid: 0, outstanding: 0, currency: null as string | null, pending_module: 'billing' as string | null };
};

export const patientTimeline = async (
  id: string,
  organization_id: string,
  types?: string[],
  take = 50,
  permissions?: Set<string>,
  viewer?: import('./patient.timeline').TimelineViewer
) => {
  await assertPatient(id, organization_id);
  const items = await loadTimeline(id, organization_id, types, permissions, viewer);
  return { items: items.slice(0, take), total: items.length, types: timelineTypes(permissions) };
};

// ---- timeline sources owned by this module ------------------------------------------------------

registerTimelineSource({
  type: 'appointment',
  load: async (patientId) => {
    const [rows] = await patientRepository.findAppointments(patientId, 0, 100);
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
  load: async (patientId) => {
    const rows = await patientRepository.findAuditTrail(patientId);
    return rows.map((e) => ({
      id: e.id,
      type: 'audit',
      date: e.created_at.toISOString(),
      title_key: `timeline.audit_${e.action}`,
      status: e.action,
      description: e.changes ? Object.keys(e.changes as Record<string, unknown>).join(', ') : null,
      actor: { id: e.user.id, name: `${e.user.first_name} ${e.user.last_name}` },
      ref: { entity_type: 'audit_log', id: e.id },
    }));
  },
});
