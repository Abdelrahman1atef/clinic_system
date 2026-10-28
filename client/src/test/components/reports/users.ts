import { adminUser, assistantUser, doctorUser, receptionistUser } from '../../mocks/api';

/**
 * 025: the signed-in users of the report tests — the §20 Reports Read grant per system role (Owner/Admin `all`, Doctor
 * (b) `summary`, Accountant (c) `financial`; Receptionist and Assistant none).
 */
const withReports = (user: typeof adminUser, scope: 'all' | 'summary' | 'financial', extra: string[] = []): typeof adminUser => ({
  ...user,
  permissions: [...user.permissions, 'reports:read', ...extra],
  scopes: { ...(user.scopes ?? {}), 'reports:read': scope, ...Object.fromEntries(extra.map((p) => [p, 'all'])) },
});

// 050 (MVP v1.48 §20 *Income*): Owner and Accountant hold Income Read (all), the Doctor (a) — provider income and the
// insurer receivables follow it.
export const ownerWithReports = withReports(adminUser, 'all', ['invoices:read', 'payments:read', 'income:read', 'messages:send']);

export const doctorWithReports = withReports(doctorUser, 'summary', ['invoices:read', 'income:read']);
doctorWithReports.scopes = { ...doctorWithReports.scopes, 'invoices:read': 'summary', 'income:read': 'own' };

export const accountantUser: typeof adminUser = {
  ...receptionistUser,
  id: 'u6',
  email: 'accounts@clinic.com',
  first_name: 'Amr',
  last_name: 'Accounts',
  is_provider: false,
  roles: ['accountant'],
  permissions: ['branches:read', 'patients:read', 'services:read', 'invoices:read', 'invoices:create', 'payments:read', 'payments:create', 'income:read', 'reports:read'],
  scopes: {
    'branches:read': 'all', 'patients:read': 'all', 'services:read': 'all', 'invoices:read': 'all', 'invoices:create': 'all',
    'payments:read': 'all', 'payments:create': 'all', 'income:read': 'all', 'reports:read': 'financial',
  },
};

export { receptionistUser, assistantUser };
