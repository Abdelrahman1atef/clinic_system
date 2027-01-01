import type { PlatformRole } from '@prisma/client';

/**
 * 027: the platform routes and the permission contract as data, shared by the matrix replay
 * (`matrix.test.ts`) and the audit test (`audit.test.ts`). Written out independently of
 * `config/platform-permissions.ts` — a fixture of contracts/platform-matrix.md and contracts/platform-api.md.
 * Every task that adds a platform route adds it to PLATFORM_ROUTES in the same commit.
 */
export const ALL_ROLES: PlatformRole[] = ['platform_owner', 'platform_support', 'platform_finance', 'platform_viewer'];

/** contracts/platform-matrix.md, row by row. */
export const CONTRACT: Record<string, PlatformRole[]> = {
  'overview:read': ALL_ROLES,
  'tenants:read': ALL_ROLES,
  'tenants:export': ['platform_owner', 'platform_support', 'platform_finance'],
  'tenants:create': ['platform_owner', 'platform_support'],
  'tenants:plan': ['platform_owner', 'platform_finance'],
  'tenants:suspend': ['platform_owner', 'platform_support', 'platform_finance'],
  'tenants:cancel': ['platform_owner'],
  'channels:write': ['platform_owner'],
  'channels:verify': ['platform_owner', 'platform_support'],
  'support:act': ['platform_owner', 'platform_support'],
  'health:read': ALL_ROLES,
  /** 029 (FR-027): the production log drill — owner only. */
  'health:drill': ['platform_owner'],
  'queues:retry': ['platform_owner', 'platform_support'],
  'audit:read': ['platform_owner', 'platform_support'],
  'audit:export': ['platform_owner'],
  'admins:manage': ['platform_owner'],
  // 028 (contracts/platform-matrix.md)
  'plans:read': ALL_ROLES,
  'plans:write': ['platform_owner'],
  'tenants:limits': ['platform_owner', 'platform_finance'],
  'tenants:activate': ['platform_owner', 'platform_finance'],
  'tenants:trial': ['platform_owner', 'platform_support', 'platform_finance'],
  'features:write': ['platform_owner'],
  'tenants:specialties': ['platform_owner', 'platform_support'],
  'registry:read': ALL_ROLES,
  'registry:write': ['platform_owner'],
  'leads:read': ALL_ROLES,
  'leads:write': ['platform_owner', 'platform_support'],
  'leads:erase': ['platform_owner'],
  'leads:export': ['platform_owner'],
  'demand:read': ALL_ROLES,
  'announcements:write': ['platform_owner', 'platform_support'],
  'support:read_only': ['platform_owner', 'platform_support'],
  'support:full': ['platform_owner'],
  'staff:factor_reset': ['platform_owner', 'platform_support'],
  'identities:factor_reset': ['platform_owner'],
  'settings:write': ['platform_owner'],
  // 032 (contracts/platform-api.md)
  'billing:read': ALL_ROLES,
  'billing:write': ['platform_owner', 'platform_finance'],
  'billing:refund': ['platform_owner', 'platform_finance'],
  'revenue:read': ['platform_owner', 'platform_finance'],
  // 034 (contracts/api.md *Platform API*): owner only.
  'tenants:data_export': ['platform_owner'],
  'tenants:delete': ['platform_owner'],
  'tenants:domains': ['platform_owner'],
};

export interface PlatformRoute {
  method: 'get' | 'post' | 'patch' | 'put' | 'delete';
  /** Path under /api/v1/platform; `:id` is replaced by an unknown UUID. */
  path: string;
  /** The permission key, or null for the signed-in administrator's own account (every role). */
  key: keyof typeof CONTRACT | null;
  stepUp?: boolean;
  body?: object;
  /** Statuses that prove the route was reached (default: anything but 401/403) — the step-up route answers 401 to a wrong code. */
  reached?: number[];
}

export const UNKNOWN = '00000000-0000-4000-8000-0000000000aa';

/** Every route of the platform realm that needs a platform token (the sign-in routes have no role to check). */
export const PLATFORM_ROUTES: PlatformRoute[] = [
  { method: 'get', path: '/auth/me', key: null },
  { method: 'put', path: '/auth/me/theme', key: null, body: { theme: 'dark' } },
  // #694: the window is opened by the password, re-entered, so the wrong credential here is a password. The route still answers 401 to it, which is what
  // proves it was reached rather than refused by the guard.
  { method: 'post', path: '/auth/step-up', key: null, body: { password: 'Wrong-Password1' }, reached: [401] },
  { method: 'post', path: '/auth/change-password', key: null, stepUp: true, body: {} },
  { method: 'post', path: '/auth/recovery-codes', key: null, stepUp: true },
  { method: 'get', path: '/auth/passkeys', key: null },
  { method: 'post', path: '/auth/passkeys/options', key: null, stepUp: true },
  { method: 'post', path: '/auth/passkeys', key: null, stepUp: true, body: { name: 'probe', response: {} } },
  { method: 'delete', path: `/auth/passkeys/${UNKNOWN}`, key: null, stepUp: true },
  { method: 'post', path: '/auth/passkey/options', key: null },
  { method: 'post', path: '/auth/passkey/verify', key: null, body: { response: {} } },
  { method: 'get', path: '/settings', key: 'settings:write' },
  { method: 'put', path: '/settings', key: 'settings:write', stepUp: true, body: { passkey_required: false } },
  { method: 'get', path: '/admins', key: 'admins:manage' },
  { method: 'post', path: '/admins', key: 'admins:manage', stepUp: true, body: {} },
  { method: 'patch', path: `/admins/${UNKNOWN}`, key: 'admins:manage', stepUp: true, body: { role: 'platform_viewer' } },
  { method: 'post', path: `/admins/${UNKNOWN}/reset-factor`, key: 'admins:manage', stepUp: true },
  { method: 'get', path: '/overview', key: 'overview:read' },
  { method: 'get', path: '/tenants', key: 'tenants:read' },
  { method: 'get', path: '/tenants?format=csv', key: 'tenants:export' },
  { method: 'get', path: `/tenants/${UNKNOWN}`, key: 'tenants:read' },
  { method: 'get', path: `/tenants/${UNKNOWN}/staff`, key: 'tenants:read' },
  { method: 'get', path: `/tenants/${UNKNOWN}/branches`, key: 'tenants:read' },
  { method: 'get', path: `/tenants/${UNKNOWN}/features`, key: 'tenants:read' },
  { method: 'get', path: `/tenants/${UNKNOWN}/usage`, key: 'tenants:read' },
  { method: 'get', path: `/tenants/${UNKNOWN}/status-history`, key: 'tenants:read' },
  { method: 'get', path: `/tenants/${UNKNOWN}/audit-logs`, key: 'audit:read' },
  { method: 'post', path: '/tenants', key: 'tenants:create', stepUp: true, body: { organization: {} } },
  { method: 'post', path: `/tenants/${UNKNOWN}/suspend`, key: 'tenants:suspend', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'post', path: `/tenants/${UNKNOWN}/reactivate`, key: 'tenants:suspend', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'post', path: `/tenants/${UNKNOWN}/cancel`, key: 'tenants:cancel', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'get', path: `/tenants/${UNKNOWN}/channels`, key: 'tenants:read' },
  { method: 'put', path: `/tenants/${UNKNOWN}/channels/whatsapp`, key: 'channels:write', stepUp: true, body: { provider: 'meta', credentials: { access_token: 'probe-token', app_secret: 'probe-secret' }, whatsapp_phone_number_id: '1' } },
  { method: 'get', path: `/tenants/${UNKNOWN}/channels/whatsapp/webhook`, key: 'channels:write', stepUp: true },
  { method: 'post', path: `/tenants/${UNKNOWN}/channels/whatsapp/verify`, key: 'channels:verify' },
  { method: 'post', path: `/tenants/${UNKNOWN}/channels/whatsapp/disable`, key: 'channels:write', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'post', path: `/tenants/${UNKNOWN}/channels/whatsapp/platform-default`, key: 'channels:write', stepUp: true, body: { enabled: true, reason: 'matrix probe' } },
  { method: 'get', path: '/modules', key: 'plans:read' },
  { method: 'get', path: '/plans', key: 'plans:read' },
  { method: 'post', path: '/plans', key: 'plans:write', stepUp: true, body: {} },
  { method: 'patch', path: `/plans/${UNKNOWN}`, key: 'plans:write', stepUp: true, body: { updated_at: '2026-01-01T00:00:00.000Z' } },
  { method: 'post', path: `/plans/${UNKNOWN}/retire`, key: 'plans:write', stepUp: true },
  { method: 'post', path: `/plans/${UNKNOWN}/unretire`, key: 'plans:write', stepUp: true },
  { method: 'delete', path: `/plans/${UNKNOWN}`, key: 'plans:write', stepUp: true },
  { method: 'get', path: '/body-regions', key: 'registry:read' },
  { method: 'post', path: '/body-regions', key: 'registry:write', body: {} },
  { method: 'patch', path: `/body-regions/${UNKNOWN}`, key: 'registry:write', body: {} },
  { method: 'get', path: '/specialties', key: 'registry:read' },
  { method: 'post', path: '/specialties', key: 'registry:write', body: {} },
  { method: 'get', path: `/specialties/${UNKNOWN}/status-history`, key: 'registry:read' },
  { method: 'patch', path: `/specialties/${UNKNOWN}`, key: 'registry:write', body: {} },
  { method: 'post', path: `/specialties/${UNKNOWN}/status`, key: 'registry:write', body: { status: 'planned', note: 'matrix probe' } },
  { method: 'put', path: `/tenants/${UNKNOWN}/specialties`, key: 'tenants:specialties', body: { specialties: [{ specialty_id: UNKNOWN, is_primary: true }] } },
  { method: 'get', path: '/leads', key: 'leads:read' },
  { method: 'get', path: '/leads/match?email=nobody%40example.test', key: 'leads:write' },
  { method: 'get', path: '/leads/due-for-anonymisation', key: 'leads:read' },
  { method: 'post', path: '/leads', key: 'leads:write', body: {} },
  { method: 'get', path: `/leads/${UNKNOWN}`, key: 'leads:read' },
  { method: 'patch', path: `/leads/${UNKNOWN}`, key: 'leads:write', body: {} },
  { method: 'post', path: `/leads/${UNKNOWN}/events`, key: 'leads:write', body: { kind: 'note', text: 'matrix probe' } },
  { method: 'post', path: `/leads/${UNKNOWN}/specialty-requests`, key: 'leads:write', body: { free_text: 'matrix probe' } },
  { method: 'post', path: `/leads/${UNKNOWN}/demo-requests`, key: 'leads:write', body: { channel: 'call' } },
  { method: 'patch', path: `/demo-requests/${UNKNOWN}`, key: 'leads:write', body: { status: 'cancelled' } },
  { method: 'post', path: `/leads/${UNKNOWN}/merge`, key: 'leads:write', body: { other_id: UNKNOWN } },
  { method: 'post', path: `/leads/${UNKNOWN}/erase`, key: 'leads:erase', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'post', path: `/specialties/${UNKNOWN}/notify-requesters`, key: 'registry:write' },
  { method: 'get', path: '/specialty-demand', key: 'demand:read' },
  { method: 'get', path: '/funnel', key: 'demand:read' },
  { method: 'post', path: `/specialty-requests/${UNKNOWN}/map`, key: 'leads:write', body: { specialty_id: UNKNOWN } },
  { method: 'get', path: '/announcements', key: 'announcements:write' },
  { method: 'post', path: '/announcements', key: 'announcements:write', body: {} },
  { method: 'patch', path: `/announcements/${UNKNOWN}`, key: 'announcements:write', body: {} },
  { method: 'post', path: `/announcements/${UNKNOWN}/end`, key: 'announcements:write' },
  { method: 'get', path: '/feature-flags', key: 'plans:read' },
  { method: 'put', path: '/feature-flags/dental.perio.3d', key: 'features:write', stepUp: true, body: { default_enabled: true, reason: 'matrix probe' } },
  { method: 'put', path: `/tenants/${UNKNOWN}/features/dental.perio.3d`, key: 'features:write', stepUp: true, body: { enabled: true, reason: 'matrix probe', ends_at: '2099-01-01T00:00:00.000Z' } },
  { method: 'delete', path: `/tenants/${UNKNOWN}/features/dental.perio.3d`, key: 'features:write', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'get', path: `/tenants/${UNKNOWN}/limits`, key: 'tenants:read' },
  { method: 'put', path: `/tenants/${UNKNOWN}/limits/users`, key: 'tenants:limits', stepUp: true, body: { value: 5, reason: 'matrix probe', ends_at: '2099-01-01T00:00:00.000Z' } },
  { method: 'delete', path: `/tenants/${UNKNOWN}/limits/users`, key: 'tenants:limits', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'get', path: '/overrides/ending?days=14', key: 'tenants:read' },
  { method: 'post', path: `/tenants/${UNKNOWN}/extend-trial`, key: 'tenants:trial', body: { days: 7, reason: 'matrix probe' } },
  { method: 'post', path: `/tenants/${UNKNOWN}/activate`, key: 'tenants:activate', stepUp: true, body: { plan_id: UNKNOWN, reason: 'matrix probe' } },
  { method: 'put', path: `/tenants/${UNKNOWN}/plan`, key: 'tenants:plan', stepUp: true, body: { plan_id: UNKNOWN, reason: 'matrix probe' } },
  { method: 'get', path: '/staff?q=abc', key: 'support:act' },
  { method: 'post', path: `/staff/${UNKNOWN}/reset-link`, key: 'support:act', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'post', path: `/staff/${UNKNOWN}/unlock`, key: 'support:act', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'post', path: `/staff/${UNKNOWN}/revoke-sessions`, key: 'support:act', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'post', path: `/tenants/${UNKNOWN}/users/${UNKNOWN}/factor-reset`, key: 'staff:factor_reset', stepUp: true, body: { reason: 'matrix probe' } },
  // 035 (§6 rule 31): a person's shared second factor.
  { method: 'post', path: `/identities/${UNKNOWN}/factor/reset`, key: 'identities:factor_reset', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'get', path: '/support-sessions', key: 'support:read_only' },
  { method: 'post', path: `/tenants/${UNKNOWN}/support-sessions`, key: 'support:read_only', stepUp: true, body: { user_id: UNKNOWN, mode: 'read_only', ticket_reference: 'T-1', reason: 'matrix probe reason', minutes: 10 } },
  { method: 'post', path: `/support-sessions/${UNKNOWN}/open`, key: 'support:read_only' },
  { method: 'post', path: `/support-sessions/${UNKNOWN}/end`, key: 'support:read_only' },
  { method: 'get', path: '/health', key: 'health:read' },
  { method: 'post', path: '/health/log-drill', key: 'health:drill', stepUp: true },
  { method: 'post', path: '/queues/messages/retry-failed', key: 'queues:retry' },
  { method: 'get', path: '/audit-logs', key: 'audit:read' },
  { method: 'get', path: '/audit-logs?format=csv', key: 'audit:export', stepUp: true },
  // 032 billing
  { method: 'get', path: '/subscriptions', key: 'billing:read' },
  { method: 'get', path: `/subscriptions/${UNKNOWN}`, key: 'billing:read' },
  { method: 'post', path: `/subscriptions/${UNKNOWN}/change-plan`, key: 'billing:write', body: { plan_id: UNKNOWN, cycle: 'monthly', effective: 'renewal', reason: 'matrix probe' } },
  { method: 'post', path: `/subscriptions/${UNKNOWN}/retry`, key: 'billing:write', body: { reason: 'matrix probe' } },
  { method: 'put', path: `/tenants/${UNKNOWN}/subscription`, key: 'billing:write', body: { plan_id: UNKNOWN, cycle: 'yearly', method: 'bank_transfer', reason: 'matrix probe' } },
  // 079 WP-24 T140-01/T141-01: the store read and the assisted sale. The sale answers 403 for every role because the probe names no live support session -
  // that is the route being reached and refusing, which is what this matrix proves.
  { method: 'get', path: `/tenants/${UNKNOWN}/store`, key: 'billing:read' },
  { method: 'post', path: `/tenants/${UNKNOWN}/store/sales`, key: 'billing:write', reached: [403], body: { support_session_id: UNKNOWN, accepted_by: 'Matrix probe', proof: 'TRX-1', reason: 'matrix probe', lines: [{ module_key: 'core.reports', amount: '10.00' }] } },
  { method: 'post', path: `/platform-invoice-lines/${UNKNOWN}/refund`, key: 'billing:refund', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'get', path: '/platform-invoices', key: 'billing:read' },
  { method: 'get', path: `/platform-invoices/${UNKNOWN}`, key: 'billing:read' },
  { method: 'post', path: `/platform-invoices/${UNKNOWN}/mark-paid`, key: 'billing:write', body: { reference: 'TRX-1', reason: 'matrix probe' } },
  { method: 'post', path: `/platform-invoices/${UNKNOWN}/void`, key: 'billing:write', body: { reason: 'matrix probe' } },
  { method: 'post', path: `/platform-invoices/${UNKNOWN}/resend`, key: 'billing:write', body: { reason: 'matrix probe' } },
  { method: 'post', path: `/platform-invoices/${UNKNOWN}/einvoice-retry`, key: 'billing:write', body: { reason: 'matrix probe' } },
  { method: 'post', path: `/platform-payments/${UNKNOWN}/refund`, key: 'billing:refund', stepUp: true, body: { amount: '1.00', reason: 'matrix probe' } },
  { method: 'get', path: '/revenue', key: 'revenue:read' },
  { method: 'get', path: '/revenue/export', key: 'revenue:read' },
  // 034 tenant data lifecycle
  { method: 'get', path: `/tenants/${UNKNOWN}/data`, key: 'tenants:read' },
  { method: 'post', path: `/tenants/${UNKNOWN}/exports`, key: 'tenants:data_export', stepUp: true },
  { method: 'post', path: `/tenants/${UNKNOWN}/deletion`, key: 'tenants:delete', stepUp: true, body: { scheduled_for: '2027-01-20', reason: 'matrix probe' } },
  { method: 'delete', path: `/tenants/${UNKNOWN}/deletion`, key: 'tenants:delete', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'post', path: `/tenants/${UNKNOWN}/domains/${UNKNOWN}/disable`, key: 'tenants:domains', stepUp: true, body: { reason: 'matrix probe' } },
  { method: 'get', path: '/restore-drills', key: 'health:read' },
  { method: 'post', path: '/restore-drills', key: 'health:drill', stepUp: true, body: { performed_on: '2026-10-01', duration_minutes: 30, result: 'passed' } },
  // 079 (WP-04 T031-03): the installation's registration. `tenants:create` may record it, `tenants:read` may read it, and the identifier is a probe
  // value because a registration names an installation the fixture has not minted - the matrix asks who may call it, not whether this one exists.
  { method: 'post', path: '/installations', key: 'tenants:create', body: { identifier: UNKNOWN, organization_id: UNKNOWN } },
  { method: 'get', path: `/installations/${UNKNOWN}`, key: 'tenants:read' },
  { method: 'delete', path: `/installations/${UNKNOWN}`, key: 'tenants:create' },
];


/**
 * 028 (contracts/platform-api.md "Audit actions added"): the action prefixes the platform registry may use for the new
 * routes. A story that adds a platform route adds its PLATFORM_ROUTES row here-above, its registry rule in
 * `platform-audit.registry.ts`, and — only if it introduces a new action family — the prefix below.
 */
export const ACTION_FAMILIES_028 = [
  'plan', 'tenant', 'flag', 'support_session', 'staff', 'auth', 'settings', 'announcement', 'registry', 'lead', 'trial', 'bypass',
  // 032
  'billing',
  // 034
  'lifecycle',
  // 035
  'identity',
  // 079 (WP-04 T031-03)
  'installation',
] as const;
