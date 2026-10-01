import { bmi } from '../../shared/intake';
import type * as repo from './intake.repository';

/**
 * Spec §9 `VisitIntake` (v1.15, rules 17–18) — the vital signs and body measures recorded on the appointment or in
 * the visit. One record per appointment and per visit, resolved at read time (020 research R2): nothing is written
 * when a visit starts.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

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
