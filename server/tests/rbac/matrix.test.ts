import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, PERMISSION_CATALOGUE, PERMISSION_MATRIX, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';
import type { SystemRoleSlug } from '../../src/config/permissions';
import { storage, documentKey } from '../../src/shared/storage';
import { nowInZone, parseDate } from '../../src/shared/time';
import { giveDermatology, PNG } from '../derm/fixtures';
import { bust } from '../../src/modules/entitlement/entitlement.service';

/**
 * SC-001 / SC-004: every system role is driven against every guarded route and must match the
 * spec §20 matrix cell for cell — ✅ never answers 403, ❌ always answers 403.
 */
interface GuardedRoute {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: (ctx: MatrixCtx) => string;
  /** An empty list = self-service or "any signed-in member": every role passes (021 US17). */
  permission: `${string}:${string}` | `${string}:${string}`[];
  body?: (ctx: SeededContext) => Record<string, unknown>;
  /** 017: `permission` is an any-of list (`requireAnyPermission`) instead of all-of. */
  any?: boolean;
  /** 021 US14: send a single multipart file field instead of a JSON body (clinical-import upload). */
  attach?: (ctx: MatrixCtx) => { field: string; filename: string; content: Buffer };
  /**
   * 021 US14: overrides the default "the role holds one of `permission`" expectation for a route
   * whose service applies a further own-scope check this fixture's shared patient/encounter can't
   * satisfy for every grant holder (here: `clinical_data:export_anonymised` is scope `own` for
   * doctor, who only passes when they are a treating provider of the patient — the fixture
   * encounter's provider is the seeded owner, so doctor is correctly refused).
   */
  allowed?: (slug: SystemRoleSlug) => boolean;
}

type MatrixCtx = SeededContext & {
  patientId: string; customRoleId: string; encounterId: string; diagnosisId: string; procedureId: string;
  dentalChartId: string; toothId: string; conditionId: string;
  serviceId: string; planId: string; phaseId: string; itemId: string; presentedPlanId: string;
  documentId: string; catalogItemId: string; perioExamId: string;
  /** 020: a checked-in appointment of today for the fixture patient. */
  appointmentId: string;
  /** 021 US19: an active insurance company of the organisation. */
  insuranceCompanyId: string;
  /** 021 US15: one microbiology sample of the fixture patient. */
  microbiologySampleId: string;
  /** 022 US1: a service category of the organisation. */
  serviceCategoryId: string;
  /** 022 US2: a draft invoice with one line, for the invoice probes. */
  invoiceId: string;
  invoiceItemId: string;
  /** 022 US7: a payment on that invoice, for the refund probe. */
  paymentId: string;
  /** 023 US4: a message template of the organisation. */
  messageTemplateId: string;
  /** 023 US3: a failed message to the fixture patient, for the resend probe. */
  failedMessageId: string;
  /** 024 US2: a saved segment of the fixture organisation (read / edit / export probes) and one to delete. */
  segmentId: string;
  throwAwaySegmentId: string;
  /** 024 US5: a scheduled campaign of the fixture organisation (read probes; the cancel probe cancels it once). */
  campaignId: string;
  /** 026 US5: a previewed patient import (read / apply / discard / undo probes — not 403 is all that is asserted). */
  patientImportId: string;
  /** 038: a lesion of the fixture patient (with one awaiting biopsy) and a photo consent, in a clinic holding Dermatology. */
  lesionId: string;
  dermBiopsyId: string;
  dermConsentId: string;
  /** 040: one clinic-wide text suggestion for the edit and delete probes. */
  textSuggestionId: string;
  /** 053: one draft prescription of the fixture visit (read and edit probes). */
  prescriptionId: string;
};

/** 023 US3 (research R10): the branch's message log needs Messages Read in full — the doctor's summary scope is refused. */
const readsMessagesFully = (slug: SystemRoleSlug) =>
  DEFAULT_ROLE_GRANTS[slug].some((g) => g.resource === 'messages' && g.action === 'read' && g.scope === 'all');

/**
 * 025 contracts/endpoints.md *Auth matrix* (MVP v1.20 §15 rule 3): the dashboard and revenue reports — owner, admin, doctor
 * (`summary`) and accountant (`financial`); the appointment, no-show and patient reports — owner, admin, doctor; the
 * outstanding list — owner, admin, accountant. Assistant and receptionist hold no Reports Read.
 */
const readsRevenueReports = (slug: SystemRoleSlug) => ['owner', 'admin', 'doctor', 'accountant'].includes(slug);
const readsPracticeReports = (slug: SystemRoleSlug) => ['owner', 'admin', 'doctor'].includes(slug);
const readsOutstandingReport = (slug: SystemRoleSlug) => ['owner', 'admin', 'accountant'].includes(slug);

const ROUTES: GuardedRoute[] = [
  // Owner ruling of 2026-12-23: the accountant reads inventory and purchasing. These five read routes take either the accounting
  // book's grant or the capability's own pair.
  //
  // 079 WP-15 T098-02 (OD-20): the two stock writes take the same shape, because a clinic that bought inventory and not bookkeeping has
  // stock and no chart of accounts - `accounting:prepare` alone would make its one daily job impossible. `inventory:prepare` and
  // `procurement:prepare` are Owner and Admin grants, so the rows below still refuse every role that holds neither, and the accountant
  // (read only) is refused exactly as before.
  { method: 'get', path: () => '/api/v1/accounting/stock-items', permission: ['accounting:read', 'inventory:read'], any: true },
  { method: 'get', path: () => '/api/v1/accounting/stock-balances', permission: ['accounting:read', 'inventory:read'], any: true },
  { method: 'get', path: () => '/api/v1/accounting/stock-movements', permission: ['accounting:read', 'inventory:read'], any: true },
  { method: 'get', path: () => '/api/v1/accounting/suppliers', permission: ['accounting:read', 'procurement:read'], any: true },
  { method: 'get', path: () => '/api/v1/accounting/supplier-bills', permission: ['accounting:read', 'procurement:read'], any: true },
  { method: 'post', path: () => '/api/v1/accounting/stock-items', permission: ['accounting:prepare', 'inventory:prepare'], any: true,
    body: () => ({ sku: `SKU-${Math.random().toString(36).slice(2, 8)}`, name: 'probe item', unit: 'box' }) },
  { method: 'post', path: () => '/api/v1/accounting/suppliers', permission: ['accounting:prepare', 'procurement:prepare'], any: true,
    body: () => ({ code: `SUP-${Math.random().toString(36).slice(2, 8)}`, name: 'probe supplier' }) },
  { method: 'get', path: () => '/api/v1/staff-chat/settings', permission: 'staff_chat:manage' },
  { method: 'put', path: () => '/api/v1/staff-chat/settings', permission: 'staff_chat:manage', body: () => ({ enabled: false }) },
  { method: 'put', path: (c) => `/api/v1/staff-chat/members/${c.userId}`, permission: 'staff_chat:manage', body: () => ({ enabled: false }) },
  { method: 'get', path: () => '/api/v1/staff-chat/contacts', permission: 'staff_chat:read' },
  { method: 'get', path: () => '/api/v1/staff-chat/conversations', permission: 'staff_chat:read' },
  { method: 'post', path: () => '/api/v1/staff-chat/conversations', permission: 'staff_chat:send' },
  { method: 'get', path: (c) => `/api/v1/staff-chat/conversations/${c.userId}/messages`, permission: 'staff_chat:read' },
  { method: 'post', path: (c) => `/api/v1/staff-chat/conversations/${c.userId}/messages`, permission: 'staff_chat:send' },
  { method: 'put', path: (c) => `/api/v1/staff-chat/conversations/${c.userId}/read`, permission: 'staff_chat:read' },
  { method: 'get', path: (c) => `/api/v1/organizations/${c.organizationId}`, permission: 'organization:read' },
  { method: 'put', path: (c) => `/api/v1/organizations/${c.organizationId}`, permission: 'organization:write', body: () => ({ phone: '+966500000009' }) },
  // 027: `POST /organizations` is gone — creating a clinic is a platform action (tests/modules/organization.test.ts).
  // 021 US17 (MVP v1.16 §5, §20 v1.16 note): the logo — Organization Write uploads (the probe sends no file: 400), every member reads (404 without one)
  { method: 'post', path: (c) => `/api/v1/organizations/${c.organizationId}/logo`, permission: 'organization:write' },
  // 079 WP-04 T132-01 (multi-device): the clinic's machines. Minting a code admits a machine to this clinic, so it sits behind the same
  // Owner-only grant as the clinic's own settings - the row is a clinic fact, not anybody's own data.
  { method: 'post', path: () => '/api/v1/devices/pairing-codes', permission: 'organization:write' },
  { method: 'get', path: () => '/api/v1/devices', permission: 'organization:write' },
  { method: 'delete', path: () => `/api/v1/devices/${randomUUID()}`, permission: 'organization:write' },
  { method: 'get', path: (c) => `/api/v1/organizations/${c.organizationId}/logo`, permission: [] },
  // 021 US17 (MVP v1.16 §6 rule 12): the bell's alerts are self-service — each source filters by the caller's grants
  { method: 'get', path: () => '/api/v1/users/me/alerts', permission: [] },
  // 021 US18 (MVP v1.16 §6 rule 13, §20 v1.16 note): staff photos — Users Write uploads anyone's, every user their own
  // (the probes send no file: 400), every member reads (404 without one)
  { method: 'post', path: () => '/api/v1/users/me/avatar', permission: [] },
  { method: 'post', path: (c) => `/api/v1/users/${c.userId}/avatar`, permission: 'users:write' },
  { method: 'get', path: (c) => `/api/v1/users/${c.userId}/avatar`, permission: [] },
  { method: 'get', path: () => '/api/v1/branches', permission: 'branches:read' },
  { method: 'get', path: (c) => `/api/v1/branches/${c.branchId}`, permission: 'branches:read' },
  { method: 'put', path: (c) => `/api/v1/branches/${c.branchId}`, permission: 'branches:write', body: () => ({ phone: '+966500000010' }) },
  { method: 'get', path: (c) => `/api/v1/branches/${c.branchId}/rooms`, permission: 'branches:read' },
  { method: 'post', path: (c) => `/api/v1/branches/${c.branchId}/rooms`, permission: 'branches:write', body: () => ({ name: `Room ${Math.random().toString(36).slice(2, 6)}` }) },
  // 044 (MVP v1.42 §8 rule 26): hall-screen links — Branches Write, like the call mode.
  { method: 'get', path: (c) => `/api/v1/branches/${c.branchId}/displays`, permission: 'branches:write' },
  { method: 'get', path: (c) => `/api/v1/branches/${c.branchId}/working-hours`, permission: 'branches:read' },
  { method: 'get', path: (c) => `/api/v1/branches/${c.branchId}/holidays`, permission: 'branches:read' },
  { method: 'post', path: (c) => `/api/v1/branches/${c.branchId}/working-hours/copy`, permission: 'branches:write', body: () => ({ from_day: 6, to_days: [5] }) },
  { method: 'post', path: (c) => `/api/v1/branches/${c.branchId}/holidays/range`, permission: 'branches:write', body: () => ({ name: 'Probe', date: '2030-01-01', end_date: '2030-01-02' }) },
  { method: 'post', path: (c) => `/api/v1/branches/${c.branchId}/holidays/copy`, permission: 'branches:write', body: (c) => ({ source_branch_id: c.branchId }) },
  { method: 'get', path: (c) => `/api/v1/appointments?date=2030-01-05`, permission: 'appointments:read' },
  { method: 'get', path: (c) => `/api/v1/appointments/calendar?view=day&date=2030-01-05`, permission: 'appointments:read' },
  { method: 'get', path: () => '/api/v1/waitlist', permission: 'appointments:read' },
  { method: 'get', path: (c) => `/api/v1/appointments/next-available?provider_id=${c.userId}`, permission: 'appointments:read' },
  // 021 US3 (MVP v1.16 §8 rule 18): the Today board — own scope for doctors and assistants
  { method: 'get', path: () => '/api/v1/appointments/today', permission: 'appointments:read' },
  // 041 (MVP v1.40 §8 rule 26): the calls feed (hall screen, chime) and Call patient — an allowed role may get 404/409 (scope, status), never 403
  { method: 'get', path: () => '/api/v1/appointments/calls', permission: 'appointments:read' },
  { method: 'post', path: (c) => `/api/v1/appointments/${(c as MatrixCtx).appointmentId}/call`, permission: 'appointments:update' },
  // 021 US16 (MVP v1.16 §8 rule 19): the dashboard's statistics — the board's set, own scope for doctors
  { method: 'get', path: () => '/api/v1/appointments/today/stats', permission: 'appointments:read' },
  // 021 US20 (MVP v1.16 §8 rule 20, §20 v1.16 note): the visit category — Appointments Read, own scope (a doctor asking
  // about another provider gets 404, never 403)
  { method: 'get', path: (c) => `/api/v1/appointments/visit-category?patient_id=${(c as MatrixCtx).patientId}&provider_id=${c.userId}`, permission: 'appointments:read' },
  { method: 'get', path: () => '/api/v1/providers', permission: 'appointments:read' },
  // 039 (MVP v1.35 §8 rule 22, §20 v1.35 note): *Let in without payment* — the probe appointment is checked in, so an allowed role
  // gets 409 (a doctor 404: another provider's appointment), never 403
  { method: 'post', path: (c) => `/api/v1/appointments/${(c as MatrixCtx).appointmentId}/admit-unpaid`, permission: 'appointments:update', body: () => ({ reason: 'matrix probe' }) },
  // 046 (MVP v1.44 §8 rule 29): *Undo no-show* — the probe appointment is not a no-show, so an allowed role gets 409 (a doctor
  // 404: another provider's appointment), never 403
  { method: 'post', path: (c) => `/api/v1/appointments/${(c as MatrixCtx).appointmentId}/undo-no-show`, permission: 'appointments:update' },
  // 046 (rule 30): a doctor's day in one go — Appointments Update with full scope: a doctor (own scope) is refused too
  {
    method: 'post',
    path: () => '/api/v1/appointments/bulk-reschedule',
    permission: 'appointments:update',
    body: (c) => ({ provider_id: c.userId, date: '2030-01-07', appointment_ids: [(c as MatrixCtx).appointmentId], action: 'move', target_date: '2030-01-08', preview: true }),
    allowed: (slug) => DEFAULT_ROLE_GRANTS[slug].some((g) => g.resource === 'appointments' && g.action === 'update' && g.scope === 'all'),
  },
  // Owner 2026-10-23 (MVP v1.37 §8 rule 23): the walk-in check-in — Appointments Update and Create (a role without the provider
  // flag gets 400 for its own id as the provider, never 403)
  { method: 'post', path: () => '/api/v1/appointments/walk-in', permission: ['appointments:update', 'appointments:create'], body: (c) => ({ patient_id: (c as MatrixCtx).patientId, provider_id: c.userId }) },
  { method: 'get', path: () => '/api/v1/users', permission: 'users:read' },
  { method: 'get', path: (c) => `/api/v1/users/${c.userId}`, permission: 'users:read' },
  { method: 'put', path: (c) => `/api/v1/users/${c.userId}`, permission: 'users:write', body: () => ({ phone: '+966500000011' }) },
  { method: 'get', path: () => '/api/v1/roles', permission: 'roles:read' },
  { method: 'get', path: () => '/api/v1/permissions', permission: 'roles:read' },
  { method: 'put', path: (c) => `/api/v1/roles/${c.customRoleId}`, permission: 'roles:write', body: () => ({ description: 'probe' }) },
  { method: 'get', path: () => '/api/v1/audit-logs', permission: 'audit_logs:read' },
  { method: 'get', path: (c) => `/api/v1/audit-logs/user/${c.userId}`, permission: 'audit_logs:read' },
  { method: 'get', path: () => '/api/v1/patients', permission: 'patients:read' },
  { method: 'get', path: () => '/api/v1/patients/search?q=Pro', permission: 'patients:read' },
  { method: 'get', path: () => '/api/v1/patients/tags', permission: 'patients:read' },
  { method: 'get', path: (c) => `/api/v1/patients/${c.patientId}`, permission: 'patients:read' },
  // 021 US1 (MVP v1.16 §7 rules 8 and 11): the hub's summary and the paged timeline
  { method: 'get', path: (c) => `/api/v1/patients/${c.patientId}/summary`, permission: 'patients:read' },
  { method: 'get', path: (c) => `/api/v1/patients/${c.patientId}/timeline?limit=5`, permission: 'patients:read' },
  // 021 US2 (MVP v1.16 §7 rule 10): one tooth's history; its kinds follow the caller's other read grants
  { method: 'get', path: (c) => `/api/v1/patients/${c.patientId}/teeth/3/history`, permission: 'dental_chart:read' },
  // 021 US19 (MVP v1.16 §7 rule 13, §20 v1.16 note): coverage is read with Patients Read and recorded with Patients Update
  { method: 'get', path: (c) => `/api/v1/patients/${c.patientId}/coverage`, permission: 'patients:read' },
  { method: 'put', path: (c) => `/api/v1/patients/${c.patientId}/coverage`, permission: 'patients:update', body: () => ({ file_type: 'cash' }) },
  { method: 'get', path: (c) => `/api/v1/patients/${c.patientId}/coverages`, permission: 'patients:read' },
  // 021 US18 (MVP v1.16 §7 rule 12, §20 v1.16 note): the patient's photo — Patients Update uploads (no file: 400), Patients Read reads (404 without one)
  { method: 'post', path: (c) => `/api/v1/patients/${c.patientId}/photo`, permission: 'patients:update' },
  { method: 'get', path: (c) => `/api/v1/patients/${c.patientId}/photo`, permission: 'patients:read' },
  // … the insurance companies: every role reads, Owner, Admin and Accountant maintain them
  { method: 'get', path: () => '/api/v1/insurance-companies', permission: 'insurance_companies:read' },
  { method: 'post', path: () => '/api/v1/insurance-companies', permission: 'insurance_companies:write', body: () => ({ name: `Probe insurer ${Math.random().toString(36).slice(2, 8)}` }) },
  { method: 'put', path: (c) => `/api/v1/insurance-companies/${c.insuranceCompanyId}`, permission: 'insurance_companies:write', body: () => ({ name_ar: 'شركة اختبار' }) },
  // 021 US13: POST /report-events checks the subject's read grant per kind — probed here with kind 'visit' (encounters:read)
  { method: 'post', path: () => '/api/v1/report-events', permission: 'encounters:read', body: (c) => ({ kind: 'visit', patient_id: (c as MatrixCtx).patientId, subject_id: (c as MatrixCtx).encounterId, format: 'pdf' }) },
  { method: 'post', path: () => '/api/v1/patients', permission: 'patients:create', body: (c) => ({ branch_id: c.branchId, first_name: 'Probe', last_name: 'P', phone: `+9665${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` }) },
  { method: 'put', path: (c) => `/api/v1/patients/${c.patientId}`, permission: 'patients:update', body: () => ({ city: 'Riyadh' }) },
  { method: 'delete', path: (c) => `/api/v1/patients/${c.patientId}`, permission: 'patients:delete' },
  // 017-clinical-findings contracts/endpoints.md § Test registration
  { method: 'get', path: () => '/api/v1/clinical-catalog', permission: [] },
  { method: 'get', path: () => '/api/v1/clinical-catalog/patient-options', permission: ['patients:create', 'patients:update'], any: true },
  { method: 'post', path: () => '/api/v1/clinical-catalog', permission: 'clinical_catalog:write', body: () => ({ kind: 'diagnosis', name: 'Probe entry', name_ar: 'بند اختبار', code: `X${Math.random().toString(36).slice(2, 8).toUpperCase()}` }) },
  { method: 'put', path: (c) => `/api/v1/clinical-catalog/${(c as MatrixCtx).catalogItemId}`, permission: 'clinical_catalog:write', body: () => ({ name_ar: 'بند اختبار معدل' }) },
  { method: 'post', path: (c) => `/api/v1/clinical-catalog/${(c as MatrixCtx).catalogItemId}/deactivate`, permission: 'clinical_catalog:write' },
  { method: 'post', path: (c) => `/api/v1/clinical-catalog/${(c as MatrixCtx).catalogItemId}/activate`, permission: 'clinical_catalog:write' },
  // 040 (MVP v1.36 §3 S6–S10): every role lists and keeps its own suggestions (Read); clinic-wide rows need Write — the
  // PUT / DELETE probes hit a clinic-wide row, refused without Write even after the Owner's probe deleted it.
  { method: 'get', path: () => '/api/v1/text-suggestions?context=chief_complaint', permission: 'text_suggestions:read' },
  { method: 'get', path: () => '/api/v1/text-suggestions/manage', permission: [] },
  {
    method: 'post',
    path: () => '/api/v1/text-suggestions',
    permission: 'text_suggestions:read',
    body: () => ({ context: 'clinical_notes', language: 'en', title: 'Probe', body: 'Probe sentence.', scope: 'mine' }),
  },
  {
    method: 'post',
    path: () => '/api/v1/text-suggestions',
    permission: 'text_suggestions:write',
    body: () => ({ context: 'clinical_notes', language: 'en', title: 'Probe', body: 'Probe sentence.', scope: 'clinic' }),
  },
  { method: 'put', path: (c) => `/api/v1/text-suggestions/${(c as MatrixCtx).textSuggestionId}`, permission: 'text_suggestions:write', body: () => ({ title: 'Probe edit' }) },
  { method: 'delete', path: (c) => `/api/v1/text-suggestions/${(c as MatrixCtx).textSuggestionId}`, permission: 'text_suggestions:write' },
  { method: 'get', path: () => '/api/v1/encounters', permission: 'encounters:read' },
  { method: 'get', path: (c) => `/api/v1/encounters/${c.encounterId}`, permission: 'encounters:read' },
  { method: 'post', path: () => '/api/v1/encounters', permission: 'encounters:create', body: (c) => ({ patient_id: (c as MatrixCtx).patientId }) },
  { method: 'put', path: (c) => `/api/v1/encounters/${c.encounterId}`, permission: 'encounters:update', body: () => ({ clinical_notes: 'probe' }) },
  // 021 US4 (MVP v1.16 §9 rule 20): the follow-up stays editable after completion — Encounters Update with its scope
  { method: 'put', path: (c) => `/api/v1/encounters/${c.encounterId}/follow-up`, permission: 'encounters:update', body: () => ({ follow_up_notes: 'probe' }) },
  // 021 US20 (MVP v1.16 §9 rule 24): Treatment finished — Encounters Update with its scope
  { method: 'put', path: (c) => `/api/v1/encounters/${c.encounterId}/case`, permission: 'encounters:update', body: () => ({ closed: false }) },
  // 021 US8 (MVP v1.16 §9 rule 22, §20 v1.16 note): listing needs Encounters Read + Dental Chart Read. Dismissing needs the grant that
  // writes the finding kind: the gate is any-of (update | record_findings), but every rule of the table names a diagnosis, so the
  // replay is Encounters Update — an assistant passes the gate and is refused 403 by the per-kind rule.
  { method: 'get', path: (c) => `/api/v1/encounters/${c.encounterId}/finding-suggestions`, permission: ['encounters:read', 'dental_chart:read'] },
  { method: 'post', path: (c) => `/api/v1/encounters/${c.encounterId}/finding-suggestions/dismiss`, permission: 'encounters:update', body: () => ({ rule_key: 'calculus', tooth_number: 14 }) },
  // 017: finding writes are any-of (encounters:update | encounters:record_findings); the probes are symptoms, which either grant may record.
  { method: 'post', path: (c) => `/api/v1/encounters/${c.encounterId}/diagnoses`, permission: ['encounters:update', 'encounters:record_findings'], any: true, body: () => ({ kind: 'symptom', name: 'Probe symptom' }) },
  { method: 'get', path: (c) => `/api/v1/encounters/${c.encounterId}/diagnoses`, permission: 'encounters:read' },
  { method: 'put', path: (c) => `/api/v1/diagnoses/${c.diagnosisId}`, permission: ['encounters:update', 'encounters:record_findings'], any: true, body: () => ({ notes: 'probe' }) },
  { method: 'delete', path: (c) => `/api/v1/diagnoses/${c.diagnosisId}`, permission: ['encounters:update', 'encounters:record_findings'], any: true },
  { method: 'post', path: (c) => `/api/v1/encounters/${c.encounterId}/procedures`, permission: 'encounters:update', body: () => ({ name: 'Probe procedure', unit_price: 10 }) },
  { method: 'get', path: (c) => `/api/v1/encounters/${c.encounterId}/procedures`, permission: 'encounters:read' },
  { method: 'put', path: (c) => `/api/v1/procedures/${c.procedureId}`, permission: 'encounters:update', body: () => ({ notes: 'probe' }) },
  { method: 'get', path: () => '/api/v1/services', permission: [] },
  // 022 US1 (MVP v1.17 §20 *Services*): the price list, its categories, the billing settings and provider fees.
  { method: 'post', path: () => '/api/v1/services', permission: 'services:write', body: () => ({ name: `Probe service ${Math.random().toString(36).slice(2, 8)}`, default_price: 10 }) },
  { method: 'post', path: () => '/api/v1/services/copy-from-branch', permission: 'services:write', body: () => ({ from_branch_id: '00000000-0000-4000-8000-000000000000' }) },
  { method: 'put', path: (c) => `/api/v1/services/${(c as MatrixCtx).serviceId}`, permission: 'services:write', body: () => ({ description: 'probe' }) },
  { method: 'delete', path: (c) => `/api/v1/services/${(c as MatrixCtx).serviceId}`, permission: 'services:write' },
  { method: 'get', path: () => '/api/v1/service-categories', permission: [] },
  { method: 'post', path: () => '/api/v1/service-categories', permission: 'services:write', body: () => ({ name: `Probe category ${Math.random().toString(36).slice(2, 8)}` }) },
  { method: 'put', path: (c) => `/api/v1/service-categories/${(c as MatrixCtx).serviceCategoryId}`, permission: 'services:write', body: () => ({ name_ar: 'اختبار' }) },
  { method: 'get', path: () => '/api/v1/billing-settings', permission: 'services:read' },
  { method: 'put', path: () => '/api/v1/billing-settings', permission: 'billing_settings:write', body: () => ({ payment_terms_days: 0 }) },
  { method: 'put', path: (c) => `/api/v1/users/${c.userId}/fees`, permission: 'billing_settings:write', body: () => ({ follow_up_fee: 50 }) },
  // 022 US2 (§20 *Invoices*): read / create / update — editing a draft's lines and header, refresh and issue need Invoices Create (owner
  // decision 2026-10-07: the front desk issues); cancel and credit notes Invoices Update. The issue, cancel and line probes may answer 409
  // once an earlier one ran, never 403
  { method: 'get', path: () => '/api/v1/invoices', permission: 'invoices:read' },
  { method: 'get', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}`, permission: 'invoices:read' },
  { method: 'post', path: () => '/api/v1/invoices', permission: 'invoices:create', body: (c) => ({ patient_id: (c as MatrixCtx).patientId, items: [{ description: 'Probe line', unit_price: 10 }] }) },
  { method: 'post', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/invoice`, permission: 'invoices:create' },
  // 037 (MVP v1.33 §12 rule 28): the appointment's check-in invoice — an allowed role is refused by state or fee (409/422), never 403
  { method: 'post', path: (c) => `/api/v1/appointments/${(c as MatrixCtx).appointmentId}/invoice`, permission: 'invoices:create' },
  // MVP v1.17 §12 rule 27 (revised 2026-10-08): *Mark no charge* — the probe visit is in progress, so an allowed role gets 409, never 403
  { method: 'post', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/no-charge`, permission: 'invoices:update', body: () => ({ note: 'matrix probe' }) },
  // Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation among the visit's services — a doctor's other visits answer 404, never 403
  { method: 'get', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/consultation`, permission: 'invoices:read' },
  // 052 (MVP v1.50 §12 rules 35, 38): *Send bill* on the open probe visit (Invoices Send — the doctor's other visits answer 404, never
  // 403) and the visit's services with their invoices (Invoices Read).
  { method: 'post', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/bill`, permission: 'invoices:send', body: () => ({ bill_as: 'cash' }) },
  { method: 'get', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/billing`, permission: 'invoices:read' },
  { method: 'get', path: () => '/api/v1/billing/visits-to-invoice', permission: 'invoices:read' },
  { method: 'get', path: () => '/api/v1/billing/visits-to-invoice?state=stale_draft', permission: 'invoices:read' },
  { method: 'put', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}`, permission: 'invoices:create', body: () => ({ notes: 'probe' }) },
  { method: 'post', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}/items`, permission: 'invoices:create', body: () => ({ description: 'Probe', unit_price: 5 }) },
  { method: 'put', path: (c) => `/api/v1/invoice-items/${(c as MatrixCtx).invoiceItemId}`, permission: 'invoices:create', body: () => ({ description: 'Probe edit' }) },
  { method: 'post', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}/refresh`, permission: 'invoices:create' },
  { method: 'post', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}/issue`, permission: 'invoices:create' },
  { method: 'post', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}/cancel`, permission: 'invoices:update', body: () => ({ reason: 'matrix probe' }) },
  { method: 'delete', path: (c) => `/api/v1/invoice-items/${(c as MatrixCtx).invoiceItemId}`, permission: 'invoices:create' },
  // 022 US5: what a patient owes — Invoices Read (it was Patients Read)
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/balance`, permission: 'invoices:read' },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/outstanding`, permission: 'invoices:read' },
  // v1.63.11 (§12 rule 45): the account statement by doctor - Invoices Read; a doctor's summary scope gets their own tables only.
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/statement`, permission: 'invoices:read' },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/credit-notes`, permission: 'invoices:read' },
  // 022 US3: payments — the probe invoice is a draft, so an allowed role is refused by state (409), never by grant (403)
  { method: 'get', path: () => '/api/v1/payments', permission: 'payments:read' },
  // v1.63.12 (§12 rule 46): the data of the 80 mm collection ticket of one payment - **Payments Read, and the branch the invoice
  // belongs to** (#446, Owner's decision 2026-12-22). The `self` scope narrows the payments work lists (rule 37), not this document,
  // so the grant below is the whole of the permission; the branch is checked in `paymentTicket` and refuses with 403.
  { method: 'get', path: (c) => `/api/v1/payments/${(c as MatrixCtx).paymentId}/ticket`, permission: 'payments:read' },
  // v1.63.13 (§12 rule 47, §20): the cash count - read ((a) own), record, review, void (Owner only).
  { method: 'get', path: () => '/api/v1/billing/cash-position', permission: 'cash_counts:read' },
  { method: 'get', path: () => '/api/v1/cash-counts', permission: 'cash_counts:read' },
  { method: 'get', path: () => '/api/v1/cash-counts/00000000-0000-4000-8000-0000000000ca', permission: 'cash_counts:read' },
  { method: 'post', path: () => '/api/v1/cash-counts', permission: 'cash_counts:record', body: () => ({}) },
  { method: 'post', path: () => '/api/v1/cash-counts/00000000-0000-4000-8000-0000000000ca/review', permission: 'cash_counts:review', body: () => ({ resolution: 'accepted', note: 'Probe note' }) },
  { method: 'post', path: () => '/api/v1/cash-counts/00000000-0000-4000-8000-0000000000ca/void', permission: 'cash_counts:void', body: () => ({ reason: 'Probe reason' }) },
  { method: 'post', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}/payments`, permission: 'payments:create', body: () => ({ amount: '1.00', payment_method: 'cash' }) },
  // 022 US6-US8: plan invoices (a draft plan answers 409 to an allowed role), refunds, credit notes (draft invoice: 409), insurer receivables and payments
  { method: 'get', path: (c) => `/api/v1/treatment-plans/${(c as MatrixCtx).planId}/invoices`, permission: 'invoices:read' },
  { method: 'post', path: (c) => `/api/v1/treatment-plans/${(c as MatrixCtx).planId}/invoices`, permission: 'invoices:create', body: () => ({ scope: 'plan' }) },
  { method: 'post', path: (c) => `/api/v1/payments/${(c as MatrixCtx).paymentId}/refund`, permission: 'payments:refund', body: () => ({ amount: '1.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' }) },
  { method: 'get', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}/credit-notes`, permission: 'invoices:read' },
  { method: 'post', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}/credit-notes`, permission: 'invoices:update', body: () => ({ reason: 'matrix probe', patient_amount: '1.00' }) },
  // 063: credit what remains and reissue - Invoices Update and Invoices Create together (the fixture invoice is a draft, so an allowed role gets a 409, never a 403).
  { method: 'post', path: (c) => `/api/v1/invoices/${(c as MatrixCtx).invoiceId}/credit-and-reissue`, permission: ['invoices:update', 'invoices:create'], body: () => ({ reason: 'matrix probe' }) },
  // v1.63.8 (§12 rule 44): the return request - asking is Invoices Request return, the queue and the decisions Invoices Update (unknown ids: an allowed role gets a 404, never a 403).
  { method: 'post', path: () => '/api/v1/procedures/00000000-0000-4000-8000-000000000000/return-requests', permission: 'invoices:request_return', body: () => ({ reason: 'matrix probe', kind: 'whole' }) },
  { method: 'get', path: () => '/api/v1/return-requests', permission: 'invoices:update' },
  { method: 'get', path: () => '/api/v1/return-requests/mine', permission: 'invoices:request_return' },
  { method: 'post', path: () => '/api/v1/return-requests/00000000-0000-4000-8000-000000000000/approve', permission: 'invoices:update', body: () => ({}) },
  { method: 'post', path: () => '/api/v1/return-requests/00000000-0000-4000-8000-000000000000/decline', permission: 'invoices:update', body: () => ({ reason: 'matrix probe' }) },
  { method: 'post', path: () => '/api/v1/return-requests/00000000-0000-4000-8000-000000000000/withdraw', permission: 'invoices:request_return', body: () => ({}) },
  { method: 'post', path: (c) => `/api/v1/invoices/${c.invoiceId}/settlements`, permission: ['invoices:update', 'invoices:discount'], any: true },
  { method: 'get', path: () => '/api/v1/invoice-discount-requests', permission: ['invoices:update', 'invoices:discount', 'billing_settings:write'] },
  { method: 'get', path: () => '/api/v1/invoice-discount-requests/mine', permission: 'invoices:discount' },
  { method: 'post', path: () => '/api/v1/invoice-discount-requests/00000000-0000-4000-8000-000000000000/approve', permission: ['invoices:update', 'invoices:discount', 'billing_settings:write'] },
  { method: 'post', path: () => '/api/v1/invoice-discount-requests/00000000-0000-4000-8000-000000000000/decline', permission: ['invoices:update', 'invoices:discount', 'billing_settings:write'], body: () => ({ reason: 'matrix probe' }) },
  { method: 'post', path: () => '/api/v1/invoice-discount-requests/00000000-0000-4000-8000-000000000000/withdraw', permission: 'invoices:discount' },
  // 050 (MVP v1.48 §12 rule 22, §20): the receivables and the insurer-payment list are Income Read (never the Receptionist).
  { method: 'get', path: (c) => `/api/v1/insurance-companies/${(c as MatrixCtx).insuranceCompanyId}/receivables`, permission: 'income:read' },
  { method: 'get', path: () => '/api/v1/insurer-payments', permission: 'income:read' },
  { method: 'get', path: () => '/api/v1/billing/cash-summary', permission: 'payments:read' },
  // 050 (§12 rule 37): one's collections — Payments Read of any scope (the Receptionist's (a) reads her own).
  { method: 'get', path: () => '/api/v1/billing/collections', permission: 'payments:read' },
  // 060: the desk's bills to collect — Invoices Read and Payments Create.
  { method: 'get', path: () => '/api/v1/billing/to-collect', permission: ['invoices:read', 'payments:create'] },
  // no provider_id: a doctor reads themselves, the others get the picker list — 050: Income Read (was Invoices Read).
  { method: 'get', path: () => '/api/v1/billing/provider-income', permission: 'income:read' },
  // 025 US1-US2 (MVP v1.20 §15 rule 3, contracts/endpoints.md *Auth matrix*): Reports Read — the dashboard and the
  // revenue reports answer every scope (`all`, the doctor's `summary`, the accountant's `financial`).
  { method: 'get', path: () => '/api/v1/reports/dashboard', permission: 'reports:read', allowed: readsRevenueReports },
  { method: 'get', path: () => '/api/v1/reports/revenue', permission: 'reports:read', allowed: readsRevenueReports },
  { method: 'get', path: () => '/api/v1/reports/revenue/by-doctor', permission: 'reports:read', allowed: readsRevenueReports },
  { method: 'get', path: () => '/api/v1/reports/revenue/by-service', permission: 'reports:read', allowed: readsRevenueReports },
  // 025 US3: the outstanding list — `all` and the accountant's `financial`; the doctor's `summary` is refused.
  { method: 'get', path: () => '/api/v1/reports/outstanding', permission: 'reports:read', allowed: readsOutstandingReport },
  { method: 'get', path: () => '/api/v1/reports/historical-refund-debt', permission: 'reports:read', allowed: (slug) => slug === 'owner' },
  // 025 US4: appointments and no-shows — `all` and the doctor's own `summary`; the accountant's `financial` is refused.
  { method: 'get', path: () => '/api/v1/reports/appointments', permission: 'reports:read', allowed: readsPracticeReports },
  { method: 'get', path: () => '/api/v1/reports/no-shows', permission: 'reports:read', allowed: readsPracticeReports },
  // 025 US5: the patient report — `all` and the doctor's own; the accountant is refused.
  { method: 'get', path: () => '/api/v1/reports/patients', permission: 'reports:read', allowed: readsPracticeReports },
  { method: 'post', path: () => '/api/v1/insurer-payments', permission: 'invoices:update', body: (c) => ({ insurance_company_id: (c as MatrixCtx).insuranceCompanyId, amount: '1.00', method: 'bank_transfer', allocations: [] }) },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/dental-chart`, permission: 'dental_chart:read' },
  { method: 'post', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/dental-chart`, permission: 'dental_chart:write', body: () => ({}) },
  { method: 'put', path: (c) => `/api/v1/dental-charts/${(c as MatrixCtx).dentalChartId}`, permission: 'dental_chart:write', body: () => ({ notes: 'probe' }) },
  { method: 'get', path: (c) => `/api/v1/dental-charts/${(c as MatrixCtx).dentalChartId}/teeth`, permission: 'dental_chart:read' },
  { method: 'put', path: (c) => `/api/v1/teeth/${(c as MatrixCtx).toothId}`, permission: 'dental_chart:write', body: () => ({ notes: 'probe' }) },
  { method: 'post', path: (c) => `/api/v1/teeth/${(c as MatrixCtx).toothId}/conditions`, permission: 'dental_chart:write', body: () => ({ condition: 'caries', severity: 'mild' }) },
  { method: 'post', path: (c) => `/api/v1/dental-charts/${(c as MatrixCtx).dentalChartId}/conditions/bulk`, permission: 'dental_chart:write', body: (c) => ({ tooth_ids: [(c as MatrixCtx).toothId], condition: 'calculus', severity: 'mild' }) },
  { method: 'post', path: (c) => `/api/v1/dental-charts/${(c as MatrixCtx).dentalChartId}/teeth/status/bulk`, permission: 'dental_chart:write', body: (c) => ({ tooth_ids: [(c as MatrixCtx).toothId], status: 'present' }) },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/documents/tooth-counts`, permission: 'documents:read' },
  { method: 'get', path: (c) => `/api/v1/teeth/${(c as MatrixCtx).toothId}/procedures`, permission: 'dental_chart:read' },
  { method: 'put', path: (c) => `/api/v1/tooth-conditions/${(c as MatrixCtx).conditionId}`, permission: 'dental_chart:write', body: () => ({ severity: 'moderate' }) },
  // 011 §11 (T065) — 17 treatment-plan routes.
  { method: 'post', path: () => '/api/v1/treatment-plans', permission: 'treatment_plans:write', body: (c) => ({ patient_id: (c as MatrixCtx).patientId, title: 'Matrix probe' }) },
  { method: 'get', path: () => '/api/v1/treatment-plans', permission: 'treatment_plans:read' },
  { method: 'get', path: (c) => `/api/v1/treatment-plans/${(c as MatrixCtx).planId}`, permission: 'treatment_plans:read' },
  { method: 'put', path: (c) => `/api/v1/treatment-plans/${(c as MatrixCtx).planId}`, permission: 'treatment_plans:write', body: () => ({ notes: 'probe' }) },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/treatment-plans`, permission: 'treatment_plans:read' },
  { method: 'post', path: (c) => `/api/v1/treatment-plans/${(c as MatrixCtx).planId}/phases`, permission: 'treatment_plans:write', body: () => ({ name: 'Probe phase' }) },
  { method: 'put', path: (c) => `/api/v1/treatment-phases/${(c as MatrixCtx).phaseId}`, permission: 'treatment_plans:write', body: () => ({ description: 'probe' }) },
  { method: 'post', path: (c) => `/api/v1/treatment-phases/${(c as MatrixCtx).phaseId}/procedures`, permission: 'treatment_plans:write', body: (c) => ({ service_id: (c as MatrixCtx).serviceId, name: 'Probe item' }) },
  { method: 'post', path: (c) => `/api/v1/treatment-phases/${(c as MatrixCtx).phaseId}/procedures/bulk`, permission: 'treatment_plans:write', body: (c) => ({ service_id: (c as MatrixCtx).serviceId, tooth_numbers: [3] }) },
  { method: 'put', path: (c) => `/api/v1/planned-procedures/${(c as MatrixCtx).itemId}`, permission: 'treatment_plans:write', body: () => ({ notes: 'probe' }) },
  { method: 'post', path: (c) => `/api/v1/treatment-plans/${(c as MatrixCtx).planId}/present`, permission: 'treatment_plans:write' },
  { method: 'post', path: (c) => `/api/v1/treatment-plans/${(c as MatrixCtx).presentedPlanId}/accept`, permission: 'treatment_plans:write', body: () => ({ acknowledgment_method: 'verbal' }) },
  { method: 'post', path: (c) => `/api/v1/planned-procedures/${(c as MatrixCtx).itemId}/complete`, permission: 'treatment_plans:write' },
  { method: 'post', path: (c) => `/api/v1/treatment-plans/${(c as MatrixCtx).presentedPlanId}/amend`, permission: 'treatment_plans:write' },
  { method: 'post', path: (c) => `/api/v1/treatment-plans/${(c as MatrixCtx).planId}/cancel`, permission: 'treatment_plans:write', body: () => ({ reason: 'matrix probe cleanup' }) },
  { method: 'delete', path: (c) => `/api/v1/planned-procedures/${(c as MatrixCtx).itemId}`, permission: 'treatment_plans:write' },
  { method: 'delete', path: (c) => `/api/v1/treatment-phases/${(c as MatrixCtx).phaseId}`, permission: 'treatment_plans:write' },
  // 012-documents contracts/endpoints.md § RBAC replay additions
  { method: 'post', path: () => '/api/v1/documents/upload', permission: 'documents:upload', body: (c) => ({ patient_id: (c as MatrixCtx).patientId, category: 'other' }) },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/documents`, permission: 'documents:read' },
  { method: 'get', path: (c) => `/api/v1/documents/${(c as MatrixCtx).documentId}`, permission: 'documents:read' },
  { method: 'get', path: (c) => `/api/v1/documents/${(c as MatrixCtx).documentId}/download`, permission: 'documents:read' },

  // 019 periodontal charting (MVP v1.12 §20): reopen is Owner/Admin only, the rest also doctor and assistant
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/perio-exams`, permission: 'perio_chart:read' },
  { method: 'post', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/perio-exams`, permission: 'perio_chart:write', body: () => ({}) },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/perio-history`, permission: 'perio_chart:read' },
  { method: 'get', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}`, permission: 'perio_chart:read' },
  { method: 'put', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}`, permission: 'perio_chart:write', body: () => ({ notes: 'probe' }) },
  { method: 'put', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}/teeth/3`, permission: 'perio_chart:write', body: () => ({ mobility: 1 }) },
  { method: 'post', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}/complete`, permission: 'perio_chart:write' },
  // 021 US11 (FR-071-078): suggested/confirmed 2018 classification + recall interval, exam already completed above.
  { method: 'get', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}/assessment`, permission: 'perio_chart:read' },
  { method: 'put', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}/assessment`, permission: 'perio_chart:write', body: () => ({ teeth_lost_perio: 0 }) },
  { method: 'post', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}/reopen`, permission: 'perio_chart:reopen' },
  {
    method: 'post',
    path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}/copy`,
    permission: 'perio_chart:write',
    body: () => ({ layers: ['mobility'] }),
  },
  { method: 'delete', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}/copy?layers=mobility`, permission: 'perio_chart:write' },
  { method: 'delete', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}`, permission: 'perio_chart:write' },

  // 020 front-desk intake (MVP v1.15 §20). Reading on the appointment also needs record_intake or encounters:read; every default
  // role that reads appointments holds record_intake (the custom-role case is in tests/intake/appointment-intake.test.ts).
  { method: 'get', path: (c) => `/api/v1/appointments/${(c as MatrixCtx).appointmentId}/intake`, permission: 'appointments:read' },
  { method: 'put', path: (c) => `/api/v1/appointments/${(c as MatrixCtx).appointmentId}/intake`, permission: ['appointments:read', 'encounters:record_intake'], body: () => ({ pulse: 72 }) },
  { method: 'get', path: (c) => `/api/v1/encounters/${c.encounterId}/intake`, permission: 'encounters:read' },
  { method: 'put', path: (c) => `/api/v1/encounters/${c.encounterId}/intake`, permission: ['encounters:read', 'encounters:record_intake'], body: () => ({ pulse: 72 }) },
  { method: 'get', path: () => '/api/v1/follow-ups', permission: 'follow_ups:read' },

  // 021 US15 (MVP v1.16 §10 rule P23, §20 v1.16 note): research analytics — Owner/Admin/Doctor only.
  { method: 'get', path: (c) => `/api/v1/perio-exams/${(c as MatrixCtx).perioExamId}/surface-areas`, permission: 'perio_chart:analyze' },
  {
    method: 'get',
    path: (c) => `/api/v1/perio-analytics/calibration?exam_a=${(c as MatrixCtx).perioExamId}&exam_b=${(c as MatrixCtx).perioExamId}`,
    permission: 'perio_chart:analyze',
  },
  {
    method: 'get',
    path: (c) => `/api/v1/perio-analytics/change?exam_a=${(c as MatrixCtx).perioExamId}&exam_b=${(c as MatrixCtx).perioExamId}`,
    permission: 'perio_chart:analyze',
  },
  // 038 (MVP v1.34 §27.5): dermatology — read and observe for Owner/Admin/Doctor/Assistant, write without the Assistant.
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/skin`, permission: 'derm_chart:read' },
  {
    method: 'post',
    path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/lesions`,
    permission: 'derm_chart:write',
    body: () => ({ body_site: 'arm', side: 'left', view: 'front', pos_x: 0.3, pos_y: 0.4, lesion_type: 'macule' }),
  },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/photo-consents`, permission: 'derm_chart:read' },
  {
    method: 'post',
    path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/photo-consents`,
    permission: 'derm_chart:observe',
    body: () => ({ clinical_record: true, teaching: false, publication: false, consented_on: '2026-01-02' }),
  },
  { method: 'get', path: (c) => `/api/v1/derm-lesions/${(c as MatrixCtx).lesionId}`, permission: 'derm_chart:read' },
  { method: 'patch', path: (c) => `/api/v1/derm-lesions/${(c as MatrixCtx).lesionId}`, permission: 'derm_chart:write', body: () => ({ note: 'probe' }) },
  { method: 'post', path: (c) => `/api/v1/derm-lesions/${(c as MatrixCtx).lesionId}/observations`, permission: 'derm_chart:observe', body: () => ({ observed_on: '2026-01-02' }) },
  {
    method: 'post',
    path: (c) => `/api/v1/derm-lesions/${(c as MatrixCtx).lesionId}/photos`,
    permission: ['derm_chart:observe', 'documents:upload'],
    attach: () => ({ field: 'file', filename: 'lesion.png', content: PNG }),
  },
  { method: 'post', path: (c) => `/api/v1/derm-lesions/${(c as MatrixCtx).lesionId}/biopsies`, permission: 'derm_chart:write', body: () => ({ taken_on: '2026-01-02', method: 'shave' }) },
  {
    method: 'post',
    path: (c) => `/api/v1/derm-biopsies/${(c as MatrixCtx).dermBiopsyId}/result`,
    permission: 'derm_chart:write',
    body: () => ({ resulted_on: '2026-01-05', diagnosis_text: 'Probe', margins: 'clear' }),
  },
  {
    method: 'post',
    path: (c) => `/api/v1/derm-biopsies/${(c as MatrixCtx).dermBiopsyId}/notified`,
    permission: 'derm_chart:write',
    body: () => ({ patient_informed_on: '2026-01-06', patient_informed_how: 'phone' }),
  },
  { method: 'post', path: (c) => `/api/v1/derm-biopsies/${(c as MatrixCtx).dermBiopsyId}/cancel`, permission: 'derm_chart:write', body: () => ({ reason: 'Probe reason' }) },
  { method: 'post', path: (c) => `/api/v1/derm-photo-consents/${(c as MatrixCtx).dermConsentId}/withdraw`, permission: 'derm_chart:observe', body: () => ({}) },
  { method: 'get', path: (c) => `/api/v1/procedures/${(c as MatrixCtx).procedureId || randomUUID()}/derm-settings`, permission: 'derm_chart:read' },
  {
    method: 'put',
    path: (c) => `/api/v1/procedures/${(c as MatrixCtx).procedureId || randomUUID()}/derm-settings`,
    permission: 'derm_chart:write',
    body: () => ({ kind: 'cryotherapy', settings: { cycles: 1 } }),
  },
  { method: 'delete', path: (c) => `/api/v1/derm-lesions/${(c as MatrixCtx).lesionId}/photos/${randomUUID()}`, permission: 'derm_chart:write' },
  { method: 'delete', path: (c) => `/api/v1/derm-lesions/${(c as MatrixCtx).lesionId}`, permission: 'derm_chart:write' },
  // 053 (MVP v1.51 §20 *Prescriptions*, *Drug Catalog*): read and print for the clinical roles, write for Owner/Admin and the
  // Doctor (a) — the fixture visit is the Owner's, so an allowed Doctor gets 404 (not one of theirs), never 403. Issue, cancel and
  // correct probe an unknown id (404): issuing needs a licence, which would answer its own 403 (RX3).
  { method: 'get', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/prescriptions`, permission: 'prescriptions:read' },
  { method: 'post', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/prescriptions`, permission: 'prescriptions:write', body: () => ({ items: [] }) },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/prescriptions`, permission: 'prescriptions:read' },
  // Phase 1b (RX16): Prescriptions Print opens one too — the Receptionist reaches today's issued ones only (the probe is a draft:
  // 404, never 403).
  { method: 'get', path: (c) => `/api/v1/prescriptions/${(c as MatrixCtx).prescriptionId}`, permission: ['prescriptions:read', 'prescriptions:print'], any: true },
  {
    method: 'put',
    path: (c) => `/api/v1/prescriptions/${(c as MatrixCtx).prescriptionId}`,
    permission: 'prescriptions:write',
    body: () => ({ expected_updated_at: '2030-01-01T00:00:00.000Z', notes: 'probe' }),
  },
  { method: 'post', path: () => `/api/v1/prescriptions/${randomUUID()}/issue`, permission: 'prescriptions:write', body: () => ({ acknowledged: [] }) },
  { method: 'post', path: () => `/api/v1/prescriptions/${randomUUID()}/cancel`, permission: 'prescriptions:write', body: () => ({ reason: 'Probe reason' }) },
  { method: 'post', path: () => `/api/v1/prescriptions/${randomUUID()}/correct`, permission: 'prescriptions:write', body: () => ({ reason: 'Probe reason' }) },
  { method: 'delete', path: () => `/api/v1/prescriptions/${randomUUID()}`, permission: 'prescriptions:write' },
  // v1.63.14 (§29, §20): visit documents - read, issue, cancel, correct, print the review notice, the detailed report, the wording and its confirmation (Owner only).
  { method: 'get', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/visit-documents`, permission: 'visit_documents:read' },
  { method: 'post', path: () => `/api/v1/encounters/${randomUUID()}/visit-documents`, permission: 'visit_documents:write', body: () => ({ kind: 'medical_report', body_en: 'A statement of at least twenty characters.' }) },
  { method: 'get', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/visit-documents/review-notice`, permission: 'visit_documents:print' },
  { method: 'get', path: (c) => `/api/v1/encounters/${(c as MatrixCtx).encounterId}/detailed-report`, permission: 'encounters:read' },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/visit-documents`, permission: 'visit_documents:read' },
  { method: 'get', path: () => `/api/v1/visit-documents/${randomUUID()}`, permission: ['visit_documents:read', 'visit_documents:print'], any: true },
  { method: 'post', path: () => `/api/v1/visit-documents/${randomUUID()}/cancel`, permission: 'visit_documents:write', body: () => ({ reason: 'Probe reason' }) },
  { method: 'post', path: () => `/api/v1/visit-documents/${randomUUID()}/correct`, permission: 'visit_documents:write', body: () => ({ reason: 'Probe reason' }) },
  { method: 'get', path: () => '/api/v1/visit-document-templates', permission: [] },
  { method: 'put', path: () => '/api/v1/visit-document-templates/review_notice', permission: 'visit_documents:wording', body: () => ({ body_en: 'Review on {{follow_up_date}}', body_ar: 'مراجعة {{follow_up_date}}' }) },
  { method: 'post', path: () => '/api/v1/visit-document-templates/review_notice/confirm', permission: 'visit_documents:confirm' },
  { method: 'get', path: () => '/api/v1/drug-catalog', permission: [] },
  { method: 'get', path: () => '/api/v1/drug-catalog?all=true&status=all', permission: [] },
  {
    method: 'post',
    path: () => '/api/v1/drug-catalog',
    permission: 'drug_catalog:write',
    body: () => ({ generic_name: `Probe drug ${Math.random().toString(36).slice(2, 6)}`, form: 'tablet', route: 'oral', strength: '10 mg' }),
  },
  { method: 'put', path: () => `/api/v1/drug-catalog/${randomUUID()}`, permission: 'drug_catalog:write', body: () => ({ default_dose: 1 }) },
  { method: 'post', path: () => `/api/v1/drug-catalog/${randomUUID()}/activate`, permission: 'drug_catalog:write' },
  { method: 'post', path: () => `/api/v1/drug-catalog/${randomUUID()}/deactivate`, permission: 'drug_catalog:write' },
  // 053 phase 1b (§20 v1.51, RX17): sending needs Prescriptions Print and Messages Send (the Assistant prints but cannot send) — an
  // unknown id: 404 for the allowed. RX18: sets — a prescriber's own (Prescriptions Write) or the clinic's (Drug Catalog Write).
  { method: 'post', path: () => `/api/v1/prescriptions/${randomUUID()}/send`, permission: ['prescriptions:print', 'messages:send'], body: () => ({ channel: 'sms' }) },
  { method: 'post', path: () => `/api/v1/prescriptions/${randomUUID()}/send/preview`, permission: ['prescriptions:print', 'messages:send'], body: () => ({ channel: 'sms' }) },
  { method: 'get', path: (c) => `/api/v1/prescription-sets?encounter_id=${(c as MatrixCtx).encounterId}`, permission: ['prescriptions:write', 'drug_catalog:write'], any: true },
  { method: 'get', path: () => '/api/v1/prescription-sets/manage', permission: [] },
  {
    method: 'post',
    path: () => '/api/v1/prescription-sets',
    permission: ['prescriptions:write', 'drug_catalog:write'],
    any: true,
    body: () => ({ name: `Probe set ${Math.random().toString(36).slice(2, 6)}`, items: [{ generic_name: 'Probe rinse', form: 'mouthwash', dose: 10, dose_unit: 'ml', frequency: 'bid', duration_days: 3 }] }),
  },
  { method: 'put', path: () => `/api/v1/prescription-sets/${randomUUID()}`, permission: ['prescriptions:write', 'drug_catalog:write'], any: true, body: () => ({ name: 'Probe' }) },
  { method: 'delete', path: () => `/api/v1/prescription-sets/${randomUUID()}`, permission: ['prescriptions:write', 'drug_catalog:write'], any: true },
  // 021 US15 (MVP v1.16 §10 rule P24): microbiology samples — Owner/Admin/Doctor/Assistant read+write.
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/microbiology-samples`, permission: 'microbiology:read' },
  {
    method: 'post',
    path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/microbiology-samples`,
    permission: 'microbiology:write',
    body: () => ({ sample_date: '2030-01-01' }),
  },
  { method: 'get', path: (c) => `/api/v1/microbiology-samples/${(c as MatrixCtx).microbiologySampleId}`, permission: 'microbiology:read' },
  {
    method: 'put',
    path: (c) => `/api/v1/microbiology-samples/${(c as MatrixCtx).microbiologySampleId}`,
    permission: 'microbiology:write',
    body: () => ({ notes: 'probe' }),
  },
  // 021 US14 (MVP v1.16 §16, FR-088-092, §20 v1.16 note): clinical data exchange — export (Owner/Admin, or a
  // doctor restricted to export_anonymised), export_cohort (Owner/Admin only) and import (Owner/Admin only).
  {
    method: 'get',
    path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/clinical-export`,
    permission: ['clinical_data:export', 'clinical_data:export_anonymised'],
    any: true,
    allowed: (slug) => slug === 'owner' || slug === 'admin',
  },
  {
    method: 'post',
    path: () => '/api/v1/clinical-exports/cohort',
    permission: 'clinical_data:export_cohort',
    body: () => ({ kind: 'chart', from: '2030-01-01', to: '2030-01-02', format: 'json' }),
  },
  {
    method: 'post',
    path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/clinical-imports`,
    permission: 'clinical_data:import',
    attach: () => ({ field: 'file', filename: 'bundle.json', content: Buffer.from('{}') }),
  },
  // 023 US4 (MVP v1.18 §20 *Message Templates*): Messages Send or Message Templates Write read the templates (picking one to send);
  // Message Templates Write (Owner, Admin) keeps them and the automation settings.
  { method: 'get', path: () => '/api/v1/message-templates', permission: ['messages:send', 'message_templates:write'], any: true },
  { method: 'get', path: (c) => `/api/v1/message-templates/${(c as MatrixCtx).messageTemplateId}`, permission: ['messages:send', 'message_templates:write'], any: true },
  {
    method: 'post',
    path: () => '/api/v1/message-templates',
    permission: 'message_templates:write',
    body: () => ({ name: 'Probe template', type: 'general', channel: 'sms', language: 'en', body: 'Hello {{patient_name}}' }),
  },
  { method: 'put', path: (c) => `/api/v1/message-templates/${(c as MatrixCtx).messageTemplateId}`, permission: 'message_templates:write', body: () => ({ name: 'Probe template edited' }) },
  { method: 'get', path: () => '/api/v1/plan', permission: 'plan:read' },
  // 028 US8 (MVP v1.23 §20, §25 P46): the Owner's Support access page.
  { method: 'get', path: () => '/api/v1/support-access', permission: 'support_access:read' },
  { method: 'put', path: () => '/api/v1/support-access', permission: 'support_access:manage', body: () => ({ setting: 'allowed_with_notice' }) },
  { method: 'post', path: () => '/api/v1/support-access/sessions/00000000-0000-4000-8000-0000000000aa/approve', permission: 'support_access:manage' },
  { method: 'post', path: () => '/api/v1/support-access/sessions/00000000-0000-4000-8000-0000000000aa/decline', permission: 'support_access:manage' },
  { method: 'post', path: () => '/api/v1/support-access/sessions/00000000-0000-4000-8000-0000000000aa/end', permission: 'support_access:manage' },
  // 032 (MVP v1.27 §20 Subscription Read / Manage — Owner only): the fixture clinic has no subscription, so the Owner's
  // writes answer 400 / 409 (never 403) and its card set-up opens a sandbox page.
  { method: 'get', path: () => '/api/v1/subscription', permission: 'subscription:read' },
  { method: 'get', path: () => '/api/v1/subscription/payments/00000000-0000-4000-8000-0000000000ab', permission: 'subscription:read' },
  { method: 'get', path: () => '/api/v1/subscription/invoices/00000000-0000-4000-8000-0000000000ab', permission: 'subscription:read' },
  { method: 'post', path: () => '/api/v1/subscription/checkout', permission: 'subscription:manage', body: () => ({ plan_id: '00000000-0000-4000-8000-0000000000ac', cycle: 'monthly' }) },
  { method: 'post', path: () => '/api/v1/subscription/pay', permission: 'subscription:manage' },
  { method: 'post', path: () => '/api/v1/subscription/preview-change', permission: 'subscription:manage', body: () => ({ plan_id: '00000000-0000-4000-8000-0000000000ac', cycle: 'monthly' }) },
  { method: 'post', path: () => '/api/v1/subscription/change', permission: 'subscription:manage', body: () => ({ plan_id: '00000000-0000-4000-8000-0000000000ac', cycle: 'monthly' }) },
  { method: 'delete', path: () => '/api/v1/subscription/scheduled-change', permission: 'subscription:manage' },
  { method: 'post', path: () => '/api/v1/subscription/cancel', permission: 'subscription:manage' },
  { method: 'post', path: () => '/api/v1/subscription/resume', permission: 'subscription:manage' },
  { method: 'post', path: () => '/api/v1/subscription/card', permission: 'subscription:manage' },
  // 063 (MVP v1.63 §12 rule 43, §20 *E-invoicing* Read — Owner, Admin, Accountant; Manage — Owner only): the clinic's ZATCA setup and its documents.
  { method: 'get', path: () => '/api/v1/einvoicing/status', permission: 'einvoicing:read' },
  { method: 'get', path: () => '/api/v1/einvoicing/documents', permission: 'einvoicing:read' },
  { method: 'get', path: () => '/api/v1/einvoicing/documents/00000000-0000-4000-8000-0000000000ad', permission: 'einvoicing:read' },
  { method: 'get', path: () => '/api/v1/einvoicing/documents/00000000-0000-4000-8000-0000000000ad/xml', permission: 'einvoicing:read' },
  { method: 'put', path: () => '/api/v1/einvoicing/settings', permission: 'einvoicing:manage', body: () => ({ legal_name: 'Probe' }) },
  { method: 'post', path: () => '/api/v1/einvoicing/onboarding/start', permission: 'einvoicing:manage' },
  { method: 'post', path: () => '/api/v1/einvoicing/onboarding/compliance-csid', permission: 'einvoicing:manage', body: () => ({ otp: '123456' }) },
  { method: 'post', path: () => '/api/v1/einvoicing/onboarding/compliance-checks', permission: 'einvoicing:manage' },
  { method: 'post', path: () => '/api/v1/einvoicing/onboarding/production-csid', permission: 'einvoicing:manage' },
  { method: 'post', path: () => '/api/v1/einvoicing/certificate/renew', permission: 'einvoicing:manage', body: () => ({ otp: '123456' }) },
  { method: 'post', path: () => '/api/v1/einvoicing/certificate/revoke', permission: 'einvoicing:manage', body: () => ({ confirm: true, reason: 'Probe reason' }) },
  { method: 'put', path: () => '/api/v1/einvoicing/switch', permission: 'einvoicing:manage', body: () => ({ enabled: false }) },
  { method: 'put', path: () => '/api/v1/einvoicing/emergency', permission: 'einvoicing:manage', body: () => ({ on: false, reason: 'Probe reason' }) },
  { method: 'post', path: () => '/api/v1/einvoicing/documents/00000000-0000-4000-8000-0000000000ad/retry', permission: 'einvoicing:manage' },
  { method: 'get', path: () => '/api/v1/communication-settings', permission: 'message_templates:write' },
  { method: 'put', path: () => '/api/v1/communication-settings', permission: 'message_templates:write', body: () => ({ window_start: '08:00' }) },
  { method: 'get', path: () => '/api/v1/communication/channels', permission: 'message_templates:write' },
  { method: 'post', path: () => '/api/v1/communication/channels/whatsapp/connect', permission: 'message_templates:write', body: () => ({ code: 'c', waba_id: '9000002', phone_number_id: '9100002' }) },
  // 023 US1 (MVP v1.18 §13 rules 11–20, §20 *Messages*): Messages Send previews and sends (a free text to the fixture patient);
  // Messages Read reads the patient's history — the doctor's summary scope only for their own patients (the fixture gives the
  // doctor an appointment with the patient, so the allowed doctor is not refused as *not own*).
  { method: 'post', path: () => '/api/v1/messages/preview', permission: 'messages:send', body: (c) => ({ patient_id: (c as MatrixCtx).patientId, channel: 'sms', body: 'Probe' }) },
  { method: 'post', path: () => '/api/v1/messages/send', permission: 'messages:send', body: (c) => ({ patient_id: (c as MatrixCtx).patientId, channel: 'sms', body: 'Probe' }) },
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/messages`, permission: 'messages:read' },
  // 023 US3 (MVP v1.18 §13 rules 18 and 20): the branch's message log — full Messages Read only (doctors: 403); resend of a
  // failed message (Messages Send) — every allowed role resends the same failed message (each a new one).
  { method: 'get', path: () => '/api/v1/messages', permission: 'messages:read', allowed: readsMessagesFully },
  { method: 'post', path: (c) => `/api/v1/messages/${(c as MatrixCtx).failedMessageId}/resend`, permission: 'messages:send' },
  // 023 US5 (MVP v1.18 §13 rule 13, §14): the communication preferences — Patients Read reads, Patients Update records.
  { method: 'get', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/consent`, permission: 'patients:read' },
  { method: 'put', path: (c) => `/api/v1/patients/${(c as MatrixCtx).patientId}/consent`, permission: 'patients:update', body: () => ({ marketing_opt_in: false }) },
  // 023 US7 (MVP v1.18 §13 rule 23, §20 note): the caller's own notifications — self-service, every role passes (someone
  // else's notification, or one that does not exist, is 404 — never 403).
  // 026 (D7, FR-020): a crash report — self-service, every role passes (any signed-in member may report one).
  { method: 'post', path: () => '/api/v1/client-errors', permission: [], body: () => ({ message: 'Probe crash', route: '/probe' }) },
  { method: 'get', path: () => '/api/v1/notifications', permission: [] },
  { method: 'put', path: () => '/api/v1/notifications/read-all', permission: [] },
  { method: 'put', path: () => `/api/v1/notifications/${randomUUID()}/read`, permission: [] },
  // 024 US1 (MVP v1.19 §14 rules 8 and 10, §20 *Segmentation*): Segmentation Read (Owner, Admin) previews a filter and reads
  // the builder's known values.
  { method: 'post', path: () => '/api/v1/segments/preview', permission: 'segmentation:read', body: () => ({ filters: { logic: 'AND', conditions: [] } }) },
  { method: 'get', path: () => '/api/v1/segments/options', permission: 'segmentation:read' },
  // 024 US2 (MVP v1.19 §14 rule 9): saved segments — Segmentation Read lists and opens, Segmentation Write saves, edits and
  // deletes (the DELETE probe removes its own throw-away segment: the first allowed role deletes it, the next gets 404).
  {
    method: 'post',
    path: () => '/api/v1/segments',
    permission: 'segmentation:write',
    body: () => ({ name: `Probe segment ${Math.random().toString(36).slice(2, 8)}`, filters: { logic: 'AND', conditions: [] } }),
  },
  { method: 'get', path: () => '/api/v1/segments', permission: 'segmentation:read' },
  { method: 'get', path: (c) => `/api/v1/segments/${(c as MatrixCtx).segmentId}`, permission: 'segmentation:read' },
  { method: 'put', path: (c) => `/api/v1/segments/${(c as MatrixCtx).segmentId}`, permission: 'segmentation:write', body: () => ({ description: 'Probe edit' }) },
  { method: 'delete', path: (c) => `/api/v1/segments/${(c as MatrixCtx).throwAwaySegmentId}`, permission: 'segmentation:write' },
  // 024 US3 (MVP v1.19 §14 rule 11): the CSV export — Segmentation Read.
  { method: 'post', path: (c) => `/api/v1/segments/${(c as MatrixCtx).segmentId}/export`, permission: 'segmentation:read', body: () => ({}) },
  // 024 US4 (MVP v1.19 §14 rule 12, §20 notes): a campaign's dry run and creation — Segmentation Write AND Messages Send
  // (all of them: the receptionist holds Messages Send only). Nobody of the fixture has marketing consent, so an allowed
  // role gets 422 `campaign.no_eligible_recipients` — the replay asserts only "not 403".
  {
    method: 'post',
    path: (c) => `/api/v1/segments/${(c as MatrixCtx).segmentId}/send-message/preview`,
    permission: ['segmentation:write', 'messages:send'],
    body: () => ({ channel: 'sms', content: { ar: { body: 'Probe offer' } } }),
  },
  {
    method: 'post',
    path: (c) => `/api/v1/segments/${(c as MatrixCtx).segmentId}/send-message`,
    permission: ['segmentation:write', 'messages:send'],
    body: () => ({ channel: 'sms', content: { ar: { body: 'Probe offer' } } }),
  },
  // 024 US5 (MVP v1.19 §14 rules 15–18, §20 notes): campaigns — Segmentation Read lists, opens and pages the recipients;
  // Segmentation Write AND Messages Send cancel (the first allowed role cancels the fixture's scheduled campaign, the
  // others get 409 `campaign.not_cancellable` — the replay asserts only "not 403").
  { method: 'get', path: () => '/api/v1/campaigns', permission: 'segmentation:read' },
  { method: 'get', path: (c) => `/api/v1/campaigns/${(c as MatrixCtx).campaignId}`, permission: 'segmentation:read' },
  { method: 'get', path: (c) => `/api/v1/campaigns/${(c as MatrixCtx).campaignId}/recipients`, permission: 'segmentation:read' },
  { method: 'post', path: (c) => `/api/v1/campaigns/${(c as MatrixCtx).campaignId}/cancel`, permission: ['segmentation:write', 'messages:send'] },
  // 026 US5 (D21, FR-043, §20): the patient-import module — Owner and Admin only (`patients:import`). The apply probe
  // enqueues a real job (never processed under Jest — no worker runs); the discard/undo probes run against the same
  // fixture import and only need "not 403".
  { method: 'get', path: () => '/api/v1/patient-imports', permission: 'patients:import' },
  {
    method: 'post',
    path: () => '/api/v1/patient-imports',
    permission: 'patients:import',
    body: (c) => ({ branch_id: c.branchId, file_name: 'probe.csv', header: ['First Name', 'Last Name', 'Phone'], rows: [['Probe', 'Row', '+966500099999']] }),
  },
  { method: 'get', path: (c) => `/api/v1/patient-imports/${(c as MatrixCtx).patientImportId}`, permission: 'patients:import' },
  { method: 'get', path: (c) => `/api/v1/patient-imports/${(c as MatrixCtx).patientImportId}/rows?group=ready`, permission: 'patients:import' },
  { method: 'post', path: (c) => `/api/v1/patient-imports/${(c as MatrixCtx).patientImportId}/apply`, permission: 'patients:import', body: () => ({ include_rows: [] }) },
  { method: 'post', path: (c) => `/api/v1/patient-imports/${(c as MatrixCtx).patientImportId}/discard`, permission: 'patients:import' },
  { method: 'post', path: (c) => `/api/v1/patient-imports/${(c as MatrixCtx).patientImportId}/undo`, permission: 'patients:import' },
];

const grants = (slug: SystemRoleSlug) => new Set(DEFAULT_ROLE_GRANTS[slug].map((g) => `${g.resource}:${g.action}`));

let documentsByRole: Record<SystemRoleSlug, { activeId: string; archivedId: string; deleteId: string }>;
let matrixTokens: Record<SystemRoleSlug, string>;

describe('spec §20 permission matrix', () => {
  let ctx: MatrixCtx;
  const tokens = {} as Record<SystemRoleSlug, string>;
  matrixTokens = tokens;

  beforeAll(async () => {
    await resetDb();
    const seeded = await seedOrgBranchAdmin();
    const patient = await prisma.patient.create({
      data: { branch_id: seeded.branchId, patient_number: 'P-MATRIX', first_name: 'Probe', last_name: 'Patient', phone: '+966500009999' },
    });
    const custom = await prisma.role.create({ data: { organization_id: seeded.organizationId, name: 'Probe', slug: 'probe' } });
    ctx = { ...seeded, patientId: patient.id, customRoleId: custom.id, encounterId: '', diagnosisId: '', procedureId: '', dentalChartId: '', toothId: '', conditionId: '', serviceId: '', planId: '', phaseId: '', itemId: '', presentedPlanId: '', documentId: '', catalogItemId: '', perioExamId: '', appointmentId: '', insuranceCompanyId: '', microbiologySampleId: '', serviceCategoryId: '', invoiceId: '', invoiceItemId: '', paymentId: '', messageTemplateId: '', failedMessageId: '', segmentId: '', throwAwaySegmentId: '', campaignId: '', patientImportId: '', lesionId: '', dermBiopsyId: '', dermConsentId: '', textSuggestionId: '', prescriptionId: '' };
    const userIds = {} as Record<SystemRoleSlug, string>;
    for (const slug of SYSTEM_ROLE_SLUGS) {
      const created = await createUserWithRoles(app, ctx, [slug]);
      tokens[slug] = created.token;
      userIds[slug] = created.userId;
    }
    // Spec §9 rule 8 / research R3: every replay fixture must be a provider, or the providers-only
    // gate would mask the matrix cell before the permission check runs (the dedicated 403 cases for
    // non-providers live in tests/encounters/create.test.ts).
    await prisma.user.updateMany({ data: { is_provider: true } });

    const encounter = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patient.id, provider_id: ctx.userId, created_by: ctx.userId,
        encounter_number: 'ENC-MATRIX', encounter_date: new Date('2030-01-01T00:00:00.000Z'), chief_complaint: 'Probe',
      },
    });
    const diagnosis = await prisma.diagnosis.create({ data: { encounter_id: encounter.id, patient_id: patient.id, kind: 'symptom', name: 'Probe symptom' } });
    const procedure = await prisma.procedure.create({
      data: { encounter_id: encounter.id, patient_id: patient.id, provider_id: ctx.userId, name: 'Probe procedure', unit_price: 10, total_price: 10 },
    });
    const catalogItem = await prisma.clinicalCatalogItem.create({
      data: { organization_id: ctx.organizationId, kind: 'diagnosis', code_system: 'local', code: 'PROBE1', name: 'Probe entry', name_ar: 'بند', search_text: 'probe1 probe entry بند' },
    });
    ctx.catalogItemId = catalogItem.id;
    ctx.textSuggestionId = (
      await prisma.textSuggestion.create({
        data: { organization_id: ctx.organizationId, context: 'chief_complaint', language: 'en', title: 'Matrix row', body: 'Matrix sentence.', search_text: 'matrix row matrix sentence.' },
      })
    ).id;
    ctx.encounterId = encounter.id;
    ctx.diagnosisId = diagnosis.id;
    ctx.procedureId = procedure.id;
    // 053 — one draft prescription of the fixture visit.
    ctx.prescriptionId = (
      await prisma.prescription.create({
        data: {
          organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, encounter_id: encounter.id, prescriber_id: ctx.userId,
          created_by: ctx.userId,
        },
      })
    ).id;

    const dentalChart = await prisma.dentalChart.create({ data: { patient_id: patient.id, chart_type: 'adult' } });
    const tooth = await prisma.toothRecord.create({ data: { dental_chart_id: dentalChart.id, tooth_number: 14 } });
    const condition = await prisma.toothCondition.create({ data: { tooth_record_id: tooth.id, condition: 'caries', severity: 'mild' } });
    ctx.dentalChartId = dentalChart.id;
    ctx.toothId = tooth.id;
    ctx.conditionId = condition.id;

    // 011 §11 (T065) — one draft plan with a phase and an item, plus a presented plan for amend/accept.
    const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Matrix service', duration: 30, default_price: 80 } });
    ctx.serviceId = service.id;
    ctx.serviceCategoryId = (await prisma.serviceCategory.create({ data: { organization_id: ctx.organizationId, name: 'Matrix category' } })).id;
    const invoice = await prisma.invoice.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, invoice_date: new Date(), created_by: ctx.userId, vat_rate: 0 },
    });
    ctx.invoiceId = invoice.id;
    ctx.invoiceItemId = (await prisma.invoiceItem.create({ data: { invoice_id: invoice.id, description: 'Matrix line', unit_price: 10, total: 10, patient_share: 10 } })).id;
    ctx.paymentId = (
      await prisma.payment.create({
        data: { organization_id: ctx.organizationId, invoice_id: invoice.id, patient_id: patient.id, payment_number: 'PAY-MATRIX-1', amount: 5, payment_method: 'cash', payment_date: new Date(), received_by: ctx.userId },
      })
    ).id;
    const plan = await prisma.treatmentPlan.create({
      data: { branch_id: ctx.branchId, patient_id: patient.id, provider_id: ctx.userId, plan_number: 'TP-MATRIX-1', title: 'Matrix plan' },
    });
    const phase = await prisma.treatmentPhase.create({ data: { treatment_plan_id: plan.id, phase_number: 1, name: 'Matrix phase', sort_order: 1 } });
    const item = await prisma.plannedProcedure.create({
      data: { treatment_phase_id: phase.id, service_id: service.id, name: 'Matrix item', estimated_price: 80, discount: 0, final_price: 80, sort_order: 1 },
    });
    ctx.planId = plan.id;
    ctx.phaseId = phase.id;
    ctx.itemId = item.id;

    const presentedPlan = await prisma.treatmentPlan.create({
      data: {
        branch_id: ctx.branchId, patient_id: patient.id, provider_id: ctx.userId, plan_number: 'TP-MATRIX-2', title: 'Matrix presented plan',
        status: 'presented', presented_at: new Date(), total_estimated: 80, total_final: 80,
      },
    });
    const presentedPhase = await prisma.treatmentPhase.create({ data: { treatment_plan_id: presentedPlan.id, phase_number: 1, name: 'Presented phase', sort_order: 1 } });
    await prisma.plannedProcedure.create({
      data: { treatment_phase_id: presentedPhase.id, service_id: service.id, name: 'Presented item', estimated_price: 80, discount: 0, final_price: 80, sort_order: 1 },
    });
    ctx.presentedPlanId = presentedPlan.id;

    // 019 — one draft periodontal exam for the perio probes.
    const perioExam = await prisma.perioExam.create({
      data: { branch_id: ctx.branchId, patient_id: patient.id, examiner_id: ctx.userId, exam_date: new Date('2030-01-01T00:00:00.000Z') },
    });
    await prisma.perioToothReading.createMany({
      data: Array.from({ length: 32 }, (_, i) => ({ perio_exam_id: perioExam.id, tooth_number: i + 1 })),
    });
    ctx.perioExamId = perioExam.id;

    // 020 — a checked-in appointment of today (the organisation's day) for the intake probes.
    const appointment = await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patient.id, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: 'APT-MATRIX',
        date: parseDate(nowInZone('Asia/Riyadh').date), start_time: '09:00', end_time: '09:30', duration: 30, status: 'checked_in',
      },
    });
    ctx.appointmentId = appointment.id;
    // 023 US1: the doctor's own patient (an appointment with them) — `GET /patients/:id/messages` in the summary scope.
    await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patient.id, provider_id: userIds.doctor, created_by: ctx.userId, appointment_number: 'APT-MATRIX-DOCTOR',
        date: new Date('2030-02-01T00:00:00.000Z'), start_time: '09:00', end_time: '09:30', duration: 30, status: 'scheduled',
      },
    });

    // 021 US15 — one microbiology sample for the fixture patient.
    ctx.microbiologySampleId = (
      await prisma.microbiologySample.create({
        data: { patient_id: patient.id, branch_id: ctx.branchId, sample_date: new Date('2030-01-01T00:00:00.000Z'), counts: {}, recorded_by: ctx.userId },
      })
    ).id;

    // 038 — the clinic holds Dermatology (the module gate would otherwise refuse every write); one lesion with an awaiting
    // biopsy and a photo consent for the probes.
    await giveDermatology(ctx.organizationId);
    // #628 - the clinic holds Accounting too. Without the entitlement the gate drops `accounting:*` before the route sees it and
    // answers 403 `module_not_entitled`, which the matrix cannot tell apart from a missing permission: the two POST rows added
    // for the accountant's ruling were the first accounting routes in this file, so the gap surfaced there. The write still
    // cannot succeed - `activeBook()` answers 409 on a clinic with no activated book - and 409 is what "allowed" means here.
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'The RBAC matrix probes the accounting read and write routes', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);
    ctx.lesionId = (
      await prisma.dermLesion.create({
        data: { organization_id: ctx.organizationId, patient_id: patient.id, number: 1, body_site: 'trunk', view: 'back', pos_x: 0.5, pos_y: 0.5, lesion_type: 'naevus', created_by: ctx.userId },
      })
    ).id;
    ctx.dermBiopsyId = (
      await prisma.dermBiopsy.create({ data: { organization_id: ctx.organizationId, lesion_id: ctx.lesionId, taken_on: new Date('2026-01-01T00:00:00.000Z'), method: 'punch', recorded_by: ctx.userId } })
    ).id;
    ctx.dermConsentId = (
      await prisma.dermPhotoConsent.create({
        data: { organization_id: ctx.organizationId, patient_id: patient.id, clinical_record: true, teaching: false, publication: false, consented_on: new Date('2026-01-01T00:00:00.000Z'), recorded_by: ctx.userId },
      })
    ).id;

    // 023 US4 — one message template for the read and edit probes.
    ctx.messageTemplateId = (
      await prisma.messageTemplate.create({ data: { organization_id: ctx.organizationId, name: 'Matrix template', type: 'general', channel: 'sms', language: 'en', body: 'Hello {{patient_name}}' } })
    ).id;
    // 023 US3 — one failed manual message to the fixture patient for the resend probe.
    ctx.failedMessageId = (
      await prisma.message.create({
        data: {
          branch_id: ctx.branchId, patient_id: patient.id, template_type: 'general', channel: 'sms', recipient: '+966500009999', body: 'Matrix probe',
          status: 'failed', failed_at: new Date(), sent_by: ctx.userId,
        },
      })
    ).id;

    // 024 US2 — one saved segment for the read / edit / export probes and a throw-away one for the delete probe.
    const segmentFilters = { logic: 'AND', conditions: [] };
    ctx.segmentId = (await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'Matrix segment', filters: segmentFilters, created_by: ctx.userId } })).id;
    ctx.throwAwaySegmentId = (
      await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'Matrix segment to delete', filters: segmentFilters, created_by: ctx.userId } })
    ).id;
    // 024 US5 — a campaign scheduled for tomorrow (the read probes, and one cancel).
    ctx.campaignId = (
      await prisma.campaign.create({
        data: {
          organization_id: ctx.organizationId, segment_id: ctx.segmentId, name: 'Matrix campaign', filters: segmentFilters, channel: 'sms',
          content: { ar: { template_id: null, template_name: null, subject: null, body: 'Probe offer', variables: [], whatsapp_template_name: null, custom_message: null } },
          scheduled_at: new Date(Date.now() + 86_400_000), created_by: ctx.userId,
        },
      })
    ).id;

    // 026 US5 — one previewed patient import (read / apply / discard / undo probes).
    ctx.patientImportId = (
      await prisma.patientImport.create({
        data: {
          organization_id: ctx.organizationId, branch_id: ctx.branchId, file_name: 'matrix.csv', status: 'previewed', total_rows: 1,
          created_by: ctx.userId, rows: [], expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      })
    ).id;

    // 021 US19 — one insurance company for the edit probe.
    ctx.insuranceCompanyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Matrix Insurer' } })).id;

    // 012-documents (T063) — one shared public document, uploaded by the seeded owner, for the
    // read/detail/download probes (read-permission cells don't depend on who uploaded it).
    const documentId = randomUUID();
    const key = documentKey({ organizationId: ctx.organizationId, patientId: patient.id, documentId, ext: '.pdf' });
    await storage().put(key, Buffer.from('%PDF-1.4 matrix probe'), 'application/pdf');
    await prisma.document.create({
      data: {
        id: documentId, branch_id: ctx.branchId, patient_id: patient.id, uploaded_by: ctx.userId,
        file_name: 'matrix.pdf', file_path: key, file_size: 20, mime_type: 'application/pdf', category: 'other',
      },
    });
    ctx.documentId = documentId;

    // One active + one archived document per role, uploaded by that role's own user, so the
    // uploader-or-approver rule never masks the grant-level matrix cell for PUT/DELETE/restore.
    const perRoleDocs = {} as Record<SystemRoleSlug, { activeId: string; archivedId: string; deleteId: string }>;
    for (const slug of SYSTEM_ROLE_SLUGS) {
      const activeId = randomUUID();
      const activeKey = documentKey({ organizationId: ctx.organizationId, patientId: patient.id, documentId: activeId, ext: '.pdf' });
      await storage().put(activeKey, Buffer.from(`%PDF-1.4 ${slug} active`), 'application/pdf');
      await prisma.document.create({
        data: {
          id: activeId, branch_id: ctx.branchId, patient_id: patient.id, uploaded_by: userIds[slug],
          file_name: `${slug}-active.pdf`, file_path: activeKey, file_size: 20, mime_type: 'application/pdf', category: 'other',
        },
      });

      const archivedId = randomUUID();
      const archivedKey = documentKey({ organizationId: ctx.organizationId, patientId: patient.id, documentId: archivedId, ext: '.pdf' });
      await storage().put(archivedKey, Buffer.from(`%PDF-1.4 ${slug} archived`), 'application/pdf');
      await prisma.document.create({
        data: {
          id: archivedId, branch_id: ctx.branchId, patient_id: patient.id, uploaded_by: userIds[slug],
          file_name: `${slug}-archived.pdf`, file_path: archivedKey, file_size: 20, mime_type: 'application/pdf', category: 'other',
          archived_at: new Date(), archived_by: userIds[slug],
        },
      });

      // A third document per role, untouched by the PUT probe, so the DELETE probe archives a
      // document that is still active regardless of test execution order.
      const deleteId = randomUUID();
      const deleteKey = documentKey({ organizationId: ctx.organizationId, patientId: patient.id, documentId: deleteId, ext: '.pdf' });
      await storage().put(deleteKey, Buffer.from(`%PDF-1.4 ${slug} delete`), 'application/pdf');
      await prisma.document.create({
        data: {
          id: deleteId, branch_id: ctx.branchId, patient_id: patient.id, uploaded_by: userIds[slug],
          file_name: `${slug}-delete.pdf`, file_path: deleteKey, file_size: 20, mime_type: 'application/pdf', category: 'other',
        },
      });
      perRoleDocs[slug] = { activeId, archivedId, deleteId };
    }
    documentsByRole = perRoleDocs;
  });

  it('transcribes §20 faithfully (spot checks on every column)', () => {
    const roleGrants = PERMISSION_CATALOGUE.filter((permission) => permission.resource !== 'staff_chat' || permission.action === 'manage');
    // 2026-12: a care-episode role default is an explicit capability, not the old Owner/Admin all-permissions bypass.
    const noDefaultCareEpisodeGrants = roleGrants.filter((permission) => permission.resource === 'care_episodes'
      && !['read_context', 'resolve_assignment', 'reassign_provider'].includes(permission.action)).length;
    const scopeOf = (slug: (typeof SYSTEM_ROLE_SLUGS)[number], resource: string, action: string) =>
      DEFAULT_ROLE_GRANTS[slug].find((g) => g.resource === resource && g.action === action)?.scope ?? null;
    expect(grants('owner').size).toBe(roleGrants.length - noDefaultCareEpisodeGrants);
    expect(grants('owner').has('staff_chat:manage')).toBe(true);
    expect(grants('owner').has('staff_chat:read')).toBe(false);
    expect(grants('owner').has('staff_chat:send')).toBe(false);
    expect(grants('admin').has('organization:write')).toBe(false);
    // Admin lacks the Owner-only defaults (including Accounting and its lifecycle grants) and the care-episode
    // capabilities that no system role receives by default; the permitted Owner/Admin episode defaults are counted.
    // The Owner-only set is read off the matrix rather than counted by hand: a constant here (it was 26) goes stale the
    // moment the matrix gains a row, and this change adds one.
    const matrixOwnerOnly = PERMISSION_MATRIX
      .filter((row) => row.cells.owner !== false && row.cells.admin === false)
      .map((row) => `${row.resource}:${row.action}`);
    for (const key of matrixOwnerOnly) expect(grants('owner').has(key)).toBe(true);
    expect(grants('admin').size).toBe(grants('owner').size - matrixOwnerOnly.length);
    // 079 T098: approving equipment is the Owner's alone - the one permission this change gives to no other role.
    expect(matrixOwnerOnly).toContain('equipment:approve');
    expect(SYSTEM_ROLE_SLUGS.filter((slug) => slug !== 'owner' && grants(slug).has('equipment:approve'))).toEqual([]);
    for (const permission of PERMISSION_CATALOGUE.filter((p) => p.resource === 'accounting' || p.resource === 'accounting_payroll')) {
      expect(grants('admin').has(`${permission.resource}:${permission.action}`)).toBe(false);
    }
    expect(grants('admin').has('staff_chat:manage')).toBe(false);
    expect(grants('admin').has('domains:read')).toBe(true);
    expect(grants('admin').has('domains:write')).toBe(false);
    expect(grants('admin').has('tenant_data:export')).toBe(false);
    expect(grants('doctor').has('patients:create')).toBe(false);
    expect(grants('doctor').has('encounters:create')).toBe(true);
    // 037 (§20 (d)): the discount on a draft — Owner, Admin, Accountant; never the Receptionist by default.
    expect(grants('accountant').has('invoices:discount')).toBe(true);
    expect(grants('receptionist').has('invoices:discount')).toBe(false);
    expect(grants('doctor').has('invoices:discount')).toBe(false);
    // 052 (§20 v1.50): *Send bill* — Owner and Admin all, the Doctor (a) own visits; never the desk, the Assistant or accounts.
    expect(SYSTEM_ROLE_SLUGS.map((slug) => DEFAULT_ROLE_GRANTS[slug].find((g) => g.resource === 'invoices' && g.action === 'send')?.scope ?? null)).toEqual([
      'all', 'all', 'own', null, null, null,
    ]);
    expect(PERMISSION_CATALOGUE.find((p) => p.resource === 'invoices' && p.action === 'send')?.qualifiers).toEqual(['own']);
    // v1.63.8 (§20, §12 rule 44): asking for a billed service to be taken back - Owner, Admin, Accountant and Receptionist all, the Doctor (a) the visits they provide; never the Assistant.
    expect(SYSTEM_ROLE_SLUGS.map((slug) => DEFAULT_ROLE_GRANTS[slug].find((g) => g.resource === 'invoices' && g.action === 'request_return')?.scope ?? null)).toEqual([
      'all', 'all', 'own', null, 'all', 'all',
    ]);
    expect(PERMISSION_CATALOGUE.find((p) => p.resource === 'invoices' && p.action === 'request_return')?.qualifiers).toEqual(['own']);
    // 040 (§20 v1.36): text suggestions — every role reads (and keeps its own), Owner and Admin maintain the clinic's.
    expect(SYSTEM_ROLE_SLUGS.every((slug) => grants(slug).has('text_suggestions:read'))).toBe(true);
    expect(SYSTEM_ROLE_SLUGS.filter((slug) => grants(slug).has('text_suggestions:write'))).toEqual(['owner', 'admin']);
    expect(grants('assistant').has('dental_chart:write')).toBe(false);
    expect(grants('receptionist').has('patients:delete')).toBe(false);
    expect(grants('receptionist').has('appointments:delete')).toBe(true);
    expect(grants('accountant').has('payments:refund')).toBe(true);
    expect(grants('accountant').has('appointments:read')).toBe(false);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'care_episodes', 'read_context'))).toEqual([
      'all', 'all', 'all', null, 'all', null,
    ]);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'care_episodes', 'resolve_assignment'))).toEqual([
      'all', 'all', null, null, null, null,
    ]);
    // 2026-12-23: the manager's immediate provider reassignment - Owner and Admin only; the doctor keeps `transfer`.
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'care_episodes', 'reassign_provider'))).toEqual([
      'all', 'all', null, null, null, null,
    ]);
    expect(SYSTEM_ROLE_SLUGS.every((slug) => !grants(slug).has('care_episodes:takeover'))).toBe(true);
    expect(grants('accountant').has('care_episodes:financial_decide')).toBe(true);
    expect(SYSTEM_ROLE_SLUGS.filter((slug) => grants(slug).has('care_episodes:financial_request'))).toEqual([]);
    // Qualifiers (a)/(b)/(c)
    expect(DEFAULT_ROLE_GRANTS.doctor.find((g) => g.resource === 'appointments' && g.action === 'read')?.scope).toBe('own');
    expect(DEFAULT_ROLE_GRANTS.receptionist.find((g) => g.resource === 'treatment_plans' && g.action === 'read')?.scope).toBe('summary');
    expect(DEFAULT_ROLE_GRANTS.accountant.find((g) => g.resource === 'reports')?.scope).toBe('financial');
    // 050 (§20 v1.48): Income Read — Owner, Admin, Accountant; the Doctor (a); never the Receptionist or the Assistant. The
    // Receptionist's Payments Read is (a), so the role editor offers `own` on it.
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'income', 'read'))).toEqual(['all', 'all', 'own', null, null, 'all']);
    expect(scopeOf('receptionist', 'payments', 'read')).toBe('own');
    // v1.63.13 (§20, §12 rule 47): cash counts - everyone who collects cash reads their own (a); Owner and Accountant count; Owner and Admin review; only the Owner voids.
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'cash_counts', 'read'))).toEqual(['all', 'all', 'own', 'own', 'own', 'all']);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'cash_counts', 'record'))).toEqual(['all', null, null, null, null, 'all']);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'cash_counts', 'review'))).toEqual(['all', 'all', null, null, null, null]);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'cash_counts', 'void'))).toEqual(['all', null, null, null, null, null]);
    expect(PERMISSION_CATALOGUE.find((p) => p.resource === 'cash_counts' && p.action === 'read')?.qualifiers).toEqual(['own']);
    // v1.63.14 (§29, §20): visit documents - read for Owner, Admin, Assistant, Doctor (a); write for Owner, Admin, Doctor (a); the wording for Owner and Admin; print also for the Receptionist; confirm Owner only.
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'visit_documents', 'read'))).toEqual(['all', 'all', 'own', 'all', null, null]);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'visit_documents', 'write'))).toEqual(['all', 'all', 'own', null, null, null]);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'visit_documents', 'print'))).toEqual(['all', 'all', 'own', 'all', 'all', null]);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'visit_documents', 'wording'))).toEqual(['all', 'all', null, null, null, null]);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'visit_documents', 'confirm'))).toEqual(['all', null, null, null, null, null]);
    expect(scopeOf('accountant', 'payments', 'read')).toBe('all');
    expect(PERMISSION_CATALOGUE.find((p) => p.resource === 'payments' && p.action === 'read')?.qualifiers).toEqual(['own']);
    expect(PERMISSION_CATALOGUE.find((p) => p.resource === 'income' && p.action === 'read')?.qualifiers).toEqual(['own']);
    // 053 (§20 v1.51): prescriptions — read for Owner, Admin, Doctor, Assistant; print for them and (phase 1b, note (f)) the
    // Receptionist — today's issued ones of her branches, narrowed by the service; write for Owner, Admin and the Doctor (a); the
    // drug list (and the clinic-wide sets) for Owner and Admin.
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'prescriptions', 'read'))).toEqual(['all', 'all', 'all', 'all', null, null]);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'prescriptions', 'write'))).toEqual(['all', 'all', 'own', null, null, null]);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'prescriptions', 'print'))).toEqual(['all', 'all', 'all', 'all', 'all', null]);
    expect(SYSTEM_ROLE_SLUGS.map((slug) => scopeOf(slug, 'drug_catalog', 'write'))).toEqual(['all', 'all', null, null, null, null]);
  });

  // The DELETE probe soft-deletes the patient; run it last so the read/update probes see an active record.
  const ordered = [...ROUTES.filter((r) => r.method !== 'delete'), ...ROUTES.filter((r) => r.method === 'delete')];

  describe.each(SYSTEM_ROLE_SLUGS)('as %s', (slug) => {
    it.each(ordered.map((r) => [r.method.toUpperCase(), r.permission, r] as const))('%s needing %s', async (_m, permission, route) => {
      const required = Array.isArray(permission) ? permission : [permission];
      const allowed = route.allowed
        ? route.allowed(slug)
        : route.any
          ? required.some((p) => grants(slug).has(p))
          : required.every((p) => grants(slug).has(p));
      const req = request(app)[route.method](route.path(ctx)).set(bearer(tokens[slug]));
      const res = route.attach
        ? await (() => {
            const a = route.attach!(ctx);
            return req.attach(a.field, a.content, a.filename);
          })()
        : route.body
          ? await req.send(route.body(ctx))
          : await req;
      // #628: a refusal has to say which refusal it was. `module_not_entitled` means the plan dropped the pair before the
      // route ran; a plain `errors.forbidden` means the guard refused. Without the body the log only shows the status.
      const seen = `${route.method.toUpperCase()} ${route.path(ctx)} as ${slug} -> ${res.status}${
        res.status >= 400 ? ` ${JSON.stringify(res.body)}` : ''}`;
      if (allowed) {
        if (res.status === 403) throw new Error(`role should be allowed, got 403: ${seen}`);
        expect(res.status).toBeLessThan(500);
      } else {
        if (res.status !== 403) throw new Error(`role should be refused, got: ${seen}`);
        expect(res.body.status).toBe('error');
      }
    });
  });
});

/**
 * 012-documents (T063) — PUT/restore/DELETE need `documents:read` + `documents:upload` *and* the
 * uploader-or-approver rule; each role probes its own upload so the ownership check never masks
 * the grant-level cell. Expected: owner/admin/doctor/assistant pass; receptionist and accountant
 * refused (receptionist holds only `documents:upload`, never both).
 */
describe('spec §20 permission matrix — document ownership routes (PUT/DELETE/restore)', () => {
  describe.each(SYSTEM_ROLE_SLUGS)('as %s', (slug) => {
    const required: `${string}:${string}`[] = ['documents:read', 'documents:upload'];
    const allowed = required.every((p) => grants(slug).has(p));

    it('PUT /documents/:id', async () => {
      const { activeId } = documentsByRole[slug];
      const res = await request(app).put(`/api/v1/documents/${activeId}`).set(bearer(matrixTokens[slug])).send({ title: 'probe' });
      if (allowed) {
        expect(res.status).not.toBe(403);
        expect(res.status).toBeLessThan(500);
      } else {
        expect(res.status).toBe(403);
      }
    });

    it('POST /documents/:id/restore', async () => {
      const { archivedId } = documentsByRole[slug];
      const res = await request(app).post(`/api/v1/documents/${archivedId}/restore`).set(bearer(matrixTokens[slug]));
      if (allowed) {
        expect(res.status).not.toBe(403);
        expect(res.status).toBeLessThan(500);
      } else {
        expect(res.status).toBe(403);
      }
    });

    it('DELETE /documents/:id', async () => {
      const { deleteId } = documentsByRole[slug];
      const res = await request(app).delete(`/api/v1/documents/${deleteId}`).set(bearer(matrixTokens[slug]));
      if (allowed) {
        expect(res.status).not.toBe(403);
        expect(res.status).toBeLessThan(500);
      } else {
        expect(res.status).toBe(403);
      }
    });
  });
});

// 026: shared across both describes above (the document-ownership block still fires real HTTP requests through
// `app`, which needs Redis for `authenticate`'s revocation check on every request) — torn down once, after both.
afterAll(disconnectDb);
