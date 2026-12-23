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
    'encounters:read', 'encounters:create', 'encounters:update', 'encounters:record_findings', 'services:read',
    'documents:read', 'documents:upload',
    'perio_chart:read', 'perio_chart:write', 'perio_chart:reopen',
    // 020 (MVP v1.15)
    'encounters:record_intake', 'follow_ups:read',
    // 021 (MVP v1.16 §20)
    'perio_chart:analyze', 'microbiology:read', 'microbiology:write',
  ],
  /** 013 R6: owner grants are all full-scope. */
  scopes: undefined as Record<string, string> | undefined,
  preferences: { time_format: '24h' } as Record<string, unknown>,
  is_provider: true,
  // The deployment's capabilities travel with the session (`AuthUser.capabilities`), and a mock that omits them is a mock whose inferred type has no room
  // for them - so a test that varies one is a type error in `npm run build` while `vitest` stays green, which is exactly what happened here. Hosted is the
  // default: a factor can be enrolled, and required.
  capabilities: { mfa: true },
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
  permissions: ['branches:read', 'patients:read', 'appointments:read', 'appointments:create', 'encounters:read', 'encounters:create', 'encounters:update', 'encounters:record_findings', 'services:read', 'documents:read', 'documents:upload', 'perio_chart:read', 'perio_chart:write', 'encounters:record_intake', 'follow_ups:read', 'perio_chart:analyze', 'microbiology:read', 'microbiology:write'],
  /** Spec §20 (a): a doctor's appointment/encounter grants are own-records only. */
  scopes: {
    'branches:read': 'all', 'patients:read': 'all', 'appointments:read': 'own', 'appointments:create': 'own', 'encounters:read': 'own',
    'encounters:create': 'own', 'encounters:update': 'own', 'encounters:record_findings': 'own', 'services:read': 'all', 'documents:read': 'all', 'documents:upload': 'all',
    'perio_chart:read': 'all', 'perio_chart:write': 'all', 'encounters:record_intake': 'own', 'follow_ups:read': 'own',
    'perio_chart:analyze': 'all', 'microbiology:read': 'all', 'microbiology:write': 'all',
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
  permissions: ['branches:read', 'patients:read', 'appointments:read', 'appointments:create', 'documents:upload', 'encounters:record_intake', 'follow_ups:read'],
  scopes: undefined as Record<string, string> | undefined,
  preferences: { time_format: '24h' } as Record<string, unknown>,
};
receptionistUser.scopes = Object.fromEntries(receptionistUser.permissions.map((p) => [p, 'all']));

/** The seeded owner as shipped: every grant, but not a provider (013 B009-6). */
export const ownerNonProvider = { ...adminUser, id: 'u4', email: 'owner@clinic.com', first_name: 'Omar', last_name: 'Owner', is_provider: false };

/**
 * 017: an assistant — reads visits (own scope, widened to the branch's in-progress visits by record-findings) and
 * records symptoms and signs, but cannot write a visit's notes, procedures or diagnoses (spec §20 note d).
 */
export const assistantUser = {
  ...adminUser,
  id: 'u5',
  email: 'assistant@clinic.com',
  first_name: 'Amal',
  last_name: 'Assistant',
  is_provider: false,
  roles: ['assistant'],
  permissions: ['branches:read', 'patients:read', 'appointments:read', 'encounters:read', 'encounters:record_findings', 'dental_chart:read', 'services:read', 'documents:read', 'documents:upload', 'clinical_catalog:read', 'perio_chart:read', 'perio_chart:write', 'encounters:record_intake', 'microbiology:read', 'microbiology:write'],
  scopes: {
    'branches:read': 'all', 'patients:read': 'all', 'appointments:read': 'own', 'encounters:read': 'own', 'encounters:record_findings': 'all',
    'dental_chart:read': 'all', 'services:read': 'all', 'documents:read': 'all', 'documents:upload': 'all', 'clinical_catalog:read': 'all',
    'perio_chart:read': 'all', 'perio_chart:write': 'all', 'encounters:record_intake': 'all', 'microbiology:read': 'all', 'microbiology:write': 'all',
  } as Record<string, string> | undefined,
};
