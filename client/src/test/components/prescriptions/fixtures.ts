import type { Drug } from '../../../api/drug-catalog';
import type { Letterhead, Prescription, PrescriptionItem, VisitPrescriptions } from '../../../api/prescriptions';

/** 053: shared shapes for the prescription component, page and report tests. */

export const amoxicillin: Drug = {
  id: 'drug-amox', seed_key: 'dental:amoxicillin-500-capsule', generic_name: 'Amoxicillin', generic_name_ar: 'أموكسيسيلين', brand_names: ['Amoxil'], form: 'capsule',
  route: 'oral', strength: '500 mg', strength_mg: 500, strength_per_ml: null, atc_code: 'J01CA04', default_dose: 1, dose_unit: 'capsule', default_frequency: 'tid',
  default_duration_days: 5, default_instructions_en: 'Complete the full course.', default_instructions_ar: 'أكمل الكورس كاملًا.', max_daily_mg_adult: 3000,
  min_age_years: null, paed_mg_per_kg_dose_min: null, paed_mg_per_kg_dose_max: null, paed_max_mg_per_kg_day: null, paed_max_single_mg: null,
  safety_classes: ['penicillin', 'beta_lactam'], pregnancy: 'none', controlled: false, is_system: true, is_active: true, created_at: '', updated_at: '',
};

export const item = (over: Partial<PrescriptionItem> = {}): PrescriptionItem => ({
  id: 'item1', position: 1, drug_catalog_item_id: 'drug-amox', generic_name: 'Amoxicillin', generic_name_ar: 'أموكسيسيلين', form: 'capsule', strength: '500 mg',
  route: 'oral', safety_classes: ['penicillin', 'beta_lactam'], dose: 1, dose_unit: 'capsule', frequency: 'tid', prn: false, prn_reason: null, duration_days: 5,
  quantity: 15, quantity_unit: 'capsule', mg_per_kg: null, instructions_en: 'Complete the full course.', instructions_ar: 'أكمل الكورس كاملًا.',
  substitution_allowed: true, indication: null, ...over,
});

export const prescription = (over: Partial<Prescription> = {}): Prescription => ({
  id: 'rx1', encounter_id: 'e1', encounter_number: 'ENC-00001', patient_id: 'p1', branch_id: 'br1', status: 'draft', number: null, verification_code: null,
  issued_at: null, cancelled_at: null, cancel_reason: null, cancelled_by: null, supersedes_id: null, superseded_by_id: null, payment_route: 'cash',
  coverage_snapshot: null, patient_age_months: null, weight_kg: null, weight_on: null, allergies_snapshot: [], prescriber: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  prescriber_snapshot: null, print_language: 'en', notes: null, safety_acknowledgements: null, visit_cancelled: false, items: [item()], diagnoses: [],
  warnings: [], in_window: true, created_by: 'u2', created_at: '2026-10-28T08:00:00.000Z', updated_at: '2026-10-28T08:00:00.000Z', ...over,
});

export const issued = (over: Partial<Prescription> = {}): Prescription =>
  prescription({
    id: 'rx2', status: 'issued', number: 'RX-2026-00001', verification_code: 'ABCD2345', issued_at: '2026-10-28T09:00:00.000Z', patient_age_months: 420,
    allergies_snapshot: ['Latex'], prescriber_snapshot: { id: 'u2', name: 'Dina Doctor', name_ar: 'دينا', specialty: 'General dentistry', license_number: 'SCFHS-12345' },
    safety_acknowledgements: { shown: [], acknowledged: [], reason: null }, warnings: [], ...over,
  });

export const letterhead: Letterhead = {
  clinic: { id: 'org1', name: 'Smile Clinic', name_ar: 'عيادة الابتسامة', license_number: 'MOH-9', phone: '+966500000000', paper_size: 'a5', has_logo: false },
  branch: { id: 'br1', name: 'Main', name_ar: 'الرئيسي', address: 'King Fahd Road', city: 'Riyadh', phone: '+966500000001' },
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', date_of_birth: '1990-05-01', gender: 'female',
    national_id: null, national_id_type: null, allergies: ['Latex'],
  },
};

export const visitData = (over: Partial<VisitPrescriptions> = {}): VisitPrescriptions => ({
  prescriptions: [], window_open: true, issuer: { is_provider: true, has_license: true }, letterhead, ...over,
});
