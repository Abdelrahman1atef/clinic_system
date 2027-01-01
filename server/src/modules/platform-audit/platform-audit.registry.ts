/**
 * 027 (MVP v1.22 §17 rule 8, FR-037): what each platform route is recorded as. The key is `METHOD /pattern` relative to
 * `/api/v1/platform`. `fields` is an ALLOW-LIST of request-body fields kept in the entry's `changes` (so a secret, a
 * password, a code or a credential can never reach the log by accident — anything not listed is dropped); `targetParam`
 * names the path parameter holding the target's id; `organizationParam` the one holding the organisation's id.
 * `skip` marks pure session plumbing that is not an operator action (silent refresh, the account read).
 */
export interface PlatformAuditRule {
  action: string;
  targetType?: string;
  targetParam?: string;
  organizationParam?: string;
  fields?: readonly string[];
  skip?: boolean;
  /**
   * T090-02 (ADMIN-05): the route is still mounted but no request can reach its handler any more, and this is why. It is not
   * `skip` - a skip is a live route nobody is audited for - and it is not deletion either: the route stays where it is until
   * the console that called it is gone, and a reader of this file can tell a live entry from a dead one.
   */
  unreachable?: string;
}

export const PLATFORM_AUDIT_REGISTRY: Record<string, PlatformAuditRule> = {
  // Sign-in and the administrator's own account.
  'POST /auth/login': { action: 'auth.login', targetType: 'platform_admin' },
  // T090-02: the three factor routes are mounted (`platform-auth.routes.ts:37-39`) and dead. `SECOND_FACTOR` is a constant `false`
  // (`platform-auth.constants.ts:31`), so `login` always takes the branch that answers with the session itself and never mints a
  // challenge token (`platform-auth.service.ts:187-206`); `saveChallenge` has no other caller. A factor request needs that token, so
  // none can be served. They keep their actions rather than being skipped: if a reversal sets the constant, the routes become live
  // with the audit they always had, and until then this file says so instead of implying an operator can reach them.
  'POST /auth/factor/setup': { action: 'auth.factor_setup', targetType: 'platform_admin', unreachable: 'SECOND_FACTOR is false, so no factor_setup challenge is ever minted (platform-auth.service.ts:187-206)' },
  'POST /auth/factor/confirm': { action: 'auth.factor_confirm', targetType: 'platform_admin', unreachable: 'SECOND_FACTOR is false, so no code challenge is ever minted (platform-auth.service.ts:187-206)' },
  'POST /auth/factor/verify': { action: 'auth.factor_verify', targetType: 'platform_admin', unreachable: 'SECOND_FACTOR is false, so no code challenge is ever minted (platform-auth.service.ts:187-206)' },
  'POST /auth/accept-invite': { action: 'auth.accept_invite', targetType: 'platform_admin' },
  'POST /auth/logout': { action: 'auth.logout', targetType: 'platform_admin' },
  'POST /auth/step-up': { action: 'auth.step_up', targetType: 'platform_admin' },
  'POST /auth/change-password': { action: 'auth.change_password', targetType: 'platform_admin' },
  'POST /auth/recovery-codes': { action: 'auth.recovery_codes', targetType: 'platform_admin' },
  'GET /auth/passkeys': { action: 'auth.passkey_list', skip: true },
  'POST /auth/passkeys/options': { action: 'auth.passkey_options', targetType: 'platform_admin', skip: true },
  'POST /auth/passkeys': { action: 'auth.passkey_add', targetType: 'platform_admin', fields: ['name'] },
  'DELETE /auth/passkeys/:id': { action: 'auth.passkey_remove', targetType: 'platform_admin', targetParam: 'id' },
  'POST /auth/passkey/options': { action: 'auth.passkey_options', targetType: 'platform_admin', skip: true },
  'POST /auth/passkey/verify': { action: 'auth.passkey_verify', targetType: 'platform_admin' },
  'GET /settings': { action: 'settings.read', skip: true },
  'PUT /settings': { action: 'settings.update', targetType: 'platform_setting', fields: ['passkey_required'] },
  'POST /auth/refresh': { action: 'auth.refresh', skip: true },
  'GET /auth/me': { action: 'auth.me', skip: true },
  'PUT /auth/me/theme': { action: 'auth.theme', targetType: 'platform_admin', fields: ['theme'] },

  // Administrators.
  'GET /admins': { action: 'admin.list', targetType: 'platform_admin' },
  'POST /admins': { action: 'admin.invite', targetType: 'platform_admin', fields: ['name', 'email', 'role'] },
  'PATCH /admins/:id': { action: 'admin.update', targetType: 'platform_admin', targetParam: 'id', fields: ['role', 'status'] },
  'POST /admins/:id/reset-factor': { action: 'admin.reset_factor', targetType: 'platform_admin', targetParam: 'id' },

  // Clinics (read).
  'GET /overview': { action: 'overview.read' },
  'GET /tenants': { action: 'tenant.list', targetType: 'organization' },
  'GET /tenants/:id': { action: 'tenant.read', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'GET /tenants/:id/staff': { action: 'tenant.staff', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'GET /tenants/:id/features': { action: 'tenant.features', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'GET /tenants/:id/branches': { action: 'tenant.branches', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'GET /tenants/:id/usage': { action: 'tenant.usage', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'GET /tenants/:id/status-history': { action: 'tenant.status_history', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'GET /tenants/:id/audit-logs': { action: 'tenant.audit', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },

  'POST /tenants': { action: 'tenant.create', targetType: 'organization' },

  // 028 plans and plan assignment (the reason is recorded from the body).
  'GET /modules': { action: 'plan.modules' },
  'GET /plans': { action: 'plan.list', targetType: 'plan' },
  'POST /plans': { action: 'plan.create', targetType: 'plan', fields: ['code', 'name', 'name_ar', 'price_monthly', 'price_yearly', 'limits', 'module_keys', 'is_public', 'sort_order'] },
  'PATCH /plans/:id': { action: 'plan.update', targetType: 'plan', targetParam: 'id', fields: ['name', 'name_ar', 'price_monthly', 'price_yearly', 'limits', 'module_keys', 'is_public', 'sort_order'] },
  'POST /plans/:id/retire': { action: 'plan.retire', targetType: 'plan', targetParam: 'id' },
  'POST /plans/:id/unretire': { action: 'plan.unretire', targetType: 'plan', targetParam: 'id' },
  'DELETE /plans/:id': { action: 'plan.delete', targetType: 'plan', targetParam: 'id' },
  // 028 limits and overrides (the reason is recorded from the body).
  'GET /tenants/:id/limits': { action: 'tenant.limits', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'PUT /tenants/:id/limits/:limit': { action: 'tenant.limit_override', targetType: 'organization', targetParam: 'id', organizationParam: 'id', fields: ['value', 'ends_at'] },
  'DELETE /tenants/:id/limits/:limit': { action: 'tenant.limit_override_remove', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  // 028 feature flags and clinic switches (the reason is recorded from the body; before / after from the handler).
  'GET /feature-flags': { action: 'flag.list' },
  'PUT /feature-flags/:key': { action: 'flag.update', targetType: 'feature_flag' },
  'PUT /tenants/:id/features/:key': { action: 'tenant.feature_override', targetType: 'organization', targetParam: 'id', organizationParam: 'id', fields: ['enabled', 'ends_at'] },
  'DELETE /tenants/:id/features/:key': { action: 'tenant.feature_override_remove', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  // 028 specialty registry and a clinic's specialties.
  'GET /body-regions': { action: 'registry.region_list' },
  'POST /body-regions': { action: 'registry.region_create', targetType: 'body_region', fields: ['slug', 'name', 'name_ar', 'parent_id', 'anchor_key', 'sort_order'] },
  'PATCH /body-regions/:id': { action: 'registry.region_update', targetType: 'body_region', targetParam: 'id', fields: ['name', 'name_ar', 'parent_id', 'anchor_key', 'sort_order'] },
  'GET /specialties': { action: 'registry.specialty_list' },
  'POST /specialties': { action: 'registry.specialty_create', targetType: 'specialty', fields: ['slug', 'name', 'name_ar', 'parent_id', 'module_keys', 'is_featured', 'sort_order'] },
  'GET /specialties/:id/status-history': { action: 'registry.specialty_history', targetType: 'specialty', targetParam: 'id' },
  'PATCH /specialties/:id': { action: 'registry.specialty_update', targetType: 'specialty', targetParam: 'id', fields: ['name', 'name_ar', 'parent_id', 'module_keys', 'is_featured', 'sort_order', 'fit_rating', 'market_rating', 'risk_rating'] },
  'POST /specialties/:id/status': { action: 'registry.specialty_status', targetType: 'specialty', targetParam: 'id' },
  'PUT /tenants/:id/specialties': { action: 'tenant.specialties', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  // 028 leads (personal fields are never copied into the log - only the field names and ids).
  'GET /leads': { action: 'lead.list' },
  'GET /leads/match': { action: 'lead.match', skip: true },
  'GET /leads/due-for-anonymisation': { action: 'lead.due_list' },
  'POST /leads': { action: 'lead.create', targetType: 'lead' },
  'GET /leads/:id': { action: 'lead.view', targetType: 'lead', targetParam: 'id' },
  'PATCH /leads/:id': { action: 'lead.update', targetType: 'lead', targetParam: 'id' },
  'POST /leads/:id/events': { action: 'lead.event', targetType: 'lead', targetParam: 'id' },
  'POST /leads/:id/specialty-requests': { action: 'lead.request', targetType: 'lead', targetParam: 'id' },
  'POST /leads/:id/demo-requests': { action: 'lead.demo', targetType: 'lead', targetParam: 'id' },
  'PATCH /demo-requests/:id': { action: 'lead.demo_update', targetType: 'demo_request', targetParam: 'id', fields: ['status'] },
  'POST /leads/:id/merge': { action: 'lead.merge', targetType: 'lead', targetParam: 'id' },
  'POST /leads/:id/erase': { action: 'lead.erase', targetType: 'lead', targetParam: 'id' },
  'POST /specialties/:id/notify-requesters': { action: 'registry.specialty_notify', targetType: 'specialty', targetParam: 'id' },
  'GET /specialty-demand': { action: 'lead.demand_view', skip: true },
  'GET /funnel': { action: 'lead.funnel_view', skip: true },
  'POST /specialty-requests/:id/map': { action: 'lead.request_map', targetType: 'specialty_request', targetParam: 'id', fields: ['specialty_id'] },
  'GET /announcements': { action: 'announcement.list', skip: true },
  'POST /announcements': { action: 'announcement.create', targetType: 'announcement' },
  'PATCH /announcements/:id': { action: 'announcement.update', targetType: 'announcement', targetParam: 'id' },
  'POST /announcements/:id/end': { action: 'announcement.end', targetType: 'announcement', targetParam: 'id' },
  'GET /overrides/ending': { action: 'tenant.overrides_ending' },
  'POST /tenants/:id/extend-trial': { action: 'tenant.extend_trial', targetType: 'organization', targetParam: 'id', organizationParam: 'id', fields: ['days', 'ends_at'] },
  'POST /tenants/:id/activate': { action: 'tenant.activate', targetType: 'organization', targetParam: 'id', organizationParam: 'id', fields: ['plan_id'] },
  'PUT /tenants/:id/plan': { action: 'tenant.plan', targetType: 'organization', targetParam: 'id', organizationParam: 'id', fields: ['plan_id'] },

  // Clinics (lifecycle) — the reason is recorded from the request body by the middleware.
  'POST /tenants/:id/suspend': { action: 'tenant.suspend', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'POST /tenants/:id/reactivate': { action: 'tenant.reactivate', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'POST /tenants/:id/cancel': { action: 'tenant.cancel', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },

  // Channels — credentials never reach the audit entry (the middleware records only what the controller names).
  'GET /tenants/:id/channels': { action: 'channel.list', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'PUT /tenants/:id/channels/:channel': { action: 'channel.save', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  // 044 (audit MSG-01): reading a number's webhook address (its verify token) is recorded.
  'GET /tenants/:id/channels/:channel/webhook': { action: 'channel.webhook_read', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'POST /tenants/:id/channels/:channel/verify': { action: 'channel.verify', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'POST /tenants/:id/channels/:channel/disable': { action: 'channel.disable', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'POST /tenants/:id/channels/:channel/platform-default': { action: 'channel.platform_default', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },

  // Support: the reason is recorded from the body; the clinic audit log gets its own entry naming the administrator.
  'GET /staff': { action: 'support.search', targetType: 'user' },
  'POST /staff/:userId/reset-link': { action: 'support.reset_link', targetType: 'user', targetParam: 'userId' },
  'POST /staff/:userId/unlock': { action: 'support.unlock', targetType: 'user', targetParam: 'userId' },
  'POST /tenants/:id/users/:userId/factor-reset': { action: 'staff.factor_reset', targetType: 'user', targetParam: 'userId', organizationParam: 'id' },
  // 035 (§6 rule 31): a person's factor shared by several clinics — each clinic's own log records it too.
  'POST /identities/:id/factor/reset': { action: 'identity.factor_reset', targetType: 'identity', targetParam: 'id' },
  'POST /staff/:userId/revoke-sessions': { action: 'support.revoke_sessions', targetType: 'user', targetParam: 'userId' },

  // 028 support sessions: the service names the exact event (start or request) and records the session's own lifecycle.
  'GET /support-sessions': { action: 'support_session.list' },
  'POST /tenants/:id/support-sessions': { action: 'support_session.start', targetType: 'support_session', organizationParam: 'id' },
  'POST /support-sessions/:id/open': { action: 'support_session.open', targetType: 'support_session', targetParam: 'id' },
  'POST /support-sessions/:id/end': { action: 'support_session.end', targetType: 'support_session', targetParam: 'id' },

  // 079 (WP-04 T031-03): which installation hosts which clinic. The identifier is an installation's name, not a credential, and it is recorded
  // because a later transfer has to name the installation it supersedes.
  'POST /installations': { action: 'installation.register', targetType: 'organization', organizationParam: 'organization_id', fields: ['identifier', 'organization_id'] },
  'GET /installations/:id': { action: 'installation.read', targetType: 'installation', targetParam: 'id' },
  'DELETE /installations/:id': { action: 'installation.unregister', targetType: 'installation', targetParam: 'id' },

  // Health and queues.
  'GET /health': { action: 'health.read' },
  'POST /queues/:name/retry-failed': { action: 'queue.retry_failed', targetType: 'queue', targetParam: 'name' },
  // 029 (FR-027): the on-demand production log drill.
  'POST /health/log-drill': { action: 'health.log_drill' },

  // The audit log itself.
  'GET /audit-logs': { action: 'audit.list', targetType: 'platform_audit_log' },

  // 032 billing (rule B19): the reason comes from the body; the controller names the clinic and the safe fields.
  'GET /subscriptions': { action: 'billing.subscription_list' },
  'GET /subscriptions/:id': { action: 'billing.subscription_view', targetType: 'subscription', targetParam: 'id' },
  'POST /subscriptions/:id/change-plan': { action: 'billing.change_plan', targetType: 'subscription', targetParam: 'id' },
  'POST /subscriptions/:id/retry': { action: 'billing.retry', targetType: 'subscription', targetParam: 'id' },
  'PUT /tenants/:id/subscription': { action: 'billing.bank_transfer', targetType: 'subscription', organizationParam: 'id' },
  'GET /platform-invoices': { action: 'billing.invoice_list' },
  'GET /platform-invoices/:id': { action: 'billing.invoice_view', targetType: 'platform_invoice', targetParam: 'id' },
  'POST /platform-invoices/:id/mark-paid': { action: 'billing.mark_paid', targetType: 'platform_invoice', targetParam: 'id' },
  'POST /platform-invoices/:id/void': { action: 'billing.void', targetType: 'platform_invoice', targetParam: 'id' },
  'POST /platform-invoices/:id/resend': { action: 'billing.resend', targetType: 'platform_invoice', targetParam: 'id' },
  'POST /platform-invoices/:id/einvoice-retry': { action: 'billing.einvoice_retry', targetType: 'platform_invoice', targetParam: 'id' },
  // 079 WP-24 T141-01: the assisted sale records who sold it and to whom; the line refund names the line and the reason.
  'GET /tenants/:id/store': { action: 'billing.store_read', targetType: 'organization', targetParam: 'id', skip: true },
  'POST /tenants/:id/store/sales': { action: 'billing.store_sale', targetType: 'organization', targetParam: 'id', fields: ['support_session_id', 'accepted_by', 'proof', 'reason', 'lines'] },
  'POST /platform-invoice-lines/:id/refund': { action: 'billing.line_refund', targetType: 'platform_invoice_line', targetParam: 'id', fields: ['reason'] },
  'POST /platform-payments/:id/refund': { action: 'billing.refund', targetType: 'platform_payment', targetParam: 'id' },
  'GET /revenue': { action: 'billing.revenue_view' },
  'GET /revenue/export': { action: 'billing.revenue_export' },

  // 034 (MVP v1.30 §25 L20): a clinic's data lifecycle — the reason comes from the body (allow-listed), never content.
  'GET /tenants/:id/data': { action: 'lifecycle.data_view', targetType: 'organization', targetParam: 'id', organizationParam: 'id' },
  'POST /tenants/:id/exports': { action: 'lifecycle.export_request', targetType: 'tenant_export', organizationParam: 'id' },
  'POST /tenants/:id/deletion': { action: 'lifecycle.deletion_schedule', targetType: 'tenant_deletion', organizationParam: 'id', fields: ['scheduled_for', 'reason'] },
  'DELETE /tenants/:id/deletion': { action: 'lifecycle.deletion_cancel', targetType: 'tenant_deletion', organizationParam: 'id', fields: ['reason'] },
  'POST /tenants/:id/domains/:domainId/disable': { action: 'lifecycle.domain_disable', targetType: 'tenant_domain', targetParam: 'domainId', organizationParam: 'id', fields: ['reason'] },
  'GET /restore-drills': { action: 'lifecycle.restore_drill_list' },
  'POST /restore-drills': { action: 'lifecycle.restore_drill_record', targetType: 'restore_drill', fields: ['performed_on', 'duration_minutes', 'result'] },
};

export const ruleFor = (method: string, pattern: string): PlatformAuditRule | undefined => PLATFORM_AUDIT_REGISTRY[`${method.toUpperCase()} ${pattern}`];

interface CompiledRule {
  method: string;
  regex: RegExp;
  names: string[];
  rule: PlatformAuditRule;
}

/** Patterns compiled once: `:id` becomes a capture group, so a request is matched by its URL alone. */
const COMPILED: CompiledRule[] = Object.entries(PLATFORM_AUDIT_REGISTRY).map(([key, rule]) => {
  const [method, pattern] = key.split(' ');
  const names: string[] = [];
  const source = pattern.replace(/:(\w+)/g, (_, name: string) => {
    names.push(name);
    return '([^/]+)';
  });
  return { method, regex: new RegExp(`^${source}$`), names, rule };
});

export interface RuleMatch {
  rule: PlatformAuditRule;
  params: Record<string, string>;
}

/**
 * The rule for a request, found from its method and path (relative to `/api/v1/platform`, no query). Matching on the URL —
 * not on Express's `req.route` / `req.baseUrl`, which are reset when an error leaves a router — means a refusal or an
 * error is recorded exactly like a success.
 */
/** Audit 2026-10-19 (AUD-21): a malformed escape (`%E0%A4%A`) is kept as written — `decodeURIComponent` would throw. */
const decodeSegment = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

export const matchRule = (method: string, path: string): RuleMatch | undefined => {
  const normalised = path.length > 1 ? path.replace(/\/+$/, '') : path;
  for (const compiled of COMPILED) {
    if (compiled.method !== method.toUpperCase()) continue;
    const found = compiled.regex.exec(normalised);
    if (!found) continue;
    return { rule: compiled.rule, params: Object.fromEntries(compiled.names.map((name, i) => [name, decodeSegment(found[i + 1])])) };
  }
  return undefined;
};
