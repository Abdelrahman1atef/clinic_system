import type { PlatformRole } from '@prisma/client';

/**
 * 027 (MVP v1.22 §25, contracts/platform-matrix.md): the fixed platform roles and what each may do. Replayed against
 * every platform route by `tests/platform/matrix.test.ts`. Roles are fixed (no editor); the console hides what a role
 * lacks, but the API decides.
 */
export const PLATFORM_ROLES: readonly PlatformRole[] = ['platform_owner', 'platform_support', 'platform_finance', 'platform_viewer'];

export const PLATFORM_PERMISSION_KEYS = [
  'overview:read',
  'tenants:read',
  'tenants:export',
  'tenants:create',
  'tenants:plan',
  'tenants:suspend',
  'tenants:cancel',
  'channels:write',
  'channels:verify',
  'support:act',
  'health:read',
  /** 029 (FR-027, §25 P27): the on-demand production log drill — platform owner only. */
  'health:drill',
  'queues:retry',
  'audit:read',
  'audit:export',
  'admins:manage',
  // 028 (contracts/platform-matrix.md)
  'plans:read',
  'plans:write',
  'tenants:limits',
  'tenants:activate',
  'tenants:trial',
  'features:write',
  'tenants:specialties',
  'registry:read',
  'registry:write',
  'leads:read',
  'leads:write',
  'leads:erase',
  'leads:export',
  'demand:read',
  'announcements:write',
  'support:read_only',
  'support:full',
  'staff:factor_reset',
  // C2-16 (spec §6 rule 31): a factor shared by several clinics is reset by the platform owner only.
  'identities:factor_reset',
  'settings:write',
  // 032 (contracts/platform-api.md)
  'billing:read',
  'billing:write',
  'billing:refund',
  'revenue:read',
  // 034 (MVP v1.30 §25 L2, L5, L17): a whole-clinic export for the Owner, deletion scheduling, disabling a custom domain.
  'tenants:data_export',
  'tenants:delete',
  'tenants:domains',
] as const;

export type PlatformPermission = (typeof PLATFORM_PERMISSION_KEYS)[number];

export const PLATFORM_PERMISSION_MATRIX: Record<PlatformRole, readonly PlatformPermission[]> = {
  platform_owner: [...PLATFORM_PERMISSION_KEYS],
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

export const platformCan = (role: PlatformRole, permission: PlatformPermission): boolean =>
  PLATFORM_PERMISSION_MATRIX[role].includes(permission);

/** `audit:read` is narrower for support: tenant entries and their own (MVP §25). */
export const PLATFORM_AUDIT_READ_ALL: readonly PlatformRole[] = ['platform_owner'];
