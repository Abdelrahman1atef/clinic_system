import type { Intake } from '../../../api/intake';

/** A complete intake as the API returns it (020 data-model `Intake`). */
export const intake = (over: Partial<Intake> = {}): Intake => ({
  id: 'in1',
  appointment_id: 'a1',
  encounter_id: null,
  systolic: 120,
  diastolic: 80,
  pulse: 72,
  respiratory_rate: 16,
  temperature: 36.8,
  oxygen_saturation: 98,
  blood_glucose: 110,
  glucose_timing: 'fasting',
  weight: 74.5,
  height: 172,
  notes: 'Calm, no complaints',
  bmi: 25.2,
  recorded_by: { id: 'u3', name: 'Rana Reception' },
  updated_by: null,
  created_at: '2026-10-01T08:15:00.000Z',
  updated_at: '2026-10-01T08:15:00.000Z',
  ...over,
});

/** An intake with nothing but the given values recorded. */
export const partialIntake = (over: Partial<Intake> = {}): Intake =>
  intake({
    systolic: null, diastolic: null, pulse: null, respiratory_rate: null, temperature: null, oxygen_saturation: null, blood_glucose: null,
    glucose_timing: null, weight: null, height: null, notes: null, bmi: null, ...over,
  });
