import { ApiError } from '../../api/client';

/** Builds the error the API client rejects with for a validation failure. */
export const makeApiError = (status: number, message: string, fieldErrors: Record<string, string> = {}) =>
  new ApiError(status, message, fieldErrors);

export const adminUser = {
  id: 'u1',
  email: 'admin@clinic.com',
  first_name: 'Admin',
  last_name: 'User',
  organization_id: 'org1',
  branch_id: 'br1',
  roles: ['owner'],
  permissions: [
    'organization:read', 'organization:write', 'branches:read', 'branches:write', 'users:read', 'users:write', 'roles:read', 'roles:write',
    'patients:read', 'patients:create', 'patients:update', 'patients:delete', 'audit_logs:read',
    'appointments:read', 'appointments:create', 'appointments:update', 'appointments:delete',
    'encounters:read', 'encounters:create', 'encounters:update', 'services:read',
    'documents:read', 'documents:upload',
  ],
  is_provider: true,
};

/** A doctor: reads patients, no administration, cannot register patients (spec §20). */
export const doctorUser = {
  ...adminUser,
  id: 'u2',
  email: 'doctor@clinic.com',
  first_name: 'Dina',
  last_name: 'Doctor',
  is_provider: true,
  roles: ['doctor'],
  permissions: ['branches:read', 'patients:read', 'appointments:read', 'appointments:create', 'encounters:read', 'encounters:create', 'encounters:update', 'services:read', 'documents:read', 'documents:upload'],
};

/** A receptionist: uploads documents but cannot read them back (spec v1.4 note). */
export const receptionistUser = {
  ...adminUser,
  id: 'u3',
  email: 'reception@clinic.com',
  first_name: 'Rana',
  last_name: 'Reception',
  is_provider: false,
  roles: ['receptionist'],
  permissions: ['branches:read', 'patients:read', 'appointments:read', 'appointments:create', 'documents:upload'],
};
