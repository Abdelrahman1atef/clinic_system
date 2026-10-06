import type * as appointmentsApi from '../../../../api/appointments';
import type * as encountersApi from '../../../../api/encounters';
import type * as patientsApi from '../../../../api/patients';

/** 021 US1: shared data for the patient hub tests. */
export const PATIENT: patientsApi.Patient = {
  id: 'p1',
  patient_number: 'P-00001',
  first_name: 'Sara',
  last_name: 'Ali',
  first_name_ar: 'سارة',
  last_name_ar: 'علي',
  phone: '+966500000001',
  gender: 'female',
  date_of_birth: '1990-05-04T00:00:00.000Z',
  status: 'active',
  tags: ['VIP'],
};

const person = (id: string, name: string): patientsApi.SummaryPerson => ({ id, name, name_ar: null });

export const summaryAppointment = (over: Partial<patientsApi.SummaryAppointment> = {}): patientsApi.SummaryAppointment => ({
  id: 'a1', appointment_number: 'APT-00001', date: '2099-03-01', start_time: '09:00', end_time: '09:30', type: 'follow_up', status: 'scheduled',
  provider: person('u2', 'Dina Doctor'), ...over,
});

export const summaryEncounter = (over: Partial<patientsApi.SummaryEncounter> = {}): patientsApi.SummaryEncounter => ({
  id: 'e1', encounter_number: 'ENC-00001', date: '2026-09-10', status: 'completed', chief_complaint: 'Pain on 14', provider: person('u2', 'Dina Doctor'),
  findings_count: 2, procedures_count: 1, ...over,
});

/** The whole summary an owner receives; pass `over` to change or remove (`undefined`) parts. */
export const summaryFor = (over: Partial<patientsApi.PatientSummary> = {}): patientsApi.PatientSummary => {
  const full: patientsApi.PatientSummary = {
    patient: PATIENT,
    next_appointment: summaryAppointment(),
    upcoming_appointments: [summaryAppointment()],
    recent_encounters: [summaryEncounter()],
    open_findings: [
      { id: 'f1', name: 'Suspected caries', name_ar: 'تسوس مشتبه', code: 'K02.9', certainty: 'suspected', tooth_numbers: [14], encounter_id: 'e1', created_at: '2026-09-10T10:00:00.000Z' },
    ],
    conditions_by_type: { caries: 3, fracture: 1 },
    perio: {
      last_exam: {
        id: 'x2', exam_date: '2026-09-01', examiner: person('u2', 'Dina Doctor'),
        summary: {
          bop_pct: 18.5, mean_pd: 2.9, mean_cal: 3.1, sites_ge4: 8, sites_ge6: 1, mobile_teeth: 0, furcation_teeth: 0, measured_teeth: 28, measured_sites: 168,
          plaque_pct: null, mean_pi: null, mean_gi: null, mean_mpi: null, mean_mbi: null, recession_sites: null,
        },
      },
      previous_exam: {
        id: 'x1', exam_date: '2026-03-01', examiner: person('u2', 'Dina Doctor'),
        summary: {
          bop_pct: 30, mean_pd: 3.4, mean_cal: 3.6, sites_ge4: 14, sites_ge6: 3, mobile_teeth: 1, furcation_teeth: 0, measured_teeth: 28, measured_sites: 168,
          plaque_pct: null, mean_pi: null, mean_gi: null, mean_mpi: null, mean_mbi: null, recession_sites: null,
        },
      },
      assessment: null,
    },
    active_plans: [{ id: 'tp1', plan_number: 'TP-00001', title: 'Upper arch', status: 'in_progress', completed_items: 1, total_items: 4 }],
    recent_documents: [{ id: 'd1', title: 'Bitewing', file_name: 'bw.jpg', category: 'xray', mime_type: 'image/jpeg', created_at: '2026-09-02T08:00:00.000Z' }],
    intake: {
      id: 'i1', appointment_id: 'a1', encounter_id: null, systolic: 120, diastolic: 80, pulse: 72, respiratory_rate: null, temperature: null, oxygen_saturation: null,
      blood_glucose: null, glucose_timing: null, weight: 70, height: 170, notes: null, bmi: 24.2, recorded_by: { id: 'u3', name: 'Rana Reception' }, updated_by: null,
      created_at: '2026-09-30T08:00:00.000Z', updated_at: '2026-09-30T08:00:00.000Z',
    },
  };
  const merged = { ...full, ...over } as Record<string, unknown>;
  for (const key of Object.keys(over)) if ((over as Record<string, unknown>)[key] === undefined) delete merged[key];
  return merged as unknown as patientsApi.PatientSummary;
};

/** A receptionist's summary: no clinical part, no documents, no plans (the test receptionist lacks them). */
export const receptionistSummary = (over: Partial<patientsApi.PatientSummary> = {}) =>
  summaryFor({
    recent_encounters: undefined, open_findings: undefined, conditions_by_type: undefined, perio: undefined, active_plans: undefined, recent_documents: undefined,
    ...over,
  });

export const appointmentRow = (over: Partial<appointmentsApi.Appointment> = {}): appointmentsApi.Appointment => ({
  id: 'a1', branch_id: 'br1', patient_id: 'p1', provider_id: 'u2', room_id: 'r1', service_id: 's1', appointment_number: 'APT-00001', date: '2099-03-01T00:00:00.000Z',
  start_time: '09:00', end_time: '09:30', duration: 30, type: 'follow_up', status: 'scheduled', priority: 'normal', chief_complaint: null, notes: null, check_in_time: null,
  check_out_time: null, cancellation_reason: null, source: 'phone', rescheduled_from: null, created_at: '', updated_at: '2026-09-22T10:00:00.000Z',
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null, phone: '+966500000001', no_show_count: 0, no_show_flag: false },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, specialty: null },
  room: { id: 'r1', name: 'Chair 1', code: 'C1' },
  service: { id: 's1', name: 'Check-up', duration: 30 },
  ...over,
});

export const encounterRow = (over: Partial<encountersApi.EncounterListItem> = {}): encountersApi.EncounterListItem => ({
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-09-10', status: 'completed', chief_complaint: 'Pain on 14', follow_up_needed: false, follow_up_date: null,
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali' },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
  appointment: null, counts: { diagnoses: 2, procedures: 1 }, created_at: '', updated_at: '', ...over,
});
