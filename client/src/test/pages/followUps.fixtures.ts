import type { FollowUpRow } from '../../api/follow-ups';
import { receptionistUser } from '../mocks/api';

/** A follow-up row as the API returns it (020 data-model `FollowUpRow`): not booked, due in a week. */
export const makeRow = (over: Partial<FollowUpRow> = {}): FollowUpRow => ({
  kind: 'follow_up',
  id: 'e1',
  follow_up_date: '2030-01-10',
  follow_up_notes: 'Review the filling',
  overdue: false,
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null, phone: '+966500000001' },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
  booking: null,
  ...over,
});

/** An accountant: billing only — no appointments, no visits, no follow-up list (spec §20). */
export const accountantLike = {
  ...receptionistUser,
  id: 'u6',
  email: 'accounts@clinic.com',
  roles: ['accountant'],
  permissions: ['branches:read', 'patients:read', 'services:read'],
  scopes: { 'branches:read': 'all', 'patients:read': 'all', 'services:read': 'all' } as Record<string, string> | undefined,
};
