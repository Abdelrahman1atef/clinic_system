import { Router } from 'express';
import { requireAllowedAddress } from './middleware/allowed-address.middleware';
import platformAuthRoutes from './modules/platform-auth/platform-auth.routes';
import platformAdminRoutes from './modules/platform-admin/platform-admin.routes';
import platformAuditRoutes from './modules/platform-audit/platform-audit.routes';
import planRoutes from './modules/plan/plan.routes';
import limitRoutes from './modules/limit/limit.routes';
import featureFlagRoutes from './modules/feature-flag/feature-flag.routes';
import specialtyRoutes from './modules/specialty/specialty.routes';
import leadRoutes from './modules/lead/lead.routes';
import announcementRoutes from './modules/announcement/announcement.routes';
import platformTenantRoutes from './modules/platform-tenant/platform-tenant.routes';
import platformBillingRoutes from './modules/platform-billing/platform-billing.routes';
import { platformChannelRoutes } from './modules/channel/channel.routes';
import platformSupportRoutes from './modules/platform-support/platform-support.routes';
import supportSessionRoutes from './modules/support-session/support-session.routes';
import platformSettingsRoutes from './modules/platform-settings/platform-settings.routes';
import platformInstallationRoutes from './modules/platform-installation/platform-installation.routes';
import platformHealthRoutes from './modules/platform-health/platform-health.routes';
import platformLifecycleRoutes from './modules/platform-lifecycle/platform-lifecycle.routes';
import { platformAudit } from './middleware/platform-audit.middleware';
import { scopeToTenant } from './middleware/platform-tenant-scope.middleware';

/**
 * 027 (MVP v1.22 §25, constitution 1.3.0/1.3.1): the platform realm's router, mounted at `/api/v1/platform` before the
 * clinic routers. The allowed-address gate covers every route (a refused address gets a plain 404); each route then
 * runs its own chain — sign-in routes: per-address limit -> validator -> controller; the rest: platform token ->
 * platform permission -> (step-up) -> validators -> controller. Later features add their routers here.
 */
const platform = Router({ caseSensitive: true });

platform.use(requireAllowedAddress);
platform.use(platformAudit);
// One layer: the clinic's context for the request, then (034 L10 / todo-later 666) no change reaches a deleted clinic from the console either.
platform.use('/tenants/:id', scopeToTenant);
platform.use('/auth', platformAuthRoutes);
platform.use('/admins', platformAdminRoutes);
platform.use('/audit-logs', platformAuditRoutes);
platform.use('/', platformChannelRoutes);
platform.use('/', platformSupportRoutes);
platform.use('/', supportSessionRoutes);
platform.use('/', platformHealthRoutes);
platform.use('/', platformSettingsRoutes);
// 079 (WP-04 T031-03): which installation hosts which clinic.
platform.use('/', platformInstallationRoutes);
platform.use('/', planRoutes);
platform.use('/', limitRoutes);
platform.use('/', featureFlagRoutes);
platform.use('/', specialtyRoutes);
platform.use('/', leadRoutes);
platform.use('/', announcementRoutes);
// 032 (MVP v1.27 §25 part 3): subscriptions, platform invoices and payments, revenue.
platform.use('/', platformBillingRoutes);
// 034 (MVP v1.30 §25 part 4): a clinic's data lifecycle (export, deletion, domains) and the restore drills.
platform.use('/', platformLifecycleRoutes);
platform.use('/', platformTenantRoutes);

export default platform;
