import request from 'supertest';
import app from '../../src/app';
import { msg } from '../setup/i18n';
import { disconnectDb } from '../setup/db';
import { registeredRoutes, routeKey } from '../setup/routes';

/**
 * SC-002 / SC-003: every registered route except the documented public ones
 * must refuse anonymous requests with the 401 envelope.
 */
type Route = { method: string; path: string };

const PUBLIC: Route[] = [
  // 079 (#358): what the sign-in screen asks before anybody signs in - whether this installation has a trial and a sign-up.
  // Nothing about a clinic, and the same answer for every visitor.
  { method: 'get', path: '/api/v1/auth/installation' },
  { method: 'post', path: '/api/v1/auth/login' },
  // 079 WP-04 T132-01: the machine that joins has no session yet - the pairing code is what says which clinic it is joining.
  { method: 'post', path: '/api/v1/devices/join' },
  { method: 'post', path: '/api/v1/auth/refresh' },
  // 026 (R2): logout no longer needs a JWT — the cookie plus the cross-site check (requireSameSiteRequest) guard it.
  { method: 'post', path: '/api/v1/auth/logout' },
  { method: 'post', path: '/api/v1/auth/forgot-password' },
  { method: 'post', path: '/api/v1/auth/reset-password' },
  // 079 (#531): the offline way back in on a clinic's own machine. The person using it cannot sign in - that is the situation it exists for - so the
  // installation's recovery code is the credential: a file readable by administrators on that machine, rotated on every use, five attempts an hour,
  // and refused outright on the hosted build (which keeps the e-mail link above).
  { method: 'post', path: '/api/v1/auth/recovery-code' },
  // 028 (rule 22): the second step of a sign-in — the challenge token is the credential (setup / confirm also accept a session).
  { method: 'post', path: '/api/v1/auth/factor/verify' },
  { method: 'post', path: '/api/v1/auth/factor/setup' },
  { method: 'post', path: '/api/v1/auth/factor/confirm' },
  // 028 US8 (§25 P47): the support-session exchange - the one-time hand-off code is the credential, accepted only from a platform address.
  { method: 'post', path: '/api/v1/auth/support-session' },
  { method: 'get', path: '/health' },
  // 026 (FR-017): the hosting monitor polls readiness unauthenticated.
  { method: 'get', path: '/health/ready' },
  // 023 US8 (MVP v1.18 §13 rule 22, constitution 1.1.0 VII exception): the WhatsApp provider's handshake and signed
  // delivery reports — no JWT; the verify token / the HMAC signature is the check (404 unless the provider is Meta's).
  { method: 'get', path: '/api/v1/webhooks/whatsapp' },
  { method: 'post', path: '/api/v1/webhooks/whatsapp' },
  // 027 US7: a manually connected number's own address — the random token selects the setting, its app secret signs.
  { method: 'get', path: '/api/v1/webhooks/whatsapp/:endpointToken' },
  { method: 'post', path: '/api/v1/webhooks/whatsapp/:endpointToken' },
  // 032 (MVP v1.27 §25 rule B5): the payment gateway's signed callbacks and the sandbox gateway's page (a server-signed
  // session link, sandbox only) — no JWT.
  { method: 'post', path: '/api/v1/webhooks/payments/:provider' },
  { method: 'get', path: '/api/v1/webhooks/payments/sandbox/pay/:session' },
  { method: 'post', path: '/api/v1/webhooks/payments/sandbox/pay/:session' },
  // 034 (§6 rule 27, §25 L3, L18): the hand-over code, the single-use export download token and the proxy's certificate
  // question (private network, optional shared token) are their own credentials.
  { method: 'post', path: '/api/v1/auth/handoff/peek' },
  { method: 'post', path: '/api/v1/auth/handoff/redeem' },
  { method: 'get', path: '/api/v1/tenant-exports/download' },
  { method: 'get', path: '/internal/tls-ask' },
  // 035 (§6 rule 29): the clinic chooser's single-use token is its own credential (issued after a proven password).
  { method: 'post', path: '/api/v1/auth/choose' },
  // #754: Google sign-in on the hosted web build only - the single-use `state` and its PKCE verifier are the credentials, and both
  // handlers refuse themselves on a local installation (404) and when no OAuth client is configured (503).
  { method: 'get', path: '/api/v1/auth/google/start' },
  { method: 'get', path: '/api/v1/auth/google/callback' },
];

/** Routes promised by contracts/endpoints.md — the walk must find every one of them. */
const CONTRACT: Route[] = [
  ...PUBLIC,
  // 026 (FR-005a): the signed-in user's own password change — still behind a JWT.
  { method: 'post', path: '/api/v1/auth/change-password' },
  // 027 (MVP v1.22 §25 P12): the organisation's status and banner for the signed-in user.
  { method: 'get', path: '/api/v1/auth/status' },
  // 035 (§6 rule 30): the person's clinics and switching between them — the signed-in membership.
  { method: 'get', path: '/api/v1/auth/memberships' },
  { method: 'post', path: '/api/v1/auth/switch' },
  // 028 US8 (§25 P47, P51): a support token ends its own session; the Owner's Support access page.
  { method: 'post', path: '/api/v1/auth/support-session/end' },
  { method: 'get', path: '/api/v1/support-access' },
  { method: 'put', path: '/api/v1/support-access' },
  { method: 'post', path: '/api/v1/support-access/sessions/:id/approve' },
  { method: 'post', path: '/api/v1/support-access/sessions/:id/decline' },
  { method: 'post', path: '/api/v1/support-access/sessions/:id/end' },
  // 032 (MVP v1.27 §25 part 3): the Owner's subscription.
  { method: 'get', path: '/api/v1/subscription' },
  { method: 'get', path: '/api/v1/subscription/payments/:id' },
  { method: 'get', path: '/api/v1/subscription/invoices/:id' },
  { method: 'post', path: '/api/v1/subscription/checkout' },
  { method: 'post', path: '/api/v1/subscription/pay' },
  { method: 'post', path: '/api/v1/subscription/preview-change' },
  { method: 'post', path: '/api/v1/subscription/change' },
  { method: 'delete', path: '/api/v1/subscription/scheduled-change' },
  { method: 'post', path: '/api/v1/subscription/cancel' },
  { method: 'post', path: '/api/v1/subscription/resume' },
  { method: 'post', path: '/api/v1/subscription/card' },
  // 034 (MVP v1.30 §25 part 4): the clinic's data lifecycle, data requests, address and domains.
  { method: 'get', path: '/api/v1/tenant-exports' },
  { method: 'post', path: '/api/v1/tenant-exports' },
  { method: 'post', path: '/api/v1/tenant-exports/:id/download-link' },
  { method: 'get', path: '/api/v1/tenant-deletion' },
  { method: 'post', path: '/api/v1/tenant-deletion/confirm' },
  { method: 'post', path: '/api/v1/tenant-deletion/withdraw' },
  { method: 'get', path: '/api/v1/data-requests' },
  { method: 'post', path: '/api/v1/data-requests' },
  { method: 'get', path: '/api/v1/data-requests/:id' },
  { method: 'patch', path: '/api/v1/data-requests/:id' },
  { method: 'post', path: '/api/v1/data-requests/:id/extend' },
  { method: 'get', path: '/api/v1/organization/address' },
  { method: 'put', path: '/api/v1/organization/address' },
  { method: 'get', path: '/api/v1/domains' },
  { method: 'post', path: '/api/v1/domains' },
  { method: 'post', path: '/api/v1/domains/:id/verify' },
  { method: 'delete', path: '/api/v1/domains/:id' },
  // 028 (rule 22): the signed-in user's own second factor (self-service) and an administrator's reset.
  { method: 'get', path: '/api/v1/users/me/factor' },
  { method: 'post', path: '/api/v1/users/me/factor/recovery-codes' },
  { method: 'delete', path: '/api/v1/users/me/factor' },
  { method: 'post', path: '/api/v1/users/:id/factor/reset' },
  // 026 (D7, FR-020): the client's own crash reports — still behind a JWT (20/min/user, never audited).
  { method: 'post', path: '/api/v1/client-errors' },
  { method: 'get', path: '/api/v1/organizations/:id' },
  { method: 'put', path: '/api/v1/organizations/:id' },
  // 021 US17 (MVP v1.16 §5): the uploaded logo — Organization Write to upload, any signed-in member to read
  { method: 'post', path: '/api/v1/organizations/:id/logo' },
  { method: 'get', path: '/api/v1/organizations/:id/logo' },
  { method: 'post', path: '/api/v1/branches' },
  { method: 'get', path: '/api/v1/branches' },
  { method: 'get', path: '/api/v1/branches/:id' },
  { method: 'put', path: '/api/v1/branches/:id' },
  { method: 'delete', path: '/api/v1/branches/:id' },
  { method: 'post', path: '/api/v1/branches/:branchId/rooms' },
  { method: 'get', path: '/api/v1/branches/:branchId/rooms' },
  // 044 (MVP v1.42 §8 rule 26): hall-screen links.
  { method: 'get', path: '/api/v1/branches/:branchId/displays' },
  { method: 'post', path: '/api/v1/branches/:branchId/displays' },
  { method: 'delete', path: '/api/v1/branches/:branchId/displays/:displayId' },
  { method: 'put', path: '/api/v1/rooms/:id' },
  { method: 'delete', path: '/api/v1/rooms/:id' },
  { method: 'post', path: '/api/v1/branches/:branchId/working-hours' },
  { method: 'get', path: '/api/v1/branches/:branchId/working-hours' },
  { method: 'put', path: '/api/v1/working-hours/:id' },
  { method: 'delete', path: '/api/v1/working-hours/:id' },
  { method: 'post', path: '/api/v1/branches/:branchId/working-hours/copy' },
  { method: 'post', path: '/api/v1/branches/:branchId/holidays' },
  { method: 'post', path: '/api/v1/branches/:branchId/holidays/range' },
  { method: 'post', path: '/api/v1/branches/:branchId/holidays/copy' },
  { method: 'get', path: '/api/v1/branches/:branchId/holidays' },
  { method: 'delete', path: '/api/v1/holidays/:id' },
  { method: 'get', path: '/api/v1/appointments' },
  { method: 'post', path: '/api/v1/appointments' },
  { method: 'get', path: '/api/v1/appointments/calendar' },
  { method: 'get', path: '/api/v1/appointments/slots' },
  { method: 'get', path: '/api/v1/appointments/next-available' },
  // 021 US3 (MVP v1.16 §8 rule 18): the Today board
  { method: 'get', path: '/api/v1/appointments/today' },
  // 041 (MVP v1.40 §8 rule 26): the calls feed and Call patient
  { method: 'get', path: '/api/v1/appointments/calls' },
  { method: 'post', path: '/api/v1/appointments/:id/call' },
  // 021 US16 (MVP v1.16 §8 rule 19): the dashboard's statistics
  { method: 'get', path: '/api/v1/appointments/today/stats' },
  // 021 US20 (MVP v1.16 §8 rule 20, §9 rule 23): the visit category for booking and the pre-visit box
  { method: 'get', path: '/api/v1/appointments/visit-category' },
  { method: 'get', path: '/api/v1/appointments/:id' },
  { method: 'put', path: '/api/v1/appointments/:id' },
  { method: 'delete', path: '/api/v1/appointments/:id' },
  { method: 'post', path: '/api/v1/appointments/:id/check-in' },
  // Owner 2026-10-23 (MVP v1.37 §8 rule 23): the walk-in check-in.
  { method: 'post', path: '/api/v1/appointments/walk-in' },
  // 039 (MVP v1.35 §8 rule 22): let an Awaiting-payment patient in without payment.
  { method: 'post', path: '/api/v1/appointments/:id/admit-unpaid' },
  { method: 'post', path: '/api/v1/appointments/:id/start' },
  { method: 'post', path: '/api/v1/appointments/:id/complete' },
  { method: 'post', path: '/api/v1/appointments/:id/no-show' },
  // 046 (MVP v1.44 §8 rules 29–30): undo a no-show; a doctor's day moved or cancelled in one go.
  { method: 'post', path: '/api/v1/appointments/:id/undo-no-show' },
  { method: 'post', path: '/api/v1/appointments/bulk-reschedule' },
  { method: 'post', path: '/api/v1/appointments/:id/reschedule' },
  { method: 'post', path: '/api/v1/waitlist' },
  { method: 'get', path: '/api/v1/waitlist' },
  { method: 'put', path: '/api/v1/waitlist/:id' },
  { method: 'delete', path: '/api/v1/waitlist/:id' },
  { method: 'get', path: '/api/v1/providers' },
  { method: 'get', path: '/api/v1/providers/:id/schedule' },
  { method: 'put', path: '/api/v1/providers/:id/schedule' },
  { method: 'post', path: '/api/v1/users' },
  { method: 'get', path: '/api/v1/users' },
  { method: 'get', path: '/api/v1/users/:id' },
  { method: 'put', path: '/api/v1/users/:id' },
  { method: 'delete', path: '/api/v1/users/:id' },
  { method: 'put', path: '/api/v1/users/:id/roles' },
  // 014 — MVP v1.6 §6 rule 9: self-service preferences (authentication only).
  { method: 'get', path: '/api/v1/users/me/preferences' },
  { method: 'patch', path: '/api/v1/users/me/preferences' },
  // 021 US17 (MVP v1.16 §6 rule 12): the top bar's derived alerts (self-service)
  { method: 'get', path: '/api/v1/users/me/alerts' },
  // 021 US18 (MVP v1.16 §6 rule 13): staff photos — Users Write, or the user themself; any signed-in member reads
  { method: 'post', path: '/api/v1/users/me/avatar' },
  { method: 'post', path: '/api/v1/users/:id/avatar' },
  { method: 'get', path: '/api/v1/users/:id/avatar' },
  { method: 'post', path: '/api/v1/roles' },
  { method: 'get', path: '/api/v1/roles' },
  { method: 'get', path: '/api/v1/roles/:id' },
  { method: 'put', path: '/api/v1/roles/:id' },
  { method: 'delete', path: '/api/v1/roles/:id' },
  { method: 'put', path: '/api/v1/roles/:id/permissions' },
  { method: 'get', path: '/api/v1/permissions' },
  { method: 'get', path: '/api/v1/audit-logs' },
  { method: 'get', path: '/api/v1/audit-logs/entity/:type/:id' },
  { method: 'get', path: '/api/v1/audit-logs/user/:id' },
  { method: 'get', path: '/api/v1/patients/search' },
  { method: 'post', path: '/api/v1/patients/search' },
  { method: 'get', path: '/api/v1/patients/duplicates' },
  { method: 'get', path: '/api/v1/patients/tags' },
  { method: 'get', path: '/api/v1/patients/:id/timeline' },
  // 021 US1 (MVP v1.16 §7 rule 8)
  { method: 'get', path: '/api/v1/patients/:id/summary' },
  // 021 US2 (MVP v1.16 §7 rule 10)
  { method: 'get', path: '/api/v1/patients/:id/teeth/:toothNumber/history' },
  { method: 'get', path: '/api/v1/patients/:id/appointments' },
  // 022 US5: the balance moved to billing (Invoices Read) and `outstanding` is new
  { method: 'get', path: '/api/v1/patients/:id/balance' },
  { method: 'get', path: '/api/v1/patients/:id/outstanding' },
  { method: 'get', path: '/api/v1/patients/:id/credit-notes' },
  // 021 US19 (MVP v1.16 §7 rule 13): the patient's current coverage and its history
  { method: 'get', path: '/api/v1/patients/:id/coverage' },
  { method: 'put', path: '/api/v1/patients/:id/coverage' },
  { method: 'get', path: '/api/v1/patients/:id/coverages' },
  // 021 US18 (MVP v1.16 §7 rule 12): the patient's photo — Patients Update uploads, Patients Read reads
  { method: 'post', path: '/api/v1/patients/:id/photo' },
  { method: 'get', path: '/api/v1/patients/:id/photo' },
  // … and the organisation's insurance companies (never deleted)
  { method: 'get', path: '/api/v1/insurance-companies' },
  { method: 'post', path: '/api/v1/insurance-companies' },
  { method: 'put', path: '/api/v1/insurance-companies/:id' },
  // 021 US13 (MVP §16 r15): print/save events — any signed-in user who may read the subject
  { method: 'post', path: '/api/v1/report-events' },
  { method: 'post', path: '/api/v1/patients' },
  { method: 'get', path: '/api/v1/patients' },
  { method: 'get', path: '/api/v1/patients/:id' },
  { method: 'put', path: '/api/v1/patients/:id' },
  { method: 'delete', path: '/api/v1/patients/:id' },
  { method: 'get', path: '/api/v1/encounters' },
  { method: 'post', path: '/api/v1/encounters' },
  { method: 'get', path: '/api/v1/encounters/:id' },
  { method: 'put', path: '/api/v1/encounters/:id' },
  // 021 US4 (MVP v1.16 §9 rule 20): the follow-up after completion
  { method: 'put', path: '/api/v1/encounters/:id/follow-up' },
  // 021 US20 (MVP v1.16 §9 rule 24): Treatment finished
  { method: 'put', path: '/api/v1/encounters/:id/case' },
  // 021 US8 (MVP v1.16 §9 rule 22): chart-derived finding suggestions — list, dismiss one for the visit
  { method: 'get', path: '/api/v1/encounters/:id/finding-suggestions' },
  { method: 'post', path: '/api/v1/encounters/:id/finding-suggestions/dismiss' },
  { method: 'post', path: '/api/v1/encounters/:id/complete' },
  { method: 'post', path: '/api/v1/encounters/:id/cancel' },
  { method: 'post', path: '/api/v1/encounters/:id/reopen' },
  { method: 'post', path: '/api/v1/encounters/:id/diagnoses' },
  { method: 'get', path: '/api/v1/encounters/:id/diagnoses' },
  { method: 'put', path: '/api/v1/diagnoses/:id' },
  { method: 'delete', path: '/api/v1/diagnoses/:id' },
  { method: 'post', path: '/api/v1/encounters/:id/procedures' },
  { method: 'get', path: '/api/v1/encounters/:id/procedures' },
  { method: 'put', path: '/api/v1/procedures/:id' },
  { method: 'get', path: '/api/v1/services' },
  // 022 US1: price list writes, categories, billing settings, provider fees
  { method: 'post', path: '/api/v1/services' },
  { method: 'post', path: '/api/v1/services/copy-from-branch' },
  { method: 'put', path: '/api/v1/services/:id' },
  { method: 'delete', path: '/api/v1/services/:id' },
  { method: 'get', path: '/api/v1/service-categories' },
  { method: 'post', path: '/api/v1/service-categories' },
  { method: 'put', path: '/api/v1/service-categories/:id' },
  { method: 'get', path: '/api/v1/billing-settings' },
  { method: 'put', path: '/api/v1/billing-settings' },
  { method: 'put', path: '/api/v1/users/:id/fees' },
  // 022 US2/US4 (MVP v1.17 §12): invoices — the visit's draft, manual drafts, line edits, issue and cancel. Draft edits, refresh
  // and issue sit behind Invoices Create, cancel behind Invoices Update (owner decision 2026-10-07; grants replayed in rbac/matrix).
  { method: 'post', path: '/api/v1/encounters/:encounterId/invoice' },
  // MVP v1.17 §12 rule 27 (revised 2026-10-08): *Mark no charge* (Invoices Update) and the visits-to-invoice list (Invoices Read)
  { method: 'post', path: '/api/v1/encounters/:encounterId/no-charge' },
  // Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation among the visit's services (Invoices Read)
  { method: 'get', path: '/api/v1/encounters/:encounterId/consultation' },
  // 052 (MVP v1.50 §12 rules 35, 38): *Send bill* (Invoices Send) and the visit's services with their invoices (Invoices Read)
  { method: 'post', path: '/api/v1/encounters/:encounterId/bill' },
  { method: 'get', path: '/api/v1/encounters/:encounterId/billing' },
  { method: 'get', path: '/api/v1/billing/visits-to-invoice' },
  { method: 'get', path: '/api/v1/invoices' },
  { method: 'post', path: '/api/v1/invoices' },
  { method: 'get', path: '/api/v1/invoices/:id' },
  { method: 'put', path: '/api/v1/invoices/:id' },
  { method: 'post', path: '/api/v1/invoices/:id/items' },
  { method: 'post', path: '/api/v1/invoices/:id/refresh' },
  { method: 'post', path: '/api/v1/invoices/:id/issue' },
  { method: 'post', path: '/api/v1/invoices/:id/cancel' },
  { method: 'put', path: '/api/v1/invoice-items/:id' },
  { method: 'delete', path: '/api/v1/invoice-items/:id' },
  // 022 US3 (MVP v1.17 §12 rules 18-19): patient payments
  { method: 'post', path: '/api/v1/invoices/:id/payments' },
  { method: 'get', path: '/api/v1/payments' },
  // 022 US6-US8: plan invoices, refunds, credit notes, insurer receivables and insurer payments
  { method: 'post', path: '/api/v1/treatment-plans/:id/invoices' },
  { method: 'get', path: '/api/v1/treatment-plans/:id/invoices' },
  { method: 'post', path: '/api/v1/payments/:id/refund' },
  { method: 'post', path: '/api/v1/invoices/:id/credit-notes' },
  { method: 'post', path: '/api/v1/invoices/:id/settlements' },
  { method: 'get', path: '/api/v1/invoice-discount-requests' },
  { method: 'get', path: '/api/v1/invoice-discount-requests/mine' },
  { method: 'post', path: '/api/v1/invoice-discount-requests/:id/approve' },
  { method: 'post', path: '/api/v1/invoice-discount-requests/:id/decline' },
  { method: 'post', path: '/api/v1/invoice-discount-requests/:id/withdraw' },
  { method: 'get', path: '/api/v1/invoices/:id/credit-notes' },
  { method: 'get', path: '/api/v1/insurance-companies/:id/receivables' },
  { method: 'get', path: '/api/v1/insurer-payments' },
  { method: 'post', path: '/api/v1/insurer-payments' },
  // 022 US9-US10: the daily cash summary and a provider's income
  { method: 'get', path: '/api/v1/billing/cash-summary' },
  { method: 'get', path: '/api/v1/billing/provider-income' },
  // 050 (MVP v1.48 §12 rule 37): one person's collections of a day (Payments Read)
  { method: 'get', path: '/api/v1/billing/collections' },
  { method: 'get', path: '/api/v1/billing/to-collect' },
  // 025 US1-US2 (MVP v1.20 §15): the dashboard figures and the revenue reports (Reports Read, narrowed by scope)
  { method: 'get', path: '/api/v1/reports/dashboard' },
  { method: 'get', path: '/api/v1/reports/revenue' },
  { method: 'get', path: '/api/v1/reports/revenue/by-doctor' },
  { method: 'get', path: '/api/v1/reports/revenue/by-service' },
  // 025 US3-US5: the outstanding list, the appointment and no-show reports, the patient report
  { method: 'get', path: '/api/v1/reports/outstanding' },
  { method: 'get', path: '/api/v1/reports/historical-refund-debt' },
  { method: 'get', path: '/api/v1/reports/appointments' },
  { method: 'get', path: '/api/v1/reports/no-shows' },
  { method: 'get', path: '/api/v1/reports/patients' },
  { method: 'get', path: '/api/v1/clinical-catalog' },
  { method: 'get', path: '/api/v1/clinical-catalog/patient-options' },
  { method: 'post', path: '/api/v1/clinical-catalog' },
  { method: 'put', path: '/api/v1/clinical-catalog/:id' },
  { method: 'post', path: '/api/v1/clinical-catalog/:id/deactivate' },
  { method: 'post', path: '/api/v1/clinical-catalog/:id/activate' },
  // 040 (MVP v1.36 §3 S10): text suggestions — the list and personal ones (Read), the clinic-wide list (Write).
  { method: 'get', path: '/api/v1/text-suggestions' },
  { method: 'get', path: '/api/v1/text-suggestions/manage' },
  { method: 'post', path: '/api/v1/text-suggestions' },
  { method: 'put', path: '/api/v1/text-suggestions/:id' },
  { method: 'delete', path: '/api/v1/text-suggestions/:id' },
  { method: 'post', path: '/api/v1/documents/upload' },
  { method: 'get', path: '/api/v1/patients/:patientId/documents' },
  { method: 'get', path: '/api/v1/patients/:patientId/documents/tooth-counts' },
  { method: 'post', path: '/api/v1/dental-charts/:id/teeth/status/bulk' },
  { method: 'get', path: '/api/v1/documents/:id' },
  { method: 'get', path: '/api/v1/documents/:id/download' },
  { method: 'put', path: '/api/v1/documents/:id' },
  { method: 'post', path: '/api/v1/documents/:id/restore' },
  { method: 'delete', path: '/api/v1/documents/:id' },
  // 038 (MVP v1.34 §27.4): the dermatology module.
  { method: 'get', path: '/api/v1/patients/:patientId/skin' },
  { method: 'post', path: '/api/v1/patients/:patientId/lesions' },
  { method: 'get', path: '/api/v1/patients/:patientId/photo-consents' },
  { method: 'post', path: '/api/v1/patients/:patientId/photo-consents' },
  { method: 'get', path: '/api/v1/derm-lesions/:id' },
  { method: 'patch', path: '/api/v1/derm-lesions/:id' },
  { method: 'delete', path: '/api/v1/derm-lesions/:id' },
  { method: 'post', path: '/api/v1/derm-lesions/:id/observations' },
  { method: 'post', path: '/api/v1/derm-lesions/:id/photos' },
  { method: 'delete', path: '/api/v1/derm-lesions/:id/photos/:photoId' },
  { method: 'post', path: '/api/v1/derm-lesions/:id/biopsies' },
  { method: 'post', path: '/api/v1/derm-biopsies/:id/result' },
  { method: 'post', path: '/api/v1/derm-biopsies/:id/notified' },
  { method: 'post', path: '/api/v1/derm-biopsies/:id/cancel' },
  { method: 'post', path: '/api/v1/derm-photo-consents/:id/withdraw' },
  { method: 'get', path: '/api/v1/procedures/:procedureId/derm-settings' },
  { method: 'put', path: '/api/v1/procedures/:procedureId/derm-settings' },
  // 053 (MVP v1.51 §28.3): prescriptions and the clinic's drug list.
  { method: 'get', path: '/api/v1/encounters/:encounterId/prescriptions' },
  { method: 'post', path: '/api/v1/encounters/:encounterId/prescriptions' },
  { method: 'get', path: '/api/v1/patients/:patientId/prescriptions' },
  { method: 'get', path: '/api/v1/prescriptions/:id' },
  { method: 'put', path: '/api/v1/prescriptions/:id' },
  { method: 'delete', path: '/api/v1/prescriptions/:id' },
  { method: 'post', path: '/api/v1/prescriptions/:id/issue' },
  { method: 'post', path: '/api/v1/prescriptions/:id/cancel' },
  { method: 'post', path: '/api/v1/prescriptions/:id/correct' },
  { method: 'get', path: '/api/v1/drug-catalog' },
  { method: 'post', path: '/api/v1/drug-catalog' },
  { method: 'put', path: '/api/v1/drug-catalog/:id' },
  { method: 'post', path: '/api/v1/drug-catalog/:id/activate' },
  { method: 'post', path: '/api/v1/drug-catalog/:id/deactivate' },
  // 053 phase 1b (MVP v1.51 §28 RX17, RX18): sending to the patient and the favourite sets.
  { method: 'post', path: '/api/v1/prescriptions/:id/send/preview' },
  { method: 'post', path: '/api/v1/prescriptions/:id/send' },
  { method: 'get', path: '/api/v1/prescription-sets' },
  { method: 'get', path: '/api/v1/prescription-sets/manage' },
  { method: 'post', path: '/api/v1/prescription-sets' },
  { method: 'put', path: '/api/v1/prescription-sets/:id' },
  { method: 'delete', path: '/api/v1/prescription-sets/:id' },
  { method: 'get', path: '/api/v1/patients/:patientId/perio-exams' },
  { method: 'post', path: '/api/v1/patients/:patientId/perio-exams' },
  { method: 'get', path: '/api/v1/patients/:patientId/perio-history' },
  { method: 'get', path: '/api/v1/perio-exams/:id' },
  { method: 'put', path: '/api/v1/perio-exams/:id' },
  { method: 'put', path: '/api/v1/perio-exams/:id/teeth/:toothNumber' },
  { method: 'post', path: '/api/v1/perio-exams/:id/complete' },
  { method: 'post', path: '/api/v1/perio-exams/:id/reopen' },
  { method: 'post', path: '/api/v1/perio-exams/:id/copy' },
  { method: 'delete', path: '/api/v1/perio-exams/:id/copy' },
  { method: 'get', path: '/api/v1/perio-exams/:id/assessment' },
  { method: 'put', path: '/api/v1/perio-exams/:id/assessment' },
  { method: 'delete', path: '/api/v1/perio-exams/:id' },
  // 020 — MVP v1.15 §9: the visit intake on the appointment.
  { method: 'get', path: '/api/v1/appointments/:appointmentId/intake' },
  { method: 'put', path: '/api/v1/appointments/:appointmentId/intake' },
  // 037 (MVP v1.33 §12 rule 28): the check-in invoice.
  { method: 'post', path: '/api/v1/appointments/:appointmentId/invoice' },
  // … and inside the visit.
  { method: 'get', path: '/api/v1/encounters/:encounterId/intake' },
  { method: 'put', path: '/api/v1/encounters/:encounterId/intake' },
  // 020 — MVP v1.15 §9 rule 19: the follow-up list.
  { method: 'get', path: '/api/v1/follow-ups' },
  // 023 US4 — MVP v1.18 §13 rules 10 and 14: message templates and the automation settings.
  { method: 'get', path: '/api/v1/message-templates' },
  { method: 'get', path: '/api/v1/message-templates/:id' },
  { method: 'post', path: '/api/v1/message-templates' },
  { method: 'put', path: '/api/v1/message-templates/:id' },
  { method: 'get', path: '/api/v1/communication-settings' },
  { method: 'put', path: '/api/v1/communication-settings' },
  // 027 US7 — the clinic's own channels and WhatsApp Embedded Signup.
  { method: 'get', path: '/api/v1/communication/channels' },
  { method: 'post', path: '/api/v1/communication/channels/whatsapp/connect' },
  // 023 US1 / US5 — MVP v1.18 §13 rules 11–13 and 20: preview and manual send, the patient's history and consent.
  { method: 'post', path: '/api/v1/messages/preview' },
  { method: 'post', path: '/api/v1/messages/send' },
  { method: 'get', path: '/api/v1/patients/:id/messages' },
  { method: 'get', path: '/api/v1/patients/:id/consent' },
  { method: 'put', path: '/api/v1/patients/:id/consent' },
  // 023 US3 — MVP v1.18 §13 rules 18 and 20: the branch's message log and resend.
  { method: 'get', path: '/api/v1/messages' },
  { method: 'post', path: '/api/v1/messages/:id/resend' },
  // 023 US7 — MVP v1.18 §13 rule 23: the caller's stored notifications (self-service).
  { method: 'get', path: '/api/v1/notifications' },
  { method: 'get', path: '/api/v1/staff-chat/settings' },
  { method: 'put', path: '/api/v1/staff-chat/settings' },
  { method: 'put', path: '/api/v1/staff-chat/members/:id' },
  { method: 'get', path: '/api/v1/staff-chat/contacts' },
  { method: 'get', path: '/api/v1/staff-chat/conversations' },
  { method: 'post', path: '/api/v1/staff-chat/conversations' },
  { method: 'get', path: '/api/v1/staff-chat/conversations/:id/messages' },
  { method: 'post', path: '/api/v1/staff-chat/conversations/:id/messages' },
  { method: 'put', path: '/api/v1/staff-chat/conversations/:id/read' },
  { method: 'put', path: '/api/v1/notifications/read-all' },
  { method: 'put', path: '/api/v1/notifications/:id/read' },
  // 024 US1 — MVP v1.19 §14 rules 8 and 10: the segment preview and the builder's known values.
  { method: 'post', path: '/api/v1/segments/preview' },
  { method: 'get', path: '/api/v1/segments/options' },
  // 024 US2 — MVP v1.19 §14 rule 9: saved segments.
  { method: 'post', path: '/api/v1/segments' },
  { method: 'get', path: '/api/v1/segments' },
  { method: 'get', path: '/api/v1/segments/:id' },
  { method: 'put', path: '/api/v1/segments/:id' },
  { method: 'delete', path: '/api/v1/segments/:id' },
  // 024 US3 — MVP v1.19 §14 rule 11: the CSV export.
  { method: 'post', path: '/api/v1/segments/:id/export' },
  // 024 US4 — MVP v1.19 §14 rule 12: a campaign's dry run and creation from a saved segment.
  { method: 'post', path: '/api/v1/segments/:id/send-message/preview' },
  { method: 'post', path: '/api/v1/segments/:id/send-message' },
  // 024 US5 — MVP v1.19 §14 rules 15–18: following and stopping a campaign.
  { method: 'get', path: '/api/v1/campaigns' },
  { method: 'get', path: '/api/v1/campaigns/:id' },
  { method: 'get', path: '/api/v1/campaigns/:id/recipients' },
  { method: 'post', path: '/api/v1/campaigns/:id/cancel' },
  // 026 US5 — D21, FR-043: the patient-import module (Patients Import).
  { method: 'get', path: '/api/v1/patient-imports' },
  { method: 'post', path: '/api/v1/patient-imports' },
  { method: 'get', path: '/api/v1/patient-imports/:id' },
  { method: 'get', path: '/api/v1/patient-imports/:id/rows' },
  { method: 'post', path: '/api/v1/patient-imports/:id/apply' },
  { method: 'post', path: '/api/v1/patient-imports/:id/discard' },
  { method: 'post', path: '/api/v1/patient-imports/:id/undo' },
];

const key = routeKey;
const concrete = (path: string) => path.replace(/:\w+/g, '00000000-0000-4000-8000-000000000000');

describe('authentication matrix (SC-002, SC-003)', () => {
    // 027: the platform realm has its own tokens, error and matrix (tests/platform/{realms,matrix}.test.ts); the clinic walk
  // below is about clinic tokens and the 401 `errors.unauthorized` envelope.
  // 031: `/api/public` takes no token by design (the bot check, limits and single-use tokens guard it — tests/public, tests/signup).
  const discovered = registeredRoutes(app).filter((r) => !r.path.startsWith('/api/v1/platform') && !r.path.startsWith('/api/public'));
  const discoveredKeys = new Set(discovered.map(key));

  afterAll(disconnectDb);

  it('discovers every route promised by the contract', () => {
    const missing = CONTRACT.map(key).filter((k) => !discoveredKeys.has(k));
    expect({ missing, discovered: [...discoveredKeys].sort() }).toEqual({ missing: [], discovered: [...discoveredKeys].sort() });
  });

  const publicKeys = new Set(PUBLIC.map(key));
  const protectedRoutes = discovered.filter((r) => !publicKeys.has(key(r)));

  it('has protected routes to check', () => {
    expect(protectedRoutes.length).toBeGreaterThanOrEqual(CONTRACT.length - PUBLIC.length);
  });

  it.each(protectedRoutes.map((r) => [key(r), r] as const))('%s refuses anonymous callers with 401', async (_label, route) => {
    const res = await (request(app) as any)[route.method](concrete(route.path)).send({});
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.unauthorized') });
  });
});
