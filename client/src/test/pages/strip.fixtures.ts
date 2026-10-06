import type { Patient } from '../../api/patients';

/** 021 US4: a patient as `GET /patients/:id` returns it, with every alert the strip shows. */
export const stripPatient = (over: Partial<Patient> = {}): Patient => ({
  id: 'p1',
  patient_number: 'P-00001',
  first_name: 'Sara',
  last_name: 'Ali',
  first_name_ar: 'سارة',
  last_name_ar: 'علي',
  phone: '+966500000001',
  date_of_birth: '1990-02-01',
  gender: 'female',
  allergies: ['Penicillin', 'Latex'],
  chronic_conditions: ['Diabetes'],
  current_medications: [],
  no_show_count: 3,
  no_show_flag: true,
  status: 'active',
  ...over,
});
