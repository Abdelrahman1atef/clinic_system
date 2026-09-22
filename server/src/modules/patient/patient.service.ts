import type { $Enums, Prisma } from '@prisma/client';
import { notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as patientRepository from './patient.repository';
import {
  BLOOD_TYPE_TO_ENUM, BLOOD_TYPE_TO_LITERAL, BloodTypeLiteral, PATIENT_CREATE_FIELDS, PATIENT_UPDATABLE_FIELDS,
} from './patient.constants';

type PatientRecord = { blood_type: $Enums.BloodType | null; no_show_count?: number } & Record<string, unknown>;

/** API ⇄ DB mapping for blood types: the API speaks spec literals ("O-"), Prisma speaks identifiers ("O_NEG"). */
const toDb = (data: Record<string, unknown>) => {
  if (typeof data.blood_type === 'string') {
    data.blood_type = BLOOD_TYPE_TO_ENUM[data.blood_type as BloodTypeLiteral];
  }
  return data;
};

/** Spec §21 appointment edge case 4: three or more no-shows flag the patient for the front desk. */
const NO_SHOW_FLAG_THRESHOLD = 3;

export const serialize = <T extends PatientRecord>(patient: T) => ({
  ...patient,
  blood_type: patient.blood_type ? BLOOD_TYPE_TO_LITERAL[patient.blood_type] : patient.blood_type,
  no_show_flag: typeof patient.no_show_count === 'number' && patient.no_show_count >= NO_SHOW_FLAG_THRESHOLD,
});

export const createPatient = async (body: Record<string, unknown>, created_by: string) => {
  const data = toDb(pick(body, PATIENT_CREATE_FIELDS)) as Prisma.PatientUncheckedCreateInput;
  // NOTE: count-based numbering is not sequence-safe; feature 007 replaces it (spec assumption).
  const count = await patientRepository.countByBranch(data.branch_id);
  const patient_number = `P-${String(count + 1).padStart(5, '0')}`;
  return serialize(await patientRepository.create({ ...data, patient_number, created_by }));
};

export const listPatients = async (branch_id: string, skip = 0, take = 20) =>
  (await patientRepository.findMany(branch_id, skip, take)).map(serialize);

export const getPatientById = async (id: string) => {
  const patient = await patientRepository.findById(id);
  if (!patient) throw notFound('errors.patient_not_found');
  return serialize(patient);
};

export const updatePatient = async (id: string, body: Record<string, unknown>) => {
  await getPatientById(id);
  const data = toDb(pick(body, PATIENT_UPDATABLE_FIELDS)) as Prisma.PatientUncheckedUpdateInput;
  return serialize(await patientRepository.update(id, data));
};

export const deletePatient = async (id: string) => {
  await getPatientById(id);
  return serialize(await patientRepository.softDelete(id));
};

export const searchPatients = async (branch_id: string, query: string) =>
  (await patientRepository.search(branch_id, query)).map(serialize);
