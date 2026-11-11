import type { PlatformRole } from './api/auth';

/**
 * 027 (contracts/platform-matrix.md): what each role may do — a UI mirror used only to hide actions a role lacks. The
 * API decides (403 `errors.platform_forbidden`); this never grants anything.
 */
export type PlatformPermission =
  | 'overview:read' | 'tenants:read' | 'tenants:export' | 'tenants:create' | 'tenants:plan' | 'tenants:suspend'
  | 'tenants:cancel' | 'channels:write' | 'channels:verify' | 'support:act' | 'health:read' | 'health:drill' | 'queues:retry' | 'audit:read'
  | 'audit:export' | 'admins:manage'
  // 028
  | 'plans:read' | 'plans:write' | 'tenants:limits' | 'tenants:activate' | 'tenants:trial' | 'features:write'
  | 'tenants:specialties' | 'registry:read' | 'registry:write' | 'leads:read' | 'leads:write' | 'leads:erase' | 'leads:export'
  | 'demand:read' | 'announcements:write' | 'support:read_only' | 'support:full' | 'staff:factor_reset' | 'settings:write' | 'identities:factor_reset'
  // 032
  | 'billing:read' | 'billing:write' | 'billing:refund' | 'revenue:read'
  // 034 (owner only)
  | 'tenants:data_export' | 'tenants:delete' | 'tenants:domains';

const ALL: PlatformPermission[] = [
  'overview:read', 'tenants:read', 'tenants:export', 'tenants:create', 'tenants:plan', 'tenants:suspend', 'tenants:cancel',
  'channels:write', 'channels:verify', 'support:act', 'health:read', 'health:drill', 'queues:retry', 'audit:read', 'audit:export', 'admins:manage',
  'plans:read', 'plans:write', 'tenants:limits', 'tenants:activate', 'tenants:trial', 'features:write', 'tenants:specialties', 'registry:read', 'registry:write', 'leads:read', 'leads:write', 'leads:erase', 'leads:export', 'demand:read', 'announcements:write', 'support:read_only', 'support:full', 'staff:factor_reset', 'identities:factor_reset', 'settings:write',
  'billing:read', 'billing:write', 'billing:refund', 'revenue:read',
  'tenants:data_export', 'tenants:delete', 'tenants:domains',
];

export const ROLE_PERMISSIONS: Record<PlatformRole, readonly PlatformPermission[]> = {
  platform_owner: ALL,
  platform_support: [
    'overview:read', 'tenants:read', 'tenants:export', 'tenants:create', 'tenants:suspend', 'channels:verify',
    'support:act', 'health:read', 'queues:retry', 'audit:read',
    'plans:read', 'tenants:trial', 'tenants:specialties', 'registry:read', 'leads:read', 'leads:write', 'demand:read', 'announcements:write', 'support:read_only', 'staff:factor_reset',
    'billing:read',
  ],
  platform_finance: [
    'overview:read', 'tenants:read', 'tenants:export', 'tenants:plan', 'tenants:suspend', 'health:read',
    'plans:read', 'tenants:limits', 'tenants:activate', 'tenants:trial', 'registry:read', 'leads:read', 'demand:read',
    'billing:read', 'billing:write', 'billing:refund', 'revenue:read',
  ],
  platform_viewer: ['overview:read', 'tenants:read', 'health:read', 'plans:read', 'registry:read', 'leads:read', 'demand:read', 'billing:read'],
};

export const roleCan = (role: PlatformRole | undefined, permission: PlatformPermission): boolean => !!role && ROLE_PERMISSIONS[role].includes(permission);
