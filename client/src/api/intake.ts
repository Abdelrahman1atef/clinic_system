import api from './client';

export type GlucoseTiming = 'fasting' | 'random';

/** MVP v1.15 §9 `VisitIntake` as the API returns it — intake fields only (020 data-model *Response shapes*). */
export interface Intake {
  id: string;
  appointment_id: string | null;
  encounter_id: string | null;
  systolic: number | null;
  diastolic: number | null;
  pulse: number | null;
  respiratory_rate: number | null;
  temperature: number | null;
  oxygen_saturation: number | null;
  blood_glucose: number | null;
  glucose_timing: GlucoseTiming | null;
  weight: number | null;
  height: number | null;
  notes: string | null;
  /** Computed by the server from weight and height; never stored. */
  bmi: number | null;
  recorded_by: { id: string; name: string };
  updated_by: { id: string; name: string } | null;
  created_at: string;
  updated_at: string;
}

/** The whole intake: a save replaces it, so `null` (or a missing key) clears the value. */
export interface IntakeInput {
  /** Audit CLN-04: the `updated_at` of the record as it was read - a record changed since answers 409 (reload it). */
  expected_updated_at?: string;
  systolic: number | null;
  diastolic: number | null;
  pulse: number | null;
  respiratory_rate: number | null;
  temperature: number | null;
  oxygen_saturation: number | null;
  blood_glucose: number | null;
  glucose_timing: GlucoseTiming | null;
  weight: number | null;
  height: number | null;
  notes: string | null;
}

export const getForAppointment = async (appointmentId: string): Promise<Intake | null> =>
  (await api.get<Intake | null>(`/appointments/${appointmentId}/intake`)).data ?? null;

export const saveForAppointment = async (appointmentId: string, input: IntakeInput): Promise<Intake> =>
  (await api.put<Intake>(`/appointments/${appointmentId}/intake`, input)).data;

export const getForEncounter = async (encounterId: string): Promise<Intake | null> =>
  (await api.get<Intake | null>(`/encounters/${encounterId}/intake`)).data ?? null;

export const saveForEncounter = async (encounterId: string, input: IntakeInput): Promise<Intake> =>
  (await api.put<Intake>(`/encounters/${encounterId}/intake`, input)).data;

/** 020 research R11: the name later features import. */
export const intakeApi = { getForAppointment, saveForAppointment, getForEncounter, saveForEncounter };
