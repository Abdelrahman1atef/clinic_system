import { ApiError } from '../../api/client';

/** Builds the error the API client rejects with for a validation failure. */
export const makeApiError = (status: number, message: string, fieldErrors: Record<string, string> = {}, details?: unknown) =>
  new ApiError(status, message, fieldErrors, details);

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
  /** 013 R6: owner grants are all full-scope. */
  scopes: undefined as Record<string, string> | undefined,
  preferences: { time_format: '24h' } as Record<string, unknown>,
  is_provider: true,
};
adminUser.scopes = Object.fromEntries(adminUser.permissions.map((p) => [p, 'all']));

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
  /** Spec §20 (a): a doctor's appointment/encounter grants are own-records only. */
  scopes: {
    'branches:read': 'all', 'patients:read': 'all', 'appointments:read': 'own', 'appointments:create': 'own', 'encounters:read': 'own',
    'encounters:create': 'own', 'encounters:update': 'own', 'services:read': 'all', 'documents:read': 'all', 'documents:upload': 'all',
  } as Record<string, string> | undefined,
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
  scopes: undefined as Record<string, string> | undefined,
  preferences: { time_format: '24h' } as Record<string, unknown>,
};
receptionistUser.scopes = Object.fromEntries(receptionistUser.permissions.map((p) => [p, 'all']));

/** The seeded owner as shipped: every grant, but not a provider (013 B009-6). */
export const ownerNonProvider = { ...adminUser, id: 'u4', email: 'owner@clinic.com', first_name: 'Omar', last_name: 'Owner', is_provider: false };
