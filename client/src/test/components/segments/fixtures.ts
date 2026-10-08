import type * as segmentsApi from '../../../api/segments';
import { adminUser, receptionistUser } from '../../mocks/api';

/** 024: shared fixtures of the segment component and page tests. */

export const patientRow = (over: Partial<segmentsApi.PatientRow> = {}): segmentsApi.PatientRow => ({
  id: 'p1',
  patient_number: 'P-00001',
  name: 'Sara Ahmed',
  name_ar: 'سارة أحمد',
  gender: 'female',
  age: 36,
  phone: '+966500000001',
  city: 'Riyadh',
  last_visit_date: '2026-02-15',
  total_visits: 2,
  outstanding_balance: '0.00',
  marketing_opt_in: true,
  ...over,
});

export const OPTIONS: segmentsApi.Options = {
  cities: ['Riyadh', 'Jeddah', 'Abha'],
  countries: ['Saudi Arabia'],
  nationalities: ['SA', 'EG'],
  tags: ['VIP', 'Ortho'],
  referral_sources: ['walk_in', 'social_media', 'referral', 'insurance', 'advertising', 'other'],
  genders: ['male', 'female', 'other'],
  branches: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Main', name_ar: 'الرئيسي' }],
};

export const PREVIEW: segmentsApi.Preview = {
  count: 342,
  marketing: { opted_in: 120, whatsapp: 98, sms: 110, email: 40 },
  sample: [patientRow(), patientRow({ id: 'p2', patient_number: 'P-00002', name: 'Omar Saleh', name_ar: null, age: null, city: null, last_visit_date: null, marketing_opt_in: false })],
};

export const segment = (over: Partial<segmentsApi.Segment> = {}): segmentsApi.Segment => ({
  id: 'seg-1',
  name: 'Recall due — 6 months',
  description: 'Patients to call back',
  filters: {
    logic: 'AND',
    conditions: [
      { field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 },
      { field: 'has_upcoming_appointment', operator: 'eq', value: false },
    ],
  },
  patient_count: 2,
  counted_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  created_by: { id: 'u1', name: 'Admin User', name_ar: 'المدير' },
  updated_by: null,
  created_at: '2026-10-01T09:00:00.000Z',
  updated_at: '2026-10-01T09:00:00.000Z',
  ...over,
});

export const detail = (over: Partial<segmentsApi.SegmentDetail> = {}): segmentsApi.SegmentDetail => ({
  ...segment(),
  patients: { items: [patientRow(), patientRow({ id: 'p2', patient_number: 'P-00002', name: 'Omar Saleh', name_ar: null })], total: 2, skip: 0, take: 25 },
  marketing: { opted_in: 1, whatsapp: 1, sms: 1, email: 0 },
  ...over,
});

/** The owner with the Segmentation grants (MVP §20: Owner and Admin hold Read and Write). */
export const marketer: typeof adminUser = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'segmentation:read', 'segmentation:write', 'messages:send'],
  scopes: { ...adminUser.scopes, 'segmentation:read': 'all', 'segmentation:write': 'all', 'messages:send': 'all' },
};

/** A custom role reading segments without writing them. */
export const segmentReader: typeof adminUser = {
  ...adminUser,
  id: 'u9',
  roles: ['analyst'],
  permissions: [...adminUser.permissions, 'segmentation:read'],
  scopes: { ...adminUser.scopes, 'segmentation:read': 'all' },
};

export { receptionistUser };
