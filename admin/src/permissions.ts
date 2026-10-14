import type { PlatformRole } from './api/auth';

/**
 * 027 (contracts/platform-matrix.md): what each role may do — a UI mirror used only to hide actions a role lacks. The
 * API decides (403 `errors.platform_forbidden`); this never grants anything.
 */
export type PlatformPermission =
  | 'overview:read' | 'tenants:read' | 'tenants:export' | 'tenants:create' | 'tenants:update' | 'tenants:plan' | 'tenants:suspend'
  | 'tenants:cancel' | 'channels:write' | 'channels:verify' | 'support:act' | 'health:read' | 'queues:retry' | 'audit:read'
  | 'audit:export' | 'admins:manage';

const ALL: PlatformPermission[] = [
  'overview:read', 'tenants:read', 'tenants:export', 'tenants:create', 'tenants:update', 'tenants:plan', 'tenants:suspend', 'tenants:cancel',
  'channels:write', 'channels:verify', 'support:act', 'health:read', 'queues:retry', 'audit:read', 'audit:export', 'admins:manage',
];

export const ROLE_PERMISSIONS: Record<PlatformRole, readonly PlatformPermission[]> = {
  platform_owner: ALL,
  platform_support: [
    'overview:read', 'tenants:read', 'tenants:export', 'tenants:create', 'tenants:update', 'tenants:suspend', 'channels:verify',
    'support:act', 'health:read', 'queues:retry', 'audit:read',
  ],
  platform_finance: ['overview:read', 'tenants:read', 'tenants:export', 'tenants:plan', 'tenants:suspend', 'health:read'],
  platform_viewer: ['overview:read', 'tenants:read', 'health:read'],
};

export const roleCan = (role: PlatformRole | undefined, permission: PlatformPermission): boolean => !!role && ROLE_PERMISSIONS[role].includes(permission);
