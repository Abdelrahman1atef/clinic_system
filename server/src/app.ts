import express from 'express';
import { env } from './config/env'; // fail fast on a misconfigured environment (loads .env)
import i18next, { i18nMiddleware } from './config/i18n';
import { auditLog } from './middleware/audit.middleware';
import { accessLog } from './middleware/access-log.middleware';
import { freezeRecoveredInstallation } from './middleware/recovery.middleware';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { requestContext } from './middleware/request-context.middleware';
import { rateLimit } from './middleware/rate-limit.middleware';
import { securityHeaders, corsPolicy, allowedOrigins } from './middleware/security.middleware';
import { clientIp } from './shared/request-meta';
import { successResponse, errorResponse } from './utils/response';
import { profileRouteGuard } from './shared/profile-routes';
import { checkReadiness } from './shared/health';
import { readStateNow, readinessVerdict } from './shared/installation-state/installation-state.repository';
import { backupFreshness } from './shared/backup-heartbeat';
import { diagnoseConnectivity } from './shared/connectivity';
import { logEvent } from './shared/log/events';
// 079 (#284): every hooks module in one import, so a process that loads the API's routes registers exactly the set the CLI
// entry points import too (`hooks.ts`), and a hook added there is not silently absent from one of them.
import './hooks';

import authRoutes from './modules/auth/auth.routes';
import { authFactorRoutes, userFactorRoutes } from './modules/mfa/mfa.routes';
import orgRoutes from './modules/organization/organization.routes';
import entitlementRoutes from './modules/entitlement/entitlement.routes';
import branchRoutes from './modules/branch/branch.routes';
import departmentRoutes from './modules/department/department.routes';
import waitingDisplayRoutes from './modules/waiting-display/waiting-display.routes';
import userRoutes from './modules/user/user.routes';
import roleRoutes from './modules/role/role.routes';
import deviceRoutes, { pairingCodeRoutes } from './modules/device/device.routes';
// 079 (licence): this installation's licence - its state, and the import of a renewed file.
import licenceRoutes from './modules/licence/licence.routes';
import patientRoutes from './modules/patient/patient.routes';
import permissionRoutes from './modules/permission/permission.routes';
import auditRoutes from './modules/audit/audit.routes';
import roomRoutes, { branchRoomRoutes } from './modules/room/room.routes';
import clinicalCatalogRoutes from './modules/clinical-catalog/clinical-catalog.routes';
import textSuggestionRoutes from './modules/text-suggestion/text-suggestion.routes';
import workingHoursRoutes, { branchWorkingHoursRoutes } from './modules/working-hours/working-hours.routes';
import holidayRoutes, { branchHolidayRoutes } from './modules/holiday/holiday.routes';
import appointmentRoutes from './modules/appointment/appointment.routes';
import careEpisodeRoutes from './modules/care-episode/care-episode.routes';
import waitlistRoutes from './modules/waitlist/waitlist.routes';
import providerRoutes from './modules/provider/provider.routes';
import encounterRoutes, { appointmentVisitCategoryRoutes, diagnosisRoutes, procedureRoutes } from './modules/encounter/encounter.routes';
import serviceRoutes from './modules/service/service.routes';
import serviceCategoryRoutes from './modules/service-category/service-category.routes';
import invoiceRoutes, {
  invoiceItemRoutes, appointmentInvoiceRoutes, encounterBillingRoutes, encounterBillRoutes, encounterConsultationRoutes, encounterInvoiceRoutes, encounterNoChargeRoutes, patientBillingRoutes,
  planInvoiceRoutes, procedureReturnRoutes, returnRequestRoutes, invoiceDiscountRequestRoutes, invoiceCreditRequestRoutes, invoiceWaiverRequestRoutes,
} from './modules/invoice/invoice.routes';
import paymentRoutes, { invoicePaymentRoutes } from './modules/payment/payment.routes';
import billingRoutes from './modules/billing/billing.routes';
import cashCountRoutes, { cashPositionRoutes } from './modules/cash-count/cash-count.routes';
import cashDisbursementRoutes from './modules/cash-count/cash-disbursement.routes';
import { encounterDetailedReportRoutes, encounterVisitDocumentRoutes, patientVisitDocumentRoutes, visitDocumentRoutes, visitDocumentTemplateRoutes } from './modules/visit-document/visit-document.routes';
import reportRoutes from './modules/report/report.routes';
import additionalCostRoutes, { planAdditionalCostRoutes } from './modules/additional-cost/additional-cost.routes';
import insurerPaymentRoutes, { companyReceivableRoutes } from './modules/insurer-payment/insurer-payment.routes';
import billingSettingsRoutes, { providerFeeRoutes } from './modules/billing-settings/billing-settings.routes';
import accountingRoutes from './modules/accounting/accounting.routes';
import onboardingRoutes from './modules/onboarding/onboarding.routes';
import { patientDentalChartRoutes, dentalChartRoutes, teethRoutes, toothConditionRoutes } from './modules/dental/dental.routes';
import { patientPlanRoutes, planRoutes, phaseRoutes, plannedProcedureRoutes } from './modules/treatment-plan/treatment-plan.routes';
import { documentRoutes, patientDocumentRoutes } from './modules/document/document.routes';
import { patientPerioRoutes, patientPerioHistoryRoutes, perioRoutes } from './modules/perio/perio.routes';
import { appointmentIntakeRoutes, encounterIntakeRoutes } from './modules/intake/intake.routes';
import followUpRoutes from './modules/follow-up/follow-up.routes';
import insuranceCompanyRoutes from './modules/insurance-company/insurance-company.routes';
import clinicalExchangeRoutes, {
  patientClinicalExportRoutes, perioExportRoutes, cohortExportRoutes, patientClinicalImportRoutes, clinicalImportActionRoutes,
} from './modules/clinical-exchange/clinical-exchange.routes';
import { perioExamSurfaceAreaRoutes, researchAnalyticsRoutes } from './modules/research/research.routes';
import { patientMicrobiologyRoutes, microbiologyRoutes } from './modules/microbiology/microbiology.routes';
import { dermBiopsyRoutes, dermConsentRoutes, dermLesionRoutes, patientLesionRoutes, patientPhotoConsentRoutes, patientSkinRoutes, procedureDermRoutes } from './modules/derm/derm.routes';
import drugCatalogRoutes from './modules/drug-catalog/drug-catalog.routes';
import { encounterPrescriptionRoutes, patientPrescriptionRoutes, prescriptionRoutes } from './modules/prescription/prescription.routes';
import prescriptionSetRoutes from './modules/prescription-set/prescription-set.routes';
import messageTemplateRoutes from './modules/message-template/message-template.routes';
import channelRoutes from './modules/channel/channel.routes';
import communicationSettingsRoutes from './modules/communication/communication.routes';
import planUsageRoutes from './modules/plan-usage/plan-usage.routes';
import { clinicSpecialtyRoutes } from './modules/specialty/specialty.routes';
import { clinicAnnouncementRoutes } from './modules/announcement/announcement.routes';
import clinicCatalogRoutes from './modules/catalog/catalog.routes';
import warehouseRoutes from './modules/warehouse/warehouse.routes';
import backupRoutes from './modules/backup/backup.routes';
import backupKeyRoutes from './modules/backup-key/backup-key.routes';
import supportAccessRoutes from './modules/support-access/support-access.routes';
import messageRoutes, { patientMessageRoutes } from './modules/message/message.routes';
import { patientConsentRoutes } from './modules/consent/consent.routes';
import notificationRoutes from './modules/notification/notification.routes';
import staffChatRoutes from './modules/staff-chat/staff-chat.routes';
import segmentRoutes from './modules/segment/segment.routes';
import { campaignRoutes, segmentCampaignRoutes } from './modules/campaign/campaign.routes';
import webhookRoutes, { webhookRawBody } from './modules/webhook/webhook.routes';
import billingWebhookRoutes from './modules/billing-webhook/billing-webhook.routes';
import subscriptionRoutes from './modules/subscription/subscription.routes';
import tenantExportRoutes from './modules/tenant-export/tenant-export.routes';
import tenantDeletionRoutes from './modules/tenant-deletion/tenant-deletion.routes';
import dataRequestRoutes from './modules/data-request/data-request.routes';
import tenantAddressRoutes from './modules/tenant-address/tenant-address.routes';
import clinicEInvoiceRoutes from './modules/clinic-einvoice/clinic-einvoice.routes';
import tenantDomainRoutes from './modules/tenant-domain/tenant-domain.routes';
import internalRouter from './internal.router';
import clientErrorRoutes from './modules/client-error/client-error.routes';
import patientImportRoutes from './modules/patient-import/patient-import.routes';
// 079 WP-18 T108/T109: purchasing - requests, quotes, versioned orders, and the approval that commits one.
import procurementRoutes from './modules/procurement/procurement.routes';
import { mountDevClockRoutes, mountDevRoutes } from './modules/dev/dev.routes';
import platformRouter from './platform.router';
import publicRouter from './public.router';
import { bigintSafe } from './utils/response';

const app = express();

// 026 (R9, FR-013): only the configured number of reverse-proxy hops is trusted for the client address (req.ip);
// 0 (development, test) means direct connections only — an `X-Forwarded-For` header is never trusted by itself.
app.set('trust proxy', env.TRUST_PROXY);
// 079 (#888, #857): a Prisma `BigInt` column is a JavaScript `BigInt`, and `JSON.stringify` refuses one - the route then answers 500 with an empty body. One
// replacer on the app reaches every `res.json`, the envelope and any route that writes its own answer, and keeps the audit middleware's wrapper on `res.json`
// working (it captures the envelope there).
app.set('json replacer', bigintSafe);
// Audit 2026-10-19 (AUD-01): paths match exactly as declared. Express matches case-insensitively by default, while the
// audit planner, the platform audit and the support-session deny list read the path as written — `/api/v1/Patients`
// reached the handler unaudited. Must be set before the first `app.use` (Express builds its router on first use);
// every router is created with `caseSensitive: true` too (tests/architecture/routing.test.ts).
app.set('case sensitive routing', true);

// Global middleware
// 026 (R13): first of all — every response gets a reference, even one that fails before routing.
app.use(requestContext);
// 026 (R11, FR-011): security headers (helmet + Permissions-Policy) on every response, success or error.
app.use(securityHeaders);
// 031 (MVP v1.26 §26 G25, research R6): the public site's API — its own CORS (site + app origins, no credentials),
// parser, limits and bot check — mounted before the app's credentialed CORS policy and the /api/v1 ceiling.
// C3-03: a request that names an origin we do not know costs a Redis miss and a directory query - so those are counted per address
// BEFORE either CORS policy (the known main origins cost nothing and are not counted); a flood of made-up origins is answered 429
// without a lookup. Same ceiling as the general API one.
const originLookupLimit = rateLimit({ bucket: 'origin-lookup', limit: env.RATE_LIMIT_API, windowSeconds: 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: true });
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (!origin || allowedOrigins().includes(origin)) return next();
  return originLookupLimit(req, res, next);
});
// 079 (WP-02 T017-01): a local installation has no operator console, no public site and no provider webhooks. The three
// prefixes are refused by capability, with the reason, rather than mounted and left to fail: a bare 404 sends a clinic
// looking for a bug in its own installation. `shared/profile-routes.ts` holds the table and the outbound decisions.
app.use(
  '/api',
  profileRouteGuard({
    refuse: (res, refusal) =>
      errorResponse(res, 404, 'errors.not_in_this_profile', {
        route: refusal.prefix,
        profile: env.DEPLOYMENT_PROFILE,
        reason: refusal.why,
      }),
  }),
);
// 026 (R12, FR-010): the CORS allowlist — ahead of everything else so even a rejected/erroring request downstream
// never carries a wider Access-Control-Allow-Origin than this. T039-01: moved above the public router as well, so a refusal answered before
// the routers (the recovered-installation freeze) is readable by the browser that made the request instead of surfacing as a CORS error.
app.use(corsPolicy());
// T039-01: i18n moved above the public router too, so that refusal is translated like every other answer. It still sits before body
// parsing, which is what the parse-error case needs.
app.use(i18nMiddleware.handle(i18next));
// T039-01 (079 WP-05, §19.5 steps 11-12): a recovered installation is frozen for writes, everywhere and before every router. Mounted here
// rather than inside `authenticate`, because a public signup or a provider webhook that never reaches an authenticated router is still a
// write into a copy nobody has reconciled yet. It sits after the CORS policy and i18n so the refusal is readable and in the caller's language.
app.use(freezeRecoveredInstallation);
app.use('/api/public', publicRouter);
// 023 (MVP v1.18 §13 rule 22, research R13): the WhatsApp webhook is signed over the exact bytes, so it reads its body raw
// and is mounted before the JSON parser (and the audit middleware — delivery reports are not audited). Public.
// 032 (MVP v1.27 §25 rule B5): the payment gateway's callbacks and the sandbox gateway's page — same reasons, own parsers.
// Audit 2026-10-19 (AUD-23): both sit before the /api/v1 ceiling, so they get their own per-address limit — generous
// (a provider retries a 429) and failing open (a Redis outage must not drop delivery reports or payments).
app.use('/api/v1/webhooks', rateLimit({ bucket: 'webhook', limit: env.RATE_LIMIT_WEBHOOK, windowSeconds: 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: true, messageKey: 'errors.too_many_requests' }));
app.use('/api/v1/webhooks/payments', billingWebhookRoutes);
app.use('/api/v1/webhooks', webhookRawBody, webhookRoutes);
// 026 (R8, D5): the general ceiling for every other API call, per address — fails open (a Redis outage must not
// turn into a total outage for signed-in users; the auth buckets, mounted inside their own router, fail closed).
app.use('/api/v1', rateLimit({ bucket: 'api', limit: env.RATE_LIMIT_API, windowSeconds: 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: true, messageKey: 'errors.too_many_requests' }));
// 026 (R12, FR-045): the patient-import module's own 8 MB JSON parser, ahead of the 1 MB default — its preview
// route sends the whole checked sheet (up to 10 000 rows) as JSON. Parser only (the router is mounted below, with
// every other module, so it still passes through the access log and the audit middleware).
// C3-10: the 8 MB import parser lives inside that router, after authenticate and the permission check - an anonymous request
// never gets more than the ordinary body limit. The ordinary parser skips the import routes so it cannot refuse the larger body first.
const ordinaryJson = express.json({ limit: env.MAX_JSON_BODY });
app.use((req, res, next) => (req.path.startsWith('/api/v1/patient-imports') ? next() : ordinaryJson(req, res, next)));
app.use(express.urlencoded({ extended: true, limit: env.MAX_JSON_BODY }));
app.use(accessLog);
app.use(auditLog);

// Health check (public)
app.get('/health', (_req, res) => {
  // 029 (FR-003): ties a running process to the exact code that wrote its lines.
  return successResponse(res, { status: 'ok', timestamp: new Date().toISOString(), version: env.APP_VERSION });
});

// 026 (FR-017, contracts/endpoints.md *Health*): deep readiness — database, Redis and file storage, each capped
// at 2 s. Mounted outside /api/v1 so it is never behind the general rate limiter, and the audit middleware (which
// only acts on registered resources) never records it. Public: the hosting monitor polls it unauthenticated.
app.get('/health/ready', async (_req, res) => {
  const failing = await checkReadiness();
  // #1098: readiness has to mean "a save will be accepted", so it asks the installation state directly rather than through the 30-second cache. The
  // cache is per process and the CLI that arms or activates a recovery is another process, so this process could hold `live` for half a minute after a
  // restore - and that half minute is exactly the window this route answered `ready` while every write was refused with `errors.recovery_mode`. A
  // recovered installation is not unready in the sense a monitor means: it is still preparing, and saying so is the point.
  const installation = await readStateNow();
  const verdict = readinessVerdict(installation, failing);
  // 079 (WP-02 T019; §6.2): the eight conditions beside the dependencies, each reported as itself. Additive on purpose:
  // every field a monitor already reads keeps its meaning, so a hosted probe sees the same contract it always did. The
  // readiness answer is passed in, so this asks the database once per request and not twice.
  const connectivity = await diagnoseConnectivity(failing);
  // T036-02 (079 WP-05): the backup's freshness is reported beside the dependencies and never as one of them. Readiness answers "can the
  // application serve", and a backup that is behind does not change that answer - it is a fact for a person, not a reason to take the clinic's
  // app away from a dentist mid-patient. `backup.state === 'stale'` is the word to alert on; `failing` is the word that means unready.
  const backup = backupFreshness();
  if (verdict.ready) {
    return successResponse(res, { status: 'ready', backup, installation_state: installation.mode, diagnosed_at: connectivity.diagnosed_at, conditions: connectivity.conditions });
  }
  // 043 (audit 2026-10-25 OPS-01): the readiness check is not in the access log — this line feeds obs-not-ready.
  // The state is reported beside the dependencies and as its own reason, so a person reading the answer knows whether the machine is broken or still
  // finishing a restore, and so a monitor alerting on `failing` sees it without a second endpoint.
  const notReady = verdict.failing;
  logEvent('health.not_ready', { failing: notReady });
  return errorResponse(res, 503, 'errors.not_ready', {
    status: 'not_ready',
    failing: notReady,
    installation_state: installation.mode,
    backup,
    diagnosed_at: connectivity.diagnosed_at,
    conditions: connectivity.conditions,
  });
});

// 034 (§25 L18): the reverse proxy's certificate question — private network only, the public sites block /internal/*.
app.use('/internal', internalRouter);

// 027: the platform realm (operator console API) — its own chain, mounted before the clinic routers.
app.use('/api/v1/platform', platformRouter);

// Module routes
app.use('/api/v1/auth/factor', authFactorRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/organizations', orgRoutes);
app.use('/api/v1/entitlements', entitlementRoutes);
// 079 (licence): mounted in every profile - a hosted installation answers "this installation carries no licence" from here rather than 404.
app.use('/api/v1/licence', licenceRoutes);
app.use('/api/v1/branches/:branchId/rooms', branchRoomRoutes);
app.use('/api/v1/branches/:branchId/working-hours', branchWorkingHoursRoutes);
app.use('/api/v1/branches/:branchId/holidays', branchHolidayRoutes);
// 044 (MVP v1.42 §8 rule 26): the branch's waiting-hall screen links.
app.use('/api/v1/branches/:branchId/displays', waitingDisplayRoutes);
app.use('/api/v1/branches', branchRoutes);
app.use('/api/v1/departments', departmentRoutes);
app.use('/api/v1/rooms', roomRoutes);
app.use('/api/v1/working-hours', workingHoursRoutes);
app.use('/api/v1/holidays', holidayRoutes);
app.use('/api/v1/appointments/:appointmentId/intake', appointmentIntakeRoutes);
// 037 (MVP v1.33 §12 rule 28): the check-in invoice — billing owns it; the appointment module stays unaware of invoices.
app.use('/api/v1/appointments/:appointmentId/invoice', appointmentInvoiceRoutes);
app.use('/api/v1/appointments/visit-category', appointmentVisitCategoryRoutes);
app.use('/api/v1/appointments', appointmentRoutes);
app.use('/api/v1/care-episodes', careEpisodeRoutes);
app.use('/api/v1/waitlist', waitlistRoutes);
app.use('/api/v1/providers', providerRoutes);
app.use('/api/v1/users', userFactorRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/users', providerFeeRoutes);
app.use('/api/v1/roles', roleRoutes);
// 079 WP-04 T132-01: the clinic's machines - pairing codes minted at the host, and the one public join route.
app.use('/api/v1/pairing-codes', pairingCodeRoutes);
app.use('/api/v1/devices', deviceRoutes);
app.use('/api/v1/permissions', permissionRoutes);
app.use('/api/v1/audit-logs', auditRoutes);
app.use('/api/v1/patients/:patientId/dental-chart', patientDentalChartRoutes);
app.use('/api/v1/patients/:patientId/treatment-plans', patientPlanRoutes);
app.use('/api/v1/patients/:patientId/documents', patientDocumentRoutes);
app.use('/api/v1/patients/:id/clinical-export', patientClinicalExportRoutes);
app.use('/api/v1/patients/:id/clinical-imports', patientClinicalImportRoutes);
app.use('/api/v1/patients/:patientId/perio-exams', patientPerioRoutes);
// 021 US12 (FR-083): before `/patients` and `/perio-exams` is `/:id/perio-history`, not `/perio-exams/:id`.
app.use('/api/v1/patients/:patientId/perio-history', patientPerioHistoryRoutes);
app.use('/api/v1/patients/:patientId/microbiology-samples', patientMicrobiologyRoutes);
// 038 (MVP v1.34 §27.4): the patient's skin record — before `/patients`.
app.use('/api/v1/patients/:patientId/skin', patientSkinRoutes);
app.use('/api/v1/patients/:patientId/lesions', patientLesionRoutes);
app.use('/api/v1/patients/:patientId/photo-consents', patientPhotoConsentRoutes);
// 053 (MVP v1.51 §28.3): the patient's issued and cancelled prescriptions — before `/patients`.
app.use('/api/v1/patients/:patientId/prescriptions', patientPrescriptionRoutes);
// v1.63.14 (MVP §29.3): the patient's medical reports - before `/patients`.
app.use('/api/v1/patients/:patientId/visit-documents', patientVisitDocumentRoutes);
// 023 (MVP v1.18 §13 rules 13 and 20): the patient's communication preferences and message history.
app.use('/api/v1/patients/:id/consent', patientConsentRoutes);
app.use('/api/v1/patients/:id/messages', patientMessageRoutes);
app.use('/api/v1/patients/:id', patientBillingRoutes);
app.use('/api/v1/patients', patientRoutes);
app.use('/api/v1/encounters/:encounterId/intake', encounterIntakeRoutes);
app.use('/api/v1/encounters/:encounterId/invoice', encounterInvoiceRoutes);
app.use('/api/v1/encounters/:encounterId/no-charge', encounterNoChargeRoutes);
app.use('/api/v1/encounters/:encounterId/consultation', encounterConsultationRoutes);
// 052 (MVP v1.50 §12 rules 35, 38–39): *Send bill* on an open visit and the visit's services with their invoices (*Collected by*).
app.use('/api/v1/encounters/:encounterId/bill', encounterBillRoutes);
app.use('/api/v1/encounters/:encounterId/billing', encounterBillingRoutes);
// 053 (MVP v1.51 §28.3): the visit's prescriptions (list, new draft) — before `/encounters`.
app.use('/api/v1/encounters/:encounterId/prescriptions', encounterPrescriptionRoutes);
// v1.63.14 (MVP §29.3): the visit's medical reports, review notice and detailed report - before `/encounters`.
app.use('/api/v1/encounters/:encounterId/visit-documents', encounterVisitDocumentRoutes);
app.use('/api/v1/encounters/:encounterId/detailed-report', encounterDetailedReportRoutes);
app.use('/api/v1/encounters', encounterRoutes);
app.use('/api/v1/diagnoses', diagnosisRoutes);
// 038: a procedure's dermatology settings — before `/procedures`.
app.use('/api/v1/procedures/:procedureId/derm-settings', procedureDermRoutes);
// v1.63.8 (MVP §12 rule 44): asking for a billed service to be taken back - billing owns it, before the procedure router.
app.use('/api/v1/procedures/:procedureId/return-requests', procedureReturnRoutes);
app.use('/api/v1/return-requests', returnRequestRoutes);
app.use('/api/v1/invoice-discount-requests', invoiceDiscountRequestRoutes);
app.use('/api/v1/invoice-credit-requests', invoiceCreditRequestRoutes);
app.use('/api/v1/invoice-waiver-requests', invoiceWaiverRequestRoutes);
app.use('/api/v1/procedures', procedureRoutes);
app.use('/api/v1/derm-lesions', dermLesionRoutes);
app.use('/api/v1/derm-biopsies', dermBiopsyRoutes);
app.use('/api/v1/derm-photo-consents', dermConsentRoutes);
app.use('/api/v1/services', serviceRoutes);
app.use('/api/v1/service-categories', serviceCategoryRoutes);
app.use('/api/v1/billing-settings', billingSettingsRoutes);
app.use('/api/v1/accounting', accountingRoutes);
// 031 (MVP v1.26 §26 G22): the onboarding checklist on the dashboard.
app.use('/api/v1/onboarding', onboardingRoutes);
app.use('/api/v1/invoices/:id/payments', invoicePaymentRoutes);
app.use('/api/v1/invoices', invoiceRoutes);
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/invoice-items', invoiceItemRoutes);
app.use('/api/v1/dental-charts', dentalChartRoutes);
app.use('/api/v1/teeth', teethRoutes);
app.use('/api/v1/tooth-conditions', toothConditionRoutes);
app.use('/api/v1/treatment-plans/:id/invoices', planInvoiceRoutes);
app.use('/api/v1/treatment-plans/:id/additional-costs', planAdditionalCostRoutes);
app.use('/api/v1/additional-costs', additionalCostRoutes);
app.use('/api/v1/treatment-plans', planRoutes);
app.use('/api/v1/treatment-phases', phaseRoutes);
app.use('/api/v1/planned-procedures', plannedProcedureRoutes);
app.use('/api/v1/documents', documentRoutes);
app.use('/api/v1/perio-exams/:id/export', perioExportRoutes);
app.use('/api/v1/perio-exams/:id/surface-areas', perioExamSurfaceAreaRoutes);
app.use('/api/v1/perio-exams', perioRoutes);
app.use('/api/v1/perio-analytics', researchAnalyticsRoutes);
app.use('/api/v1/microbiology-samples', microbiologyRoutes);
app.use('/api/v1/clinical-exports/cohort', cohortExportRoutes);
app.use('/api/v1/clinical-imports/:id', clinicalImportActionRoutes);
app.use('/api/v1/clinical-catalog', clinicalCatalogRoutes);
// 053 (MVP v1.51 §28.3): prescriptions (read, edit a draft, issue, cancel, correct) and the clinic's drug list.
app.use('/api/v1/prescriptions', prescriptionRoutes);
// v1.63.14 (MVP §29.3): medical reports (read, cancel, correct) and the clinic's wording of them and of the review notice.
app.use('/api/v1/visit-documents', visitDocumentRoutes);
app.use('/api/v1/visit-document-templates', visitDocumentTemplateRoutes);
app.use('/api/v1/drug-catalog', drugCatalogRoutes);
// 053 phase 1b (MVP v1.51 §28 RX18): favourite prescription sets (personal and clinic-wide).
app.use('/api/v1/prescription-sets', prescriptionSetRoutes);
// 040 (MVP v1.36 §3 *Text Suggestions Amendment*): ready sentences for the long text fields (Text Suggestions Read / Write).
app.use('/api/v1/text-suggestions', textSuggestionRoutes);
app.use('/api/v1/follow-ups', followUpRoutes);
app.use('/api/v1/insurance-companies/:id/receivables', companyReceivableRoutes);
app.use('/api/v1/insurance-companies', insuranceCompanyRoutes);
app.use('/api/v1/insurer-payments', insurerPaymentRoutes);
// v1.63.13 (MVP §12 rule 47): the cash count; its position read sits under /billing, before the billing router.
app.use('/api/v1/billing/cash-position', cashPositionRoutes);
app.use('/api/v1/cash-counts', cashCountRoutes);
app.use('/api/v1/cash-disbursements', cashDisbursementRoutes);
app.use('/api/v1/billing', billingRoutes);
// 025 (MVP v1.20 §15 *Reporting Amendment*): the dashboard figures and the reports (Reports Read, narrowed by scope).
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/report-events', clinicalExchangeRoutes);
// 023 (MVP v1.18 §13 rules 10 and 14): message templates and the automation settings.
app.use('/api/v1/message-templates', messageTemplateRoutes);
app.use('/api/v1/communication-settings', communicationSettingsRoutes);
// 028 US4 (FR-022): the clinic's plan, modules, limits and their use (Plan Read — Owner, Admin).
app.use('/api/v1/plan', planUsageRoutes);
// 028 US11: the clinic's own specialties (any signed-in user).
app.use('/api/v1/specialties', clinicSpecialtyRoutes);
// 028 US14: dismissing an announcement (any signed-in user).
app.use('/api/v1/announcements', clinicAnnouncementRoutes);
// 079 WP-16 T099-01: the clinic's item catalogue (inventory or accounting grants).
app.use('/api/v1/catalog', clinicCatalogRoutes);
// 079 WP-16 T100-01 (G58, FR-060): the warehouses a branch keeps stock in and the storage locations inside them.
app.use('/api/v1/warehouses', warehouseRoutes);

// T071-02 (079 WP-05): the clinic's view of its own backups (owners and admins).
app.use('/api/v1/backups', backupRoutes);

// T038-02 (079 WP-05): custody of the backup key (owners and admins, read only).
app.use('/api/v1/backup-key', backupKeyRoutes);
// 028 US8 (§25 P46, P51): the Owner's Support access page - the setting, and approve / decline / end for support sessions.
app.use('/api/v1/support-access', supportAccessRoutes);
// 032 (MVP v1.27 §25 part 3): the Owner's subscription — plan, payment, card, invoices.
app.use('/api/v1/subscription', subscriptionRoutes);
// 034 (MVP v1.30 §25 part 4): the clinic's data lifecycle and addresses.
app.use('/api/v1/tenant-exports', tenantExportRoutes);
app.use('/api/v1/tenant-deletion', tenantDeletionRoutes);
app.use('/api/v1/data-requests', dataRequestRoutes);
app.use('/api/v1/organization/address', tenantAddressRoutes);
// 063 (MVP v1.63 §12 rule 43): the clinic's own ZATCA e-invoicing.
app.use('/api/v1/einvoicing', clinicEInvoiceRoutes);
app.use('/api/v1/domains', tenantDomainRoutes);
app.use('/api/v1/communication/channels', channelRoutes);
// 023 (MVP v1.18 §13 rules 11–19): preview and manual send.
app.use('/api/v1/messages', messageRoutes);
// 023 (MVP v1.18 §13 rule 23): the caller's stored notifications (self-service).
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/staff-chat', staffChatRoutes);
// 024 (MVP v1.19 §14 rule 12): a campaign's dry run and creation from a saved segment (before the segment router).
app.use('/api/v1/segments/:id/send-message', segmentCampaignRoutes);
// 024 (MVP v1.19 §14 *Segmentation Amendment*): segments — preview, known values, saved segments, export.
app.use('/api/v1/segments', segmentRoutes);
// 024 US5 (MVP v1.19 §14 rules 15–18): following and stopping campaigns — list, detail, recipients, cancel.
app.use('/api/v1/campaigns', campaignRoutes);
// 026 (D7, FR-020): the client's own crash reports — JWT, 20/min/user, never audited.
app.use('/api/v1/client-errors', clientErrorRoutes);
// 026 US5 (D21, FR-043): the patient-import module — Patients Import (Owner, Admin). Every write records its own
// audit entries (apply's per-patient creates, undo's deletes); `patient-imports` is not in the audit registry.
app.use('/api/v1/patient-imports', patientImportRoutes);
// 079 WP-18 T108/T109: purchasing. The router guards every route with procurement:read or procurement:prepare.
app.use('/api/v1/procurement', procurementRoutes);

// Development only: one-click sign-in (/api/v1/dev/quick-login). Mounted solely when DEV_QUICK_LOGIN=true AND
// NODE_ENV is explicitly 'development' — never under test or production (modules/dev/dev.constants.ts).
mountDevRoutes(app);
// 055: the dev clock (/api/v1/dev/clock) — DEV_TIME_TRAVEL=true AND NODE_ENV explicitly 'development', never otherwise.
mountDevClockRoutes(app);

// Unknown routes and errors always answer with the standard envelope
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
