import { useEffect, useState } from 'react';
import * as patientsApi from '../../api/patients';
import type { PatientAlerts } from '../../api/encounters';

/**
 * 021 research R11 (FR-026, FR-031): what the patient strip shows — the visit's patient object already has this
 * shape (alerts as the visit header has always shown them); a full patient record is folded into it.
 */
export interface StripPatient {
  id: string;
  patient_number: string;
  first_name: string;
  last_name: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  alerts: PatientAlerts;
}

const joined = (items: string[] | undefined) => (items?.length ? items.join(', ') : null);

export const stripPatientOf = (p: patientsApi.Patient): StripPatient => ({
  id: p.id,
  patient_number: p.patient_number,
  first_name: p.first_name,
  last_name: p.last_name,
  first_name_ar: p.first_name_ar ?? null,
  last_name_ar: p.last_name_ar ?? null,
  date_of_birth: p.date_of_birth ?? null,
  gender: p.gender ?? null,
  alerts: {
    allergies: joined(p.allergies),
    chronic_conditions: joined(p.chronic_conditions),
    current_medications: joined(p.current_medications),
    medical_notes: p.medical_notes?.trim() || null,
    no_show_flag: p.no_show_flag ?? false,
  },
});

/**
 * The strip of a page that has only the patient's id (perio exam, perio compare, treatment plan): one read of the
 * patient. `null` until it arrives, and when it cannot be read — the page works without the strip.
 */
export function useStripPatient(patientId: string | null | undefined): StripPatient | null {
  // Keyed by the id it was read for, so another patient's strip never shows while the next one loads.
  const [loaded, setLoaded] = useState<{ id: string; patient: StripPatient | null } | null>(null);
  useEffect(() => {
    if (!patientId) return;
    let live = true;
    patientsApi
      .get(patientId)
      .then((p) => live && setLoaded({ id: patientId, patient: stripPatientOf(p) }))
      .catch(() => live && setLoaded({ id: patientId, patient: null }));
    return () => {
      live = false;
    };
  }, [patientId]);
  return patientId && loaded?.id === patientId ? loaded.patient : null;
}
